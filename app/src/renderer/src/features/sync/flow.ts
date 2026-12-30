import type { Mailbox } from '@/api/mail'
import type { Desk, MailAsk, MailState } from '@/lib/home'

/** What the map in Settings, Cloud and browser draws: what is where, and what of it shows on a screen. */

export type FlowKind = 'chats' | 'mail' | 'calendars'

export type FlowState =
  /** It shows on that screen. */
  | 'on'
  /** It does not, because of a choice, or because the computer is off. */
  | 'off'
  /** It could, once the person does something. */
  | 'ask'
  /** There is nothing to show. */
  | 'none'

export interface FlowItem {
  id: string
  name: string
  network?: string
  box?: Mailbox
  /** Why it cannot go to the Cloud. */
  stays?: string
  /** Opens the window that moves it to the Cloud. */
  move?: () => void
}

export interface FlowStream {
  kind: FlowKind
  state: FlowState
  items: FlowItem[]
  why?: string
  /** A switch. Without it the state follows from something else. */
  onChange?: (on: boolean) => Promise<void> | void
  act?: { label: string; run: () => Promise<void> | void }
}

export interface FlowPlace {
  id: string
  name: string
  cloud: boolean
  /** What it is, or how it is now. */
  note: string
  /** It cannot be reached, or is not turned on. */
  away?: boolean
  streams: FlowStream[]
}

/** How it goes with the mail of a computer in a browser that shows the Cloud. */
export type WebMailState =
  | 'with'
  | 'hidden'
  | 'away'
  | 'old'
  | 'ask'
  | 'waiting'
  | 'denied'
  /** An Atrium that cannot be asked: the switch is on that computer. */
  | 'switch'
  | 'apart'
  /** The mail of another computer shows. */
  | 'other'
  | 'empty'

export function webMailState(
  c: { id: string; mail: MailState; ask?: MailAsk; mailWith?: string; boxes: readonly unknown[] },
  cloud: { id: string; hasMail: boolean },
  desk: Desk | null,
): WebMailState {
  switch (c.mail) {
    case 'old':
      return 'old'
    case 'off':
      return c.ask === 'none' ? 'ask' : (c.ask ?? 'switch')
    case 'here':
      break
    default:
      return 'away'
  }
  if (c.boxes.length === 0) return 'empty'
  if (cloud.hasMail && c.mailWith !== cloud.id) return 'apart'
  if (desk?.state === 'hidden') return 'hidden'
  return desk?.id === c.id && desk.state === 'with' ? 'with' : 'other'
}

/** Where a wire starts and ends, in the box around the map. */
export interface Wire {
  key: string
  state: FlowState
  path: string
  x: number
  y: number
}

interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * The lines from what is on a place to the screen. Beside each other they bend to it. Under each
 * other, as on a phone, they go up along the side.
 */
export function wires(
  rows: readonly { key: string; state: FlowState; place: number; at: Rect }[],
  screen: Rect,
): Wire[] {
  const live = rows.filter((r) => r.state !== 'none')
  const beside = live.every((r) => r.at.right <= screen.left)
  return live.map(({ key, state, place, at }, i) => {
    const y = (at.top + at.bottom) / 2
    if (beside) {
      const x = at.right
      const height = screen.bottom - screen.top
      const to = screen.top + (height * (i + 1)) / (live.length + 1)
      const half = (screen.left - x) / 2
      return {
        key,
        state,
        x,
        y,
        path: `M${x} ${y}C${x + half} ${y} ${screen.left - half} ${to} ${screen.left} ${to}`,
      }
    }
    const x = at.left
    const side = screen.left + 8 + place * 6
    const bend = Math.min(8, x - side)
    return {
      key,
      state,
      x,
      y,
      path: `M${x} ${y}H${side + bend}Q${side} ${y} ${side} ${y - bend}V${screen.bottom}`,
    }
  })
}
