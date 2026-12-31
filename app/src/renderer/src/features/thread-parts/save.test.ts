import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaItem } from '@/store/types'

const at = vi.hoisted(() => ({
  toast: null as { text: string } | null,
  showToast: vi.fn(),
  dismissToast: vi.fn(),
  saveFiles: vi.fn(() => Promise.resolve(true)),
  phoneApp: false,
}))
vi.mock('@/store', () => ({ useStore: { getState: () => at } }))
vi.mock('@/api/session', () => ({
  // As through the sync server, where the address of a computer comes first.
  getClient: () => ({ mediaUrl: (url: string) => `/~computer${url}` }),
}))
vi.mock('@/web/phone', async (original) => ({
  ...(await original<object>()),
  isPhoneApp: () => at.phoneApp,
}))
vi.mock('@/lib/saveBlob', () => ({
  savesTogether: () => true,
  saveFiles: at.saveFiles,
  fileOf: (blob: Blob, name: string) => new File([blob], name),
}))

import { namedFiles } from '../FilesPanel'
import { saveAttachments } from './save'

const get = vi.fn((_url: string) => Promise.resolve(new Response('x')))

beforeEach(() => {
  at.toast = null
  at.phoneApp = false
  at.showToast.mockImplementation((text: string) => void (at.toast = { text }))
  vi.stubGlobal('window', {})
  vi.stubGlobal('fetch', get)
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('saveAttachments', () => {
  it('gets the files of "Save all" from the address of the computer', async () => {
    const list = [
      { attachment: { id: 'a', url: '/v1/media/a', mime: 'image/jpeg' }, message: { id: 'm' } },
    ] as unknown as MediaItem[]
    expect(await saveAttachments(namedFiles(list))).toBe(true)
    expect(get.mock.calls).toEqual([['/~computer/v1/media/a']])
  })

  it('says that it is busy when it takes long, until the files are there', async () => {
    vi.useFakeTimers()
    let come: (r: Response) => void = () => undefined
    get.mockImplementationOnce(() => new Promise((done) => (come = done)))
    const saved = saveAttachments([{ url: '/v1/media/a', name: 'a.mp4' }])
    await vi.advanceTimersByTimeAsync(1000)
    expect(at.showToast).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(at.showToast).toHaveBeenCalledWith('Getting the files…', { stays: true })
    come(new Response('x'))
    expect(await saved).toBe(true)
    expect(at.dismissToast).toHaveBeenCalledOnce()
  })

  it.each([
    ['in the app it stays until the share menu opens', true, 1],
    ['in a browser it is not there behind the share menu', false, 0],
  ])('%s', async (_name, phoneApp, times) => {
    vi.useFakeTimers()
    at.phoneApp = phoneApp
    let done: (ok: boolean) => void = () => undefined
    at.saveFiles.mockImplementationOnce(() => new Promise((ok) => (done = ok)))
    const saved = saveAttachments([{ url: '/v1/media/a', name: 'a.jpg' }])
    await vi.advanceTimersByTimeAsync(2000)
    expect(at.showToast).toHaveBeenCalledTimes(times)
    expect(at.dismissToast).not.toHaveBeenCalled()
    done(true)
    expect(await saved).toBe(true)
    expect(at.dismissToast).toHaveBeenCalledTimes(times)
  })

  it('says nothing when it is quick', async () => {
    await saveAttachments([{ url: '/v1/media/a', name: 'a.jpg' }])
    expect(at.showToast).not.toHaveBeenCalled()
    expect(at.dismissToast).not.toHaveBeenCalled()
  })
})
