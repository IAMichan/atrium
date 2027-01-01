import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '@/api/types'
import { defaultPrefs } from '@/lib/prefs'
import { chat, contact, message as sample } from '@/testing/fixtures'
import type { AppState, KeptMessages, TimelineMeta } from '@/store/types'
import type { WebSession } from './session'

/** The databases of this browser, by name. */
const dbs = vi.hoisted(() => new Map<string, Map<string, unknown>>())
const state = vi.hoisted(() => ({ now: {} as Record<string, unknown> }))
const on = vi.hoisted(() => ({ list: true, offline: true }))
vi.mock('@/lib/localDb', () => ({
  localDb: (name: string) => {
    const rows = new Map<string, unknown>()
    dbs.set(name, rows)
    const store = {
      get: (k: string) => rows.get(k),
      getAll: () => [...rows.values()],
      put: (v: unknown, k: string) => void rows.set(k, v),
      delete: (k: string) => void rows.delete(k),
      clear: () => rows.clear(),
    }
    return async (_: string, act: (s: typeof store) => unknown) => act(store)
  },
}))
vi.mock('@/store', () => ({ useStore: { getState: () => state.now } }))
vi.mock('./session', () => ({
  COPY_DAYS: 7 * 24 * 60 * 60_000,
  chosenComputer: () => 'h1',
  keepsCopy: () => on.list,
  readsOffline: () => on.offline,
}))
const { facesOf, keepFaces } = await import('./faces')
const { messagesOf, showOffline } = await import('./offline')
const { clearKept, messagesDb, sealKept } = await import('./kept')

const session = { dataKey: new Uint8Array(32).fill(7) } as WebSession
const faces = dbs.get('atrium-faces')!
const messages = dbs.get('atrium-messages')!
const settled = (): Promise<unknown> => new Promise((r) => setTimeout(r, 5))

beforeEach(async () => {
  await clearKept()
  Object.assign(on, { list: true, offline: true })
})

describe('the profile photos', () => {
  const chats = {
    a: chat('a', { avatar_url: '/v1/media/a', contact_id: 'p' }),
    b: chat('b', { avatar_url: '/v1/media/b', locked: true, contact_id: 'q' }),
  }
  const contacts = {
    p: { ...contact('p'), avatar_url: '/v1/media/p' },
    q: { ...contact('q'), avatar_url: '/v1/media/q' },
  }
  const photo = { type: 'image/jpeg', data: new TextEncoder().encode('a face') }
  beforeEach(() => (state.now = { chats, contacts, accounts: {} }))

  it('are those of the list, and not of a locked chat', () => {
    expect([...facesOf({ chats, contacts, accounts: {} })].sort()).toEqual([
      '/v1/media/a',
      '/v1/media/p',
    ])
    const keeper = keepFaces(session, 'h1')
    expect(keeper.wants('/v1/media/a?w=96')).toBe(true)
    expect(keeper.wants('/v1/media/photo-in-a-chat?w=96')).toBe(false)
    on.list = false
    expect(keeper.wants('/v1/media/a?w=96')).toBe(false)
  })

  it('are there the next time, sealed, for this computer only', async () => {
    keepFaces(session, 'h1').put('/v1/media/a?w=96', photo)
    await settled()
    const [row] = faces.values() as Iterable<{ sealed: Uint8Array }>
    expect(new TextDecoder().decode(row!.sealed)).not.toContain('a face')
    expect(await keepFaces(session, 'h1').get('/v1/media/a?w=96')).toEqual(photo)
    expect(await keepFaces(session, 'h2').get('/v1/media/a?w=96')).toBeNull()
    await settled()
    expect(faces.size).toBe(0)
  })

  it('go after a week without use, and something large is not one', async () => {
    const keeper = keepFaces(session, 'h1')
    keeper.put('/v1/media/a', photo)
    keeper.put('/v1/media/p', { ...photo, data: new Uint8Array(200_000) })
    keeper.put('/v1/media/p', { type: 'text/html', data: photo.data })
    await settled()
    expect([...faces.keys()]).toEqual(['/v1/media/a'])
    const [row] = faces.values() as Iterable<{ at: number }>
    row!.at -= 8 * 24 * 60 * 60_000
    expect(await keepFaces(session, 'h1').get('/v1/media/a')).toBeNull()
  })
})

describe('the messages to read without a connection', () => {
  const message = (id: string, chat_id: string, timestamp: number, more: Partial<Message> = {}) =>
    sample(id, { chat_id, timestamp, ...more })
  const ready = (more: Partial<TimelineMeta> = {}): TimelineMeta => ({
    status: 'ready',
    hasMore: true,
    loadingMore: false,
    ...more,
  })
  const stateOf = (
    chats: ReturnType<typeof chat>[],
    of: Record<string, Message[]>,
    line = ready(),
  ): AppState =>
    ({
      chats: Object.fromEntries(chats.map((c) => [c.id, c])),
      contacts: {},
      prefs: defaultPrefs,
      lockedOpen: true,
      messages: of,
      timelines: Object.fromEntries(chats.map((c) => [`chat:${c.id}`, line])),
    }) as unknown as AppState
  const ids = (kept: KeptMessages[]): string[] => kept.flatMap((k) => k.messages.map((m) => m.id))

  it('leave out what goes away, is locked or is only for who asks', () => {
    const s = stateOf([chat('a'), chat('b', { locked: true }), chat('c', { disappearing: 60 })], {
      a: [
        message('m1', 'a', 1),
        message('once', 'a', 2, { kind: 'view_once' }),
        message('secret', 'a', 3, { kind: 'secret' }),
        message('gone', 'a', 4, { deleted: true }),
        message('pending:1', 'a', 5),
        message('m2', 'a', 6),
      ],
      b: [message('locked', 'b', 1)],
      c: [message('brief', 'c', 1)],
    })
    expect(ids(messagesOf(s, 1000))).toEqual(['m1', 'm2'])
  })

  it('have no hole in them, and stay for a chat that was not loaded again', () => {
    const of = { a: [message('m1', 'a', 1), message('m9', 'a', 9)] }
    expect(ids(messagesOf(stateOf([chat('a')], of, ready({ missed: 1 })), 1000))).toEqual(['m1'])
    const before = [{ key: 'chat:a', messages: [message('old', 'a', 1)] }]
    const s = { ...stateOf([chat('a')], {}), timelines: {} }
    expect(ids(messagesOf(s, 1000, before))).toEqual(['old'])
  })

  it('come back with the same key, and only when somebody wants them', async () => {
    const showKept = vi.fn()
    state.now = { showKept }
    const chats = [{ key: 'chat:a', messages: [message('m1', 'a', 1)] }]
    const plain = new TextEncoder().encode(JSON.stringify({ format: 1, at: Date.now(), chats }))
    const sealed = sealKept(session, 'h1', 'messages', plain)
    await messagesDb('readwrite', (s) => s.put(sealed, 'messages'))
    on.offline = false
    await showOffline(session, 'h1')
    expect(showKept).not.toHaveBeenCalled()
    on.offline = true
    await showOffline(session, 'h1')
    expect(showKept).toHaveBeenCalledWith(chats)
    showKept.mockClear()
    await showOffline(session, 'h2')
    expect(showKept).not.toHaveBeenCalled()
    expect(messages.size).toBe(0)
  })
})
