import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({ installed: true, phone: true }))
const state = vi.hoisted(() => ({ now: {} as Record<string, unknown> }))
const returnTo = vi.hoisted(() => vi.fn())
const known = vi.hoisted(() => new Map<string, { chats: { locked?: boolean }[] }>())
vi.mock('./installed', () => ({ isInstalled: () => at.installed }))
vi.mock('@/lib/screen', () => ({ isPhone: () => at.phone }))
vi.mock('@/lib/page', () => ({ leads: () => true }))
vi.mock('@/lib/trail', () => ({ placeOf: () => state.now.place, returnTo }))
vi.mock('@/lib/openNotified', () => ({
  whenThere: (there: (s: unknown) => boolean, open: () => void) => {
    if (there(state.now)) open()
    return () => undefined
  },
}))
vi.mock('@/store', () => ({ useStore: { getState: () => state.now } }))
vi.mock('@/store/selectors', () => ({
  isShutKey: () => false,
  conversationByKey: (_: unknown, key: string) => known.get(key) ?? null,
}))
vi.mock('./session', () => ({ LAST_PAGE: 'last', readsOffline: () => false }))
const { followLastPage, openLastPage } = await import('./lastPage')

const stored = new Map<string, string>()
let page: EventTarget & { visibilityState: string }
let stop: () => void

/** Goes to the background with this open, and starts again after a while. */
function away(place: object, minutes = 1): void {
  state.now = { view: 'inbox', activeKey: null, dialog: null, place }
  page.visibilityState = 'hidden'
  page.dispatchEvent(new Event('visibilitychange'))
  vi.advanceTimersByTime(minutes * 60_000)
  openLastPage()
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(at, { installed: true, phone: true })
  returnTo.mockClear()
  stored.clear()
  known.clear()
  known.set('chat:1', { chats: [{}] })
  known.set('chat:2', { chats: [{ locked: true }] })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
    removeItem: (k: string) => stored.delete(k),
  })
  vi.stubGlobal('location', { hash: '' })
  vi.stubGlobal('navigator', { onLine: true })
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  vi.stubGlobal('document', page)
  stop = followLastPage()
})
afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('what was open when the phone stopped Atrium', () => {
  it('is open again, once', () => {
    away({ view: 'inbox', key: 'chat:1' })
    expect(returnTo).toHaveBeenCalledWith({ view: 'inbox', key: 'chat:1' })
    openLastPage()
    expect(returnTo).toHaveBeenCalledOnce()
  })

  it('is the list of mail and not the mail that was open', () => {
    away({ view: 'mail', page: null, mail: 'read' })
    expect(returnTo).toHaveBeenCalledWith({ view: 'mail', page: null })
  })

  it.each<[string, object, number]>([
    ['after a long time', { view: 'inbox', key: 'chat:1' }, 31],
    ['for a locked chat', { view: 'inbox', key: 'chat:2' }, 1],
    ['for a chat that is gone', { view: 'inbox', key: 'chat:3' }, 1],
    ['for the list of chats', { view: 'inbox' }, 1],
  ])('stays closed %s', (_, place, minutes) => {
    away(place, minutes)
    expect(returnTo).not.toHaveBeenCalled()
  })

  it('makes room for the chat of a notification, and for the list without a network', () => {
    vi.stubGlobal('location', { hash: '#chat=c9' })
    away({ view: 'inbox', key: 'chat:1' })
    vi.stubGlobal('location', { hash: '' })
    vi.stubGlobal('navigator', { onLine: false })
    away({ view: 'inbox', key: 'chat:1' })
    expect(returnTo).not.toHaveBeenCalled()
  })

  it('is not kept in a tab of a browser', () => {
    at.installed = false
    away({ view: 'inbox', key: 'chat:1' })
    expect(stored.size).toBe(0)
    expect(returnTo).not.toHaveBeenCalled()
  })

  it('does not jump away from a chat that was opened meanwhile', () => {
    away({ view: 'inbox', key: 'chat:3' })
    stored.set('last', JSON.stringify({ at: Date.now(), place: { view: 'inbox', key: 'chat:1' } }))
    state.now.activeKey = 'chat:9'
    openLastPage()
    expect(returnTo).not.toHaveBeenCalled()
  })
})
