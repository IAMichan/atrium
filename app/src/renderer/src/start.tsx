import '@/features/customize/early'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { startAppearance } from '@/features/customize/live'
import { startLock } from '@/features/lock/follow'
import { prefetchLater } from '@/lib/later'
import { watchArrowKeys } from '@/lib/arrowKeys'
import { stayAwake } from '@/lib/awake'
import { useCalls } from '@/calls'
import { isTouch } from '@/lib/screen'
import { allowHaptics, watchTicks } from '@/lib/haptics'
import { watchLongPress } from '@/lib/longPress'
import { startPrivacyScreen } from '@/lib/privacyScreen'
import { wantsToConnect } from '@/lib/sample'
import { followFront } from '@/lib/front'
import { useHands } from '@/lib/handsfree'
import { chooseBrowser, watchLinks } from '@/lib/openLink'
import { isPane, leads } from '@/lib/page'
import { isOver, isSplit, startSplit } from '@/lib/split'
import { isPhoneApp } from '@/web/phone'
import { reloadPage } from '@/lib/webUpdate'
import { watchSwipedLinks } from '@/lib/swipedLinks'
import { watchSpeech } from '@/lib/voiceText'
import { applyTheme } from '@/lib/theme'
import { AppBoundary } from '@/components/ErrorBoundary'
import { useStore } from '@/store'
import { followCopies } from '@/web/copied'
import { App } from './App'

if (!window.atrium) {
  // look-first.ts already applied theme/appearance before first paint; only subscribe to changes.
  startAppearance()
} else {
  applyTheme(useStore.getState().prefs.theme)
  startAppearance()
}
// Prefetch secondary feature CSS, Conversation chunk and optional fonts in idle once the inbox has painted.
prefetchLater(() => import('./styles/rest-css.css'))
prefetchLater(() => import('./features/Conversation'))
prefetchLater(() => import('@fontsource-variable/instrument-sans'))
prefetchLater(() => import('@fontsource-variable/jetbrains-mono'))
startLock()
startPrivacyScreen()
watchLongPress()
if (!window.atrium) followCopies()
allowHaptics(useStore.getState().prefs.haptics)
useStore.subscribe((s) => allowHaptics(s.prefs.haptics))
watchTicks()
chooseBrowser(useStore.getState().prefs.linkBrowser)
useStore.subscribe((s) => chooseBrowser(s.prefs.linkBrowser))
watchSwipedLinks()
watchLinks()
watchArrowKeys()
// A computer only sleeps later than a phone, and the app for iPhone and iPad goes on with the screen
// off, so there it is for who looks at a picture.
const sleeps = isTouch() && !isPhoneApp()
useCalls.subscribe(({ mine, starting, calls }) => {
  const call = mine && calls[mine.id]
  const pictures = !!mine?.camera || !!mine?.screen || !!call?.video || !!call?.peer_video
  stayAwake('call', sleeps ? !!mine || !!starting : pictures)
})
useHands.subscribe(({ on }) => stayAwake('hands', on && sleeps))
watchSpeech()
followFront(leads(useStore.getState()), () => {
  const s = useStore.getState()
  if (s.soloKey) return s.soloKey
  // The panes lie over this page, and tell what they show themselves.
  if (!isPane && isSplit() && !isOver(s.view)) return null
  if (s.view === 'mail') return 'mail'
  return s.view === 'inbox' ? s.activeKey : null
})
if (!isPane && !useStore.getState().soloKey)
  startSplit({ handsfree: () => useHands.getState().toggle(), reload: () => void reloadPage() })
// The title bar is part of the page around a pane, and some systems have their own.
if (window.atrium?.titleBar && !isPane) {
  document.documentElement.dataset.chrome = 'desktop'
  // macOS has its buttons at the left, above the rail (styles/titlebar.css).
  document.documentElement.dataset.controls = window.atrium.platform === 'darwin' ? 'left' : 'right'
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root')
const page = createRoot(root)
// Written out here, so the build sees that the app does not need this chunk.
if (import.meta.env.VITE_ATRIUM_WEB === true) {
  const hasPicture = !!document.querySelector('#root > .app')
  void Promise.all([
    import('@/web/WebApp'),
    import('@/web/session-lite'),
    import('@/web/copy'),
  ]).then(([{ WebApp }, { loadSession }, { startFromCopy }]) => {
    const session = loadSession()
    if (session) startFromCopy(session)
    const mount = (): void =>
      page.render(
        <StrictMode>
          <AppBoundary>
            <WebApp />
          </AppBoundary>
        </StrictMode>,
      )
    if (hasPicture) setTimeout(mount, 0)
    else mount()
  })
} else {
  page.render(
    <StrictMode>
      <AppBoundary>
        <App />
      </AppBoundary>
    </StrictMode>,
  )
  if (wantsToConnect()) useStore.getState().setView('add-account')
  void useStore.getState().connect()
}
