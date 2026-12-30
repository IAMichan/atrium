import { useLock } from '@/lib/appLock'
import { useStore } from '.'
import { isShutKey } from './selectors'

/** Locked chats close again after this long in another app or window. */
const AWAY_MS = 60_000

/** The person typed the passcode: locked chats are there like any other, in this window. */
export function openLockedChats(): void {
  const { activeKey } = useStore.getState()
  const wasShut = !!activeKey && isShutKey(useStore.getState(), activeKey)
  useStore.setState({ lockedOpen: true })
  // It was open without its messages.
  if (wasShut) useStore.getState().openConversation(activeKey)
}

export function closeLockedChats(): void {
  const s = useStore.getState()
  if (!s.lockedOpen) return
  useStore.setState({ lockedOpen: false })
  if (s.activeKey && isShutKey(useStore.getState(), s.activeKey))
    // What lies over a chat can be about it.
    useStore.setState({
      lightbox: null,
      dialog: null,
      side: null,
      replyTo: null,
      editing: null,
      selection: null,
      past: null,
    })
}

/** Closes them when Atrium itself locks, and when the person is away for a while. */
export function startLockedChats(): void {
  let left = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (): void => {
    if (left > 0 && Date.now() - left >= AWAY_MS) closeLockedChats()
  }
  const leave = (): void => {
    if (left > 0) return
    left = Date.now()
    timer = setTimeout(look, AWAY_MS)
  }
  const back = (): void => {
    // A phone stops the clock of a page that is not on the screen, so look at the time as well.
    look()
    left = 0
    clearTimeout(timer)
  }
  window.addEventListener('blur', leave)
  window.addEventListener('focus', back)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leave()
    else if (document.hasFocus()) back()
    else look()
  })
  useLock.subscribe((s) => {
    if (s.locked) closeLockedChats()
  })
}
