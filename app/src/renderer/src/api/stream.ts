import type { StreamEvent } from './types'
import type { StreamHandle, StreamHandlers } from './client'

const BACKOFF = [500, 1000, 2000, 4000]
/** For a computer that can be off for days, while the rest works without it. */
export const PATIENT = [500, 1000, 2000, 4000, 8000, 15_000, 30_000]

/** A connection that lived this long was fine, so the next one does not have to wait. */
const LIVED = 10_000

/** The part of a WebSocket that is used here, so that something else can take its place. */
export interface StreamSocket {
  onopen: (() => void) | null
  onmessage: ((message: { data: string }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
  close: () => void
}

/** WebSocket that reconnects with backoff and resumes from the last seen sequence number. */
export function openReconnectingStream(
  /** The URL, or a connection that was made already. A URL may need a fresh single-use ticket. */
  target: (lastSeq: number | undefined) => string | StreamSocket | Promise<string | StreamSocket>,
  handlers: StreamHandlers,
  backoff: readonly number[] = BACKOFF,
): StreamHandle {
  let socket: StreamSocket | null = null
  let closed = false
  let attempt = 0
  let lastSeq: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let openedAt: number | undefined

  const retry = (): void => {
    if (closed) return
    handlers.onStatus('closed')
    const lived = openedAt !== undefined && Date.now() - openedAt > LIVED
    openedAt = undefined
    const delay = lived ? 0 : (backoff[Math.min(attempt, backoff.length - 1)] ?? 4000)
    if (!lived) attempt += 1
    timer = setTimeout(connect, delay)
  }

  const connect = (): void => {
    timer = undefined
    if (closed) return
    handlers.onStatus('connecting')
    const to = target(lastSeq)
    if (to instanceof Promise) to.then((t) => open(t), retry)
    else open(to)
  }

  const open = (to: string | StreamSocket): void => {
    if (closed) {
      if (typeof to !== 'string') to.close()
      return
    }
    const ws: StreamSocket =
      typeof to === 'string' ? (new WebSocket(to) as unknown as StreamSocket) : to
    socket = ws
    ws.onopen = () => {
      attempt = 0
      openedAt = Date.now()
      handlers.onStatus('open')
    }
    ws.onmessage = (message) => {
      let event: StreamEvent
      try {
        event = JSON.parse(message.data) as StreamEvent
      } catch {
        return // Ignore malformed frames.
      }
      // A hello only moves the cursor when older events can no longer be replayed.
      const skip =
        event.type === 'hello' &&
        lastSeq !== undefined &&
        !(event.data as { resync?: boolean }).resync
      if (typeof event.seq === 'number' && !skip) lastSeq = event.seq
      try {
        handlers.onEvent(event)
      } catch (error) {
        // One bad event must not stop the stream, but it must not go unnoticed either.
        console.error('Could not handle an event', event.type, error)
      }
    }
    ws.onclose = retry
    ws.onerror = () => ws.close()
  }

  // Somebody looks again, or the network is back: no reason to sit out the pause.
  const wake = (): void => {
    if (timer === undefined || document.visibilityState !== 'visible') return
    clearTimeout(timer)
    attempt = 0
    connect()
  }
  const page = typeof document === 'undefined' ? undefined : document
  page?.addEventListener('visibilitychange', wake)
  if (page) window.addEventListener('online', wake)

  connect()
  return {
    close: () => {
      closed = true
      page?.removeEventListener('visibilitychange', wake)
      if (page) window.removeEventListener('online', wake)
      if (timer) clearTimeout(timer)
      socket?.close()
    },
  }
}
