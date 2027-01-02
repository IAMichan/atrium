import type { Conversation } from '@/lib/merge'
import { useLock } from '@/lib/appLock'
import { useStore } from '@/store'
import { allConversations } from '@/store/selectors'
import { isPhoneApp, tellPhone, type PhoneChat } from './phone'

const MOST = 6
const WAIT_MS = 1500

/** The chats at the top of the inbox, without what the person put aside. */
export function recentChats(
  list: readonly Conversation[],
  hiddenAccounts: readonly string[],
): PhoneChat[] {
  return list
    .filter(
      (c) =>
        c.chats[0] &&
        c.kind !== 'channel' &&
        !c.archived &&
        !c.locked && // also while it is open: the widget stays when it closes
        !c.request &&
        !c.blocked &&
        !c.lowPriority &&
        c.snoozedUntil === null &&
        !c.accountIds.every((id) => hiddenAccounts.includes(id)),
    )
    .slice(0, MOST)
    .map((c) => ({ id: c.chats[0]!.id, title: c.title, unread: c.unread }))
}

/**
 * Tells the app for iPhone and iPad which chats are at the top, for the widget, Siri, the search of the
 * device and the menu of the icon. With a passcode on Atrium it tells no names.
 */
export function followRecents(): () => void {
  if (!isPhoneApp()) return () => undefined
  let told = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const tell = (): void => {
    timer = undefined
    const s = useStore.getState()
    const hide = useLock.getState().on || !!s.sample
    if (!hide && (!s.loaded || s.copied)) return // the list of last time is there already
    const chats = hide ? [] : recentChats(allConversations(s, Date.now()), s.prefs.hiddenAccounts)
    const now = JSON.stringify(chats)
    if (now !== told) tellPhone('recents', { chats })
    told = now
  }
  const soon = (): void => void (timer ??= setTimeout(tell, WAIT_MS))
  const stopStore = useStore.subscribe((s, old) => {
    if (
      s.chats !== old.chats ||
      s.contacts !== old.contacts ||
      s.loaded !== old.loaded ||
      s.copied !== old.copied ||
      s.prefs.hiddenAccounts !== old.prefs.hiddenAccounts
    )
      soon()
  })
  const stopLock = useLock.subscribe((l, old) => {
    if (l.on === old.on) return
    clearTimeout(timer)
    tell()
  })
  tell()
  return () => {
    clearTimeout(timer)
    stopStore()
    stopLock()
  }
}

/** Nobody is signed in, also after it was done from the computer: the device names and counts nothing. */
export function forgetRecents(): void {
  void navigator.clearAppBadge?.().catch(() => undefined)
  tellPhone('badge', { count: 0 })
  tellPhone('recents', { chats: [] })
}
