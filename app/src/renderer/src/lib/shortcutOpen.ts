import { START_HASH, shortcutOf, type Shortcut } from '@shared/shortcuts'
import { useStore } from '@/store'
import { ALL_INBOXES } from './mail'
import { whenLoaded } from './sharedIn'
import { isWebVersion } from './web'

/** At the start of Atrium the mailboxes come a moment later. */
function whenMailLoaded(run: () => void): void {
  if (useStore.getState().mail.loaded) return run()
  // In a browser mail can be off or away. Its page says so, and the new mail opens when it is there.
  if (isWebVersion) useStore.getState().openMail()
  const stop = useStore.subscribe((s) => {
    if (!s.mail.loaded) return
    stop()
    run()
  })
}

const OPEN: Record<Shortcut, () => void> = {
  'new-chat': () => useStore.getState().openDialog({ type: 'new-chat' }),
  'new-mail': () => whenMailLoaded(() => useStore.getState().startMail({})),
  calendar: () => useStore.getState().setView('calendar'),
  mail: () => useStore.getState().openMail(ALL_INBOXES),
}

const open = (what: Shortcut): void => whenLoaded(OPEN[what])

/** Goes to what somebody chose on the icon of Atrium. The browser has it in the address. */
export function followShortcuts(): () => void {
  if (!isWebVersion) return window.atrium?.onShortcut?.(open) ?? (() => undefined)
  const take = (): void => {
    if (!location.hash.startsWith(START_HASH)) return
    const what = shortcutOf(location.hash)
    history.replaceState(history.state, '', location.pathname)
    if (what) open(what)
  }
  take()
  window.addEventListener('hashchange', take)
  return () => window.removeEventListener('hashchange', take)
}
