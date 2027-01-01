import { ownZone } from '@/api/calendar'
import { getClient } from '@/api/session'
import { calendarLookOf } from '@/lib/calendarLook'
import { uiLanguage } from '@/lib/i18n'
import { atriumInUse } from '@/lib/front'
import { keepLogos } from '@/lib/noticeIcon'
import { isEventLink, openEventLink } from '@/lib/openEventLink'
import { showsLetters } from '@/lib/letters'
import { openNotifiedChat, whenThere } from '@/lib/openNotified'
import { onAskEventPush, onShown } from '@/lib/shown'
import { useStore } from '@/store'
import { isAppleTouch, isInstalled } from './installed'
import { followPhone, isPhoneApp } from './phone'
import { makePhoneAddress, NOT_ALLOWED, phoneAddress, type PushAddress } from './phonePush'
import { loadSession, staysSignedIn } from './session'
import { countsHere } from './unread'

// Notifications while Atrium is not open. The browser makes an address and a key, and the person's
// own Atrium sends sealed messages there (core/internal/push); sw.js shows them. In the app for iPhone
// and iPad the app makes the address and shows them (phonePush.ts).

/** What this browser can do, and why not when it cannot. */
export type PushSupport =
  | 'ok'
  /** An iPhone or iPad only gives notifications to an app on the home screen. */
  | 'install'
  /** The sign-in ends with the tab, so there is nobody to notify after it. */
  | 'stay'
  | 'blocked'
  /** The same on an iPhone or iPad, where the settings of the device decide and not a browser. */
  | 'blocked-ios'
  | 'none'

export function pushSupport(): PushSupport {
  if (isPhoneApp()) {
    if (!staysSignedIn()) return 'stay'
    return permission() === 'denied' ? 'blocked-ios' : 'ok'
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return isAppleTouch() && !isInstalled() ? 'install' : 'none'
  if (!staysSignedIn()) return 'stay'
  if (permission() !== 'denied') return 'ok'
  return isAppleTouch() ? 'blocked-ios' : 'blocked'
}

/** Calls back when somebody may have changed what is allowed, in the settings of the browser or phone. */
export function watchPushSupport(changed: () => void): () => void {
  const back = (): void => {
    if (document.visibilityState === 'visible') changed()
  }
  window.addEventListener('focus', back)
  document.addEventListener('visibilitychange', back)
  return () => {
    window.removeEventListener('focus', back)
    document.removeEventListener('visibilitychange', back)
  }
}

const permission = (): NotificationPermission =>
  window.atriumPhone?.permission ?? Notification.permission
const pushAllowed = (): boolean => permission() === 'granted'

/**
 * Asks the person, unless they said yes before. Safari can answer "denied" to the question while the
 * person did allow it, so what the browser has written down counts as well.
 */
async function allowed(): Promise<boolean> {
  if (pushAllowed()) return true
  if (isPhoneApp()) return permission() !== 'denied' // it asks when it makes the address
  const answer = await Notification.requestPermission()
  return answer === 'granted' || pushAllowed()
}

/**
 * How long the browser gets for each step to an address. A phone can be slow and still get there, but
 * some never answer, and the switch would wait forever.
 */
const ADDRESS_WITHIN = 90_000

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            'The notification service of this device does not answer. Close Atrium completely, open it again and try once more.',
          ),
        ),
      ADDRESS_WITHIN,
    )
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

async function subscription(): Promise<PushAddress | null> {
  if (isPhoneApp()) return phoneAddress()
  const registration = await navigator.serviceWorker?.getRegistration()
  return (await registration?.pushManager?.getSubscription()) ?? null
}

export interface PushState {
  on: boolean
  /** With the text of the message. */
  preview: boolean
  /** Also for new mail. null when the Atrium that sends them has no mail. */
  mail: boolean | null
  /** Also before an event. null when the Atrium that sends them has no calendars. */
  events: boolean | null
}

/** What somebody can choose. An older page that moved here says nothing about events. */
export type PushWish = Pick<PushState, 'preview' | 'mail'> & Partial<Pick<PushState, 'events'>>

/** How it is now: whether this Atrium sends to this browser, and what. */
export async function pushState(): Promise<PushState> {
  const sub = await subscription()
  // Without an address of this browser it still tells whether it has mail.
  const state = await getClient().pushDevice(sub?.endpoint ?? '')
  const able = state.has_mail === true
  const has = state.has_events === true
  if (!sub || !state.on)
    return { on: false, preview: true, mail: able || null, events: has || null }
  return {
    on: true,
    preview: state.preview,
    mail: able ? state.mail === true : null,
    events: has ? state.events === true : null,
  }
}

const bytesOf = (base64url: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array): boolean => {
  const x = new Uint8Array(a ?? new ArrayBuffer(0))
  return x.length === b.length && x.every((v, i) => v === b[i])
}

/** What the person chose in this browser. It is there as long as they want notifications. */
const WISH = 'atrium.web.push'

/** `told` is the address that an Atrium has for it. */
type Wish = PushWish & { told: string }

function wish(): Wish | null {
  try {
    return JSON.parse(localStorage.getItem(WISH) ?? 'null') as Wish | null
  } catch {
    return null
  }
}

/** An Atrium without mail or calendars says null about those: what was chosen before stays. */
function remember(told: string, { preview, mail, events }: PushWish): void {
  const old = wish()
  const now: Wish = {
    told,
    preview,
    mail: mail ?? old?.mail ?? null,
    events: events ?? old?.events ?? null,
  }
  try {
    localStorage.setItem(WISH, JSON.stringify(now))
  } catch {
    // No room. Notifications work, but do not come back by themselves.
  }
}

/** Turns it on, or changes it. Has to follow a click: the browser asks the person. */
export async function pushOn(want: PushWish): Promise<void> {
  if (!loadSession()) throw new Error('Sign in again first')
  if (!(await allowed())) throw new Error(NOT_ALLOWED)
  await subscribe(want)
}

/** How to get the address that there is, and how to make one. */
interface Addresses {
  get: () => Promise<PushAddress | null>
  make: () => Promise<PushAddress>
}

async function browserAddress(key: Uint8Array<ArrayBuffer>): Promise<Addresses> {
  const { pushManager } = await inTime(navigator.serviceWorker.ready)
  return {
    get: () => pushManager.getSubscription(),
    make: () => pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
  }
}

/** Makes an address for this Atrium, when there is none yet, and tells it. */
async function subscribe(want: PushWish): Promise<void> {
  const session = loadSession()
  if (!session) throw new Error('Sign in again first')
  const raw = await getClient().pushKey()
  const key = bytesOf(raw)
  const { get, make }: Addresses = isPhoneApp()
    ? { get: phoneAddress, make: () => makePhoneAddress(raw) }
    : await browserAddress(key)
  let sub = await inTime(get())
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    // Made for another computer. An address belongs to one of them.
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await inTime(make())
  await tell(sub, session.deviceId, want)
  remember(sub.endpoint, want)
}

const tell = (
  sub: PushAddress,
  session: string,
  { preview, mail, events }: PushWish,
): Promise<void> =>
  getClient().setPushDevice({
    ...sub.toJSON(),
    session,
    preview,
    mail: mail === true,
    lang: uiLanguage,
    reads: true,
    events: events === true,
    before: before(),
    zone: ownZone(),
  })

/** How many minutes before an event somebody wants to hear of it. */
const before = (): number => calendarLookOf(useStore.getState().prefs).alert

/**
 * After another language was chosen: Atrium writes "New message" while this page is closed. The same goes
 * for the time before an event, and for the time zone of who travels. Also when
 * notifications were turned on before this page knew how to take them away.
 */
async function followChanges(): Promise<void> {
  const session = loadSession()
  const sub = await subscription()
  if (!session) return
  if (!sub) return comeBack(null)
  const state = await getClient().pushDevice(sub.endpoint)
  const { on, preview, lang, reads, mail = false, events = false } = state
  if (!on) return comeBack(sub)
  remember(sub.endpoint, {
    preview,
    mail: state.has_mail ? mail : null,
    events: state.has_events ? events : null,
  })
  // An older Atrium knows no languages and tells none.
  const other = lang !== undefined && (lang || 'en') !== uiLanguage
  const moved = events && (state.before !== before() || state.zone !== ownZone())
  if (other || moved || reads === false)
    await tell(sub, session.deviceId, { preview, mail, events })
}

/**
 * Turns notifications on again that stopped without anybody asking for it: the browser lost its address,
 * or made it for another Atrium than the one that is open now, such as before the chats went to the Cloud.
 */
async function comeBack(sub: PushAddress | null): Promise<void> {
  const want = wish()
  if (!want || pushSupport() !== 'ok' || !pushAllowed()) return
  // This Atrium had the address and no longer uses it: they were turned off there, for every browser.
  if (sub?.endpoint === want.told) {
    const key = bytesOf(await getClient().pushKey())
    if (sameKey(sub.options.applicationServerKey, key)) return localStorage.removeItem(WISH)
  }
  // Turned off in the settings while this was asked.
  if (wish()) await subscribe(want)
}

/** Turns it off here, and says so to the computer when that can be reached. */
export async function pushOff(): Promise<void> {
  try {
    localStorage.removeItem(WISH) // first, or the next start turns it on again
    const sub = await subscription()
    if (!sub) return
    // The address stops working first: then nothing comes any more, whatever happens after it.
    await sub.unsubscribe()
    await Promise.race([
      getClient().removePushDevice(sub.endpoint),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ])
  } catch {
    // The computer cannot be reached. It forgets the address when it next tries to use it.
  }
}

export async function testPush(): Promise<void> {
  const sub = await subscription()
  if (sub) await getClient().testPush(sub.endpoint)
}

/** Tell Atrium right away so it can skip the push for this browser (core/internal/push/shown.go). */
async function tellShown(ids: string[]): Promise<void> {
  const sub = await subscription()
  if (sub) await getClient().pushShown(sub.endpoint, ids)
}

/** What a notification is about. `at` is when it was pressed. */
interface Pressed {
  at?: number
  chat?: unknown
  mail?: unknown
  event?: unknown
}

/** sw.js knows this name too. */
const PRESSED = 'atrium-pressed'
const PRESSED_MS = 60_000

/**
 * The notification that was pressed last, which sw.js also leaves here. An iPhone can wake or start
 * Atrium without the message or the address that says what to open. It comes out only once.
 */
async function takePressed(): Promise<Pressed | null> {
  if (!('caches' in window)) return null
  const kept = await caches.match('/pressed', { cacheName: PRESSED })
  if (!kept) return null
  const pressed = (await kept.json()) as Pressed
  await caches.delete(PRESSED)
  const age = Date.now() - (pressed.at ?? 0)
  return age >= 0 && age < PRESSED_MS ? pressed : null
}

/** Opens the chat or mail of a notification that was pressed, also one that started this page. */
export function followNotifications(): () => void {
  followChanges().catch(() => undefined) // the next start tries again
  const logos = (): void =>
    void keepLogos(!showsLetters(useStore.getState().prefs)).catch(() => undefined)
  const stopFollowing = useStore.subscribe((s, old) => {
    if (s.prefs.calendarAlert !== old.prefs.calendarAlert) followChanges().catch(() => undefined)
    if (s.prefs.logoTone !== old.prefs.logoTone) logos()
  })
  onAskEventPush(async () => (await pushState()).events === true)
  logos()
  // An older Atrium does not know this. Then sw.js asks below.
  onShown((ids) => void tellShown(ids).catch(() => undefined))
  const open = (chat: unknown): void => {
    if (typeof chat === 'string' && chat) openNotifiedChat(chat)
  }
  const openMail = (link: unknown): void => {
    if (typeof link === 'string' && /^mail(box)?:./.test(link))
      useStore.getState().openMailLink(link)
  }
  // At the start there is no mail or calendar yet to open it in.
  const openEvent = (link: string): void =>
    void whenThere(
      (s) => s.loaded && !s.copied,
      () => void openEventLink(link),
    )
  const whenMailIsThere = (then: () => void): void =>
    void whenThere((s) => s.mail.loaded && s.mail.boxes.length > 0, then)
  const [, kind, wanted] = /^#(chat|open)=(.+)$/.exec(location.hash) ?? []
  if (wanted) {
    history.replaceState(history.state, '', location.pathname)
    const id = decodeURIComponent(wanted)
    if (kind === 'chat') open(id)
    else if (isEventLink(id)) openEvent(id)
    else whenMailIsThere(() => openMail(id))
  }
  /** The address said it already. */
  let handled = wanted ? Date.now() : 0
  const openPressed = ({ at = Date.now(), chat, mail, event }: Pressed): void => {
    if (at <= handled) return
    handled = at
    if (typeof event === 'string' && event) openEvent(event)
    else if (mail) whenMailIsThere(() => openMail(mail))
    else open(chat)
  }
  const look = (): void => {
    if (document.visibilityState !== 'visible') return
    takePressed()
      .then((pressed) => pressed && openPressed(pressed))
      .catch(() => undefined)
  }
  look()
  document.addEventListener('visibilitychange', look)
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined
  const onMessage = (e: MessageEvent<Pressed & { type?: string }>): void => {
    const { type } = e.data ?? {}
    if (type === 'in-use') e.ports[0]?.postMessage(atriumInUse() && useStore.getState().streamOpen)
    if (type === 'counts') e.ports[0]?.postMessage(countsHere(useStore.getState()))
    if (type === 'open-chat' || type === 'open-mail' || type === 'open-event') openPressed(e.data)
  }
  workers?.addEventListener('message', onMessage)
  const stopPhone = followPhone({
    inUse: () => atriumInUse() && useStore.getState().streamOpen,
    open: ({ chat, mail, event, start }) => {
      if (start === 'new-chat') useStore.getState().openDialog({ type: 'new-chat' })
      else if (start === 'search') useStore.getState().setPaletteOpen(true)
      else if (event) openEvent(event)
      else if (mail) whenMailIsThere(() => openMail(mail))
      else open(chat)
    },
  })
  return () => {
    onShown(undefined)
    onAskEventPush(undefined)
    stopFollowing()
    document.removeEventListener('visibilitychange', look)
    stopPhone()
    workers?.removeEventListener('message', onMessage)
  }
}
