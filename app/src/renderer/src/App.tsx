import { td, uiLanguage } from '@/lib/i18n'
import { useEffect } from 'react'
import { chatList } from '@/lib/chatList'
import { Closed, ErrorBoundary, OverlayBoundary } from '@/components/ErrorBoundary'
import { AppLogo } from '@/components/AppLogo'
import { LogoLoading } from '@/components/LogoLoading'
import { useActiveConversation } from '@/hooks/useConversations'
import { useHere } from '@/hooks/useHere'
import { usePhone } from '@/hooks/useNarrow'
import { useReadNotifications } from '@/hooks/useReadNotifications'
import { useShortcuts } from '@/features/useShortcuts'
import { useViewing } from '@/hooks/useViewing'
import { inUse } from '@/lib/appLock'
import { busyHere, whenBusy } from '@/lib/front'
import { tellBusy } from '@/lib/busy'
import { unreadBadgeTotal } from '@/lib/chats'
import { followReplies } from '@/lib/repliesAhead'
import { flushDrafts, watchPrefs, type TextSize } from '@/lib/prefs'
import { isEventLink, openEventLink } from '@/lib/openEventLink'
import { openNotifiedChat } from '@/lib/openNotified'
import { applyTheme, watchSystemTheme } from '@/lib/theme'
import { finishSending } from '@/lib/leave'
import { useStore } from '@/store'
import { useCalls } from '@/calls'
import { later } from '@/lib/later'
import { isExtra, isPane, leads } from '@/lib/page'
import { isOver, isSplit, useSplit } from '@/lib/split'
import { AgentRequests, AgentWaiting } from './features/AgentRequests'
import { EventAlerts } from './features/calendar/EventAlerts'
import { Handsfree } from './features/Handsfree'
import { MailBridge } from './features/mail/MailBridge'
import { SharedIn } from './features/SharedIn'
import { KeyboardHost } from './features/keyboard/Host'
import { Overlays } from './features/Overlays'
import { ApprovalRequests } from './features/sync/ApprovalRequests'
import { WebMailRequest } from './features/sync/WebMailRequest'
import { SyncBridge } from './features/sync/SyncBridge'
import { ChatPane, Shell, TitleBar } from './features/Shell'
import { ExtraPage } from './features/ExtraPage'
import { Split } from './features/Split'
import { UpdateNotice } from './features/UpdateNotice'
import { isWebVersion } from '@/lib/web'
import { isPhoneApp, tellPhone } from '@/web/phone'

const Calls = later(() => import('./features/Calls').then((m) => m.Calls))

const closeDialog = (): void => useStore.setState({ dialog: null })
const MailDialogs = later(
  () => import('./features/mail/MailDialogs').then((m) => m.MailDialogs),
  () => <Closed close={closeDialog} />,
)

const CalendarDialogs = later(
  () => import('./features/calendar/CalendarDialogs').then((m) => m.CalendarDialogs),
  () => <Closed close={closeDialog} />,
)

const ZOOM: Record<TextSize, number> = { small: 0.9, normal: 1, large: 1.12, huge: 1.25 }

export function App() {
  useShortcuts()
  const status = useStore((s) => s.coreStatus)
  const loaded = useStore((s) => s.loaded)
  const solo = useStore((s) => s.soloKey !== null)
  const main = useStore(leads)
  useEffect(() => (main ? followReplies() : undefined), [main])
  const split = useSplit(isSplit)
  // Such as adding an account, which the page of the window does itself.
  const over = useStore((s) => s.coreStatus === 'failed' || isOver(s.view))
  const phone = usePhone()
  // Whether this page itself shows the side bar: beside each other, the pages have their own.
  const inRail =
    !phone && status !== 'failed' && (status !== 'connecting' || loaded) && (!split || over)
  const mailDialog = useStore((s) => !!s.dialog?.type.startsWith('mail-'))
  const calendarDialog = useStore((s) => !!s.dialog?.type.startsWith('calendar-'))
  const calls = useCalls(
    (s) => !!s.mine || !!s.starting || !!s.over || Object.keys(s.calls).length > 0,
  )
  return (
    <div className="app">
      <TitleBar />
      {main && (
        <ErrorBoundary>
          <AgentWaiting />
        </ErrorBoundary>
      )}
      {status === 'failed' ? (
        <CoreFailed />
      ) : status === 'connecting' && !loaded && !split ? (
        <Starting />
      ) : solo ? (
        <div className="shell solo">
          <ChatPane />
        </div>
      ) : split && !over ? null : (
        <Shell />
      )}
      {!solo && !isPane && <Split hidden={over} />}
      {isExtra && <ExtraPage />}
      {main && (
        <>
          <ErrorBoundary>
            <EventAlerts />
          </ErrorBoundary>
          <ErrorBoundary>
            <UpdateNotice inRail={inRail} />
          </ErrorBoundary>
          <ErrorBoundary>
            <AgentRequests />
          </ErrorBoundary>
          <ErrorBoundary>
            <ApprovalRequests />
          </ErrorBoundary>
          <ErrorBoundary>
            <WebMailRequest />
          </ErrorBoundary>
          <ErrorBoundary>
            <Handsfree />
          </ErrorBoundary>
        </>
      )}
      {!solo && mailDialog && (
        <OverlayBoundary close={closeDialog}>
          <MailDialogs />
        </OverlayBoundary>
      )}
      {!solo && calendarDialog && (
        <OverlayBoundary close={closeDialog}>
          <CalendarDialogs />
        </OverlayBoundary>
      )}
      <Overlays />
      <KeyboardHost />
      {/* Not in a boundary of its own: a call that goes on without its window cannot be ended. */}
      {calls && <Calls />}
      <ErrorBoundary>
        <SyncBridge />
      </ErrorBoundary>
      <SystemHooks />
      {!solo && (
        <>
          <ErrorBoundary>
            <MailBridge />
          </ErrorBoundary>
          {main && (
            <ErrorBoundary>
              <SharedIn />
            </ErrorBoundary>
          )}
        </>
      )}
    </div>
  )
}

function Starting() {
  return (
    <div className="stage" role="status" aria-label="Starting Atrium">
      <LogoLoading />
    </div>
  )
}

function CoreFailed() {
  const message = useStore((s) => s.coreMessage)
  return (
    <div className="stage" role="alert">
      <AppLogo size={52} />
      <h1>Atrium could not start</h1>
      <p>
        The part that talks to your networks did not start. Your messages are still on this
        computer.
      </p>
      {message && <code>{td(message)}</code>}
      <button className="btn primary" onClick={() => void useStore.getState().retryCore()}>
        Try again
      </button>
    </div>
  )
}

/**
 * Keeps the world outside React in step: theme, badge, notifications and read state. A component
 * of its own, because it follows every chat: as a hook in App each message rendered the whole app.
 */
function SystemHooks(): null {
  const theme = useStore((s) => s.prefs.theme)
  useEffect(() => {
    applyTheme(theme)
    window.atrium?.setTheme(theme)
    // Not in an older desktop shell or in the browser.
    window.atrium?.setLanguage?.(uiLanguage)
    if (theme !== 'system') return
    return watchSystemTheme(() => {
      applyTheme('system')
      // Re-render the parts that show which theme is active.
      useStore.setState((s) => ({ prefs: { ...s.prefs } }))
    })
  }, [theme])

  const zoom = useStore((s) => ZOOM[s.prefs.textSize])
  useEffect(() => {
    if (window.atrium) {
      window.atrium.setZoom(zoom)
      // The window buttons of macOS do not grow along (styles/titlebar.css).
      document.documentElement.style.setProperty('--page-zoom', String(zoom))
    }
    // A page cannot zoom its own tab, so in the browser the text itself grows.
    else document.documentElement.style.setProperty('--text-scale', String(zoom))
  }, [zoom])
  useEffect(() => watchPrefs((prefs) => useStore.setState({ prefs })), [])
  useEffect(tellBusy, [])

  // A held message goes out when the app closes, not into the void.
  useEffect(() => {
    const flush = (): void => {
      useStore.getState().flushHeld()
      flushDrafts()
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [])

  // The app asks for the same before it stops the core, and waits for it.
  useEffect(() => window.atrium?.onLeave?.(finishSending), [])

  const main = useStore(leads)
  const chats = useStore((s) => s.chats)
  const labels = useStore((s) => s.labels)
  const channels = useStore((s) => s.prefs.channelsInInbox)
  const unread = unreadBadgeTotal(chatList(chats).all, labels, Date.now(), channels)
  // Until the chats are there the icon keeps what it had, which is newer than the list of last time.
  const counted = useStore((s) => s.loaded && !s.copied)
  useEffect(() => {
    if (!main) return
    if (!isWebVersion) {
      window.atrium?.setBadgeCount(unread)
      return
    }
    if (!counted) return
    // On the icon of a page that was put on the home screen or in the taskbar (web/unread.ts).
    void navigator.setAppBadge?.(unread).catch(() => undefined)
    tellPhone('badge', { count: unread })
    if (!isPhoneApp()) return
    // The app counts on by itself while the page sleeps, so it starts from what is right.
    const leave = (): void => {
      if (document.hidden && useStore.getState().streamOpen) tellPhone('badge', { count: unread })
    }
    document.addEventListener('visibilitychange', leave)
    return () => document.removeEventListener('visibilitychange', leave)
  }, [unread, main, counted])

  useEffect(
    () =>
      window.atrium?.onNotificationClick((id) => {
        const s = useStore.getState()
        if (/^mail(box)?:/.test(id)) s.openMailLink(id)
        else if (isEventLink(id)) void openEventLink(id)
        // Work of an agent does not always belong to a chat.
        else if (id) openNotifiedChat(id)
      }),
    [],
  )

  useViewing()
  useHere()
  useReadNotifications()

  // Messages that arrive in the open conversation are read as soon as somebody looks at the window.
  const active = useActiveConversation()
  const view = useStore((s) => s.view)
  // After a jump to an old message the new ones are not on the screen yet.
  const held = useStore((s) => s.unreadHeld)
  const key =
    view === 'inbox' && active && active.unread > 0 && active.key !== held ? active.key : null
  useEffect(() => {
    if (!key) return
    const read = (): void => {
      // With the mouse on another screen this gave a notification, which reading would take away.
      if (inUse() && busyHere()) useStore.getState().markConversationRead(key)
    }
    read()
    window.addEventListener('focus', read)
    const stop = whenBusy(read)
    return () => {
      window.removeEventListener('focus', read)
      stop()
    }
  }, [key])
  return null
}
