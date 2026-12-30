import type { ClipboardItem } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSecretCopy, SECRET_COPY_MS } from './secretCopy'

let held = ''
let hinted: string[] = []
const clipboard = {
  readText: () => Promise.resolve(held),
  writeText: (text: string) => Promise.resolve(void (held = text)),
  write: ([item]: ClipboardItem[]) => {
    const data = item as unknown as Record<string, string>
    held = data['text/plain'] ?? ''
    hinted = Object.keys(data)
    return Promise.resolve()
  },
  clear: () => void (held = ''),
}
const make = (over: Partial<typeof clipboard> = {}): ReturnType<typeof createSecretCopy> =>
  createSecretCopy({
    clipboard: { ...clipboard, ...over },
    item: (data) => data as unknown as ClipboardItem,
    platform: 'linux',
  })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('takes a secret off the clipboard after a while', async () => {
  await make().copy('hunter2\nx')
  expect(hinted.some((type) => type.includes('passwordManagerHint'))).toBe(true)
  held = held.replace('\n', '\r\n')
  await vi.advanceTimersByTimeAsync(SECRET_COPY_MS - 1)
  expect(held).not.toBe('')
  await vi.advanceTimersByTimeAsync(1)
  expect(held).toBe('')
})

it('leaves what was copied after it', async () => {
  await make().copy('hunter2')
  held = 'something else'
  await vi.advanceTimersByTimeAsync(SECRET_COPY_MS)
  expect(held).toBe('something else')
})

it('counts from the last secret, and clears when Atrium closes', async () => {
  const secrets = make()
  await secrets.copy('one')
  await vi.advanceTimersByTimeAsync(SECRET_COPY_MS - 1)
  await secrets.copy('two')
  await vi.advanceTimersByTimeAsync(SECRET_COPY_MS - 1)
  expect(held).toBe('two')
  await secrets.clear()
  expect(held).toBe('')
})

it('still copies where the hint is refused', async () => {
  await make({ write: () => Promise.reject(new Error('no such format')) }).copy('hunter2')
  expect(held).toBe('hunter2')
})
