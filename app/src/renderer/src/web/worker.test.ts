import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// sw.js runs in the browser by itself, so it is read here as it is.
const code = readFileSync(new URL('../../web-public/sw.js', import.meta.url), 'utf8')
const showNotification = vi.fn(async () => undefined)
const openWindow = vi.fn(async () => undefined)
const timeout = vi.fn(() => AbortSignal.abort())
const fetchPhoto = vi.fn(async (_url: string, { signal }: { signal: AbortSignal }) => {
  signal.throwIfAborted()
})
const CHROME = 'Mozilla/5.0 Chrome/140.0 Safari/537.36'
const SAFARI = 'Mozilla/5.0 (iPhone) Version/26.0 Safari/605.1.15'

/** A page. `answer` undefined is one that does not know the question, or sleeps. */
const page = (answer?: boolean, focused = true) => ({
  url: 'https://atrium.example/',
  focused,
  visibilityState: 'visible',
  postMessage: (_: unknown, [port]: MessagePort[]) =>
    answer === undefined ? undefined : port?.postMessage(answer),
})

interface Shown {
  tag: string
  data?: { batch?: number; loose?: boolean; ring?: boolean }
  close: () => void
}

async function push(
  clients: unknown[],
  userAgent = CHROME,
  note: object = { title: 'Sanne', body: 'Hi', chat: 'c1' },
  there: Shown[] = [],
): Promise<(type: string, event: object) => void> {
  const on = new Map<string, (event: unknown) => void>()
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => on.set(type, fn),
    navigator: { userAgent },
    clients: { matchAll: async () => clients, openWindow },
    registration: {
      showNotification,
      getNotifications: async (q?: { tag: string }) =>
        q ? there.filter((n) => n.tag === q.tag) : there,
    },
  }
  const caches = { match: async () => undefined }
  runInNewContext(code, {
    self,
    caches,
    URL,
    MessageChannel,
    setTimeout,
    clearTimeout,
    AbortSignal: { timeout },
    fetch: fetchPhoto,
  })
  let done: Promise<void> | undefined
  on.get('push')?.({
    data: { json: () => note },
    waitUntil: (p: Promise<void>) => (done = p),
  })
  await done
  return (type, event) => on.get(type)?.(event)
}

describe('a push message while Atrium is open', () => {
  beforeEach(() => showNotification.mockClear())

  it.each<[string, unknown[], number]>([
    ['nobody has it open', [], 1],
    ['somebody is busy in it', [page(true)], 0],
    ['it has the keys, but the mouse is on another screen', [page(false)], 1],
    ['somebody is busy in one of two tabs', [page(false, false), page(true)], 0],
    ['an older page in front does not answer', [page()], 0],
    ['an older page behind another does not answer', [page(undefined, false)], 1],
  ])('%s', async (_, clients, times) => {
    await push(clients)
    expect(showNotification).toHaveBeenCalledTimes(times)
  })

  it('always shows something in Safari, which takes the permission away otherwise', async () => {
    await push([page(true)], SAFARI)
    expect(showNotification).toHaveBeenCalledOnce()
  })

  it('does not wait for a sleeping page when the phone is locked', async () => {
    const sleeping = { ...page(undefined, false), visibilityState: 'hidden', postMessage: vi.fn() }
    await push([sleeping])
    await push([sleeping, page(false)])
    expect(sleeping.postMessage).not.toHaveBeenCalled()
    expect(showNotification).toHaveBeenCalledTimes(2)
  })

  it('still asks the main page when a separate chat window is visible', async () => {
    const main = { ...page(true, false), visibilityState: 'hidden' }
    const chat = { ...page(), url: 'https://atrium.example/?chat=c1' }
    await push([main, chat])
    expect(showNotification).not.toHaveBeenCalled()
  })
})

describe('the messages of a chat', () => {
  beforeEach(() => showNotification.mockClear())

  it('shows the message without a photo when its download times out', async () => {
    await push([], CHROME, {
      title: 'Sanne',
      body: 'Hi',
      chat: 'c1',
      photo: `file.${'a'.repeat(43)}`,
    })
    expect(timeout).toHaveBeenCalledWith(500)
    expect(fetchPhoto).toHaveBeenCalledOnce()
    expect(showNotification).toHaveBeenCalledWith('Sanne', expect.objectContaining({ body: 'Hi' }))
    expect(showNotification.mock.calls[0]?.at(1)).not.toHaveProperty('image')
  })

  it('have a place each, and one for the chat with an older Atrium', async () => {
    for (const message of ['m1', 'm2', undefined])
      await push([], CHROME, { title: 'Sanne', body: 'Hi', chat: 'c1', message })
    const tags = showNotification.mock.calls.map(
      (call) => (call as unknown as [string, Shown])[1].tag,
    )
    expect(tags).toEqual(['c1#m1', 'c1#m2', 'c1'])
  })

  it('clears only read batches with the next visible push while Safari is closed', async () => {
    const there = [1, 2, 3].map((batch) => ({
      tag: `c${batch}#m`,
      data: { batch },
      close: vi.fn(),
    }))
    await push([], SAFARI, { chat: 'c1', message: 'new', batch: 4, cleared: [1, 3] }, there)
    expect(there.map((one) => one.close.mock.calls.length)).toEqual([1, 0, 1])
    expect(showNotification).toHaveBeenCalledOnce()
    expect(showNotification.mock.calls[0]?.at(1)).toMatchObject({ data: { batch: 4 } })
  })

  it('keeps new messages and a ringing call when an older read arrives late', async () => {
    vi.useFakeTimers()
    try {
      const there = [
        { tag: 'c1#m1', data: { batch: 1 }, close: vi.fn() },
        { tag: 'c1#m2', data: { batch: 2 }, close: vi.fn() },
        { tag: 'c1', data: { loose: true }, close: vi.fn() },
      ]
      const send = await push([], CHROME, { chat: 'c1', read: true, batch: 1 }, there)
      let done: Promise<void> | undefined
      send('push', {
        data: { json: () => ({ chat: 'c1', message: 'late', batch: 1 }) },
        waitUntil: (p: Promise<void>) => (done = p),
      })
      await done
      vi.advanceTimersByTime(1000)
      expect(there.map((one) => one.close.mock.calls.length)).toEqual([1, 0, 0])
      expect(showNotification).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a ringing call on the screen until it is over, and then that it was missed', async () => {
    await push([], CHROME, { title: 'Sanne', chat: 'c1', loose: true, ring: true })
    expect(showNotification.mock.calls[0]?.at(1)).toMatchObject({
      tag: 'c1',
      requireInteraction: true,
      data: { ring: true },
    })
    await push([], CHROME, { title: 'Sanne', chat: 'c1' })
    expect(showNotification.mock.calls[1]?.at(1)).not.toHaveProperty('requireInteraction')

    vi.useFakeTimers()
    try {
      const there = [
        { tag: 'c1', data: { ring: true }, close: vi.fn() },
        { tag: 'c1', data: {}, close: vi.fn() },
        { tag: 'c2', data: { ring: true }, close: vi.fn() },
      ]
      await push([], CHROME, { chat: 'c1', read: true, ring: true, batch: -1 }, there)
      await vi.advanceTimersByTimeAsync(1000)
      expect(there.map((one) => one.close.mock.calls.length)).toEqual([1, 0, 0])
      expect(showNotification).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('all go away once it was read', async () => {
    vi.useFakeTimers()
    const there = ['c1', 'c1#m1', 'c1#m2', 'c10#m1', 'mail:1'].map((tag) => ({
      tag,
      close: vi.fn(),
    }))
    await push([], CHROME, { chat: 'c1', read: true }, there)
    vi.advanceTimersByTime(1000)
    vi.useRealTimers()
    expect(there.map((n) => n.close.mock.calls.length)).toEqual([1, 1, 1, 0, 0])
    expect(showNotification).not.toHaveBeenCalled()
  })
})

it('tells of an event, with a button for the meeting', async () => {
  showNotification.mockClear()
  const join = 'https://meet.example.com/x'
  const note = {
    title: 'Stand-up',
    body: '09:00',
    event: 'event:a b',
    join,
    join_word: 'Deelnemen',
  }
  const send = await push([], CHROME, note)
  const [title, shown] = showNotification.mock.calls[0] as unknown as [string, { data: object }]
  expect(title).toBe('Stand-up')
  expect(shown).toMatchObject({
    tag: 'event:a b',
    actions: [{ action: 'join', title: 'Deelnemen' }],
    data: { event: 'event:a b', join },
  })
  const click = async (action: string): Promise<unknown> => {
    openWindow.mockClear()
    let done: Promise<unknown> | undefined
    const waitUntil = (p: Promise<unknown>) => (done = p)
    send('notificationclick', {
      action,
      notification: { close: () => undefined, data: shown.data },
      waitUntil,
    })
    await done
    return openWindow.mock.calls[0]
  }
  expect(await click('')).toEqual(['/#open=event%3Aa%20b'])
  expect(await click('join')).toEqual([join])
})

it('takes only https for a meeting', async () => {
  showNotification.mockClear()
  await push([], CHROME, { title: 'Stand-up', event: 'event:a', join: 'javascript:alert(1)' })
  expect(showNotification.mock.calls[0]?.at(1)).not.toHaveProperty('actions')
})

describe('the number on the icon', () => {
  /** The pushes that come in one after the other, and the number after each. */
  async function numbers(notes: object[], clients: unknown[] = []): Promise<number[]> {
    const seen: number[] = []
    let kept = JSON.stringify({ by: { c1: 2, c2: 1 }, quiet: ['muted'] })
    const on = new Map<string, (event: unknown) => void>()
    runInNewContext(code, {
      self: {
        addEventListener: (type: string, fn: (event: unknown) => void) => on.set(type, fn),
        navigator: { userAgent: SAFARI, setAppBadge: async (n: number) => void seen.push(n) },
        clients: { matchAll: async () => clients },
        registration: { showNotification, getNotifications: async () => [] },
      },
      caches: {
        match: async (key: string) => (key === '/unread' ? new Response(kept) : undefined),
        open: async () => ({
          put: async (_: string, response: Response) => void (kept = await response.text()),
        }),
      },
      URL,
      Response,
      MessageChannel,
      setTimeout,
      clearTimeout,
    })
    for (const note of notes) {
      let done: Promise<void> | undefined
      const waitUntil = (p: Promise<void>): void => void (done = p)
      on.get('push')?.({ data: { json: () => note }, waitUntil })
      await done
    }
    return seen
  }

  it('goes up with a new message, and down once its chat was read elsewhere', async () => {
    expect(
      await numbers([
        { chat: 'c1', message: 'm1', batch: 1 },
        { chat: 'c3', message: 'm2', batch: 2 },
        { chat: 'c2', message: 'm3', batch: 3, cleared: [1] },
        { chat: 'c3', read: true, batch: 2 },
      ]),
    ).toEqual([4, 5, 3, 2])
  })

  it('does not count what the page does not count either', async () => {
    const notes = [
      { chat: 'muted', message: 'm1' },
      { chat: 'c1', loose: true, ring: true },
      { mail: 'mail:1' },
    ]
    expect(await numbers(notes)).toEqual([3, 3, 3])
  })

  it('is left to a page that is awake', async () => {
    expect(await numbers([{ chat: 'c1', message: 'm1' }], [page(true)])).toEqual([])
  })
})

it('leaves what was pressed for a page that does not get the message', async () => {
  const put = vi.fn(async (_path: string, _response: Response) => undefined)
  const on = new Map<string, (event: unknown) => void>()
  const postMessage = vi.fn()
  const client = { ...page(), postMessage, focus: async () => undefined }
  runInNewContext(code, {
    self: {
      addEventListener: (type: string, fn: (event: unknown) => void) => on.set(type, fn),
      clients: { matchAll: async () => [client], openWindow },
    },
    caches: { open: async () => ({ put }) },
    URL,
    Response,
  })
  let done: Promise<unknown> | undefined
  on.get('notificationclick')?.({
    notification: { close: () => undefined, data: { chat: 'c1', mail: '' } },
    waitUntil: (p: Promise<unknown>) => (done = p),
  })
  await done
  const [path, response] = put.mock.calls[0] ?? []
  const left = (await response?.json()) as { at: number }
  expect(path).toBe('/pressed')
  expect(left).toMatchObject({ chat: 'c1' })
  expect(postMessage).toHaveBeenCalledWith({ type: 'open-chat', chat: 'c1', at: left.at })
})

describe('the files that it keeps', () => {
  const html = (list: string): string => `<meta name="atrium-files" content="/assets/${list}.json">`
  const lists: Record<string, object> = {
    '/assets/files-1.json': { all: ['a.js', 'words.js'] }, // a page from before the words were apart
    '/assets/files-2.json': { all: ['a.js'], nl: ['nl.js'], keyboard: ['words.js'] },
  }

  async function refresh(message: object, kept: Record<string, string>): Promise<string[]> {
    const files = new Map(Object.entries(kept))
    const path = (key: string | { url: string }): string =>
      typeof key === 'string' ? key : new URL(key.url).pathname
    const cache = {
      match: async (key: string) => (files.has(key) ? new Response(files.get(key)) : undefined),
      keys: async () => [...files.keys()].map((key) => ({ url: `https://atrium.example${key}` })),
      put: async (key: string, response: Response) => files.set(key, await response.text()),
      delete: async (key: string | { url: string }) => files.delete(path(key)),
    }
    const on = new Map<string, (event: unknown) => void>()
    runInNewContext(code, {
      self: { addEventListener: (type: string, fn: (e: unknown) => void) => on.set(type, fn) },
      caches: { open: async () => cache },
      URL,
      fetch: async (file: string) =>
        new Response(file === '/' ? html('files-2') : JSON.stringify(lists[file] ?? file)),
    })
    let done: Promise<void> | undefined
    const waitUntil = (p: Promise<void>): void => void (done = p)
    on.get('message')?.({ data: { type: 'refresh', ...message }, waitUntil })
    await done
    return [...files.keys()].sort()
  }
  const newest = ['/', '/a.js', '/assets/files-2.json', '/nl.js']

  it('leaves out the words of the keyboard of Atrium', async () => {
    expect(await refresh({ language: 'nl', keyboard: false }, {})).toEqual(newest)
    expect(await refresh({ language: 'nl' }, {})).toEqual(newest)
  })

  it('has them for who types with it', async () => {
    const files = await refresh({ language: 'nl', keyboard: true }, {})
    expect(files).toEqual([...newest, '/words.js'])
  })

  it('lets go of them once the page that is open is a new one too', async () => {
    const before = { '/': html('files-1'), '/a.js': '', '/words.js': '' }
    expect(await refresh({ language: 'nl' }, before)).toContain('/words.js')
    const now = { '/': html('files-2'), '/a.js': '', '/words.js': '' }
    expect(await refresh({ language: 'nl' }, now)).toEqual(newest)
  })
})
