import { conversationByKey, isShutKey } from '@/store/selectors'
import { whenThere } from '@/lib/openNotified'
import { leads } from '@/lib/page'
import { isPhone } from '@/lib/screen'
import { placeOf, returnTo, type Place } from '@/lib/trail'
import { useStore } from '@/store'
import { isInstalled } from './installed'
import { LAST_PAGE, readsOffline } from './session'

/**
 * A phone stops Atrium on the home screen when another app needs the memory. Whoever comes back soon
 * after that did not close anything, so the chat or page that was open is there again, as it is when
 * the phone did let it live. Only which one it was is kept, and nothing of what is in it.
 */

const KEEP_MS = 30 * 60_000
/** The chats come in after the page. Later than this somebody is doing something else. */
const WAIT_MS = 5000

interface Kept {
  at: number
  place: Place
}

const wanted = (): boolean => isInstalled() && isPhone() && leads(useStore.getState())

/** The page that is open, or null for one that nobody has to come back to. */
function openNow(): Place | null {
  const s = useStore.getState()
  // Which mail was open is not in here: only its list comes back.
  const { mail: _mail, ...place } = placeOf(s)
  if (place.view === 'inbox' && !place.key && !place.community) return null
  if (!place.key) return place
  // A locked chat asks for its passcode, which nobody expects at the start.
  const chat = conversationByKey(s, place.key, Date.now())
  return chat && !chat.chats.some((c) => c.locked) ? place : null
}

/** Keeps what is open when Atrium goes to the background: the phone does not say when it stops it. */
export function followLastPage(): () => void {
  const look = (): void => {
    try {
      const place = document.visibilityState === 'hidden' && wanted() ? openNow() : null
      if (!place) return localStorage.removeItem(LAST_PAGE)
      localStorage.setItem(LAST_PAGE, JSON.stringify({ at: Date.now(), place } satisfies Kept))
    } catch {
      // No room: the next start shows the list.
    }
  }
  document.addEventListener('visibilitychange', look)
  return () => document.removeEventListener('visibilitychange', look)
}

function takeLastPage(): Place | null {
  try {
    const raw = localStorage.getItem(LAST_PAGE)
    localStorage.removeItem(LAST_PAGE)
    const { at, place } = JSON.parse(raw ?? 'null') as Kept
    const age = Date.now() - at
    return age >= 0 && age < KEEP_MS && typeof place.view === 'string' ? place : null
  } catch {
    return null
  }
}

/** Opens it again. What an address asks for goes first, such as the chat of a notification. */
export function openLastPage(): void {
  const place = takeLastPage()
  if (!place || !wanted() || location.hash) return
  // Without a network the list has more to show than a chat, unless its messages are here.
  if (!navigator.onLine && !readsOffline()) return
  const { key } = place
  if (!key) return void returnTo(place)
  const stop = whenThere(
    (s) => !isShutKey(s, key) && !!conversationByKey(s, key, Date.now()),
    () => {
      const s = useStore.getState()
      if (s.view === 'inbox' && !s.activeKey && !s.dialog) returnTo(place)
    },
  )
  setTimeout(stop, WAIT_MS)
}
