import { beforeEach, expect, it, vi } from 'vitest'

const written = vi.fn((_what: unknown) => Promise.resolve())
class FakeClipboard {
  read = (): Promise<never[]> => Promise.resolve([])
  write(what: unknown): Promise<void> {
    return written(what)
  }
  writeText(what: unknown): Promise<void> {
    return written(what)
  }
}
const page = Object.assign(new EventTarget(), {
  hidden: false,
  getSelection: () => ({ isCollapsed: false }),
})
const clipboard = new FakeClipboard()
vi.stubGlobal('window', new EventTarget())
vi.stubGlobal('document', page)
vi.stubGlobal('Clipboard', FakeClipboard)
vi.stubGlobal('navigator', { clipboard })
const { followCopies, forgetCopied, hasCopied, watchCopied } = await import('./copied')
followCopies()

/** A copy that the person makes, with what is selected in a field or on the page. */
function copy(type: 'copy' | 'cut', inField: boolean): void {
  const event = new Event(type)
  Object.defineProperty(event, 'target', { value: { closest: () => (inField ? {} : null) } })
  window.dispatchEvent(event)
}

beforeEach(() => {
  page.hidden = false
  forgetCopied()
})

it('knows of a copy that a button in Atrium made', async () => {
  const follow = vi.fn()
  const stop = watchCopied(follow)
  expect(hasCopied()).toBe(false)
  await clipboard.writeText('hello')
  expect(written).toHaveBeenLastCalledWith('hello')
  expect(hasCopied()).toBe(true)
  expect(follow).toHaveBeenCalledOnce()
  stop()
})

it('does not count a copy that failed', async () => {
  written.mockRejectedValueOnce(new Error('NotAllowedError'))
  await expect(clipboard.write([])).rejects.toThrow()
  expect(hasCopied()).toBe(false)
})

it('forgets it once another app can have copied something', async () => {
  await clipboard.writeText('hello')
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  expect(hasCopied()).toBe(false)
})

it('counts selected text of the page, not of a field', () => {
  copy('copy', false)
  expect(hasCopied()).toBe(true)
  copy('cut', true)
  expect(hasCopied()).toBe(false)
})
