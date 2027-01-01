import { chatList } from '@/lib/chatList'
import { countsAsUnread } from '@/lib/chats'
import { useStore } from '@/store'
import type { AppState } from '@/store/types'

/**
 * The number on the icon of Atrium, for when it is closed. The page counts while it is there. After
 * that only the service worker hears of a new message, so this leaves what it needs to count on:
 * how many are unread in which chat, and which chats do not count. Ids and numbers, no names.
 */

/** sw.js knows this name too. */
const UNREAD = 'atrium-unread'

export interface Unread {
  /** How many are unread, by the id of the chat. */
  by: Record<string, number>
  /** The chats that are muted, archived and so on. */
  quiet: string[]
}

export function unreadOf(
  { chats, labels, prefs }: Pick<AppState, 'chats' | 'labels' | 'prefs'>,
  now: number,
): Unread {
  const unread: Unread = { by: {}, quiet: [] }
  for (const chat of chatList(chats).all) {
    if (!countsAsUnread(chat, labels, now, prefs.channelsInInbox)) unread.quiet.push(chat.id)
    else if (chat.unread_count > 0) unread.by[chat.id] = chat.unread_count
  }
  return unread
}

/** Whether the page knows how many there are, and hears of new ones. */
export const countsHere = (s: AppState): boolean => s.loaded && !s.copied && s.streamOpen

export function followUnread(): () => void {
  if (!('caches' in window) || !('setAppBadge' in navigator)) return () => undefined
  const keep = (): void => {
    const s = useStore.getState()
    if (document.visibilityState !== 'hidden' || !s.loaded || s.copied) return
    const body = JSON.stringify(unreadOf(s, Date.now()))
    void caches
      .open(UNREAD)
      .then((cache) => cache.put('/unread', new Response(body)))
      .catch(() => undefined)
  }
  document.addEventListener('visibilitychange', keep)
  const stop = useStore.subscribe((s, before) => {
    if (s.chats !== before.chats || s.labels !== before.labels) keep()
  })
  return () => {
    document.removeEventListener('visibilitychange', keep)
    stop()
  }
}

/** For who signs out. */
export async function forgetUnread(): Promise<void> {
  await Promise.all([
    'caches' in window && caches.delete(UNREAD),
    navigator.clearAppBadge?.(),
  ]).catch(() => undefined)
}
