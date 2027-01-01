import { clearChatPictures } from '@/lib/chatPictures'
import { clearGifPreviews } from '@/lib/gifPreviews'
import { clearMailStore, sealMailWith } from '@/lib/mailFiles'
import { clearOwnSounds } from '@/lib/ownSounds'
import { isExtra, isPane } from '@/lib/page'
import { fromBase64, random, toBase64, type Bytes } from './crypto'
import { clearKept } from './kept'
import { STASH } from './session-keys'
import { hasOtherSignIn, holdTab, isShared, lookBeside, tellGone, watchTabs } from './tabs'

/** A browser that is signed in to an Atrium account. */
export interface WebSession {
  token: string
  deviceId: string
  userId: string
  /** The name or address the person signed in with. */
  name: string
  dataKey: Bytes
}

const KEY = 'atrium.web.session'
const HOST = 'atrium.web.computer'
const FROM = 'atrium.web.computer.from'
const STAY = 'atrium.web.stay'
const NOTICE = 'atrium.web.notice'
/** The chat list of last time, sealed (copy.ts). Only there when the person wants it. */
export const COPY = 'atrium.web.copy'
/** How that list looked, sealed as well (picture.ts). */
export const PICTURE = 'atrium.web.picture'
/** What was open when Atrium went to the background (lastPage.ts). */
export const LAST_PAGE = 'atrium.web.last-page'
/** '0' once the person does not want them. */
export const COPY_ON = 'atrium.web.copy.on'
/** '1' once the person wants to read without a connection (offline.ts). */
export const OFFLINE = 'atrium.web.offline'
/** Set when the computer was not there: the page then starts without the copy and says why. */
export const COPY_SKIP = 'atrium.web.copy.skip'
/** On an address that this browser moved away from (move.ts): the new one. */
export const MOVED = 'atrium.web.moved'
const SIGNED_IN = 'atrium.web.signed-in'
const MAIL_KEY = 'atrium.web.mail-key'
/** After this long the list says little, and somebody may have forgotten this browser. */
export const COPY_DAYS = 7 * 24 * 60 * 60_000

type Stored = Omit<WebSession, 'dataKey'> & { dataKey: string }

export function loadSession(): WebSession | null {
  try {
    const raw = JSON.parse(
      sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? 'null',
    ) as Stored | null
    const dataKey = raw && fromBase64(raw.dataKey)
    return dataKey?.length === 32 && raw?.token ? { ...raw, dataKey } : null
  } catch {
    return null
  }
}

/** `stay` keeps it after the browser closes; without it, it ends with the tab. */
export function saveSession(session: WebSession, stay: boolean, at = Date.now()): void {
  const raw = JSON.stringify({ ...session, dataKey: toBase64(session.dataKey) } satisfies Stored)
  ;(stay ? localStorage : sessionStorage).setItem(KEY, raw)
  sessionStorage.setItem(SIGNED_IN, String(at))
  if (!stay) holdTab(session.deviceId)
}

/**
 * The key for the mail that is being written, when the sign-in ends with the tab (mailFiles.ts). It is
 * with the drafts: the tabs share those, and the last one that goes takes both along.
 */
function mailKey(): string | null {
  if (staysSignedIn()) return null
  let key = localStorage.getItem(MAIL_KEY)
  if (!key) {
    key = Array.from(random(32), (b) => b.toString(16).padStart(2, '0')).join('')
    localStorage.setItem(MAIL_KEY, key)
  }
  return key
}

/** When the person signed in, as far as this tab knows. */
export const signedInAt = (): number => Number(sessionStorage.getItem(SIGNED_IN) ?? 0)

/** Whether the sign-in is still there after the browser was closed. */
export const staysSignedIn = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}

export const keepsCopy = (): boolean => staysSignedIn() && localStorage.getItem(COPY_ON) !== '0'
/** Whether the newest messages are kept too. It builds on the list, so not without that. */
export const readsOffline = (): boolean => keepsCopy() && localStorage.getItem(OFFLINE) === '1'
export const skipsCopy = (): boolean => sessionStorage.getItem(COPY_SKIP) !== null

export function dropCopy(): void {
  localStorage.removeItem(COPY)
  localStorage.removeItem(PICTURE)
  void clearKept()
}

/** Empties the storage, but this browser still knows that Atrium has another address. */
export function clearLocal(): void {
  const moved = localStorage.getItem(MOVED)
  localStorage.clear()
  if (moved) localStorage.setItem(MOVED, moved)
}

/**
 * Leaves nothing of the account behind in this browser: drafts and settings go as well. Not while
 * another tab is signed in by itself, which uses them too: that one cleans up when it goes.
 */
export async function forgetEverything(notice?: string): Promise<void> {
  const inUse = hasOtherSignIn()
  if (inUse)
    for (const key of [KEY, HOST, STAY, COPY, PICTURE, LAST_PAGE]) localStorage.removeItem(key)
  else clearLocal()
  sessionStorage.clear()
  if (notice) sessionStorage.setItem(NOTICE, notice)
  if (inUse) return
  await Promise.all([
    clearChatPictures(),
    clearOwnSounds(),
    clearMailStore(),
    clearGifPreviews(),
    clearKept(),
  ])
}

/** What goes along to another address: the settings, the drafts and the computer of last time. */
export interface StoredHere {
  local: Record<string, string>
  tab: Record<string, string>
}

export function storedHere(): StoredHere {
  const pick = (from: Storage, wants: (key: string) => boolean): Record<string, string> =>
    Object.fromEntries(Object.entries({ ...from }).filter(([k]) => wants(k))) as Record<
      string,
      string
    >
  const local = pick(
    localStorage,
    (k) => ![KEY, COPY, PICTURE, LAST_PAGE, MOVED, MAIL_KEY].includes(k),
  )
  const lock = local['atrium.lock']
  // Face ID and the like belong to the address. The passcode works on.
  if (lock) local['atrium.lock'] = JSON.stringify({ ...(JSON.parse(lock) as object), bio: '' })
  return { local, tab: pick(sessionStorage, (k) => [HOST, STAY, FROM].includes(k)) }
}

export function storeHere({ local, tab }: StoredHere): void {
  for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v)
  for (const [k, v] of Object.entries(tab)) sessionStorage.setItem(k, v)
}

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
    return sessionStorage.getItem(NOTICE) !== null
  } catch {
    return false
  }
}

export function takeNotice(): string | null {
  const notice = sessionStorage.getItem(NOTICE)
  sessionStorage.removeItem(NOTICE)
  return notice
}

export const chosenComputer = (): string | null =>
  sessionStorage.getItem(HOST) ?? localStorage.getItem(HOST)

export function chooseComputer(id: string | null): void {
  if (id !== chosenComputer()) dropCopy() // the chats of another computer
  localStorage.removeItem(HOST)
  sessionStorage.removeItem(HOST)
  if (id) (localStorage.getItem(KEY) ? localStorage : sessionStorage).setItem(HOST, id)
}

/** The person goes to another computer. Until that one is there, they can go back to this one. */
export function switchComputer(id: string): void {
  const from = chosenComputer()
  chooseComputer(id)
  if (from) sessionStorage.setItem(FROM, from)
}

/** The computer that the person is leaving. */
export const leavingComputer = (): string | null => sessionStorage.getItem(FROM)

/** The other computer is there. */
export const arrived = (): void => sessionStorage.removeItem(FROM)

/** The person wants the old chats of this computer, although its accounts moved (moved.ts). */
export function stayHere(): void {
  const id = chosenComputer()
  if (id) (localStorage.getItem(KEY) ? localStorage : sessionStorage).setItem(STAY, id)
}

export const staysHere = (): boolean => {
  const id = sessionStorage.getItem(STAY) ?? localStorage.getItem(STAY)
  return id !== null && id === chosenComputer()
}

/** The tab that opened this window (ownWindow.ts). A pane of it can have done that, and be gone. */
const tab = ((): Window | null => {
  try {
    const query = new URLSearchParams(location.search)
    const from = query.has('chat') || isExtra ? (window.opener as Window | null) : null
    return from?.top ?? null
  } catch {
    return null
  }
})()
const besideItsTab = (): boolean => !!tab && !tab.closed

/**
 * The app keeps its settings and drafts in localStorage. For somebody who did not ask to stay
 * signed in, these move to the storage of the tab whenever the page goes away, so nothing is
 * left when the tab is closed. Other tabs share localStorage, so it is only emptied by the last one
 * that is signed in. Runs before the app reads its settings.
 */
export function keepStorageWithTheTab(): void {
  sealMailWith(mailKey)
  // The page around a pane does this for both.
  if (isPane) return
  const restore = (): void => {
    const stash = sessionStorage.getItem(STASH)
    if (!stash) return
    sessionStorage.removeItem(STASH)
    for (const [k, v] of Object.entries(JSON.parse(stash) as Record<string, string>))
      // What another tab changed meanwhile is newer.
      if (localStorage.getItem(k) === null) localStorage.setItem(k, v)
  }
  const clearFiles = (): void => {
    void clearChatPictures()
    void clearOwnSounds()
    void clearMailStore()
    void clearGifPreviews()
    void clearKept()
  }
  /** Settings of somebody else that this page started with. */
  let left = false
  /** What is left behind by a tab that could not clean up, such as after a crash. */
  const tidy = (): void => {
    if (isShared() || loadSession()) return
    clearFiles()
    if (!left) return
    left = false
    clearLocal()
    // The page has them in memory by now.
    location.reload()
  }
  try {
    restore()
    const own = sessionStorage.getItem(KEY) ? loadSession() : null
    if (own) holdTab(own.deviceId)
    else if (!loadSession()) {
      left = Object.keys(localStorage).some((k) => k !== MOVED)
      if (!isShared()) {
        // A browser that cannot tell whether there is another tab.
        clearLocal()
        clearFiles()
        left = false
      }
    }
    watchTabs(tidy)
    document.addEventListener('visibilitychange', () => void lookBeside())
    window.addEventListener('pagehide', () => {
      // The settings are still in use by the tab beside it, which cleans up when it goes.
      if (localStorage.getItem(KEY) || besideItsTab()) return
      if (sessionStorage.getItem(KEY))
        sessionStorage.setItem(STASH, JSON.stringify({ ...localStorage }))
      tellGone()
      if (isShared()) return
      clearLocal()
      void clearChatPictures()
      void clearOwnSounds()
      // The files of a mail stay for a page that only loads again. They are sealed (mailKey).
    })
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) restore()
    })
  } catch {
    // Storage is blocked: signing in says so.
  }
}
