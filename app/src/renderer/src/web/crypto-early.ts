import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'

/**
 * Minimal crypto subset for the early startup script (start.ts, line.ts, picture.ts):
 * no @noble/curves (Ed25519/X25519 BigInt math) and no Argon2id, keeping start.js tiny.
 * Uses native WebCrypto X25519 (<1ms off main thread), falling back to full crypto.ts only
 * on browsers without WebCrypto X25519.
 */

export type Bytes = Uint8Array<ArrayBuffer>

const encoder = new TextEncoder()
export const utf8 = (s: string): Bytes => encoder.encode(s)
export const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n))

export function toBase64(bytes: Uint8Array): string {
  const CHUNK = 8192
  if (bytes.length <= CHUNK) return btoa(String.fromCharCode(...bytes))
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)))
  return btoa(parts.join(''))
}

export function fromBase64(s: string): Bytes {
  const raw = atob(s)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
  return out
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  a.forEach((v, i) => (diff |= v ^ (b[i] ?? 0)))
  return diff === 0
}

const derive = (secret: Uint8Array, info: string): Uint8Array =>
  hkdf(sha256, secret, undefined, utf8(`atrium-sync/v1/${info}`), 32)

const NONCE = 24
const damaged = (): Error => new Error('Could not decrypt this')

function open(key: Uint8Array, blob: Uint8Array, aad: string): Bytes {
  if (blob.length < NONCE + 16) throw damaged()
  try {
    return new Uint8Array(
      xchacha20poly1305(key, blob.subarray(0, NONCE), utf8(aad)).decrypt(blob.subarray(NONCE)),
    )
  } catch {
    throw damaged()
  }
}

function seal(key: Uint8Array, plain: Uint8Array, aad: string): Bytes {
  const nonce = random(NONCE)
  return concat(nonce, xchacha20poly1305(key, nonce, utf8(aad)).encrypt(plain))
}

export const sealCopyEarly = (dataKey: Uint8Array, host: string, plain: Uint8Array): Bytes =>
  seal(derive(dataKey, 'browser-copy'), plain, `browser-copy|${host}`)
export const openCopyEarly = (dataKey: Uint8Array, host: string, blob: Uint8Array): Bytes =>
  open(derive(dataKey, 'browser-copy'), blob, `browser-copy|${host}`)

export interface EarlyChannel {
  seal: (plain: Uint8Array) => Bytes
  open: (sealed: Uint8Array) => Bytes
}

function counter(): () => Uint8Array {
  let n = 0n
  return () => {
    const nonce = new Uint8Array(NONCE)
    new DataView(nonce.buffer).setBigUint64(NONCE - 8, n++)
    return nonce
  }
}

/** Hardware-accelerated X25519 via WebCrypto; returns null if the browser lacks WebCrypto X25519. */
export async function offerChannelWebCrypto(
  dataKey: Uint8Array,
  host: string,
): Promise<{ hello: Bytes; accept: (answer: Uint8Array) => Promise<EarlyChannel> } | null> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  try {
    const pair = (await subtle.generateKey({ name: 'X25519' }, false, [
      'deriveBits',
    ])) as CryptoKeyPair
    const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
    const psk = derive(dataKey, 'relay')
    const mac = (side: string, ...keys: Uint8Array[]): Uint8Array =>
      hmac(sha256, psk, concat(utf8(`atrium-relay|${side}|${host}|`), ...keys))
    return {
      hello: concat(pub, mac('client', pub)),
      async accept(answer) {
        const pubHost = answer.slice(0, 32)
        if (answer.length !== 64 || !equal(answer.subarray(32), mac('host', pub, pubHost)))
          throw damaged()
        const peer = await subtle.importKey('raw', pubHost, { name: 'X25519' }, false, [])
        const shared = new Uint8Array(
          await subtle.deriveBits({ name: 'X25519', public: peer }, pair.privateKey, 256),
        )
        const root = derive(concat(shared, psk, sha256(utf8(host)), pub, pubHost), 'relay-root')
        const toHost = derive(root, 'relay-to-host')
        const toClient = derive(root, 'relay-to-client')
        const [out, into] = [counter(), counter()]
        return {
          seal: (plain) => new Uint8Array(xchacha20poly1305(toHost, out()).encrypt(plain)),
          open(sealed) {
            try {
              return new Uint8Array(xchacha20poly1305(toClient, into()).decrypt(sealed))
            } catch {
              throw damaged()
            }
          },
        }
      },
    }
  } catch {
    return null
  }
}
