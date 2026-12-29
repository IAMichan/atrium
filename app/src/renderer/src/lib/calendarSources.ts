import type { Calendar, CalendarAccount, CalendarLogo, CalendarOverview } from '@/api/calendar'

/** An account that comes along with another one, such as Google inside Calendar by Infaris. */
export interface CalendarSource {
  /** "Google · me@example.com", as the core gives it. */
  group: string
  provider: string
  /** Not there for a source without an address. */
  email?: string
  calendars: Calendar[]
}

/** What Calendar by Infaris calls the calendars that are its own. */
const ITS_OWN = 'Infaris'
const BETWEEN = ' · '

export type CalendarService = 'google' | 'icloud' | 'outlook'

const GROUPS: Record<string, CalendarService> = {
  Google: 'google',
  iCloud: 'icloud',
  Outlook: 'outlook',
}
const PROVIDERS: Partial<Record<CalendarAccount['provider'], CalendarService>> = {
  google: 'google',
  icloud: 'icloud',
  microsoft: 'outlook',
}
/** Where a calendar address or a CalDAV server of these services is. */
const HOSTS: [RegExp, CalendarService][] = [
  [/(^|\.)google(usercontent)?\.com$/i, 'google'],
  [/(^|\.)icloud\.com$/i, 'icloud'],
  [/(^|\.)(outlook|live|office|office365)\.com$/i, 'outlook'],
]

/** The service whose mark an account without a logo gets, or what comes along with it as `group`. */
export function serviceOf(
  account: Pick<CalendarAccount, 'provider' | 'host'> | undefined,
  group?: string,
): CalendarService | undefined {
  if (group && group !== ITS_OWN) return GROUPS[group.split(BETWEEN)[0]!]
  if (!account) return undefined
  return PROVIDERS[account.provider] ?? HOSTS.find(([at]) => at.test(account.host ?? ''))?.[1]
}

/** The logo for the calendars of an account that have this group. */
export function logoOf(
  logos: CalendarLogo[] | undefined,
  accountId: string,
  group?: string,
): CalendarLogo | undefined {
  const from = group === ITS_OWN ? '' : (group ?? '')
  return logos?.find((l) => l.account_id === accountId && (l.group ?? '') === from)
}

/** The calendars of an account itself, and the accounts that come along with it. */
export function sourcesOf(
  account: CalendarAccount,
  calendars: CalendarOverview['calendars'],
): { own: Calendar[]; sources: CalendarSource[] } {
  const own: Calendar[] = []
  const sources = new Map<string, CalendarSource>()
  for (const c of calendars) {
    if (c.account_id !== account.id) continue
    if (!c.group || c.group === ITS_OWN) {
      own.push(c)
      continue
    }
    const known = sources.get(c.group)
    if (known) {
      known.calendars.push(c)
      continue
    }
    const at = c.group.indexOf(BETWEEN)
    sources.set(c.group, {
      group: c.group,
      provider: at < 0 ? c.group : c.group.slice(0, at),
      email: at < 0 ? undefined : c.group.slice(at + BETWEEN.length),
      calendars: [c],
    })
  }
  return { own, sources: [...sources.values()] }
}
