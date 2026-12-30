import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lastWord, type Page } from './lastWord'

class FakePage extends EventEmitter {
  asked = 0
  state = { destroyed: false, crashed: false, loading: false }
  isDestroyed = (): boolean => this.state.destroyed
  isCrashed = (): boolean => this.state.crashed
  isLoadingMainFrame = (): boolean => this.state.loading
  send = (): void => void (this.asked += 1)
}

const line = new EventEmitter()
const hear = (listener: (page: unknown) => void): (() => void) => {
  line.on('left', listener)
  return () => line.removeListener('left', listener)
}
const ask = (...pages: FakePage[]): { over: () => boolean } => {
  let over = false
  void lastWord(pages as unknown as Page[], 'leave', hear, 3000).then(() => (over = true))
  return { over: () => over }
}
const soon = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  expect(line.listenerCount('left')).toBe(0)
  vi.useRealTimers()
})

it('waits for every page', async () => {
  const [one, two] = [new FakePage(), new FakePage()]
  const { over } = ask(one, two)
  line.emit('left', one)
  line.emit('left', one)
  line.emit('left', new FakePage())
  await soon()
  expect(over()).toBe(false)
  line.emit('left', two)
  await soon()
  expect(over()).toBe(true)
  expect(one.listenerCount('destroyed') + two.listenerCount('render-process-gone')).toBe(0)
})

it('does not wait for a page that cannot answer', async () => {
  const pages = (['destroyed', 'crashed', 'loading'] as const).map((why) => {
    const page = new FakePage()
    page.state[why] = true
    return page
  })
  const { over } = ask(...pages)
  await soon()
  expect(over()).toBe(true)
  expect(pages.map((p) => p.asked)).toEqual([0, 0, 0])
})

it('goes on when a page goes away or crashes', async () => {
  const [one, two] = [new FakePage(), new FakePage()]
  const { over } = ask(one, two)
  one.emit('destroyed')
  two.emit('render-process-gone')
  await soon()
  expect(over()).toBe(true)
})

it('does not keep Atrium open for ever', async () => {
  const { over } = ask(new FakePage())
  await vi.advanceTimersByTimeAsync(2999)
  expect(over()).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(over()).toBe(true)
})
