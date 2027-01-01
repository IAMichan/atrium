import {
  concat,
  fromBase64,
  offerChannelWebCrypto,
  text,
  toBase64,
  utf8,
  type Bytes,
  type EarlyChannel as Channel,
} from './crypto-early'
import type { WebSession } from './session-lite'

// The first steps of a connection to the computer (tunnel.ts). start.ts takes them while the
// browser still loads the app, so nothing of the app, and no text for a person, belongs in here.

const OPEN_WITHIN = 20_000
/** The server closes a connection it does not want with this plus an HTTP status. */
const REFUSED = 4000

const REQUEST = 1
const DATA = 2
const END = 3
const CANCEL = 4
const RESPONSE = 5
const HELLO = 8
const MORE = 10
const SINGLE = 11
const FLOW = 1
const LEAN = typeof DecompressionStream === 'undefined' ? 0 : 1

/** Why there is no line. Without a status nobody answered. */
export interface NoLine {
  status?: number
  reason?: string
}

export interface EarlyDispatch {
  (kind: number, id: number, content: Bytes): void
}

export interface Line {
  ws: WebSocket
  channel: Channel
  /** True when start.ts already sent HELLO and began prefetching bootstrap GETs on this socket. */
  helloSent?: boolean
  nextId?: number
  prefetched?: Map<string, Promise<Response>>
  /** Hands over message/close handling from early prefetch mode to Tunnel's Link. */
  attach?: (onMessage: EarlyDispatch, onClose: () => void) => void
}

/** What start.ts leaves for the app. */
export interface Early {
  host: string
  line: Promise<Line>
}

declare global {
  interface Window {
    atriumEarly?: Early
  }
}

function sendFrame(
  ws: WebSocket,
  channel: Channel,
  kind: number,
  id: number,
  content: Uint8Array = new Uint8Array(),
): void {
  const head = new Uint8Array(5)
  head[0] = kind
  new DataView(head.buffer).setUint32(1, id)
  ws.send(channel.seal(concat(head, content)))
}

interface PendingPrefetch {
  resolve: (res: Response) => void
  reject: (err: Error) => void
  status?: number
  headers?: Record<string, string>
  deflate?: boolean
  flow?: boolean
  chunks: Bytes[]
}

function makeResponse(
  data: Bytes,
  status: number,
  headers: Record<string, string>,
  deflate?: boolean,
): Response {
  const empty = [204, 205, 304].includes(status)
  const body = empty
    ? null
    : deflate
      ? new Response(data).body!.pipeThrough(new DecompressionStream('deflate-raw'))
      : data
  return new Response(body, { status, headers })
}

export type OfferFn = (
  dataKey: Uint8Array,
  host: string,
) => Promise<{ hello: Bytes; accept: (answer: Uint8Array) => Promise<Channel> } | null>

/**
 * Connects and agrees on keys. When `prefetch` paths are given (from start.ts), sends HELLO and
 * those GET requests immediately so fresh data arrives in parallel with JS parsing and React mount.
 */
export function openLine(
  session: WebSession,
  host: string,
  calm?: Promise<void>,
  prefetch?: readonly string[],
  offerFn: OfferFn = offerChannelWebCrypto,
): Promise<Line> {
  let offer: { hello: Bytes; accept: (answer: Uint8Array) => Promise<Channel> } | undefined
  let wsOpen = false
  let joinSent = false
  let helloSent = false
  // Run POST /v1/relay/pair in parallel with the WebSocket upgrade during startup prefetch so the
  // E2E client-hello round trip overlaps with TCP+WS setup (eliminating a full network RTT).
  const usePair = !!prefetch?.length && !calm && typeof fetch === 'function'
  let pairFallback = !usePair
  let pairedReady: { ticket: string; channel: Channel } | null = null
  const earlyWs = window.__atriumEarlyWs
  let ws: WebSocket
  if (
    earlyWs &&
    earlyWs.host === host &&
    (earlyWs.ws.readyState === WebSocket.CONNECTING || earlyWs.ws.readyState === WebSocket.OPEN)
  ) {
    delete window.__atriumEarlyWs
    ws = earlyWs.ws
    wsOpen = ws.readyState === WebSocket.OPEN
  } else {
    ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/v1/relay/client`)
    ws.binaryType = 'arraybuffer'
  }

  const maybeSend = (): void => {
    if (!wsOpen || !pairFallback) return
    if (!joinSent) {
      joinSent = true
      ws.send(JSON.stringify({ token: session.token, host }))
    }
    if (!helloSent && offer) {
      helloSent = true
      ws.send(offer.hello)
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (): void => {
      clearTimeout(timer)
      ws.onclose = ws.onerror = ws.onmessage = null
    }
    const fail = (why: NoLine = {}): void => {
      if (settled) return
      settled = true
      finish()
      ws.close()
      reject(Object.assign(new Error('No line'), why))
    }

    const startPrefetch = (channel: Channel): void => {
      if (!prefetch?.length || ws.readyState !== WebSocket.OPEN) {
        return resolve({ ws, channel })
      }
      // Immediately send HELLO and pipeline initial GETs while the app JS finishes loading.
      sendFrame(ws, channel, HELLO, 0, new Uint8Array([FLOW, LEAN]))
      const prefetched = new Map<string, Promise<Response>>()
      const pending = new Map<number, PendingPrefetch>()
      let nextId = 0
      for (const path of prefetch) {
        const id = ++nextId
        const promise = new Promise<Response>((res, rej) => {
          pending.set(id, { resolve: res, reject: rej, chunks: [] })
        })
        promise.catch(() => undefined) // consumed later by Tunnel or ignored on close
        prefetched.set(path, promise)
        sendFrame(
          ws,
          channel,
          REQUEST,
          id,
          utf8(JSON.stringify({ method: 'GET', path, single: true })),
        )
      }

      let forward: EarlyDispatch | null = null
      let onLinkClose: (() => void) | null = null
      const buffered: [number, number, Bytes][] = []
      let dead = false

      const closeAll = (): void => {
        if (dead) return
        dead = true
        for (const p of pending.values()) p.reject(new Error('No line'))
        pending.clear()
        onLinkClose?.()
      }

      const handle = (kind: number, id: number, content: Bytes): void => {
        const p = pending.get(id)
        if (!p) {
          if (forward) forward(kind, id, content)
          else buffered.push([kind, id, content])
          return
        }
        if (kind === SINGLE) {
          pending.delete(id)
          const end = content.indexOf(10)
          if (end < 0) return p.reject(new Error('No line'))
          const meta = JSON.parse(text(content.subarray(0, end))) as {
            status: number
            headers: Record<string, string>
            deflate?: boolean
          }
          p.resolve(
            makeResponse(content.subarray(end + 1), meta.status, meta.headers, meta.deflate),
          )
        } else if (kind === RESPONSE) {
          const meta = JSON.parse(text(content)) as {
            status: number
            headers: Record<string, string>
            deflate?: boolean
            flow?: boolean
          }
          p.flow = meta.flow
          p.status = meta.status
          p.headers = meta.headers
          p.deflate = meta.deflate
        } else if (kind === DATA) {
          p.chunks.push(content)
          // A large inbox may span several windows before Tunnel takes over.
          if (p.flow) {
            const count = new Uint8Array(4)
            new DataView(count.buffer).setUint32(0, content.byteLength)
            sendFrame(ws, channel, MORE, id, count)
          }
        } else if (kind === END) {
          pending.delete(id)
          const merged = p.chunks.length === 1 ? p.chunks[0]! : concat(...p.chunks)
          p.resolve(makeResponse(merged, p.status ?? 200, p.headers ?? {}, p.deflate))
        } else if (kind === CANCEL) {
          pending.delete(id)
          p.reject(new Error('No line'))
        }
      }

      ws.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
        try {
          const msg = channel.open(new Uint8Array(ev.data))
          const id = new DataView(msg.buffer).getUint32(1)
          handle(msg[0] ?? 0, id, msg.slice(5))
        } catch {
          ws.close()
          closeAll()
        }
      }
      ws.onclose = ws.onerror = closeAll

      const attach = (onMessage: EarlyDispatch, onClose: () => void): void => {
        forward = onMessage
        onLinkClose = onClose
        if (dead) return onClose()
        for (const [k, i, c] of buffered.splice(0)) onMessage(k, i, c)
      }

      resolve({ ws, channel, helloSent: true, nextId, prefetched, attach })
    }

    const maybeFinishPaired = (): void => {
      if (settled || !wsOpen || !pairedReady) return
      settled = true
      finish()
      ws.send(JSON.stringify({ token: session.token, ticket: pairedReady.ticket }))
      startPrefetch(pairedReady.channel)
    }

    const timer = setTimeout(fail, OPEN_WITHIN)
    ws.onerror = () => fail()
    ws.onclose = ({ code, reason }) =>
      fail(code > REFUSED ? { status: code - REFUSED, reason } : undefined)
    ws.onopen = () => {
      wsOpen = true
      if (pairedReady) maybeFinishPaired()
      else maybeSend()
    }
    const makeOffer = (): void => {
      void offerFn(session.dataKey, host).then(
        (built) => {
          if (settled) return
          if (!built) return fail({ reason: 'native_unavailable' })
          offer = built
          if (usePair) {
            void fetch('/v1/relay/pair', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${session.token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ host, hello: toBase64(built.hello) }),
            })
              .then(async (res) => {
                if (settled) return
                if (res.ok) {
                  const data = (await res.json()) as { ticket?: string; reply?: string }
                  if (data.ticket && data.reply) {
                    const channel = await built.accept(fromBase64(data.reply))
                    if (settled) return
                    pairedReady = { ticket: data.ticket, channel }
                    maybeFinishPaired()
                    return
                  }
                } else if (res.status === 401 || res.status === 403 || res.status === 404) {
                  const body = (await res.json().catch(() => null)) as {
                    error?: { code?: string }
                  } | null
                  const code = body?.error?.code
                  if (res.status !== 404 || code === 'host_offline') {
                    return fail({ status: res.status, reason: code })
                  }
                }
                pairFallback = true
                maybeSend()
              })
              .catch(() => {
                if (settled) return
                pairFallback = true
                maybeSend()
              })
          } else {
            maybeSend()
          }
        },
        () => fail(),
      )
    }
    if (calm) void calm.then(makeOffer)
    else makeOffer()

    ws.onmessage = (m: MessageEvent<ArrayBuffer>) => {
      if (!offer || !pairFallback) return fail() // an answer to nothing
      const data = new Uint8Array(m.data)
      finish()
      void offer.accept(data).then(
        (channel) => {
          if (settled) return
          settled = true
          startPrefetch(channel)
        },
        () => fail(),
      )
    }
  })
}
