import { expect, it } from 'vitest'
import type { CalendarItem } from '@/api/calendar'
import { alertKey, dueAlerts } from './eventAlerts'

const now = new Date(2026, 11, 29, 9).getTime()
const event = (id: string, minutes: number, more: Partial<CalendarItem> = {}) =>
  ({ id, title: id, start: now + minutes * 60_000, end: now + 3_600_000, ...more }) as CalendarItem
const ids = (list: CalendarItem[]): string[] => list.map((e) => e.id)

it('tells of what begins soon, once', () => {
  const events = [event('later', 11), event('soon', 10), event('sooner', 3), event('over', -5)]
  expect(ids(dueAlerts(events, 10, now, new Set()))).toEqual(['sooner', 'soon'])
  expect(ids(dueAlerts(events, 10, now, new Set([alertKey(events[2]!)])))).toEqual(['soon'])
  expect(dueAlerts(events, -1, now, new Set())).toEqual([])
})

it('tells again when an event moved', () => {
  const told = new Set([alertKey(event('a', 5))])
  expect(ids(dueAlerts([event('a', 8)], 10, now, told))).toEqual(['a'])
})

it('is quiet about whole days, what does not make you busy and what you said no to', () => {
  const events = [
    event('day', 5, { day: '2026-12-29' }),
    event('free', 5, { free: true }),
    event('no', 5, { answer: 'no' }),
  ]
  expect(dueAlerts(events, 10, now, new Set())).toEqual([])
})
