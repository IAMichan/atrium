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
const page = new EventTarget()
const clipboard = new FakeClipboard()
vi.stubGlobal('window', new EventTarget())
vi.stubGlobal('document', page)
vi.stubGlobal('Clipboard', FakeClipboard)
vi.stubGlobal('navigator', { clipboard })
const { followCopies, forgetCopied, hasCopied, watchCopied } = await import('./copied')
const atStart = hasCopied()
followCopies()

beforeEach(() => forgetCopied())

it('expects that something was copied before Atrium opened', () => {
  expect(atStart).toBe(true)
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

it.each(['copy', 'cut', 'blur'])('knows that there can be something after a %s', (type) => {
  expect(hasCopied()).toBe(false)
  window.dispatchEvent(new Event(type))
  expect(hasCopied()).toBe(true)
})

it('expects something again after the person was in another app', () => {
  page.dispatchEvent(new Event('visibilitychange'))
  expect(hasCopied()).toBe(true)
})

it('is over once what another app copied is pasted', () => {
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('paste'))
  expect(hasCopied()).toBe(false)
})

it('keeps what Atrium copied for another chat, until the person was somewhere else', async () => {
  await clipboard.writeText('hello')
  window.dispatchEvent(new Event('paste'))
  expect(hasCopied()).toBe(true)
  window.dispatchEvent(new Event('blur'))
  window.dispatchEvent(new Event('paste'))
  expect(hasCopied()).toBe(false)
})
