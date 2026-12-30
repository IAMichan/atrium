import { beforeEach, expect, it, vi } from 'vitest'

function storage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
  }
}
const local = storage()

// The store reads these while it is created, and this test runs without a browser.
vi.stubGlobal('window', globalThis)
vi.stubGlobal('localStorage', local)
vi.stubGlobal('sessionStorage', storage())
const reload = vi.fn()
vi.stubGlobal('location', { search: '', reload })
vi.mock('./push', () => ({ pushOff: () => Promise.resolve() }))
vi.mock('./shared', () => ({ forgetShared: () => Promise.resolve() }))
const { flushDrafts, saveDrafts } = await import('@/lib/prefs')
const { flushMailDrafts, saveMailDrafts } = await import('@/lib/mailDrafts')
const { sessionEnded } = await import('./runtime')

beforeEach(() => local.clear())

it('leaves no draft behind that was being written when the account signed this browser out', () => {
  // What App.tsx and MailBridge.tsx do on beforeunload.
  reload.mockImplementation(() => {
    flushDrafts()
    flushMailDrafts()
  })
  saveDrafts({ 'c:1': { text: 'Only for you', at: 1 } })
  saveMailDrafts([])
  sessionEnded()
  expect(reload).toHaveBeenCalled()
  expect([...local.map]).toEqual([])
})

it('takes the names and the address for notifications off an iPhone before the page goes', () => {
  const asked: unknown[] = []
  const postMessage = (message: { ask: string }) => {
    asked.push(message.ask)
    return Promise.resolve(null)
  }
  vi.stubGlobal('atriumPhone', { permission: 'granted' })
  vi.stubGlobal('webkit', { messageHandlers: { atrium: { postMessage } } })
  reload.mockImplementation(() => asked.push('reload'))
  sessionEnded()
  expect(asked).toEqual(['push-drop', 'recents', 'reload'])
})
