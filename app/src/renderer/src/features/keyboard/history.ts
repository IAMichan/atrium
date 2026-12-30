import { getClient } from '@/api/session'
import type { Message } from '@/api/types'
import { useStore } from '@/store'
import { Phrases } from './phrases'
import { words } from './wordStore'

/** Your own messages, the newest first. More of them say little more about how you write now. */
const PAGES = 6
const PAGE = 100
/** Somebody who types all day also gets what they wrote since. */
const FRESH_MS = 30 * 60 * 1000
/** A pasted text is not how somebody types. */
const LONGEST = 400

export const phrases = new Phrases()

let of: unknown = null
let at = -Infinity

const dayAfter = (time: number): string => {
  const day = new Date(time)
  day.setDate(day.getDate() + 1)
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-')
}

/**
 * Reads what you wrote in all your chats, so the keyboard knows your own words and sentences from
 * the first day. It asks your own Atrium for it, and keeps it only until the app closes.
 */
export async function readHistory(): Promise<void> {
  const client = getClient()
  if (of === client && Date.now() - at < FRESH_MS) return
  of = client
  at = Date.now()
  const mine = new Map<string, Message>()
  try {
    for (let page = 0; page < PAGES; page++) {
      const oldest = Math.min(...[...mine.values()].map((m) => m.timestamp))
      const older = page ? ` before:${dayAfter(oldest)}` : ''
      const found = await client.search(`from:me${older}`, { limit: PAGE, contacts: false })
      const known = mine.size
      for (const m of found.messages) mine.set(m.id, m)
      if (found.messages.length < PAGE || mine.size === known) break
    }
  } catch {
    // Offline: with what there is, and again the next time.
    at = -Infinity
  }
  if (of !== client) return
  // What is on the screen can be newer.
  for (const list of Object.values(useStore.getState().messages))
    for (const m of list) if (m.sender.is_me) mine.set(m.id, m)
  const texts = [...mine.values()]
    .filter((m) => (m.kind === 'text' || m.kind === 'media') && !m.deleted && !m.agent)
    .filter((m) => m.text && m.text.length <= LONGEST)
    .map((m) => m.text)
  phrases.read(texts)
  words.useHistory(texts)
}
