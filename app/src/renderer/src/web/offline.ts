import type { Message } from '@/api/types'
import { leads } from '@/lib/page'
import { useStore } from '@/store'
import { allConversations, mergeTimeline } from '@/store/selectors'
import type { AppState, KeptMessages } from '@/store/types'
import { text, utf8, type Bytes } from './crypto'
import { clearMessages, messagesDb, openKept, sealKept } from './kept'
import { chosenComputer, COPY_DAYS, OFFLINE, readsOffline, type WebSession } from './session'

/**
 * The newest messages of the chats at the top, to read without a connection. Only when the person
 * turned it on in this browser. Photos and files are not in it.
 */

const CHATS = 20
const MESSAGES = 50
/** Raise it when older messages would break a chat. */
const FORMAT = 1
const SAVE_AFTER = 30_000
const NAME = 'messages'

interface Stored {
  format: number
  at: number
  chats: KeptMessages[]
}

/** What goes away by itself, or is only for who asks for it, must not stay behind here. */
const keeps = (m: Message): boolean =>
  m.kind !== 'view_once' &&
  m.kind !== 'secret' &&
  !m.deleted &&
  !m.id.startsWith('pending:') &&
  m.status !== 'pending'

/** `before` is what was kept, for a chat that was not loaded again yet. */
export function messagesOf(
  s: AppState,
  now: number,
  before: readonly KeptMessages[] = [],
): KeptMessages[] {
  return allConversations(s, now)
    .filter((c) => !c.archived && !c.chats.some((chat) => chat.locked || chat.disappearing))
    .slice(0, CHATS)
    .flatMap((c) => {
      const line = s.timelines[c.key]
      if (line?.status !== 'ready') return before.find((k) => k.key === c.key) ?? []
      const { from = 0, missed = Infinity } = line
      const messages = mergeTimeline(c.chatIds.map((id) => s.messages[id]))
        // Without a hole: what came in after something that was missed is not next to it.
        .filter((m) => m.timestamp >= from && m.timestamp <= missed)
        .slice(-MESSAGES)
        .filter(keeps)
      return messages.length > 0 ? { key: c.key, messages } : []
    })
}

let kept: KeptMessages[] = []
let saveNow: () => void = () => undefined

/** Puts what was kept in the chats, until they can be loaded. */
export async function showOffline(session: WebSession, host: string): Promise<void> {
  if (!readsOffline()) return
  const sealed = await messagesDb<Bytes | undefined>('readonly', (s) => s.get(NAME))
  if (!sealed) return
  try {
    const stored = JSON.parse(text(openKept(session, host, NAME, sealed))) as Stored
    const age = Date.now() - stored.at
    if (stored.format !== FORMAT || age < 0 || age > COPY_DAYS) throw new Error('Too old')
    kept = stored.chats
    useStore.getState().showKept(kept)
  } catch {
    await clearMessages()
  }
}

/** Keeps it up to date while the page is open. */
export function followOffline(session: WebSession, host: string): void {
  if (!leads(useStore.getState())) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = true
  saveNow = () => {
    clearTimeout(timer)
    timer = undefined
    const s = useStore.getState()
    if (!dirty || !readsOffline() || !s.loaded || s.copied || chosenComputer() !== host) return
    dirty = false
    kept = messagesOf(s, Date.now(), kept)
    const stored: Stored = { format: FORMAT, at: Date.now(), chats: kept }
    const sealed = sealKept(session, host, NAME, utf8(JSON.stringify(stored)))
    void messagesDb('readwrite', (db) => db.put(sealed, NAME))
  }
  useStore.subscribe((s, before) => {
    if (
      s.messages === before.messages &&
      s.timelines === before.timelines &&
      s.chats === before.chats
    )
      return
    dirty = true
    if (readsOffline()) timer ??= setTimeout(() => saveNow(), SAVE_AFTER)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveNow()
  })
}

export function setReadsOffline(on: boolean): void {
  localStorage.setItem(OFFLINE, on ? '1' : '0')
  if (on) return saveNow()
  kept = []
  void clearMessages()
}
