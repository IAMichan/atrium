import { beforeEach, expect, it, vi } from 'vitest'

let seen: () => void = () => undefined
const page = {
  visibilityState: 'visible',
  addEventListener: (_: string, listener: () => void) => void (seen = listener),
}
const locks: { released: boolean; release: () => Promise<void> }[] = []
const request = vi.fn(async () => {
  const lock = {
    released: false,
    release: async () => {
      lock.released = true
    },
  }
  locks.push(lock)
  return lock
})
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))
let stayAwake: (reason: string, on: boolean) => void

beforeEach(async () => {
  vi.resetModules()
  locks.length = 0
  request.mockClear()
  page.visibilityState = 'visible'
  vi.stubGlobal('document', page)
  vi.stubGlobal('navigator', { wakeLock: { request } })
  ;({ stayAwake } = await import('./awake'))
})

it('keeps the screen on until nothing needs it any more', async () => {
  stayAwake('call', true)
  stayAwake('hands', true)
  await settle()
  expect(request).toHaveBeenCalledTimes(1)
  stayAwake('call', false)
  await settle()
  expect(locks[0]!.released).toBe(false)
  stayAwake('hands', false)
  await settle()
  expect(locks[0]!.released).toBe(true)
})

it('asks again when the page comes back', async () => {
  stayAwake('call', true)
  await settle()
  page.visibilityState = 'hidden'
  locks[0]!.released = true
  seen()
  await settle()
  expect(request).toHaveBeenCalledTimes(1)
  page.visibilityState = 'visible'
  seen()
  await settle()
  expect(request).toHaveBeenCalledTimes(2)
})

it('lets go when it ended before the browser answered', async () => {
  stayAwake('call', true)
  stayAwake('call', false)
  await settle()
  expect(locks[0]!.released).toBe(true)
})

it('does nothing in a browser that cannot, or that refuses', async () => {
  request.mockRejectedValueOnce(new Error('low battery'))
  stayAwake('call', true)
  await settle()
  vi.stubGlobal('navigator', {})
  seen()
  await settle()
  expect(locks).toHaveLength(0)
})
