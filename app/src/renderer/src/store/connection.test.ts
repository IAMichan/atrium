import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AtriumClient } from '@/api/http'
import { setClient } from '@/api/session'
import type { Chat, ChatFilter, Message, StreamEvent } from '@/api/types'
import { useNotices } from '@/lib/notices'
import { onShown } from '@/lib/shown'
import { chat as fullChat, message } from '@/testing/fixtures'
import type { AppState } from './types'

// The store reads these while it is created, and these tests run without a browser.
vi.stubGlobal('location', { search: '' })
vi.stubGlobal('window', globalThis)
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('document', { hasFocus: () => true })
const { useStore } = await import('./index')
const { isBeyond } = await import('./connection')

const TOTAL = 3100
const PAGE = 200

function chat(n: number): Chat {
  return { id: `c${n}`, title: `Chat ${n}`, archived: false } as Chat
}

/** A core with more chats than the first pages hold. */
function fakeClient(onPage: (offset: number) => void = () => {}): AtriumClient {
  const none = async (): Promise<never[]> => []
  return {
    networks: none,
    accounts: none,
    contacts: none,
    suggestions: none,
    labels: none,
    reminders: none,
    scheduled: none,
    agentRequests: none,
    health: async () => ({}),
    chats: async ({ filter, cursor }: { filter: ChatFilter; cursor?: string }) => {
      if (filter !== 'inbox') return { chats: [] }
      const offset = Number(cursor ?? 0)
      onPage(offset)
      const size = Math.min(PAGE, TOTAL - offset)
      const next = offset + size
      return {
        chats: Array.from({ length: size }, (_, i) => chat(offset + i)),
        next_cursor: next < TOTAL ? String(next) : undefined,
      }
    },
  } as unknown as AtriumClient
}

const initial = useStore.getState()

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 0)
  useStore.setState({ ...initial, chats: {}, loaded: false, copied: null }, true)
})

it('applies a desktop read in the background without waiting for a frame or timer', () => {
  const page = document
  vi.stubGlobal('document', { hidden: true })
  try {
    const unread = fullChat('c1', { unread_count: 1 })
    useStore.setState({ chats: { c1: unread } })
    useStore.getState().handleEvent({
      type: 'chat.updated',
      seq: 1,
      data: { ...unread, unread_count: 0 },
    })
    expect(useStore.getState().chats.c1?.unread_count).toBe(0)
  } finally {
    vi.stubGlobal('document', page)
  }
})

describe('loadAll', () => {
  it('replaces the list that a browser kept by how it is now', async () => {
    const { showCopy, loadAll } = useStore.getState()
    const old = (id: string): Chat => ({ ...chat(0), id, title: 'Old' })
    showCopy({ accounts: [], contacts: [], labels: [], chats: ['c1', 'c2500', 'gone'].map(old) })
    expect(useStore.getState().loaded).toBe(true)
    setClient(fakeClient())
    await loadAll()
    const { chats, copied } = useStore.getState()
    expect(copied).toBeNull()
    expect(Object.keys(chats)).toHaveLength(TOTAL)
    expect([chats.c1?.title, chats.c2500?.title]).toEqual(['Chat 1', 'Chat 2500'])
  })

  it('shows the messages that a browser kept until the chats are there', async () => {
    const { showCopy, showKept, loadAll } = useStore.getState()
    const kept = [{ key: 'chat:c1', messages: [message('m1', { chat_id: 'c1' })] }]
    showKept(kept) // no list of last time: the chats themselves are there
    expect(useStore.getState().timelines).toEqual({})
    showCopy({ accounts: [], contacts: [], labels: [], chats: [chat(1)] })
    showKept(kept)
    const { messages, timelines } = useStore.getState()
    expect(messages.c1?.map((m) => m.id)).toEqual(['m1'])
    expect(timelines['chat:c1']).toMatchObject({ status: 'ready', missed: 1000 })
    setClient(fakeClient())
    await loadAll()
    expect(useStore.getState().timelines['chat:c1']).toBeUndefined() // loads when it opens
  })

  it('loads every chat, however many there are', async () => {
    setClient(fakeClient())
    await useStore.getState().loadAll()
    expect(useStore.getState().loadError).toBeNull()
    expect(Object.keys(useStore.getState().chats)).toHaveLength(TOTAL)
  })

  it('looks in the archive until it knows whether there is something in it', async () => {
    const asked: (string | undefined)[] = []
    const person = { contact_id: 'p' }
    const client = {
      ...fakeClient(),
      chats: async ({ filter, cursor }: { filter: ChatFilter; cursor?: string }) => {
        if (filter === 'inbox') return { chats: [fullChat('here', person)] }
        if (filter !== 'archived') return { chats: [] }
        asked.push(cursor)
        // The first is of somebody who is still in the inbox.
        return cursor
          ? { chats: [fullChat('away', { archived: true })], next_cursor: '3' }
          : { chats: [fullChat('part', { ...person, archived: true })], next_cursor: '2' }
      },
    } as unknown as AtriumClient
    setClient(client)
    const { showCopy, loadAll } = useStore.getState()
    showCopy({ accounts: [], contacts: [], labels: [], chats: [], archived: true })
    expect(useStore.getState().hadArchived).toBe(true)
    await loadAll()
    await vi.waitFor(() => expect(useStore.getState().hadArchived).toBe(false))
    expect(asked).toEqual([undefined, '2'])
    expect(useStore.getState().chats.away?.archived).toBe(true)
  })

  it('requests the visible inbox before contact suggestions', async () => {
    const order: string[] = []
    const client = fakeClient(() => order.push('inbox'))
    client.suggestions = async () => {
      order.push('suggestions')
      return []
    }
    setClient(client)
    await useStore.getState().loadAll()
    expect(order.slice(0, 2)).toEqual(['inbox', 'suggestions'])
  })

  it('shows the first pages before the rest has arrived', async () => {
    const shownAt: boolean[] = []
    setClient(fakeClient((offset) => offset === 600 && shownAt.push(useStore.getState().loaded)))
    await useStore.getState().loadAll()
    expect(shownAt).toEqual([true])
  })

  it('shows the chats while the networks are still starting', async () => {
    let started = (): void => {}
    const networks = new Promise<never[]>((resolve) => (started = () => resolve([])))
    setClient({ ...fakeClient(), networks: () => networks } as AtriumClient)
    const load = useStore.getState().loadAll()
    await vi.waitFor(() => expect(Object.keys(useStore.getState().chats)).toHaveLength(TOTAL))
    expect(useStore.getState().loaded).toBe(true)
    started()
    await load
    expect(useStore.getState().loadError).toBeNull()
  })

  it('keeps an update that arrives while the rest loads', async () => {
    const renamed = { ...chat(3000), title: 'Renamed' }
    setClient(
      fakeClient((offset) => {
        if (offset === 800) {
          useStore.getState().handleEvent({ type: 'chat.updated', data: renamed } as never)
        }
      }),
    )
    await useStore.getState().loadAll()
    expect(useStore.getState().chats.c3000?.title).toBe('Renamed')
  })

  it('reloads inbox and snoozed chats together in full pages after a disconnect', async () => {
    const calls: string[] = []
    let resume = (): void => {}
    const waiting = new Promise<void>((resolve) => (resume = resolve))
    const client = fakeClient()
    client.chats = async ({ filter, cursor, limit }) => {
      calls.push(filter)
      if (filter === 'later') return { chats: [chat(TOTAL)] }
      if (!cursor) await waiting
      const start = Number(cursor ?? 0)
      const size = Math.min(limit ?? PAGE, TOTAL - start)
      return {
        chats: Array.from({ length: size }, (_, i) => chat(start + i)),
        next_cursor: start + size < TOTAL ? String(start + size) : undefined,
      }
    }
    useStore.setState({ loaded: true, chats: { c0: chat(0) } })
    setClient(client)
    const loading = useStore.getState().loadAll()
    expect(calls).toEqual(['inbox', 'later'])
    expect(Object.keys(useStore.getState().chats)).toEqual(['c0'])
    resume()
    await loading
    expect(calls.filter((filter) => filter === 'inbox')).toHaveLength(4)
    expect(Object.keys(useStore.getState().chats)).toHaveLength(TOTAL + 1)
  })

  it('lets go of what the other chats had loaded when events were missed', async () => {
    const messages = vi.fn(async () => ({ messages: [], has_more: false }))
    setClient({ ...fakeClient(), messages } as unknown as AtriumClient)
    await useStore.getState().loadAll()
    const ready = (chats: string) =>
      ({ status: 'ready', hasMore: true, loadingMore: false, chats }) as const
    useStore.setState({
      activeKey: 'chat:c1',
      timelines: { 'chat:c1': ready('c1'), 'chat:c2': ready('c2') },
    })
    await useStore.getState().loadAll()
    expect(Object.keys(useStore.getState().timelines)).toEqual(['chat:c1'])
    expect(messages.mock.calls).toEqual([[{ chatIds: ['c1'], limit: 50 }]])
  })

  it('leaves no hole when more was missed than one page holds', async () => {
    const all = Array.from({ length: 300 }, (_, i) =>
      message(`m${i}`, { chat_id: 'c1', timestamp: i + 1 }),
    )
    let failures = 1
    const messages = vi.fn(async ({ before, limit = 50 }: { before?: number; limit?: number }) => {
      if (failures-- > 0) throw new Error('offline')
      const list = all.filter((m) => before === undefined || m.timestamp < before)
      return { messages: list.slice(-limit), has_more: list.length > limit }
    })
    setClient({ ...fakeClient(), messages } as unknown as AtriumClient)
    await useStore.getState().loadAll()
    vi.useFakeTimers()
    try {
      useStore.setState({
        activeKey: 'chat:c1',
        messages: { c1: all.slice(0, 100) },
        timelines: {
          'chat:c1': { status: 'ready', hasMore: false, loadingMore: false, from: 1, chats: 'c1' },
        },
      })
      await useStore.getState().loadAll()
      const line = () => useStore.getState().timelines['chat:c1']
      // The first try fails, and what was missed stays known until it is there.
      await vi.advanceTimersByTimeAsync(0)
      expect(line()?.missed).toBe(100)
      await vi.advanceTimersByTimeAsync(3000)
      expect(line()).toMatchObject({ from: 251, hasMore: true })
      expect(line()?.missed).toBeUndefined()
      while (line()?.hasMore) await useStore.getState().loadOlder('chat:c1')
      expect(useStore.getState().messages.c1).toHaveLength(300)
    } finally {
      vi.useRealTimers()
    }
  })

  it('replaces the list in one go when it was already on screen', async () => {
    setClient(fakeClient())
    await useStore.getState().loadAll()
    let fewest = TOTAL
    const stop = useStore.subscribe((s) => {
      fewest = Math.min(fewest, Object.keys(s.chats).length)
    })
    await useStore.getState().loadAll()
    stop()
    expect(fewest).toBe(TOTAL)
  })
})

it('lets go of the chats that may not be in this browser any more, also archived ones', async () => {
  vi.useFakeTimers()
  try {
    const own = fullChat('own', { account_id: 'tg' })
    setClient({
      ...fakeClient(),
      accounts: async () => [{ id: 'tg' }],
      chats: async ({ filter }: { filter: ChatFilter }) => ({
        chats: filter === 'inbox' ? [own] : [],
      }),
    } as unknown as AtriumClient)
    const gone = fullChat('gone', { account_id: 'wa', archived: true })
    useStore.setState({ loaded: true, chats: { own, gone } })
    // Both Atriums say it.
    for (const seq of [1, 2]) useStore.getState().handleEvent({ type: 'web.limit', seq, data: {} })
    await vi.advanceTimersByTimeAsync(300)
    expect(Object.keys(useStore.getState().chats)).toEqual(['own'])
  } finally {
    vi.useRealTimers()
  }
})

describe('handleEvent', () => {
  const notify = vi.fn()
  const copyText = vi.fn()
  const clearNotification = vi.fn()
  const event = (type: string, data: unknown): void =>
    useStore.getState().handleEvent({ seq: 1, type, data })
  /** A notification waits for the photo that goes on it. */
  const drawn = (): Promise<void> => new Promise((done) => setTimeout(done, 5))
  const setPrefs = (patch: Partial<typeof initial.prefs>): void =>
    useStore.setState({ prefs: { ...initial.prefs, sound: 'none', ...patch } })

  beforeEach(() => {
    vi.stubGlobal('document', { hasFocus: () => false })
    vi.stubGlobal('atrium', { notify, copyText, clearNotification })
    notify.mockClear()
    copyText.mockClear()
    clearNotification.mockClear()
    useStore.setState({ chats: { c1: fullChat('c1', { title: 'Sanne' }) } })
    setPrefs({})
  })

  const mine = message('m1', { text: 'Hello', sender: { id: 'me', name: 'Me', is_me: true } })
  const reaction = (): unknown => ({
    message: mine,
    name: 'Sanne',
    key: '👍',
    timestamp: Date.now(),
  })

  it('shows a message in Atrium itself to whoever is busy in it, unless that chat is open', async () => {
    const shown = vi.fn()
    onShown(shown)
    vi.stubGlobal('document', { hasFocus: () => true })
    let open: string | null = null
    window.atriumFront = {
      ...{ inside: true, typed: Date.now(), moved: 0, beside: false },
      ...{ pages: new Set([() => open]), changed: new Set() },
    }
    event('message.upserted', message('n1', { text: 'Hi', timestamp: Date.now() }))
    const { list } = useNotices.getState()
    expect(list).toMatchObject([{ body: 'Hi', chatId: 'c1', accountId: 'a1' }])
    useNotices.setState({ list: [] })
    open = list[0]?.key ?? ''
    event('message.upserted', message('n2', { text: 'Hello?', timestamp: Date.now() }))
    await drawn()
    expect(useNotices.getState().list).toEqual([])
    expect(notify).not.toHaveBeenCalled()
    expect(shown.mock.calls).toEqual([[['n1']], [['n2']]])
    onShown(undefined)
    delete window.atriumFront
  })

  it('tells about a reaction to your message', async () => {
    event('reaction.added', reaction())
    await drawn()
    expect(notify).toHaveBeenCalledWith({
      title: 'Sanne · WhatsApp',
      body: '👍 Reacted to “Hello”',
      chatId: 'c1',
      tag: 'c1#m1#Sanne',
    })
  })

  it('does not say who wrote in a locked chat, or what', async () => {
    useStore.setState({ chats: { c1: fullChat('c1', { title: 'Sanne', locked: true }) } })
    event('message.upserted', message('s1', { text: 'Our secret', timestamp: Date.now() }))
    event('reaction.added', reaction())
    await drawn()
    expect(notify).toHaveBeenCalled()
    const seen = notify.mock.calls as [{ title: string; body: string }][]
    const said = seen.map(([n]) => `${n.title} ${n.body}`).join()
    expect(said).toContain('New message in a locked chat')
    for (const word of ['Sanne', 'secret', 'Hello', '👍']) expect(said).not.toContain(word)
  })

  it('tells that an edit or a delete did not reach the others', () => {
    const text = (): string | undefined => useStore.getState().toast?.text
    const about = { chat_id: 'c1', message_id: 'm1', reason: 'too old' }
    event('change.refused', { ...about, action: 'edit' })
    expect(text()).toContain('still see the old text')
    event('change.refused', { ...about, action: 'delete' })
    expect(text()).toContain('was not deleted for the others')
  })

  it('stays quiet about a reaction when that is off, or the chat is muted', async () => {
    setPrefs({ notifyReactions: false })
    event('reaction.added', reaction())
    setPrefs({})
    useStore.setState({ chats: { c1: fullChat('c1', { muted_until: -1 }) } })
    event('reaction.added', reaction())
    await drawn()
    expect(notify).not.toHaveBeenCalled()
  })

  it('tells once about a message that could not be read at first', async () => {
    const at = Date.now()
    const line = message('m2', { kind: 'notice', text: 'Could not be read', timestamp: at })
    const text = message('m2', { text: 'Dinner?', timestamp: at })
    event('message.upserted', line)
    await drawn()
    expect(notify).not.toHaveBeenCalled()
    event('message.upserted', text)
    event('message.upserted', text)
    await drawn()
    expect(notify).toHaveBeenCalledTimes(1)

    // Also when the line is on screen already.
    useStore.setState({ messages: { c1: [{ ...line, id: 'm3' }] } })
    event('message.upserted', { ...text, id: 'm3' })
    await drawn()
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it('has a notification for each message, which goes when that is taken back', async () => {
    const say = (id: string, text: string): void =>
      event('message.upserted', message(id, { text, timestamp: Date.now() }))
    say('p1', 'one')
    say('p2', 'two')
    await drawn()
    expect(notify.mock.calls).toEqual([
      [{ title: 'Sanne · WhatsApp', body: 'one', chatId: 'c1', tag: 'c1#p1' }],
      [{ title: 'Sanne · WhatsApp', body: 'two', chatId: 'c1', tag: 'c1#p2' }],
    ])
    setPrefs({ notificationPreview: false })
    say('p3', 'secret')
    await drawn()
    expect(notify).toHaveBeenLastCalledWith({
      title: 'Sanne · WhatsApp',
      body: 'New message',
      chatId: 'c1',
      tag: 'c1#p3',
    })
    event('message.upserted', message('p2', { text: '', deleted: true, timestamp: Date.now() }))
    expect(clearNotification.mock.calls).toEqual([['c1#p2']])
  })

  it('copies a sign-in code once, and only when that is on', () => {
    const sms = (id: string): unknown =>
      message(id, { text: 'Your code is 4821', timestamp: Date.now() })
    event('message.upserted', sms('s1'))
    expect(copyText).not.toHaveBeenCalled()
    setPrefs({ copyCodes: true })
    event('message.upserted', sms('s2'))
    event('message.upserted', sms('s2'))
    expect(copyText.mock.calls).toEqual([['4821']])
  })
})

describe('isBeyond', () => {
  const event = (id: string, timestamp: number): StreamEvent => ({
    seq: 1,
    type: 'message.upserted',
    data: { id, chat_id: 'c1', timestamp } as Message,
  })
  const state = (hasMore: boolean): AppState =>
    ({
      ...initial,
      chats: {
        c1: { ...chat(1), contact_id: undefined, last_message: { timestamp: 900 } } as Chat,
      },
      messages: { c1: [{ id: 'm5', chat_id: 'c1', timestamp: 500 } as Message] },
      timelines: { 'chat:c1': { status: 'ready', hasMore, loadingMore: false } },
    }) as AppState

  it('keeps an old photo that came in from leaving a gap in the chat', () => {
    expect(isBeyond(state(true), event('m1', 100))).toBe(true)
    expect(isBeyond(state(true), event('m5', 500))).toBe(false)
    expect(isBeyond(state(true), event('m9', 900))).toBe(false)
  })

  it('takes older status updates, which show one by one', () => {
    const s = state(true)
    const c1 = { ...s.chats.c1, kind: 'status' } as Chat
    expect(isBeyond({ ...s, chats: { c1 } }, event('m1', 100))).toBe(false)
  })

  it('takes everything when the whole chat is loaded', () => {
    expect(isBeyond(state(false), event('m1', 100))).toBe(false)
  })

  it('takes everything for an account that is loaded whole on its own', () => {
    const merged = state(false)
    const c1 = { ...merged.chats.c1, kind: 'dm', contact_id: 'p1' } as Chat
    const ready = { status: 'ready', loadingMore: false } as const
    const timelines = { 'c:p1': { ...ready, hasMore: true } }
    const part = { ...merged, chats: { c1 }, timelines }
    expect(isBeyond(part, event('m1', 100))).toBe(true)
    const whole = { ...timelines, 'chat:c1': { ...ready, hasMore: false } }
    expect(isBeyond({ ...part, timelines: whole }, event('m1', 100))).toBe(false)
  })

  it('looks at the last message of a chat that is not open', () => {
    const closed = { ...state(true), messages: {}, timelines: {} }
    expect(isBeyond(closed, event('m1', 100))).toBe(true)
    expect(isBeyond(closed, event('m9', 900))).toBe(false)
  })
})

describe('old messages on the screen', () => {
  it('takes a change to one, and keeps it out of the newest messages', async () => {
    const old = message('old', { chat_id: 'c1', timestamp: 10 })
    useStore.setState({
      chats: { c1: fullChat('c1') },
      messages: { c1: [message('now', { chat_id: 'c1', timestamp: 900 })] },
      timelines: {
        'chat:c1': { status: 'ready', hasMore: true, loadingMore: false, from: 900 },
      },
      past: {
        key: 'chat:c1',
        chatIds: ['c1'],
        messages: [old],
        from: 10,
        to: 10,
        hasMore: false,
        loadingOlder: false,
        loadingNewer: false,
      },
    })
    useStore
      .getState()
      .handleEvent({ seq: 1, type: 'message.upserted', data: { ...old, text: 'edited' } })
    await vi.waitFor(() => expect(useStore.getState().past?.messages[0]?.text).toBe('edited'))
    const { messages } = useStore.getState()
    expect(messages.c1?.map((m) => m.id)).not.toContain('old')
  })
})
