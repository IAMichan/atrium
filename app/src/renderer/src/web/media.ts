import { isTouch } from '@/lib/screen'
import { concat, type Bytes } from './crypto-early'
import type { PhotoKeeper } from './faces'
import type { Tunnel } from './tunnel'

/** Where the page finds photos, videos and files. sw.js answers this address. */
export const MEDIA_BASE = '/~computer'

/** Files of chats, and those in a mail. */
export const FILE = /^\/v1\/(media\/|mail\/messages\/[^/]+\/files\/)/

interface MediaRequest {
  type: 'media'
  path: string
  range: string | null
}

/**
 * An <img> or <video> cannot use the tunnel by itself. A service worker takes those requests
 * and asks this page, which has the keys, for the bytes. The worker keeps nothing; the page does so
 * with profile photos (faces.ts).
 */
export async function serveMedia(
  tunnelFor: (path: string) => Tunnel,
  /** Where a file can be as well. */
  besides: () => Tunnel[] = () => [],
  /** The profile photos that this browser has already. */
  faces?: PhotoKeeper,
): Promise<void> {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined
  if (!workers) return // photos stay empty, everything else works
  workers.addEventListener('message', (e: MessageEvent<MediaRequest>) => {
    const port = e.ports[0]
    if (e.data?.type !== 'media' || !port || !FILE.test(e.data.path)) return
    const stop = new AbortController()
    port.onmessage = () => stop.abort()
    void answer(tunnelFor(e.data.path), besides(), e.data, port, stop.signal, faces)
  })
  workers.startMessages()
  await startWorker()
}

let starting: Promise<void> | null = null

/** Resolves when the worker takes the requests of this page. Early, so nobody waits for it later. */
export const startWorker = (): Promise<void> => (starting ??= start())

/** The chats go first on a slow line; what this fetches is for the next visit. */
const REFRESH_AFTER = 3000

/** Whether somebody types here with the keyboard of Atrium. The app itself is not there yet to ask. */
function ownKeyboard(): boolean {
  try {
    const prefs = JSON.parse(localStorage.getItem('atrium.prefs') ?? '{}') as {
      ownKeyboard?: boolean
    } | null
    return prefs?.ownKeyboard === true && isTouch()
  } catch {
    return false
  }
}

/** Lets the worker keep the newest version of the page. Not in the app, so a broken one heals too. */
export function refreshKept(): void {
  setTimeout(() => {
    const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined
    void workers?.ready.then(({ active }) =>
      active?.postMessage({
        type: 'refresh',
        language: document.documentElement.lang,
        keyboard: ownKeyboard(),
      }),
    )
  }, REFRESH_AFTER)
}

async function start(): Promise<void> {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined
  if (!workers) return
  try {
    const registered = workers.register('/sw.js')
    if (workers.controller) return void registered.catch(() => undefined) // it looks for a newer one
    await registered
    const { active } = await workers.ready
    if (workers.controller) return
    // The first visit, or a reload that went around the worker.
    await new Promise<void>((resolve) => {
      workers.addEventListener('controllerchange', () => resolve(), { once: true })
      active?.postMessage({ type: 'claim' })
      setTimeout(resolve, 3000)
    })
  } catch (error) {
    console.error('Photos and videos will not load', error)
  }
}

async function answer(
  tunnel: Tunnel,
  others: Tunnel[],
  { path, range }: MediaRequest,
  port: MessagePort,
  signal: AbortSignal,
  faces?: PhotoKeeper,
): Promise<void> {
  try {
    const keeper = !range && faces?.wants(path) ? faces : undefined
    const here = await keeper?.get(path)
    if (here) {
      const { type, data } = here
      const headers = [
        ['Content-Type', type],
        ['Content-Length', String(data.length)],
      ]
      port.postMessage({ status: 200, headers })
      port.postMessage({ data }, [data.buffer])
      return port.postMessage({ end: true })
    }
    const headers: Record<string, string> = range ? { Range: range } : {}
    const init = { method: 'GET', headers, signal }
    let res = await tunnel.fetch(path, init)
    for (const other of others) {
      if (res.status !== 404) break
      // One of them can be off, while the next one has it.
      if (other !== tunnel) res = await other.fetch(path, init).catch(() => res)
    }
    port.postMessage({ status: res.status, headers: [...res.headers] })
    const reader = res.body?.getReader()
    const parts: Bytes[] = []
    for (;;) {
      const next = await reader?.read()
      if (!next || next.done) break
      if (keeper) parts.push(next.value.slice()) // what goes to the worker is gone here
      port.postMessage({ data: next.value }, [next.value.buffer])
    }
    port.postMessage({ end: true })
    if (keeper && res.status === 200)
      keeper.put(path, { type: res.headers.get('Content-Type') ?? '', data: concat(...parts) })
  } catch {
    port.postMessage({ failed: true })
  }
}
