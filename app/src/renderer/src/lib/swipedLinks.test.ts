import { afterEach, beforeEach, expect, it } from 'vitest'
import { watchSwipedLinks } from './swipedLinks'

/** Stands in for the window and for what is under the finger. */
class Target extends EventTarget {
  isLink = true
  closest = (): this | null => (this.isLink ? this : null)
}

let page: Target
let stop: () => void

const send = (type: string, at: number, x = 0, y = 0, pointerType = 'touch'): boolean => {
  const event = new Event(type, { cancelable: true })
  const more = { clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType }
  for (const [key, value] of Object.entries({ ...more, timeStamp: at }))
    Object.defineProperty(event, key, { value })
  return page.dispatchEvent(event)
}
/** A finger from 0,0 to there, and whether the click after it opens the link. */
const opens = (x: number, y = 0, late = 50, pointerType = 'touch'): boolean => {
  send('pointerdown', 0, 0, 0, pointerType)
  send('pointermove', 50, x, y, pointerType)
  send('pointerup', 100, x, y, pointerType)
  return send('click', 100 + late)
}

beforeEach(() => {
  page = new Target()
  stop = watchSwipedLinks(page as unknown as Window)
})
afterEach(() => stop())

it('does not open a link that a finger swipes over', () => {
  expect(opens(20)).toBe(false)
  expect(opens(-20)).toBe(false)
  send('pointerdown', 0)
  send('pointermove', 20, 40)
  send('pointerup', 40, 2) // back where it began
  expect(send('click', 60)).toBe(false)
})
it('opens it after a tap, also one that is not quite still', () => {
  expect(opens(0)).toBe(true)
  expect(opens(8, 5)).toBe(true)
  expect(opens(20, 0, 50, 'mouse')).toBe(true)
})
it('only keeps the click of the swipe itself', () => {
  expect(opens(20, 0, 2000)).toBe(true) // such as Enter on the link, later
  expect(opens(20)).toBe(false)
  expect(opens(0)).toBe(true)
})
it('leaves buttons alone', () => {
  page.isLink = false
  expect(opens(20)).toBe(true)
})
