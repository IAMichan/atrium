import { AppLogo } from '@/components/AppLogo'
import { Spinner } from '@/components/Spinner'
import { useEffect } from 'react'
import { PageBoundary } from '@/components/ErrorBoundary'
import { LoadFailed } from '@/components/LoadFailed'
import { useActiveConversation } from '@/hooks/useConversations'
import { useLock } from '@/lib/appLock'
import { formatShortcut } from '@/lib/keys'
import { later } from '@/lib/later'
import { isExtra, isPane } from '@/lib/page'
import { openPanes, useSplit } from '@/lib/split'
import { usePhone } from '@/hooks/useNarrow'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { mailBeside } from '@/store/selectors'
import { Inbox } from './Inbox'
import { isPhoneApp } from '@/web/phone'
import { OnComputerOnly } from './OnComputerOnly'
import { ProxyBanner } from './ProxyBanner'
import { Rail } from './Rail'
import { usePlaceTitle } from './placeTitle'
import { SampleBanner, SampleOnly } from './Sample'
import { useOtherComputer } from './sync/elsewhere'

const Conversation = later(() => import('./Conversation').then((m) => m.Conversation), LoadFailed)

const Settings = later(() => import('./Settings').then((m) => m.Settings), LoadFailed)
const AddAccount = later(() => import('./AddAccount').then((m) => m.AddAccount), LoadFailed)
const MoveAccounts = later(() => import('./MoveAccounts').then((m) => m.MoveAccounts), LoadFailed)
const StatusPage = later(() => import('./Status').then((m) => m.StatusPage), LoadFailed)
const StatsPage = later(() => import('./stats/StatsPage').then((m) => m.StatsPage), LoadFailed)
const TodayPage = later(() => import('./TodayPage').then((m) => m.TodayPage), LoadFailed)
const CalendarPage = later(
  () => import('./calendar/CalendarPage').then((m) => m.CalendarPage),
  LoadFailed,
)
const AllFiles = later(() => import('./AllFiles').then((m) => m.AllFiles), LoadFailed)
const CallsPage = later(() => import('./CallsPage').then((m) => m.CallsPage), LoadFailed)
const CommunitiesPage = later(
  () => import('./CommunitiesPage').then((m) => m.CommunitiesPage),
  LoadFailed,
)
const AskPage = later(() => import('./AskPage').then((m) => m.AskPage), LoadFailed)
const MailPage = later(() => import('./mail/MailPage').then((m) => m.MailPage), LoadFailed)
const InboxMail = later(() => import('./mail/InboxMail').then((m) => m.InboxMail), LoadFailed)

/** The drag area at the top of the window. A window beside the main one names what it shows here. */
export function TitleBar() {
  const solo = useStore((s) => s.soloKey !== null)
  const active = useActiveConversation()
  const place = usePlaceTitle()
  const pane = useSplit((s) => openPanes(s).find((p) => p.id === s.focused)?.title)
  // The name of a window is in the taskbar, also while it is locked.
  const locked = useLock((s) => s.locked)
  const beside = isExtra && !isPane
  const title = locked ? undefined : solo ? active?.title : beside ? pane || place : undefined
  useEffect(() => {
    document.title = title ? `${title} · Atrium` : 'Atrium'
  }, [title])
  return (
    <div className="titlebar">
      {/* A browser, and a system that manages the windows, shows the title itself. */}
      {title && window.atrium?.titleBar && <span className="titlebar-title truncate">{title}</span>}
    </div>
  )
}

function EmptyThread() {
  const phone = usePhone()
  return (
    <main className="thread">
      <div className="empty">
        <AppLogo size={44} />
        <h2>Pick a conversation</h2>
        {phone ? (
          <button className="btn" onClick={() => useStore.getState().closeConversation()}>
            Back to all chats
          </button>
        ) : (
          <p>
            Or press <span className="kbd">{formatShortcut(['mod', 'K'])}</span> to jump to anyone.
          </p>
        )}
      </div>
    </main>
  )
}

/** The open chat. Another chat may work when this one does not. */
export function ChatPane() {
  const key = useStore((s) => s.activeKey)
  const solo = useStore((s) => s.soloKey)
  const noAccounts = useStore((s) => s.loaded && Object.keys(s.accounts).length === 0)
  if (!key && !solo && !noAccounts) return <EmptyThread />
  return (
    <PageBoundary resetKey={key}>
      <Conversation />
    </PageBoundary>
  )
}

export function Shell() {
  const view = useStore((s) => s.view)
  const status = useStore((s) => s.coreStatus)
  const agentLogin = useStore((s) => s.agentLogin?.id)
  const elsewhere = useOtherComputer()
  const sample = useStore((s) => s.sample)
  const finding = useStore((s) => s.side?.type === 'find')
  const phone = usePhone()
  // On a phone the list waits behind the chat, so there is nothing to hide.
  const wide = useStore((s) => s.inboxHidden && s.activeKey !== null) && !phone
  const mailOpen = useStore(mailBeside)
  const mailShown = useStore((s) => s.mail.composing ?? s.mail.openId)
  const chatOpen = useStore((s) => s.view === 'inbox' && !!s.activeKey) || mailOpen
  const firstRun = useStore((s) => s.loaded && Object.keys(s.accounts).length === 0)
  const classes = [
    'shell',
    finding && 'find-open',
    chatOpen && 'chat-open',
    firstRun && 'first-run',
  ]
  return (
    <>
      {/* Beside the chats the side bar says it (Rail.tsx). */}
      {phone && status !== 'ready' && (
        <div className="banner" role="status">
          <Spinner /> The core stopped and is starting again. Your messages are safe.
        </div>
      )}
      <ProxyBanner />
      <SampleBanner />
      <div className={classes.filter(Boolean).join(' ')}>
        <Rail />
        <PageBoundary resetKey={view}>
          {sample && (view === 'add-account' || view === 'move-accounts') ? (
            <main className="stage">
              <SampleOnly />
            </main>
          ) : ((elsewhere || isPhoneApp()) && view === 'add-account') ||
            ((elsewhere || isWebVersion) && view === 'move-accounts') ? (
            <OnComputerOnly />
          ) : view === 'add-account' ? (
            <AddAccount key={agentLogin} />
          ) : view === 'move-accounts' ? (
            <MoveAccounts key={agentLogin} />
          ) : view === 'settings' ? (
            <Settings />
          ) : view === 'mail' ? (
            <MailPage />
          ) : view === 'today' ? (
            <TodayPage />
          ) : view === 'calendar' ? (
            <CalendarPage />
          ) : view === 'files' ? (
            <AllFiles />
          ) : view === 'calls' ? (
            <CallsPage />
          ) : view === 'communities' ? (
            <CommunitiesPage />
          ) : view === 'ask' ? (
            <AskPage />
          ) : view === 'status' ? (
            <StatusPage />
          ) : view === 'stats' ? (
            <StatsPage />
          ) : (
            <>
              {!wide && <Inbox />}
              {mailOpen ? (
                <PageBoundary resetKey={mailShown}>
                  <InboxMail />
                </PageBoundary>
              ) : (
                <ChatPane />
              )}
            </>
          )}
        </PageBoundary>
      </div>
    </>
  )
}
