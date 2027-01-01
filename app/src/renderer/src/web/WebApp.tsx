import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { App } from '@/App'
import { LogoLoading } from '@/components/LogoLoading'
import { isPane, leads } from '@/lib/page'
import { watchWebUpdate } from '@/lib/webUpdate'
import { useStore } from '@/store'
import { followBackButton } from './backButton'
import { startFromCopy } from './copy'
import { leaveDoor } from './door'
import { followTheme, protectStorage } from './installed'
import { followLastPage } from './lastPage'
import { followMoved } from './moved'
import { followMainWindow } from './ownWindow'
import { followBar } from './phoneBar'
import { followRecents, forgetRecents } from './phoneRecents'
import { followNotifications } from './push'
import { loadSession, staysSignedIn } from './session-lite'
import { followShared, forgetOldShared } from './shared'
import { followUnread } from './unread'
import { followKeyboard } from './viewport'

/** Signed-out sign-in flow and computer picker: never loaded for signed-in fast starts. */
const WebAuth = lazy(() => import('./WebAuth').then((m) => ({ default: m.WebAuth })))

/** Atrium in the browser: what it is, sign in, reach one of your computers, and then the app itself. */
export function WebApp() {
  const [session, setSession] = useState(loadSession)
  // With a list from last time the app is there at once, and connects behind it.
  const [ready, setReady] = useState(() => !!session && startFromCopy(session))
  // Another window or a pane leaves what is about all chats to its tab.
  const [solo] = useState(() => !leads(useStore.getState()))
  const main = ready && !solo
  /** The computer that the person chose just now, here or in the settings. */
  const picked = useRef<string | null>(null)
  useEffect(followKeyboard, [])
  useEffect(followTheme, [])
  useEffect(followBar, [])
  useEffect(forgetOldShared, [])
  useEffect(() => (isPane ? undefined : solo ? followMainWindow() : watchWebUpdate()), [solo])
  useEffect(() => (main ? followBackButton() : undefined), [main])
  useEffect(() => (main ? followNotifications() : undefined), [main])
  useEffect(() => (main ? followShared() : undefined), [main])
  useEffect(() => (main ? followLastPage() : undefined), [main])
  useEffect(() => (main && staysSignedIn() ? followUnread() : undefined), [main])
  useEffect(() => {
    if (main && staysSignedIn()) void protectStorage()
  }, [main])
  useEffect(() => (main ? followRecents() : undefined), [main])
  useEffect(() => (main ? followMoved(picked.current) : undefined), [main])
  useEffect(() => {
    if (session) leaveDoor()
    else forgetRecents()
  }, [session])
  if (ready) return <App />
  return (
    <Suspense
      fallback={
        <div className="page-start">
          <div className="stage" role="status" aria-label="Loading">
            <LogoLoading />
          </div>
        </div>
      }
    >
      <WebAuth
        session={session}
        solo={solo}
        onSession={setSession}
        onPick={(id) => (picked.current = id)}
        onReady={() => setReady(true)}
      />
    </Suspense>
  )
}
