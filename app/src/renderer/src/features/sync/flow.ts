import type { Mailbox } from '@/api/mail'
import type { Account } from '@/api/types'
import type { Desk, MailAsk, MailState } from '@/lib/home'

/** What the map and the list in Settings, Accounts show: what is where, and what of it is on a screen. */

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
  /** The name on that network, which is the same on every computer. */
  handle?: string
  box?: Mailbox
  account?: Account
  /** Why it cannot go to the Cloud. */
  stays?: string
  /** Opens the window that moves it to the Cloud. */
  move?: () => void
  /** The person chooses whether it shows on that screen. */
  pick?: {
    on: boolean
    set: (on: boolean) => Promise<void>
    /** The same for this place alone, without a question about the others. */
    only?: (on: boolean) => Promise<void>
  }
}

/** It is not left out. */
export const isIn = (item: FlowItem): boolean => item.pick?.on !== false

/** The ids that are left out, with this one among them or not. */
export function toggled(ids: readonly string[], id: string, out: boolean): string[] {
  const rest = ids.filter((other) => other !== id)
  return out ? [...rest, id] : rest
}

/** How the line of a stream looks: without anything that may go, nothing flows. */
export const flows = ({
  state,
  items,
  waits,
  empty,
}: Pick<FlowStream, 'state' | 'items' | 'waits' | 'empty'>): FlowState =>
  empty
    ? 'none'
    : state === 'on' && (waits || (items.length > 0 && !items.some(isIn)))
      ? 'off'
      : state

/** An account that comes from more places is on the screen once. */
export function once(items: readonly FlowItem[]): FlowItem[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = item.network ? `${item.network}:${item.name}` : item.id
    return !seen.has(key) && seen.add(key)
  })
}

export interface FlowStream {
  kind: FlowKind
  state: FlowState
  items: FlowItem[]
  /** It is chosen, but that computer is off now. */
  waits?: boolean
  /** It is known that there is nothing, so there is no line. The switch stays. */
  empty?: boolean
  why?: string
  /** A switch. Without it the state follows from something else. */
  onChange?: (on: boolean) => Promise<void> | void
  /** Turns it on for the list, which first leaves out what would come along. */
  open?: (first: () => Promise<void>) => Promise<void>
  /** Some of it goes to no phone or browser, which `why` says. */
  kept?: boolean
  /** A button. The map leaves it out beside a switch, which does the same. */
  act?: { label: string; run: () => Promise<void> | void }
}

/** For a computer beside others: an account that is on more of them is there once. */
export const FILLS_IN =
  'What is also elsewhere shows once. Chats and older messages that are only here are added.'

interface Place {
  name: string
  /** Everything that is on it. */
  items: readonly FlowItem[]
  /** The ids that no phone or browser gets from it. */
  off: readonly string[]
}

export const sameThing = (item: FlowItem): string =>
  item.box
    ? `mail:${item.box.email.toLowerCase()}`
    : item.network
      ? `${item.network}:${item.handle || item.id}`
      : item.id

/** Where else the same account or mailbox still goes to phones and browsers. */
export const alsoOn = <T extends Place>(item: FlowItem, others: readonly T[]) =>
  others.flatMap((place) => {
    const twins = place.items.filter(
      (i) => sameThing(i) === sameThing(item) && !place.off.includes(i.id),
    )
    return twins.length > 0 ? [{ place, ids: twins.map((i) => i.id) }] : []
  })

/**
 * What a computer keeps to itself, or with `browsers` what does not go to phones and browsers. It only
 * says how much.
 */
export function keptText(count: number | undefined, browsers: boolean): string | undefined {
  if (!count) return undefined
  if (browsers)
    return count === 1
      ? '1 stays off all phones and browsers. You chose that in Atrium on a computer.'
      : `${count} stay off all phones and browsers. You chose that in Atrium on a computer.`
  return count === 1
    ? '1 stays on that computer. You chose that there.'
    : `${count} stay on that computer. You chose that there.`
}

export interface FlowPlace {
  id: string
  name: string
  cloud: boolean
  /** What it is, or how it is now. */
  note: string
  /** It cannot be reached, or is not turned on. */
  away?: boolean
  /** Why it cannot be chosen from here what of it shows on that screen. */
  fixed?: string
  /** Opens the window that gives it another name. */
  rename?: () => void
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

/** Something that shows on the screen, and where on the drawing it is. */
interface Row {
  key: string
  state: FlowState
  kind: FlowKind
  place: number
  at: Rect
}

/**
 * The lines from what is on a place to the same kind of thing on the screen, so that mail of two
 * places comes together. A place can be on either side of the screen. Under it, as on a phone, the
 * lines go up along the side. What flows comes last, so that it is on top.
 */
export function wires(
  rows: readonly Row[],
  screen: Rect,
  ports: Partial<Record<FlowKind, Rect>>,
): Wire[] {
  return rows
    .filter((r) => r.state !== 'none')
    .sort((a, b) => Number(a.state === 'on') - Number(b.state === 'on'))
    .map(({ key, state, kind, place, at }) => {
      const y = (at.top + at.bottom) / 2
      const port = ports[kind] ?? screen
      const leftOf = at.right <= screen.left
      if (leftOf || at.left >= screen.right) {
        const x = leftOf ? at.right : at.left
        const end = leftOf ? port.left : port.right
        const to = (port.top + port.bottom) / 2
        const middle = (x + (leftOf ? screen.left : screen.right)) / 2
        return { key, state, x, y, path: `M${x} ${y}C${middle} ${y} ${middle} ${to} ${end} ${to}` }
      }
      const x = at.left
      const side = screen.left + 10 + place * 7
      const bend = Math.max(0, Math.min(10, x - side))
      return {
        key,
        state,
        x,
        y,
        path: `M${x} ${y}H${side + bend}Q${side} ${y} ${side} ${y - bend}V${screen.bottom}`,
      }
    })
}
