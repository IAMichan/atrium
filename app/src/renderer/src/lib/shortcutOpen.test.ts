import { beforeEach, expect, it, vi } from 'vitest'
import type { Shortcut } from '@shared/shortcuts'

// The store reads these while it is created, and these tests run without a browser.
const location = { search: '', hash: '', pathname: '/' }
const replaceState = vi.fn(() => (location.hash = ''))
vi.stubGlobal('location', location)
vi.stubGlobal('history', { state: null, replaceState })
vi.stubGlobal('window', globalThis)
vi.stubGlobal('addEventListener', () => undefined)
vi.stubGlobal('removeEventListener', () => undefined)
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('document', { hasFocus: () => true })
const web = vi.hoisted(() => ({ isWebVersion: true }))
vi.mock('./web', async (original) => ({
  ...(await original<object>()),
  get isWebVersion() {
    return web.isWebVersion
  },
}))
const { useStore } = await import('@/store')
const { followShortcuts } = await import('./shortcutOpen')

const openDialog = vi.fn()
const openMail = vi.fn()
const setView = vi.fn()
const startMail = vi.fn()
const mail = useStore.getState().mail

beforeEach(() => {
  vi.clearAllMocks()
  web.isWebVersion = true
  location.hash = ''
  useStore.setState({
    loaded: true,
    mail: { ...mail, loaded: true },
    openDialog,
    openMail,
    setView,
    startMail,
  })
})

it('opens what the address says, once the chats are there', () => {
  useStore.setState({ loaded: false })
  location.hash = '#start=new-chat'
  followShortcuts()
  expect(location.hash).toBe('')
  expect(openDialog).not.toHaveBeenCalled()
  useStore.setState({ loaded: true })
  expect(openDialog).toHaveBeenCalledExactlyOnceWith({ type: 'new-chat' })
})

it('starts a mail when the mailboxes are there', () => {
  useStore.setState({ mail: { ...mail, loaded: false } })
  location.hash = '#start=new-mail'
  followShortcuts()
  expect(openMail).toHaveBeenCalledOnce()
  expect(startMail).not.toHaveBeenCalled()
  useStore.setState({ mail: { ...mail, loaded: true } })
  expect(startMail).toHaveBeenCalledExactlyOnceWith({})
})

it('leaves other addresses alone, and opens nothing that it does not know', () => {
  location.hash = '#chat=1'
  followShortcuts()
  expect(location.hash).toBe('#chat=1')
  location.hash = '#start=else'
  followShortcuts()
  expect(location.hash).toBe('')
  for (const spy of [openDialog, openMail, setView, startMail]) expect(spy).not.toHaveBeenCalled()
})

it('listens to the app on a computer', () => {
  web.isWebVersion = false
  const stop = vi.fn()
  let choose = (_: Shortcut): void => undefined
  vi.stubGlobal('atrium', {
    onShortcut: (listener: typeof choose) => {
      choose = listener
      return stop
    },
  })
  expect(followShortcuts()).toBe(stop)
  choose('calendar')
  expect(setView).toHaveBeenCalledExactlyOnceWith('calendar')
  choose('mail')
  expect(openMail).toHaveBeenCalledOnce()
})
