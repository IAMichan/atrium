import { useStore } from '@/store'
import type { AppState } from '@/store/types'
import { concat, text, utf8, type Bytes } from './crypto'
import { facesDb, openKept, sealKept, type KeptFace } from './kept'
import { COPY_DAYS, keepsCopy, type WebSession } from './session'

/**
 * The profile photos of the chat list, so that they are there with the list instead of coming in one
 * by one over the connection. An address always has the same photo: a new photo has a new address.
 */

/** About what somebody scrolls past, in the sizes they were asked in. */
const MOST = 400
/** Profile photos are small. Something else is not one. */
const MAX_BYTES = 80 * 1024
const DAY = 24 * 60 * 60_000

export interface Photo {
  type: string
  data: Bytes
}

/** What media.ts asks before it goes to the computer, and tells after it. */
export interface PhotoKeeper {
  wants: (path: string) => boolean
  get: (path: string) => Promise<Photo | null>
  put: (path: string, photo: Photo) => void
}

type Sources = Pick<AppState, 'chats' | 'contacts' | 'accounts'>

/** The addresses of the photos in the list. Not those of locked chats, which are nowhere. */
export function facesOf({ chats, contacts, accounts }: Sources): Set<string> {
  const urls = new Set<string | undefined>(Object.values(accounts).map((a) => a.avatar_url))
  const people = new Set<string | undefined>()
  for (const chat of Object.values(chats)) {
    if (chat.locked || chat.archived) continue
    urls.add(chat.avatar_url)
    people.add(chat.contact_id)
  }
  for (const contact of Object.values(contacts))
    if (people.has(contact.id)) urls.add(contact.avatar_url)
  urls.delete(undefined)
  return urls as Set<string>
}

export function keepFaces(session: WebSession, host: string): PhotoKeeper {
  let known: (Sources & { urls: Set<string> }) | undefined
  const urls = (): Set<string> => {
    const { chats, contacts, accounts } = useStore.getState()
    if (known?.chats !== chats || known.contacts !== contacts || known.accounts !== accounts)
      known = { chats, contacts, accounts, urls: facesOf({ chats, contacts, accounts }) }
    return known.urls
  }

  let loading: Promise<Map<string, KeptFace>> | undefined
  const faces = (): Promise<Map<string, KeptFace>> =>
    (loading ??= facesDb<KeptFace[]>('readonly', (s) => s.getAll()).then((all) => {
      const now = Date.now()
      const map = new Map<string, KeptFace>()
      for (const face of all ?? [])
        if (now - face.at < COPY_DAYS) map.set(face.path, face)
        else drop(face.path)
      return map
    }))
  const drop = (path: string): void => void facesDb('readwrite', (s) => s.delete(path))
  const store = (face: KeptFace): void => void facesDb('readwrite', (s) => s.put(face, face.path))

  return {
    wants: (path) => keepsCopy() && urls().has(path.split('?')[0] ?? ''),
    async get(path) {
      const map = await faces()
      const face = map.get(path)
      if (!face) return null
      try {
        const plain = openKept(session, host, `face|${path}`, face.sealed)
        const end = plain.indexOf(10)
        if (Date.now() - face.at > DAY) {
          const used = { ...face, at: Date.now() }
          map.set(path, used)
          store(used)
        }
        return { type: text(plain.subarray(0, end)), data: plain.slice(end + 1) }
      } catch {
        map.delete(path)
        drop(path)
        return null
      }
    },
    put(path, { type, data }) {
      if (!/^image\/[\w.+-]+$/.test(type) || data.length === 0 || data.length > MAX_BYTES) return
      const sealed = sealKept(session, host, `face|${path}`, concat(utf8(`${type}\n`), data))
      void faces().then((map) => {
        if (!keepsCopy()) return // turned off meanwhile
        const face = { path, at: Date.now(), sealed }
        map.set(path, face)
        store(face)
        if (map.size <= MOST) return
        const oldest = [...map.values()].reduce((a, b) => (b.at < a.at ? b : a))
        map.delete(oldest.path)
        drop(oldest.path)
      })
    },
  }
}
