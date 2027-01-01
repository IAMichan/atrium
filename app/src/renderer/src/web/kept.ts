import { localDb } from '@/lib/localDb'
import { openCopy, sealCopy, type Bytes } from './crypto'
import type { WebSession } from './session'

/**
 * What this browser keeps next to the chat list (copy.ts) and that is too large for localStorage: the
 * profile photos (faces.ts) and, for who wants that, the newest messages (offline.ts). Sealed in the
 * same way, and it goes when the list goes.
 */

export interface KeptFace {
  path: string
  /** When it was last on the screen. */
  at: number
  sealed: Bytes
}

export const facesDb = localDb('atrium-faces', 'faces')
export const messagesDb = localDb('atrium-messages', 'messages')

const place = (host: string, name: string): string => `${host}|${name}`

export const sealKept = (session: WebSession, host: string, name: string, plain: Bytes): Bytes =>
  sealCopy(session.dataKey, place(host, name), plain)

/** Throws for what was made with another key, for another computer or under another name. */
export const openKept = (session: WebSession, host: string, name: string, sealed: Bytes): Bytes =>
  openCopy(session.dataKey, place(host, name), sealed)

export const clearMessages = (): Promise<unknown> => messagesDb('readwrite', (s) => s.clear())

export const clearKept = (): Promise<unknown> =>
  Promise.all([facesDb('readwrite', (s) => s.clear()), clearMessages()])
