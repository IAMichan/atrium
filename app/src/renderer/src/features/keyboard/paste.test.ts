import { beforeEach, expect, it, vi } from 'vitest'

const clipboard = vi.hoisted(() => ({ read: vi.fn() }))
const showToast = vi.hoisted(() => vi.fn())
vi.mock('@/web/shared', () => ({ readClipboard: clipboard.read }))
vi.mock('@/store', () => ({ useStore: { getState: () => ({ showToast }) } }))

/** As far as a paste needs one. */
class Transfer {
  files: File[] = []
  text = ''
  items = { add: (file: File) => this.files.push(file) }
  setData(_type: string, text: string): void {
    this.text = text
  }
}
class Paste extends Event {
  clipboardData: Transfer
  constructor(type: string, init: EventInit & { clipboardData: Transfer }) {
    super(type, init)
    this.clipboardData = init.clipboardData
  }
}
vi.stubGlobal('window', globalThis)
vi.stubGlobal('DataTransfer', Transfer)
vi.stubGlobal('ClipboardEvent', Paste)
const { pasteInto } = await import('./paste')

type Field = HTMLTextAreaElement & { dataset: { composer?: string } }
const makeField = (): Field =>
  Object.assign(new EventTarget(), {
    isConnected: true,
    dataset: { composer: 'chat' },
  }) as unknown as Field

const insert = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('atrium', undefined)
})

it('puts text in the field', async () => {
  clipboard.read.mockResolvedValue({ files: [], text: 'hello' })
  await pasteInto(makeField(), insert)
  expect(insert.mock.calls).toEqual([['hello']])
})

it('leaves a photo, and text that the page changes, to the page', async () => {
  const photo = new File(['pixels'], 'shared.png', { type: 'image/png' })
  clipboard.read.mockResolvedValue({ files: [photo], text: 'caption' })
  const field = makeField()
  let got: File[] = []
  field.addEventListener('paste', (event) => {
    event.preventDefault()
    got = (event as unknown as Paste).clipboardData.files
  })
  await pasteInto(field, insert)
  expect(got).toEqual([photo])
  expect(insert).not.toHaveBeenCalled()
})

it('does not paste in a chat that opened while the phone asked', async () => {
  const field = makeField()
  clipboard.read.mockImplementation(() => {
    field.dataset.composer = 'other'
    return Promise.resolve({ files: [], text: 'hello' })
  })
  await pasteInto(field, insert)
  expect(insert).not.toHaveBeenCalled()
})

it('says so when there is nothing, or when it may not', async () => {
  clipboard.read.mockResolvedValueOnce({ files: [], text: '' })
  await pasteInto(makeField(), insert)
  expect(showToast).toHaveBeenLastCalledWith('There is nothing to paste')
  clipboard.read.mockRejectedValueOnce(new Error('NotAllowedError'))
  await pasteInto(makeField(), insert)
  expect(showToast).toHaveBeenCalledTimes(2)
  expect(insert).not.toHaveBeenCalled()
})

it('lets the desktop app paste, without reading the clipboard', async () => {
  const paste = vi.fn()
  vi.stubGlobal('atrium', { paste })
  await pasteInto(makeField(), insert)
  expect(paste).toHaveBeenCalledOnce()
  expect(clipboard.read).not.toHaveBeenCalled()
})
