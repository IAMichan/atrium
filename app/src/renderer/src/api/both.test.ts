import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Both, weave } from './both'
import type { Transport } from './http'
import type { StreamSocket } from './stream'
import type { StreamEvent } from './types'

type Answer = unknown
type Routes = Record<string, Answer | ((body: Record<string, unknown>, url: URL) => Answer)>

/** One Atrium: answers what is in routes, and 404 for the rest. */
class Side implements Transport {
  asked: string[] = []
  down = false
  sockets: StreamSocket[] = []
  constructor(public routes: Routes) {}

  fetch: Transport['fetch'] = (path, { method, body }) => {
    this.asked.push(`${method} ${path}`)
    if (this.down) return Promise.reject(new TypeError('gone'))
    const url = new URL(path, 'http://x')
    const route = this.routes[`${method} ${url.pathname}`]
    if (route === undefined)
      return Promise.resolve(Response.json({ error: { code: 'not_found' } }, { status: 404 }))
    const sent = typeof body === 'string' ? (JSON.parse(body) as Record<string, unknown>) : {}
    const value: unknown =
      typeof route === 'function' ? (route as (b: unknown, u: URL) => unknown)(sent, url) : route
    return Promise.resolve(value instanceof Response ? value : Response.json(value))
  }

  listen = (): Promise<StreamSocket> => {
    const socket: StreamSocket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      close: () => undefined,
    }
    this.sockets.push(socket)
    return Promise.resolve(socket)
  }

  say(type: string, data: unknown, seq = 1): void {
    this.sockets.at(-1)?.onmessage?.({ data: JSON.stringify({ type, data, seq }) })
  }
}

const account = (id: string, network: string) => ({ id, network, display_name: id })
const chat = (id: string, account_id: string) => ({ id, account_id })
const message = (id: string, chat_id: string, account_id: string, timestamp: number) => ({
  id,
  chat_id,
  account_id,
  timestamp,
  kind: 'text',
  text: id,
  attachments: [],
})

let main: Side
let aside: Side
let both: Both

const call = async (method: string, path: string, body?: unknown): Promise<Response> =>
  both.fetch(path, { method, headers: {}, body: body === undefined ? body : JSON.stringify(body) })
const get = async <T = never>(path: string): Promise<T> =>
  (await (await call('GET', path)).json()) as T
const ids = (list: { id: string }[]): string[] => list.map((x) => x.id)

beforeEach(() => {
  main = new Side({
    'GET /v1/accounts': [account('wa', 'whatsapp'), account('tg', 'telegram')],
    'GET /v1/chats': { chats: [chat('c1', 'wa')], next_cursor: '' },
    'GET /v1/networks': [{ id: 'whatsapp' }, { id: 'telegram' }],
  })
  aside = new Side({
    'GET /v1/accounts': [account('wa', 'whatsapp'), account('sc', 'snapchat')],
    // It still has the chats of the account that is on both.
    'GET /v1/chats': { chats: [chat('s1', 'sc'), chat('c1', 'wa')], next_cursor: '' },
    'GET /v1/networks': [{ id: 'whatsapp' }, { id: 'telegram' }, { id: 'snapchat' }],
  })
  both = new Both(main, aside, true)
})
afterEach(() => vi.useRealTimers())

describe('weave', () => {
  const at = (...times: number[]) => times.map((t) => message(`m${t}`, 'c', 'a', t)) as never[]
  it('leaves no gap where one side has more', () => {
    const page = weave(
      [
        { messages: at(50, 60), has_more: true },
        { messages: at(10, 55), has_more: false },
      ],
      'newest',
    )
    expect(ids(page.messages)).toEqual(['m50', 'm55', 'm60'])
    expect(page.has_more).toBe(true)
  })
  it('ends where the newer messages of one side are not there yet', () => {
    const page = weave(
      [
        { messages: at(1, 2), has_more: false, has_newer: true },
        { messages: at(1, 9), has_more: false },
      ],
      'after',
    )
    expect(ids(page.messages)).toEqual(['m1', 'm1', 'm2'])
    expect(page.has_newer).toBe(true)
  })
})

describe('lists', () => {
  it('has each account once, and says which are aside', async () => {
    expect(await get('/v1/accounts')).toEqual([
      account('wa', 'whatsapp'),
      account('tg', 'telegram'),
      { ...account('sc', 'snapchat'), aside: true },
    ])
    expect(ids((await get<{ chats: { id: string }[] }>('/v1/chats')).chats)).toEqual(['c1', 's1'])
  })

  it('counts what is shared once, also of an account on both', async () => {
    main.routes['GET /v1/shared/counts'] = { media: 5, files: 2, links: 1 }
    aside.routes['GET /v1/shared/counts'] = (_: unknown, url: URL) =>
      url.searchParams.get('account_id') === 'sc'
        ? { media: 1, files: 0, links: 3 }
        : { media: 100, files: 100, links: 100 }
    await get('/v1/chats')
    expect(await get('/v1/shared/counts')).toEqual({ media: 6, files: 2, links: 4 })
  })

  it('has the groups in common of both sides', async () => {
    main.routes['GET /v1/contacts/p/groups'] = [chat('c1', 'wa')]
    aside.routes['GET /v1/contacts/p/groups'] = [chat('c1', 'wa'), chat('s1', 'sc')]
    await get('/v1/chats')
    expect(ids(await get<{ id: string }[]>('/v1/contacts/p/groups'))).toEqual(['c1', 's1'])
  })

  it('goes on with each side until both have no more', async () => {
    const pages = (own: string) => (_: unknown, url: URL) => {
      const n = Number(url.searchParams.get('cursor') ?? 0)
      const last = own === 'wa' ? 2 : 1
      return { chats: [chat(`${own}${n}`, own)], next_cursor: n < last ? String(n + 1) : '' }
    }
    main.routes['GET /v1/chats'] = pages('wa')
    aside.routes['GET /v1/chats'] = pages('sc')
    const seen: string[] = []
    let cursor = ''
    do {
      const page = await get<{ chats: { id: string }[]; next_cursor?: string }>(
        `/v1/chats?limit=1&cursor=${encodeURIComponent(cursor)}`,
      )
      seen.push(...ids(page.chats))
      cursor = page.next_cursor ?? ''
    } while (cursor)
    expect(seen).toEqual(['wa0', 'sc0', 'wa1', 'sc1', 'wa2'])
  })

  it('shows main when aside does not answer', async () => {
    aside.down = true
    expect(ids(await get('/v1/accounts'))).toEqual(['wa', 'tg'])
    expect(ids((await get<{ chats: { id: string }[] }>('/v1/chats')).chats)).toEqual(['c1'])
  })

  it('does not hide that main is gone', async () => {
    main.down = true
    await expect(get('/v1/accounts')).rejects.toThrow('gone')
  })

  it('weaves messages of one person on both, and pages files of all chats', async () => {
    await get('/v1/chats')
    const feed = (side: string, times: number[]) => (_: unknown, url: URL) => {
      const n = Number(url.searchParams.get('cursor') || 0)
      const t = times[n]!
      return {
        messages: [message(`${side}${t}`, side, side, t)],
        next_cursor: n + 1 < times.length ? String(n + 1) : '',
      }
    }
    main.routes['GET /v1/messages'] = { messages: [message('a', 'c1', 'wa', 1)], has_more: false }
    aside.routes['GET /v1/messages'] = (_: unknown, url: URL) => ({
      messages: url.searchParams.get('chat_ids') === 's1' ? [message('b', 's1', 'sc', 2)] : [],
      has_more: false,
    })
    const page = await get<{ messages: { id: string }[] }>('/v1/messages?chat_ids=c1%2Cs1')
    expect(ids(page.messages)).toEqual(['a', 'b'])
    expect(main.asked.at(-1)).toBe('GET /v1/messages?chat_ids=c1')
    expect(aside.asked).toContain('GET /v1/messages?chat_ids=s1')

    main.routes['GET /v1/shared'] = feed('wa', [90, 50, 10])
    aside.routes['GET /v1/shared'] = feed('sc', [70, 60])
    const seen: string[] = []
    let cursor = ''
    do {
      const next = await get<{ messages: { id: string }[]; next_cursor: string }>(
        `/v1/shared?kind=media&cursor=${encodeURIComponent(cursor)}`,
      )
      seen.push(...ids(next.messages))
      cursor = next.next_cursor
    } while (cursor)
    expect(seen).toEqual(['wa90', 'sc70', 'sc60', 'wa50', 'wa10'])
  })

  it('joins what both know of a person', async () => {
    const identity = (account_id: string, network: string) => ({
      account_id,
      network,
      remote_id: 'r',
      name: 'Sam',
    })
    main.routes['GET /v1/contacts'] = [{ id: 'p', identities: [identity('wa', 'whatsapp')] }]
    aside.routes['GET /v1/contacts'] = [
      { id: 'p', identities: [identity('wa', 'whatsapp'), identity('sc', 'snapchat')] },
      { id: 'old', identities: [identity('wa', 'whatsapp')] },
    ]
    await get('/v1/accounts')
    const people = await get<{ id: string; identities: { account_id: string }[] }[]>('/v1/contacts')
    expect(ids(people)).toEqual(['p'])
    expect(people[0]?.identities.map((i) => i.account_id)).toEqual(['wa', 'sc'])
  })
})

describe('one thing', () => {
  it('shows the photo that was chosen last, on whichever side that account is', async () => {
    const person = (account_id: string, photo_at?: number) => ({
      id: 'p',
      avatar_url: `/${account_id}`,
      identities: [
        { account_id, network: account_id, remote_id: 'r', avatar_url: `/${account_id}`, photo_at },
      ],
    })
    main.routes['GET /v1/contacts'] = [person('wa')]
    aside.routes['GET /v1/contacts'] = [person('sc')]
    main.routes['PUT /v1/contacts/p/photo'] = ({ remote_id }: Record<string, unknown>) =>
      person('wa', remote_id ? 2 : undefined)
    aside.routes['PUT /v1/contacts/p/photo'] = ({ remote_id }: Record<string, unknown>) =>
      person('sc', remote_id ? 1 : undefined)
    await get('/v1/accounts')
    await get('/v1/contacts')
    const choose = async (body: object) =>
      ((await (await call('PUT', '/v1/contacts/p/photo', body)).json()) as { avatar_url: string })
        .avatar_url
    expect(await choose({ account_id: 'sc', remote_id: 'r' })).toBe('/sc')
    expect(await choose({ account_id: 'wa', remote_id: 'r' })).toBe('/wa')
    expect(await choose({ account_id: 'sc', remote_id: 'r' })).toBe('/wa') // the older of the two
    expect(await choose({})).toBe('/wa')
    expect(aside.asked.filter((a) => a.startsWith('PUT'))).toHaveLength(3)
  })
  it('does not take the suggestions or a merge for a person', async () => {
    const person = (id: string, account_id: string) => ({
      id,
      display_name: id,
      identities: [{ account_id, network: 'x', remote_id: id }],
    })
    main.routes['GET /v1/contacts/suggestions'] = [{ id: 'm', contact_ids: ['p1', 'p2'] }]
    main.routes['POST /v1/contacts/merge'] = person('p1', 'wa')
    aside.routes['GET /v1/contacts/suggestions'] = [{ id: 'a', contact_ids: ['q1', 'q2'] }]
    aside.routes['GET /v1/contacts'] = [person('q1', 'sc'), person('q2', 'sc')]
    expect(ids(await get('/v1/contacts/suggestions'))).toEqual(['m', 'a'])
    const res = await call('POST', '/v1/contacts/merge', { contact_ids: ['p1', 'p2'] })
    expect(((await res.json()) as { id: string }).id).toBe('p1')
    expect(aside.asked).not.toContain('POST /v1/contacts/merge')
  })
  it('goes to where the chat is', async () => {
    await get('/v1/chats')
    aside.routes['POST /v1/chats/s1/messages'] = message('new', 's1', 'sc', 5)
    main.routes['POST /v1/chats/c1/messages'] = message('new2', 'c1', 'wa', 5)
    expect((await call('POST', '/v1/chats/s1/messages', { text: 'hi' })).status).toBe(200)
    expect((await call('POST', '/v1/chats/c1/messages', { text: 'hi' })).status).toBe(200)
    expect(main.asked).not.toContain('POST /v1/chats/s1/messages')
    expect(aside.asked).not.toContain('POST /v1/chats/c1/messages')
    // The message that was sent is known as well.
    aside.routes['DELETE /v1/messages/new'] = {}
    expect((await call('DELETE', '/v1/messages/new')).status).toBe(200)
    expect(main.asked).not.toContain('DELETE /v1/messages/new')
  })

  it('asks aside for what main does not have', async () => {
    aside.routes['GET /v1/media/photo'] = {}
    expect((await call('GET', '/v1/media/photo')).status).toBe(200)
    expect((await call('GET', '/v1/media/nowhere')).status).toBe(404)
  })

  it('changes chats on both, and says which failed', async () => {
    await get('/v1/chats')
    main.routes['PATCH /v1/chats'] = (b: Record<string, unknown>) => ({
      results: (b.ids as string[]).map((id) => ({ id, ok: true })),
    })
    const res = await call('PATCH', '/v1/chats', { ids: ['c1', 's1'], patch: { archived: true } })
    expect(await res.json()).toEqual({
      results: [
        { id: 'c1', ok: true },
        { id: 's1', ok: false, error: 'offline' },
      ],
    })
  })

  it('keeps the mark on an account that got a name', async () => {
    await get('/v1/accounts')
    aside.routes['PATCH /v1/accounts/sc'] = account('sc', 'snapchat')
    const res = await call('PATCH', '/v1/accounts/sc', { custom_name: 'me' })
    expect(await res.json()).toMatchObject({ id: 'sc', aside: true })
  })

  it('connects a network where it works', async () => {
    const step = (body: Record<string, unknown>) => ({
      login_id: `l-${String(body.network)}`,
      body,
    })
    main.routes['POST /v1/logins'] = step
    aside.routes['POST /v1/logins'] = step
    const where = async (body: unknown): Promise<string> => {
      main.asked = []
      const res = (await (await call('POST', '/v1/logins', body)).json()) as { body: object }
      expect(res.body).not.toHaveProperty('aside')
      return main.asked.includes('POST /v1/logins') ? 'main' : 'aside'
    }
    expect(await where({ network: 'whatsapp' })).toBe('main')
    expect(await where({ network: 'snapchat' })).toBe('aside')
    expect(await where({ network: 'whatsapp', aside: true })).toBe('aside')
    aside.routes['POST /v1/logins/l-snapchat/wait'] = { login_id: 'l-snapchat' }
    await call('POST', '/v1/logins/l-snapchat/wait', {})
    expect(main.asked).not.toContain('POST /v1/logins/l-snapchat/wait')
  })

  it('sends a forwarded message anew on the other side', async () => {
    await get('/v1/chats')
    main.routes['GET /v1/messages/m'] = message('m', 'c1', 'wa', 1)
    const sent: unknown[] = []
    aside.routes['POST /v1/chats/s1/messages'] = (b: Record<string, unknown>) => {
      sent.push(b)
      return message('n', 's1', 'sc', 2)
    }
    const res = await call('POST', '/v1/messages/m/forward', { chat_id: 's1', client_txn_id: 't' })
    expect(res.status).toBe(200)
    expect(sent).toEqual([{ text: 'm', client_txn_id: 't' }])
  })
})

describe('events', () => {
  const start = async (): Promise<StreamEvent[]> => {
    const events: StreamEvent[] = []
    both.stream({ onStatus: () => undefined, onEvent: (e) => events.push(e) })
    await vi.waitFor(() => expect(aside.sockets).toHaveLength(1))
    main.say('hello', {}, 7)
    aside.say('hello', {}, 3)
    await get('/v1/chats')
    events.length = 0
    return events
  }
  const types = (events: StreamEvent[]): string[] => events.map((e) => e.type)

  it('passes on what is about the accounts of aside, and nothing twice', async () => {
    const events = await start()
    aside.say('web.limit', {}, 3)
    expect(types(events)).toEqual(['web.limit'])
    events.length = 0
    main.say('message.upserted', message('a', 'c1', 'wa', 1), 8)
    aside.say('message.upserted', message('a', 'c1', 'wa', 1), 4)
    aside.say('message.upserted', message('b', 's1', 'sc', 1), 5)
    aside.say('typing', { chat_id: 'c1' }, 6)
    aside.say('typing', { chat_id: 's1' }, 7)
    aside.say('sync.status', {}, 8)
    expect(types(events)).toEqual(['message.upserted', 'message.upserted', 'typing'])
  })

  it('tells everyone who listens', async () => {
    const events = await start()
    const others: StreamEvent[] = []
    const other = both.stream({ onStatus: () => undefined, onEvent: (e) => others.push(e) })
    aside.say('chat.updated', chat('s1', 'sc'), 4)
    other.close()
    aside.say('chat.updated', chat('s1', 'sc'), 5)
    expect([events.length, others.length]).toEqual([2, 1])
  })

  it('loads again when an account comes in, or when aside is back', async () => {
    const events = await start()
    aside.say('account.updated', account('sig', 'signal'), 4)
    await Promise.resolve()
    expect(types(events)).toEqual(['account.updated', 'hello'])
    expect(events[0]?.data).toMatchObject({ aside: true })
    aside.down = true
    await get('/v1/chats')
    aside.down = false
    aside.say('hello', {}, 5)
    expect(types(events)).toEqual(['account.updated', 'hello', 'hello'])
  })

  it('goes on without aside', async () => {
    const events = await start()
    both.setAside(null)
    expect(events.at(-1)).toMatchObject({ type: 'hello', data: { resync: true } })
    expect(ids(await get('/v1/accounts'))).toEqual(['wa', 'tg'])
  })
})

describe('an account on both', () => {
  interface Page {
    messages: { id: string; timestamp: number }[]
    has_more: boolean
    has_newer?: boolean
  }
  /** The same pages as the core gives. */
  const history =
    (all: ReturnType<typeof message>[]) =>
    (_: unknown, url: URL): Page => {
      const n = (key: string): number => Number(url.searchParams.get(key) ?? 0)
      const limit = n('limit') || 50
      const chats = (url.searchParams.get('chat_ids') ?? '').split(',')
      const of = all
        .filter((m) => chats.includes(m.chat_id))
        .sort((a, b) => a.timestamp - b.timestamp)
      const before = (t: number, some: number) => {
        const older = of.filter((m) => m.timestamp < t)
        return { messages: older.slice(-some), has_more: older.length > some }
      }
      const after = (t: number, some: number) => {
        const newer = of.filter((m) => m.timestamp > t)
        return { messages: newer.slice(0, some), has_newer: newer.length > some }
      }
      if (n('around')) {
        const [a, b] = [before(n('around'), limit / 2), after(n('around') - 1, limit / 2)]
        return { ...a, ...b, messages: [...a.messages, ...b.messages] }
      }
      if (n('after'))
        return { ...after(n('after'), limit), has_more: of.some((m) => m.timestamp <= n('after')) }
      return before(n('before') || Infinity, limit)
    }
  const line = (from: number, to: number, chatId = 'c1', prefix = 'm') =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      message(`${prefix}${from + i}`, chatId, 'wa', (from + i) * 100_000),
    )
  const times = (page: Page): number[] => page.messages.map((m) => m.timestamp / 100_000)
  const page = (query: string): Promise<Page> => get(`/v1/messages?chat_ids=c1&${query}`)

  beforeEach(async () => {
    // Without m7: that one was deleted in the Cloud.
    main.routes['GET /v1/messages'] = history(line(6, 10).filter((m) => m.id !== 'm7'))
    aside.routes['GET /v1/messages'] = history(line(1, 9))
    await get('/v1/chats')
  })

  it('goes on with the older messages of aside, without a gap or anything twice', async () => {
    const seen: number[] = []
    let next = await page('limit=3')
    for (;;) {
      seen.unshift(...times(next))
      if (!next.has_more) break
      next = await page(`limit=3&before=${next.messages[0]!.timestamp}`)
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10])
  })

  it('goes from an old moment back to now', async () => {
    const seen: number[] = []
    let next = await page('limit=4&around=300000')
    expect(times(next)).toEqual([1, 2, 3, 4])
    for (;;) {
      seen.push(...times(next))
      if (!next.has_newer) break
      next = await page(`limit=2&after=${next.messages.at(-1)!.timestamp}`)
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 8, 9, 10])
  })

  it('does not ask aside while main has more', async () => {
    aside.asked = []
    expect(times(await page('limit=2'))).toEqual([9, 10])
    expect(aside.asked).toEqual([])
  })

  it('fills each chat of one person where that one ends', async () => {
    main.routes['GET /v1/chats'] = { chats: [chat('c1', 'wa'), chat('c2', 'wa')] }
    main.routes['GET /v1/messages'] = history([...line(8, 9), ...line(3, 4, 'c2', 'n')])
    aside.routes['GET /v1/messages'] = history([...line(5, 9), ...line(1, 4, 'c2', 'n')])
    await get('/v1/chats')
    const all = await get<Page>('/v1/messages?chat_ids=c1,c2&limit=50')
    expect(ids(all.messages)).toEqual(['n1', 'n2', 'n3', 'n4', 'm5', 'm6', 'm7', 'm8', 'm9'])
  })

  it('has a message of my own once, also when each side gave it another id', async () => {
    const own = (id: string, timestamp: number) => ({
      ...message(id, 'c1', 'wa', timestamp),
      text: 'hi',
      sender: { is_me: true },
    })
    main.routes['GET /v1/messages'] = history([own('x', 100_000)])
    aside.routes['GET /v1/messages'] = history([own('y', 99_000), own('z', 5000)])
    expect(ids((await page('limit=50')).messages)).toEqual(['z', 'x'])
  })

  it('goes on with what main has while aside is off', async () => {
    aside.down = true
    expect(times(await page('limit=50'))).toEqual([6, 8, 9, 10])
  })

  it('asks aside about such an old message, and says that a reply cannot quote it', async () => {
    await page('limit=50')
    main.routes['PUT /v1/messages/m9/reaction'] = { from: 'main' }
    aside.routes['PUT /v1/messages/m2/reaction'] = { from: 'aside' }
    expect(await (await call('PUT', '/v1/messages/m9/reaction')).json()).toEqual({ from: 'main' })
    expect(await (await call('PUT', '/v1/messages/m2/reaction')).json()).toEqual({ from: 'aside' })
    main.routes['POST /v1/chats/c1/messages'] = { id: 'new' }
    const quote = (reply_to: string): Promise<Response> =>
      call('POST', '/v1/chats/c1/messages', { text: 'x', reply_to })
    expect((await quote('m9')).status).toBe(200)
    expect((await quote('m2')).status).toBe(400)
  })

  it('adds the chats that main does not have, until main has them', async () => {
    const withLast = (id: string, more = {}) => ({ ...chat(id, 'wa'), last_message: {}, ...more })
    aside.routes['GET /v1/chats'] = {
      chats: [withLast('c1'), withLast('old'), withLast('st', { kind: 'status' }), chat('e', 'wa')],
    }
    aside.routes['GET /v1/chats/old'] = { id: 'old', from: 'aside' }
    const events: StreamEvent[] = []
    both.stream({ onStatus: () => undefined, onEvent: (e) => events.push(e) })
    await vi.waitFor(() => expect(aside.sockets).toHaveLength(1))
    aside.say('hello', {})
    await get('/v1/chats')
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({ type: 'chats.updated', data: { chats: [{ id: 'old' }] } })
    expect(ids((await get<{ chats: { id: string }[] }>('/v1/chats')).chats)).toEqual(['c1', 'old'])
    aside.say('message.upserted', message('m', 'old', 'wa', 1))
    aside.say('message.upserted', message('n', 'c1', 'wa', 1))
    expect(events).toHaveLength(2)

    main.say('chat.updated', withLast('old'))
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('hello'))
    expect(ids((await get<{ chats: { id: string }[] }>('/v1/chats')).chats)).toEqual(['c1'])
  })

  it('takes the copy away with the chat, once main did it', async () => {
    aside.routes['POST /v1/chats/c1/remove'] = {}
    const copies = (): string[] => aside.asked.filter((a) => a.startsWith('POST'))
    expect((await call('DELETE', '/v1/chats/c1')).status).toBe(404)
    expect(copies()).toEqual([])
    main.routes['DELETE /v1/chats/c1'] = {}
    await call('DELETE', '/v1/chats/c1')
    expect(copies()).toEqual(['POST /v1/chats/c1/remove'])
  })
})

describe('more than two', () => {
  let third: Side
  beforeEach(() => {
    third = new Side({
      'GET /v1/accounts': [
        account('wa', 'whatsapp'),
        account('sc', 'snapchat'),
        account('ig', 'instagram'),
      ],
      'GET /v1/chats': { chats: [chat('i1', 'ig'), chat('s1', 'sc'), chat('c1', 'wa')] },
    })
    both = new Both(both, third, false, 'Asus')
  })

  it('has everything once, and says where the rest is', async () => {
    expect(await get('/v1/accounts')).toEqual([
      account('wa', 'whatsapp'),
      account('tg', 'telegram'),
      { ...account('sc', 'snapchat'), aside: true },
      { ...account('ig', 'instagram'), from: 'Asus' },
    ])
    const { chats } = await get<{ chats: { id: string }[] }>('/v1/chats')
    expect(ids(chats)).toEqual(['c1', 's1', 'i1'])
    main.routes['GET /v1/chats/c1'] = { from: 'main' }
    aside.routes['GET /v1/chats/s1'] = { from: 'aside' }
    third.routes['GET /v1/chats/i1'] = { from: 'third' }
    for (const [id, from] of Object.entries({ c1: 'main', s1: 'aside', i1: 'third' }))
      expect(await get(`/v1/chats/${id}`)).toEqual({ from })
  })

  it('hears all of them, and goes on when one is off', async () => {
    const events: StreamEvent[] = []
    both.stream({ onStatus: () => undefined, onEvent: (e) => events.push(e) })
    await vi.waitFor(() => expect(third.sockets).toHaveLength(1))
    for (const side of [main, aside, third]) side.say('hello', {})
    await get('/v1/accounts')
    events.length = 0
    main.say('message.upserted', message('a', 'c1', 'wa', 1))
    for (const side of [aside, third]) {
      side.say('message.upserted', message('a', 'c1', 'wa', 1))
      side.say('message.upserted', message('b', 's1', 'sc', 1))
      side.say('message.upserted', message('c', 'i1', 'ig', 1))
    }
    expect(events.map((e) => (e.data as { id: string }).id)).toEqual(['a', 'b', 'c'])

    // It is not asked again until its stream is back, so nothing waits for it.
    third.sockets[0]?.onclose?.()
    third.asked = []
    expect(ids((await get<{ chats: { id: string }[] }>('/v1/chats')).chats)).toEqual(['c1', 's1'])
    expect(third.asked).toEqual([])
    events.length = 0
    third.sockets[0]?.onopen?.()
    third.say('hello', {})
    expect(events.map((e) => e.type)).toEqual(['hello'])
  })
})
