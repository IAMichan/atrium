import type { CalendarItem } from '@/api/calendar'

/** Minutes before the start; 0 is when it starts and -1 is never. */
export const ALERTS = [-1, 0, 5, 10, 15, 30, 60] as const

const MINUTE = 60_000
/** Somebody who was away for a moment still hears of what has just begun. */
const LATE = 2 * MINUTE

/** One time of an event. When it moves, it is a new one to tell about. */
export const alertKey = (e: CalendarItem): string => `${e.id}\n${e.start}`

/** What begins within so many minutes and was not told yet, the first one first. */
export function dueAlerts(
  events: readonly CalendarItem[],
  before: number,
  now: number,
  told: ReadonlySet<string>,
): CalendarItem[] {
  if (before < 0) return []
  return events
    .filter(
      (e) =>
        !e.day &&
        !e.free &&
        e.answer !== 'no' &&
        e.start - before * MINUTE <= now &&
        e.start > now - LATE &&
        !told.has(alertKey(e)),
    )
    .sort((a, b) => a.start - b.start)
}
