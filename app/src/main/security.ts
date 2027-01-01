import { session, shell, type Session, type WebContents } from 'electron'
import { buildCsp } from '../shared/csp'
import { leadsInside } from './util/insideNetwork'
import { isTrustedPage } from './util/urls'

/** Writing to the clipboard; reading it is another permission. */
const COPY = 'clipboard-sanitized-write'
const ALLOWED = new Set([COPY, 'media', 'display-capture', 'screen-wake-lock'])

const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

export function openExternalSafely(url: string): void {
  try {
    if (EXTERNAL_PROTOCOLS.has(new URL(url).protocol)) void shell.openExternal(url)
  } catch {
    // Ignore malformed URLs.
  }
}

/**
 * Blocks navigation away from the app and sends window.open targets to the browser. The app's own
 * pages stay allowed: a reload is a navigation to the same page, and blocking it half way would
 * cancel the load in flight and leave the window blank.
 */
export function lockDownNavigation(contents: WebContents, ownOrigins: string[]): void {
  contents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (isTrustedPage(url, ownOrigins)) return
    event.preventDefault()
    openExternalSafely(url)
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

/**
 * Default session: everything is denied except, for the app's own pages, the microphone (voice
 * messages, calls), the camera (video calls), a screen that the person picks to share in a call
 * (shareScreen.ts), keeping the screen on (renderer/src/lib/awake.ts) and putting text or an image on the clipboard. Where the computer is only counts
 * right after the person allowed that (whereAmI.ts). Reading the clipboard stays denied.
 * In dev, Vite serves the page, so add the CSP here. `coreUrl` is where the core is now.
 */
export function hardenDefaultSession(
  dev: boolean,
  ownOrigins: string[],
  mayLocate: () => boolean,
  coreUrl: () => string | null,
): void {
  const ses = session.defaultSession
  const own = (url: string): boolean => isTrustedPage(url, ownOrigins)
  const allowed = (permission: string): boolean =>
    ALLOWED.has(permission) || (permission === 'geolocation' && mayLocate())
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(own(details.requestingUrl) && allowed(permission))
  })
  ses.setPermissionCheckHandler(
    (_wc, permission, origin, details) =>
      own(details.requestingUrl || origin) && allowed(permission),
  )
  keepPicturesOutside(ses, (url) => own(url) || new URL(url).origin === coreUrl())
  if (!dev) return
  ses.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [buildCsp(true)],
      },
    })
  })
}

/**
 * The only pictures from elsewhere in a page of Atrium are those in a mail, and whoever sent it chose
 * their addresses. They may not reach this computer or its network, where a request alone can do
 * something. This also sees where a server sends a picture on to.
 */
function keepPicturesOutside(ses: Session, mine: (url: string) => boolean): void {
  const names = {
    proxy: (url: string) => ses.resolveProxy(url),
    addresses: async (host: string) =>
      (await ses.resolveHost(host)).endpoints.map((e) => e.address),
  }
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (details.resourceType !== 'image' || mine(details.url)) return callback({})
    void leadsInside(details.url, names).then((cancel) => callback({ cancel }))
  })
}
