// The app for iPhone and iPad (ios/) shows this same page. What a page cannot do on those devices, or
// only from the home screen, the app does: notifications, the share menu, ticks and the number on the
// icon. ios/Atrium/Bridge.swift is the other side of this file.

/** What the page asks of the app, and what comes back. */
interface Asks {
  /** The address for notifications, null when there is none (any more). */
  'push-get': { give: undefined; get: PhoneAddress | null }
  /** Asks the person when needed, and makes a new address. `key` is that of the Atrium that will send. */
  'push-make': { give: { key: string }; get: NewAddress }
  /** The name that the server gave to it: from now on push-get tells it. */
  'push-keep': { give: { endpoint: string }; get: null }
  'push-drop': { give: undefined; get: null }
  /** What is on the screen of the device now. */
  shown: { give: undefined; get: PhoneNote[] }
  clear: { give: { ids: string[] }; get: null }
  /** What a notification says while there is a passcode on Atrium. */
  quiet: { give: { text: string | null }; get: null }
  haptic: { give: { error: boolean }; get: null }
  badge: { give: { count: number }; get: null }
  /** Whether it is dark under the clock and the battery of the device. */
  bar: { give: { dark: boolean }; get: null }
  /** For the widget, Siri, the search of the device and the menu of the icon. */
  recents: { give: { chats: PhoneChat[] }; get: null }
  /** What came in from the share menu, null when nothing did. */
  'shared-get': { give: undefined; get: PhoneShared | null }
  'shared-read': { give: { file: number; from: number }; get: string }
  'shared-drop': { give: undefined; get: null }
}

interface PhoneKeys {
  p256dh: string
  auth: string
}
export interface PhoneAddress extends PhoneKeys {
  endpoint: string
  key: string
}
interface NewAddress extends PhoneKeys {
  /** What Apple calls this device. */
  token: string
  /** The app was put here by Xcode. */
  test: boolean
}
export interface PhoneNote {
  id: string
  tag: string
  data: { chat?: string; mail?: string; ids?: string[]; loose?: boolean }
}
export interface PhoneChat {
  id: string
  title: string
  unread: number
}
interface PhoneShared {
  text: string
  files: { name: string; type: string; size: number }[]
}

/** What the app asks of the page. */
export interface PhonePage {
  /** Whether somebody is busy in Atrium, so that a notification is not needed. */
  inUse: () => boolean
  open: (what: {
    chat?: string
    mail?: string
    event?: string
    /** From the widget, Siri or the menu of the icon. */
    start?: 'new-chat' | 'search'
  }) => void
  shared: () => void
}

declare global {
  interface Window {
    /** Only in the app, which puts it there before the page starts. */
    atriumPhone?: { permission: NotificationPermission; page?: Partial<PhonePage> }
    webkit?: {
      messageHandlers?: { atrium?: { postMessage: (message: unknown) => Promise<unknown> } }
    }
  }
}

/** True in the app for iPhone and iPad. */
export const isPhoneApp = (): boolean =>
  typeof window !== 'undefined' &&
  window.atriumPhone !== undefined &&
  window.webkit?.messageHandlers?.atrium !== undefined

export async function askPhone<K extends keyof Asks>(
  what: K,
  ...[give]: Asks[K]['give'] extends undefined ? [] : [Asks[K]['give']]
): Promise<Asks[K]['get']> {
  const app = window.webkit?.messageHandlers?.atrium
  if (!app) throw new Error('This is not the app')
  return (await app.postMessage({ ...give, ask: what })) as Asks[K]['get']
}

/** For what may fail without anybody noticing, and is nothing outside the app. */
export function tellPhone<K extends keyof Asks>(
  what: K,
  ...give: Asks[K]['give'] extends undefined ? [] : [Asks[K]['give']]
): void {
  if (isPhoneApp()) askPhone(what, ...give).catch(() => undefined)
}

/** Gives the app something to call. What it returns takes that back. */
export function followPhone(page: Partial<PhonePage>): () => void {
  const app = window.atriumPhone
  if (!app) return () => undefined
  app.page = { ...app.page, ...page }
  return () => {
    for (const name of Object.keys(page) as (keyof PhonePage)[]) delete app.page?.[name]
  }
}

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

/** So much of a large file is in the memory of the page at once; the browser keeps the rest on disk. */
const HOLD = 16 << 20

let taking: Promise<unknown> | undefined

/** Takes what was shared out of the app, once: both the start of the page and the app ask for it. */
export async function takePhoneShared(): Promise<{ files: File[]; text: string } | null> {
  if (taking) return null
  const work = readShared()
  taking = work
  try {
    return await work
  } finally {
    taking = undefined
  }
}

async function readShared(): Promise<{ files: File[]; text: string } | null> {
  const shared = await askPhone('shared-get')
  if (!shared) return null
  const files: File[] = []
  try {
    for (const [i, { name, type, size }] of shared.files.entries()) {
      const done: Blob[] = []
      let parts: Uint8Array<ArrayBuffer>[] = []
      let held = 0
      for (let from = 0; from < size;) {
        const part = bytesOf(await askPhone('shared-read', { file: i, from }))
        if (!part.length) break
        parts.push(part)
        from += part.length
        held += part.length
        if (held < HOLD) continue
        done.push(new Blob(parts))
        parts = []
        held = 0
      }
      files.push(new File([...done, ...parts], name || 'file', { type }))
    }
  } finally {
    await askPhone('shared-drop')
  }
  return { files, text: shared.text }
}
