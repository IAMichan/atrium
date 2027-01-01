/**
 * Lightweight session helpers with zero crypto/IndexedDB dependencies, so the initial
 * entry chunk (main.tsx) and early startup script (start.ts) stay tiny.
 */

export type SessionBytes = Uint8Array<ArrayBuffer>

/** A browser that is signed in to an Atrium account. */
export interface WebSession {
  token: string
  deviceId: string
  userId: string
  /** The name or address the person signed in with. */
  name: string
  dataKey: SessionBytes
}

export const SESSION_KEY = 'atrium.web.session'
export const HOST_KEY = 'atrium.web.computer'
export const FROM_KEY = 'atrium.web.computer.from'
export const STAY_KEY = 'atrium.web.stay'
export const NOTICE_KEY = 'atrium.web.notice'
/** The chat list of last time, sealed (copy.ts). Only there when the person wants it. */
export const COPY = 'atrium.web.copy'
/** How that list looked, sealed as well (picture.ts). */
export const PICTURE = 'atrium.web.picture'
/** What was open when Atrium went to the background (lastPage.ts). */
export const LAST_PAGE = 'atrium.web.last-page'
/** '0' once the person does not want them. */
export const COPY_ON = 'atrium.web.copy.on'
/** Set when the computer was not there: the page then starts without the copy and says why. */
export const COPY_SKIP = 'atrium.web.copy.skip'
/** On an address that this browser moved away from (move.ts): the new one. */
export const MOVED = 'atrium.web.moved'
export const SIGNED_IN_KEY = 'atrium.web.signed-in'
/** After this long the list says little, and somebody may have forgotten this browser. */
export const COPY_DAYS = 7 * 24 * 60 * 60_000

type Stored = Omit<WebSession, 'dataKey'> & { dataKey: string }

function decodeBase64(s: string): SessionBytes {
  const raw = atob(s)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
  return out
}

export function loadSession(): WebSession | null {
  try {
    const raw = JSON.parse(
      sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY) ?? 'null',
    ) as Stored | null
    const dataKey = raw && decodeBase64(raw.dataKey)
    return dataKey?.length === 32 && raw?.token ? { ...raw, dataKey } : null
  } catch {
    return null
  }
}

/** Whether the sign-in is still there after the browser was closed. */
export const staysSignedIn = (): boolean => {
  try {
    return localStorage.getItem(SESSION_KEY) !== null
  } catch {
    return false
  }
}

export const keepsCopy = (): boolean => staysSignedIn() && localStorage.getItem(COPY_ON) !== '0'
export const skipsCopy = (): boolean => sessionStorage.getItem(COPY_SKIP) !== null

export const chosenComputer = (): string | null =>
  sessionStorage.getItem(HOST_KEY) ?? localStorage.getItem(HOST_KEY)

/** The page was opened to move this browser to another address, or by the other one (move.ts). */
export const isMoving = (): boolean => location.hash.startsWith('#move-')

/**
 * Leads a browser that moved to the new address, with what the link was for. Not for who comes to
 * sign in here, such as with a passkey of this address.
 */
export function followNewAddress(): boolean {
  try {
    const to = localStorage.getItem(MOVED)
    if (!to || loadSession() || isMoving() || location.hash === '#sign-in') return false
    location.replace(`${to}/${location.search}${location.hash}`)
    return true
  } catch {
    return false
  }
}

/** Whether the page has to say why somebody was signed out. */
export const hasNotice = (): boolean => {
  try {
    return sessionStorage.getItem(NOTICE_KEY) !== null
  } catch {
    return false
  }
}
