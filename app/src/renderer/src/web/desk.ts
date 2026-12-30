/** What this browser keeps about the computer whose mail shows beside that of the Cloud. */

const LAST = 'atrium.web.desk'
const FROM = 'atrium.web.mail.from'

export interface LastDesk {
  id: string
  name: string
  /** How many mailboxes are only there. Not known until its mail was here. */
  boxes?: number
}

/** The computer of last time, to say what is missing while it is off. */
export function lastDesk(): LastDesk | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST) ?? 'null') as LastDesk | null
    return raw && typeof raw.id === 'string' && typeof raw.name === 'string' ? raw : null
  } catch {
    return null
  }
}

export function keepDesk(desk: LastDesk): void {
  const raw = JSON.stringify(desk)
  if (raw !== localStorage.getItem(LAST)) localStorage.setItem(LAST, raw)
}

const HIDDEN = 'atrium.web.hidden'

/**
 * The accounts, mailboxes and calendar accounts that the person left out of this browser. Every Atrium
 * gets this list and keeps to it. Null when nothing was ever chosen here.
 */
export function hiddenHere(): string[] | null {
  try {
    const ids = JSON.parse(localStorage.getItem(HIDDEN) ?? 'null') as unknown
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : null
  } catch {
    return null
  }
}

export const setHiddenHere = (ids: readonly string[]): void =>
  localStorage.setItem(HIDDEN, JSON.stringify(ids))

/** The mail of a computer does not show in this browser. */
export const NO_DESK = 'none'

/** The computer that the person chose for mail, NO_DESK, or null: Atrium finds the best one. */
export const mailFrom = (): string | null => localStorage.getItem(FROM)

export function setMailFrom(id: string | null): void {
  if (id) localStorage.setItem(FROM, id)
  else localStorage.removeItem(FROM)
}
