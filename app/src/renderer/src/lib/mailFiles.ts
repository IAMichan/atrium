import { localDb } from './localDb'

/**
 * The files and the formatting of mail that is being written. They are too large for localStorage,
 * where the text is, so they go in small databases of their own. Everything here is best effort.
 */
const FILES = localDb('atrium-mail', 'files')
const PAGES = localDb('atrium-mail-pages', 'pages')
type Place = typeof FILES

/**
 * A browser that is only signed in for the tab leaves nothing that others can read: a tab can close
 * without a moment to empty a database. The key is then with the drafts and goes with the last tab.
 */
interface Sealed {
  iv: Uint8Array<ArrayBuffer>
  text: ArrayBuffer
  files: { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }[]
}
let sealKey: () => string | null = () => null
/** `key` gives 32 bytes as hex, or null when it may be stored as it is. */
export function sealMailWith(key: () => string | null): void {
  sealKey = key
}

const aes = (hex: string): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    'raw',
    Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16)),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  )

async function seal(hex: string, value: string | File[]): Promise<Sealed> {
  const key = await aes(hex)
  const close = async (data: BufferSource) => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data) }
  }
  const files = typeof value === 'string' ? [] : value
  const about = files.map(({ name, type, lastModified }) => ({ name, type, lastModified }))
  const head = await close(
    new TextEncoder().encode(JSON.stringify(typeof value === 'string' ? value : about)),
  )
  const out: Sealed = { iv: head.iv, text: head.data, files: [] }
  for (const file of files) out.files.push(await close(await file.arrayBuffer()))
  return out
}

/** What is stored, or nothing when it was sealed by a tab that is gone. */
async function unseal(stored: unknown): Promise<unknown> {
  if (!stored || typeof stored !== 'object' || !('iv' in stored)) return stored
  const { iv, text, files } = stored as Sealed
  try {
    const hex = sealKey()
    if (!hex) return undefined
    const key = await aes(hex)
    const open = (from: Uint8Array<ArrayBuffer>, data: ArrayBuffer): Promise<ArrayBuffer> =>
      crypto.subtle.decrypt({ name: 'AES-GCM', iv: from }, key, data)
    const value = JSON.parse(new TextDecoder().decode(await open(iv, text))) as
      string | { name: string; type: string; lastModified: number }[]
    if (typeof value === 'string') return value
    const out: File[] = []
    for (const [i, { name, ...about }] of value.entries()) {
      const file = files[i]!
      out.push(new File([await open(file.iv, file.data)], name, about))
    }
    return out
  } catch {
    return undefined
  }
}

/** One after the other: sealing takes a moment, and what was removed after it must stay removed. */
let line: Promise<unknown> = Promise.resolve()
function inLine<T>(act: () => Promise<T>): Promise<T | undefined> {
  const mine = line.then(act).catch(() => undefined)
  line = mine
  return mine
}

const put = (place: Place, id: string, value: string | File[]): Promise<unknown> =>
  inLine(async () => {
    const hex = sealKey()
    const stored = hex ? await seal(hex, value) : value
    return place('readwrite', (s) => s.put(stored, id))
  })
const drop = (place: Place, id: string): Promise<unknown> =>
  inLine(() => place('readwrite', (s) => s.delete(id)))

/** What there is for these drafts. With `tidy` what belongs to a draft that is gone is removed. */
async function load(
  place: Place,
  draftIds: readonly string[],
  tidy: boolean,
): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>()
  const keys = (await place('readonly', (s) => s.getAllKeys())) ?? []
  for (const key of keys) {
    const id = String(key)
    if (!draftIds.includes(id)) {
      if (tidy) await drop(place, id)
    } else out.set(id, await unseal(await place<unknown>('readonly', (s) => s.get(key))))
  }
  return out
}

export const saveMailFiles = (draftId: string, files: File[]): Promise<unknown> =>
  files.length > 0 ? put(FILES, draftId, files) : drop(FILES, draftId)

export async function loadMailFiles(
  draftIds: readonly string[],
  tidy = true,
): Promise<Map<string, File[]>> {
  const found = await load(FILES, draftIds, tidy)
  return new Map([...found].filter((e): e is [string, File[]] => Array.isArray(e[1])))
}

const waiting = new Map<string, string>()
let timer: ReturnType<typeof setTimeout> | undefined

function writePages(): void {
  timer = undefined
  for (const [id, html] of waiting) void put(PAGES, id, html)
  waiting.clear()
}

/** Writes at most a few times a second: a mail with pictures is large. */
export function saveMailPage(draftId: string, html: string): void {
  waiting.set(draftId, html)
  timer ??= setTimeout(writePages, 400)
}

export function dropMailPage(draftId: string): void {
  waiting.delete(draftId)
  void drop(PAGES, draftId)
}

export async function loadMailPages(
  draftIds: readonly string[],
  tidy = true,
): Promise<Map<string, string>> {
  const found = await load(PAGES, draftIds, tidy)
  return new Map([...found].filter((e): e is [string, string] => typeof e[1] === 'string'))
}

/** What is kept here now, for a browser that moves to another address (web/move.ts). */
export async function keptMail(): Promise<{ files: number; pages: Record<string, string> }> {
  const files = (await FILES('readonly', (s) => s.count())) ?? 0
  const pages: Record<string, string> = {}
  for (const key of (await PAGES('readonly', (s) => s.getAllKeys())) ?? []) {
    const html = await unseal(await PAGES<unknown>('readonly', (s) => s.get(key)))
    if (typeof html === 'string') pages[String(key)] = html
  }
  return { files, pages }
}

export async function putMailPages(pages: Record<string, string>): Promise<void> {
  await Promise.all(Object.entries(pages).map(([id, html]) => put(PAGES, id, html)))
}

/** For who signs out: nothing of a mail stays in the browser. */
export async function clearMailStore(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  waiting.clear()
  await inLine(() =>
    Promise.all([FILES, PAGES].map((place) => place('readwrite', (s) => s.clear()))),
  )
}
