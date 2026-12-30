import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const setPushDevice = vi.hoisted(() => vi.fn(() => Promise.resolve()))
const at = vi.hoisted(() => ({ iphone: true }))
vi.mock('@/api/session', () => ({
  getClient: () => ({ pushKey: () => Promise.resolve('AQID'), setPushDevice }),
}))
vi.mock('@/store', () => ({ useStore: { getState: () => ({ prefs: {} }) } }))
vi.mock('@/lib/openEventLink', () => ({}))
vi.mock('@/lib/openNotified', () => ({}))
vi.mock('@/lib/noticeIcon', () => ({}))
vi.mock('./installed', () => ({ isAppleTouch: () => at.iphone, isInstalled: () => at.iphone }))
vi.mock('./session', () => ({
  loadSession: () => ({ deviceId: 'phone', token: 'secret' }),
  staysSignedIn: () => true,
}))
const { pushOn, pushSupport } = await import('./push')

const want = { preview: true, mail: null }
const sub = { toJSON: () => ({ endpoint: 'https://web.push.apple.com/a' }) }
let notification: { permission: string; requestPermission: () => Promise<string> }
let subscribe: () => Promise<unknown>

beforeEach(() => {
  at.iphone = true
  setPushDevice.mockClear()
  notification = {
    permission: 'default',
    requestPermission: vi.fn(() => Promise.resolve('denied')),
  }
  subscribe = () => Promise.resolve(sub)
  const pushManager = {
    getSubscription: () => Promise.resolve(null),
    subscribe: () => subscribe(),
  }
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('window', { PushManager: {}, Notification: notification })
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve({ pushManager }) } })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('does not ask again what the person already allowed', async () => {
  notification.permission = 'granted'
  await pushOn(want)
  expect(notification.requestPermission).not.toHaveBeenCalled()
  expect(setPushDevice).toHaveBeenCalledOnce()
})

it('goes on when Safari says no to the question but wrote down yes', async () => {
  notification.requestPermission = () => {
    notification.permission = 'granted'
    return Promise.resolve('denied')
  }
  await pushOn(want)
  expect(setPushDevice).toHaveBeenCalledOnce()
})

it('stops when the person says no', async () => {
  await expect(pushOn(want)).rejects.toThrow('does not allow notifications')
  expect(setPushDevice).not.toHaveBeenCalled()
})

it('waits for a slow phone', async () => {
  vi.useFakeTimers()
  notification.permission = 'granted'
  subscribe = () => new Promise((resolve) => setTimeout(() => resolve(sub), 60_000))
  const done = pushOn(want)
  await vi.advanceTimersByTimeAsync(60_000)
  await done
  expect(setPushDevice).toHaveBeenCalledOnce()
})

it('gives up on a browser that never makes an address', async () => {
  vi.useFakeTimers()
  notification.permission = 'granted'
  subscribe = () => new Promise(() => undefined)
  const failed = expect(pushOn(want)).rejects.toThrow('does not answer')
  await vi.advanceTimersByTimeAsync(90_000)
  await failed
  expect(setPushDevice).not.toHaveBeenCalled()
})

it('tells where to allow it, which is another place on an iPhone', () => {
  notification.permission = 'denied'
  expect(pushSupport()).toBe('blocked-ios')
  at.iphone = false
  expect(pushSupport()).toBe('blocked')
})

it('makes the address in the app, which asks the person itself', async () => {
  const phone = { permission: 'default' }
  const answers: Record<string, unknown> = {
    'push-make': { token: 'abcd', test: false, p256dh: 'P', auth: 'A' },
  }
  const postMessage = vi.fn(({ ask }: { ask: string }) => Promise.resolve(answers[ask] ?? null))
  vi.stubGlobal('window', {
    atriumPhone: phone,
    webkit: { messageHandlers: { atrium: { postMessage } } },
  })
  const answer = { ok: true, json: () => Promise.resolve({ id: '0123' }) }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer))
  vi.stubGlobal('navigator', {})
  expect(pushSupport()).toBe('ok')
  await pushOn(want)
  expect(notification.requestPermission).not.toHaveBeenCalled()
  expect(setPushDevice).toHaveBeenCalledWith(
    expect.objectContaining({ endpoint: 'apple:0123', keys: { p256dh: 'P', auth: 'A' } }),
  )
  phone.permission = 'denied'
  expect(pushSupport()).toBe('blocked-ios')
  await expect(pushOn(want)).rejects.toThrow('does not allow notifications')
})
