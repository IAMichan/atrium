import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Turns } from './turns'

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
}))

const AT = 'http://localhost:11434/v1'
let turns: Turns
/** What the model started and what it was stopped at, in that order. */
let seen: string[]

/** Takes `ms` to answer, unless it is stopped. */
const run =
  (name: string, ms = 400) =>
  (signal: AbortSignal): Promise<string> =>
    new Promise((resolve, reject) => {
      seen.push(name)
      const timer = setTimeout(() => resolve(name), ms)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        seen.push(`stopped ${name}`)
        reject(new Error('stopped'))
      })
    })
const first = (name: string, ms?: number, lane = 'page'): Promise<string> =>
  turns.first(lane, AT, 'mine', run(name, ms)).then((answer) => answer ?? `no ${name}`)
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const awake = async (): Promise<void> => {
  void first('awake')
  await pass(400)
  seen = []
}

beforeEach(() => {
  vi.useFakeTimers()
  turns = new Turns()
  seen = []
})
afterEach(() => void vi.useRealTimers())

it('stops a question that a newer one takes the place of', async () => {
  await awake()
  const old = first('Ja')
  await pass(100)
  const now = first('Ja h')
  await pass(400)
  expect(await old).toBe('no Ja')
  expect(await now).toBe('Ja h')
  expect(seen).toEqual(['Ja', 'stopped Ja', 'Ja h'])
})

it('lets a model load, and then only asks the newest question', async () => {
  const old = first('Ja', 4000)
  await pass(500)
  const between = first('Ja h')
  await pass(500)
  const now = first('Ja ho')
  await pass(3400)
  expect(await Promise.all([old, between, now])).toEqual(['Ja', 'no Ja h', 'Ja ho'])
  expect(seen).toEqual(['Ja', 'Ja ho'])
})

it('lets a slow model finish something while somebody types on', async () => {
  await awake()
  const all = []
  for (const draft of ['1', '2', '3', '4', '5']) {
    all.push(first(draft))
    await pass(200)
  }
  await pass(800)
  expect(await Promise.all(all)).toEqual(['no 1', 'no 2', '3', 'no 4', '5'])
})

it('does not stop the question of another page', async () => {
  await awake()
  const both = [first('desk'), first('phone', 400, 'phone')]
  await pass(400)
  expect(await Promise.all(both)).toEqual(['desk', 'phone'])
})

it('goes before answers that are only made ready, which start again after it', async () => {
  await awake()
  await pass(2000)
  const later = turns.later(AT, 'mine', run('answers', 1000))
  await pass(100)
  const now = first('Ja h')
  await pass(400)
  expect(await now).toBe('Ja h')
  expect(seen).toEqual(['answers', 'stopped answers', 'Ja h'])
  await pass(3000)
  expect(await later).toBe('answers')
})

it('passes on what went wrong, and goes on after it', async () => {
  const failing = turns.first('page', AT, 'mine', () => Promise.reject(new Error('no model')))
  await expect(failing).rejects.toThrow('no model')
  await expect(
    turns.later('http://other/v1', 'mine', () => Promise.reject(new Error('gone'))),
  ).rejects.toThrow('gone')
  const now = first('Ja')
  await pass(400)
  expect(await now).toBe('Ja')
})
