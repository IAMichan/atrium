import { showLook } from './look'

declare global {
  interface Window {
    /** Pre-opened relay WebSocket started before CSS/JS loads so TCP+WS overlaps with first paint. */
    __atriumEarlyWs?: { host: string; ws: WebSocket }
  }
}

// Start the relay WebSocket upgrade first — before theme/manifest work — so TCP+WS handshake
// overlaps with CSS parsing and first paint.
try {
  const host =
    sessionStorage.getItem('atrium.web.computer') ?? localStorage.getItem('atrium.web.computer')
  const raw =
    sessionStorage.getItem('atrium.web.session') ?? localStorage.getItem('atrium.web.session')
  if (host && raw && !location.hash.startsWith('#move-')) {
    const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/v1/relay/client`)
    ws.binaryType = 'arraybuffer'
    window.__atriumEarlyWs = { host, ws }
  }
} catch {
  // Storage blocked or WebSocket unavailable.
}

// A tiny script in the head of the page (vite.browser.config.mts). The browser waits for it before
// it draws anything, so nothing else belongs in here.
showLook()
