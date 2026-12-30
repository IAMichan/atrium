import { CalendarDays } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { Calendar, CalendarLogo } from '@/api/calendar'
import type { CalendarService } from '@/lib/calendarSources'
import { showsLetters } from '@/lib/letters'
import { CALENDAR_LOGOS } from '@/lib/logos'
import { useStore } from '@/store'
import { LogoPicture } from '../mail/BoxMark'
import { useCalendarColor } from './colors'

const SIZE = 36

/** As the mark of a mailbox: the logo, else the mark of the service, or an icon in the colour of a calendar of the account. */
export function CalendarMark({
  calendar,
  logo,
  service,
}: {
  calendar?: Calendar
  logo?: CalendarLogo
  service?: CalendarService
}) {
  const color = useCalendarColor(calendar)
  const letters = useStore((s) => showsLetters(s.prefs))
  if (logo) return <LogoPicture logo={logo.logo} dark={logo.logo_dark} size={SIZE} />
  if (service && !letters) {
    const { tile, scale, paths } = CALENDAR_LOGOS[service]
    return (
      <span
        className="box-mark"
        style={{ width: SIZE, height: SIZE, background: tile }}
        aria-hidden="true"
      >
        <svg width={SIZE * scale} height={SIZE * scale} viewBox="0 0 24 24" fill="#fff">
          {paths.map((p) => (
            <path key={p.d} d={p.d} fill={p.fill} />
          ))}
        </svg>
      </span>
    )
  }
  return (
    <span
      className="box-mark"
      style={{ width: SIZE, height: SIZE, ...(color && { '--account': color }) } as CSSProperties}
      aria-hidden="true"
    >
      <CalendarDays size={17} />
    </span>
  )
}
