import '@/lib/paneBridge'
import '@/web/early'
import '@/lib/sampleEarly'
import '@fontsource-variable/inter'
import './styles/critical.css'
import { loadLanguage } from '@/lib/i18n'
import { painted } from '@/web/painted'
import { followNewAddress, isMoving } from '@/web/session-lite'

// Many texts are read once, when their file loads. So the language comes first, then the app.
const language = loadLanguage()
// When the cached inbox picture is already on screen, let the browser paint it first before
// executing the app bundle; otherwise start loading immediately without an extra frame wait.
const hasPicture =
  import.meta.env.VITE_ATRIUM_WEB === true && !!document.querySelector('#root > .app')
const first = hasPicture ? painted() : undefined
const start = (): Promise<unknown> => Promise.all([language, first]).then(() => import('./start'))
if (import.meta.env.VITE_ATRIUM_WEB !== true) void start()
else if (isMoving())
  void language
    .then(() => import('@/web/move'))
    .then(({ goOnMoving }) => goOnMoving())
    .then((left) => (left ? undefined : start()))
else if (!followNewAddress()) void start()
