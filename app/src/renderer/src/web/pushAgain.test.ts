import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const core = vi.hoisted(() => ({
  pushKey: vi.fn(() => Promise.resolve('AQID')),
  pushDevice: vi.fn(),
  setPushDevice: vi.fn((_: Record<string, unknown>) => Promise.resolve()),
  removePushDevice: vi.fn(() => Promise.resolve()),
}))
vi.mock('@/api/session', () => ({ getClient: () => core }))
vi.mock('@/store', () => ({
  useStore: { getState: () => ({ prefs: {} }), subscribe: () => () => undefined },
}))
vi.mock('@/lib/openEventLink', () => ({}))
vi.mock('@/lib/openNotified', () => ({}))
vi.mock('@/lib/noticeIcon', () => ({ keepLogos: () => Promise.resolve() }))
vi.mock('@/lib/front', () => ({}))
vi.mock('./session', () => ({
  loadSession: () => ({ deviceId: 'phone' }),
  staysSignedIn: () => true,
}))
const { followNotifications, pushOff, pushOn } = await import('./push')

const OWN = [1, 2, 3]
let made = 0
/** A browser never gives the same address twice. */
const address = (key: number[]) => {
  const endpoint = `https://web.push.apple.com/${(made += 1)}`
  return {
    endpoint,
    options: { applicationServerKey: new Uint8Array(key).buffer },
    toJSON: () => ({ endpoint }),
    unsubscribe: vi.fn(() => {
      sub = null
      return Promise.resolve(true)
    }),
  }
}
let sub: ReturnType<typeof address> | null
let permission: string
const subscribe = vi.fn(() => Promise.resolve((sub = address(OWN))))
const requestPermission = vi.fn(() => Promise.resolve(permission))
const on = { on: true, preview: false, mail: true, reads: true, has_mail: true, has_events: false }
const off = { on: false, preview: false, has_mail: true }

/** Opens Atrium in this browser, and waits until it looked. */
async function open(): Promise<void> {
  followNotifications()()
  await new Promise((done) => setTimeout(done, 10))
}

beforeEach(async () => {
  permission = 'granted'
  sub = null
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  })
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  const notification = {
    get permission() {
      return permission
    },
    requestPermission,
  }
  const registration = {
    pushManager: { getSubscription: () => Promise.resolve(sub), subscribe },
  }
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('window', { PushManager: {}, Notification: notification })
  vi.stubGlobal('location', { hash: '' })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      ready: Promise.resolve(registration),
      getRegistration: () => Promise.resolve(registration),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
  })
  await pushOn({ preview: false, mail: true })
  core.pushDevice.mockResolvedValue(on)
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())

it('makes a new address when the browser lost the old one, without asking again', async () => {
  sub = null
  await open()
  expect(subscribe).toHaveBeenCalledOnce()
  expect(requestPermission).not.toHaveBeenCalled()
  expect(core.setPushDevice.mock.calls[0]?.[0]).toMatchObject({
    session: 'phone',
    preview: false,
    mail: true,
  })
})

it('goes along to another Atrium', async () => {
  const old = (sub = address([9, 9, 9]))
  core.pushDevice.mockResolvedValue(off)
  await open()
  expect(old.unsubscribe).toHaveBeenCalledOnce()
  expect(core.setPushDevice).toHaveBeenCalledOnce()
})

it('tries again when the connection broke before this Atrium knew the address', async () => {
  sub = address([9, 9, 9])
  core.pushDevice.mockResolvedValue(off)
  core.setPushDevice.mockRejectedValueOnce(new Error('offline'))
  await open()
  await open()
  expect(core.setPushDevice).toHaveBeenCalledTimes(2)
})

it('stays off when this Atrium turned it off for every browser', async () => {
  core.pushDevice.mockResolvedValue(off)
  await open()
  sub = null
  await open()
  expect(core.setPushDevice).not.toHaveBeenCalled()
})

it('stays off when the person turned it off', async () => {
  await pushOff()
  await open()
  expect(core.setPushDevice).not.toHaveBeenCalled()
})

it('waits when the browser no longer allows it', async () => {
  sub = null
  permission = 'default'
  await open()
  expect(subscribe).not.toHaveBeenCalled()
  expect(requestPermission).not.toHaveBeenCalled()
})

it('remembers what was on from before this was kept', async () => {
  localStorage.removeItem('atrium.web.push')
  await open()
  expect(core.setPushDevice).toHaveBeenCalledTimes(0)
  sub = null
  await open()
  expect(core.setPushDevice.mock.calls[0]?.[0]).toMatchObject({ preview: false, mail: true })
})

it('keeps the wish for mail while an Atrium has none', async () => {
  core.pushDevice.mockResolvedValue({ ...on, mail: false, has_mail: false })
  await open()
  sub = null
  await open()
  expect(core.setPushDevice.mock.calls[0]?.[0]).toMatchObject({ mail: true })
})
