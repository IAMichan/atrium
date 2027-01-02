import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const at = vi.hoisted(() => ({
  apple: true,
  app: false,
  showToast: vi.fn(),
  downloadBlob: vi.fn(),
}))
vi.mock('./web', () => ({ isWebVersion: true }))
vi.mock('./screen', () => ({ isTouch: () => true }))
vi.mock('./files', () => ({ downloadBlob: at.downloadBlob }))
vi.mock('@/web/installed', () => ({ isAppleTouch: () => at.apple }))
vi.mock('@/web/phone', () => ({ isPhoneApp: () => at.app }))
vi.mock('@/store', () => ({ useStore: { getState: () => ({ showToast: at.showToast }) } }))

import { canShareFiles, fileOf, saveBlob, saveFiles, savesTogether, shareFiles } from './saveBlob'

const photo = new Blob(['x'], { type: 'image/jpeg' })
const refuse = (name: string) => () => Promise.reject(new DOMException('no', name))
const share = vi.fn<(what: { files: File[] }) => Promise<void>>()
const canShare = vi.fn(() => true)

beforeEach(() => {
  at.apple = true
  at.app = false
  share.mockResolvedValue(undefined)
  canShare.mockReturnValue(true)
  vi.stubGlobal('navigator', { share, canShare })
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('fileOf', () => {
  it('gives a photo without an ending one, and leaves the rest', () => {
    expect(fileOf(photo, 'Sanne').name).toBe('Sanne.jpg')
    expect(fileOf(photo, 'a.jpeg').name).toBe('a.jpeg')
    expect(fileOf(new Blob(['x']), 'notes').name).toBe('notes')
  })
})

describe('saving on an iPhone', () => {
  it('opens the share menu with only the file', async () => {
    expect(await saveBlob(photo, 'Sanne')).toBe(true)
    const what = share.mock.calls[0]![0]
    expect(Object.keys(what)).toEqual(['files'])
    expect(what.files[0]).toMatchObject({ name: 'Sanne.jpg', type: 'image/jpeg' })
    expect(at.downloadBlob).not.toHaveBeenCalled()
  })
  it('does not save after all when somebody closes the menu', async () => {
    share.mockImplementation(refuse('AbortError'))
    expect(await saveBlob(photo, 'a.jpg')).toBe(false)
    expect(at.downloadBlob).not.toHaveBeenCalled()
    expect(at.showToast).not.toHaveBeenCalled()
  })
  it('asks for a new tap when the first one is too long ago', async () => {
    share.mockImplementationOnce(refuse('NotAllowedError'))
    expect(await saveBlob(photo, 'a.jpg')).toBe(false)
    at.showToast.mock.calls[0]![1].action.run()
    expect(share).toHaveBeenCalledTimes(2)
  })
  it('downloads what the menu does not take', async () => {
    canShare.mockReturnValue(false)
    expect(await saveBlob(photo, 'a.jpg')).toBe(true)
    expect(at.downloadBlob).toHaveBeenCalledOnce()
  })
})

describe('on another phone', () => {
  beforeEach(() => void (at.apple = false))
  it('downloads, and shares apart from that', async () => {
    expect(canShareFiles()).toBe(true)
    expect(savesTogether()).toBe(false)
    await saveBlob(photo, 'a.jpg')
    expect(at.downloadBlob).toHaveBeenCalledOnce()
    expect(share).not.toHaveBeenCalled()
    await shareFiles([fileOf(photo, 'a.jpg')])
    expect(share).toHaveBeenCalledOnce()
  })
  it('says so when a file cannot be shared', async () => {
    canShare.mockReturnValue(false)
    await shareFiles([fileOf(photo, 'a.jpg')])
    expect(at.showToast).toHaveBeenCalledOnce()
  })
})

describe('in the app for iPhone and iPad', () => {
  it('downloads, because the app opens the share menu itself', async () => {
    at.app = true
    expect(canShareFiles()).toBe(false)
    expect(savesTogether()).toBe(true)
    expect(await saveBlob(photo, 'a.jpg')).toBe(true)
    expect(at.downloadBlob).toHaveBeenCalledOnce()
    expect(share).not.toHaveBeenCalled()
  })
  it('starts the downloads one after the other, or the app only gets the last', async () => {
    vi.useFakeTimers()
    try {
      at.app = true
      const saved = saveFiles(['a.jpg', 'b.jpg', 'c.jpg'].map((name) => fileOf(photo, name)))
      expect(at.downloadBlob).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(200)
      expect(at.downloadBlob).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(200)
      expect(await saved).toBe(true)
      expect(at.downloadBlob.mock.calls.map((call) => call[1])).toEqual(['a.jpg', 'b.jpg', 'c.jpg'])
    } finally {
      vi.useRealTimers()
    }
  })
})
