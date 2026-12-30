import { create } from 'zustand'
import { isWebVersion } from './web'

/**
 * Where mail and the window of the desktop app are. In that app: here. A browser reaches them on a
 * computer of the person (src/web/home.ts), which can be another one than the chats come from.
 */
export type MailState =
  /** It can be used. */
  | 'here'
  /** The computer is there, but the person did not allow mail in the browser. */
  | 'off'
  /** That computer has an Atrium from before this was possible. */
  | 'old'
  /** No computer can be reached. */
  | 'away'
  | 'looking'

/** How it goes with asking the computer for mail in the browser. */
export type MailAsk = 'none' | 'waiting' | 'denied'

/** The computer whose mailboxes can show beside those of the Cloud, and how that goes. */
export interface Desk {
  id: string
  name: string
  state: DeskState
  /** How many mailboxes are only there, as far as this browser knows. */
  boxes?: number
}

export type DeskState =
  /** Its mail is here. */
  | 'with'
  /** It cannot be reached: the one of last time. */
  | 'away'
  /** Mail in the browser is not allowed there. */
  | 'off'
  | 'old'
  /** It does not show the Cloud, so its mail cannot be together with that of the Cloud. */
  | 'apart'
  /** The person turned it off in this browser. */
  | 'hidden'

interface Home {
  mail: MailState
  /** Null when that computer cannot be asked: its Atrium is from before this was possible. */
  ask: MailAsk | null
  /** The computer whose window can do things for this page. */
  window: string | null
  /** The computer that does the AI help, which can be another one, and where its AI is. */
  helper: { host: string; ai_url: string } | null
  /** The computer with a model of its own for the rest of a message. */
  completer: string | null
  /** The calendars come from the Cloud and not from a computer. */
  cloudCalendars: boolean
  /** The mail comes from the Cloud itself and not through a computer. */
  cloudMail: boolean
  /** A mailbox can be added to the Cloud from here, and shows here then. */
  canAddMail: boolean
  /** News about mail on the connection of the chats counts. Otherwise it comes from the computer. */
  mailWithChats: boolean
  /** Null when the chats come from a computer, or when there was never another one. */
  desk: Desk | null
}

export const useHome = create<Home>(() => ({
  mail: isWebVersion ? 'looking' : 'here',
  ask: null,
  window: null,
  helper: null,
  completer: null,
  cloudCalendars: false,
  cloudMail: false,
  canAddMail: false,
  mailWithChats: true,
  desk: null,
}))

/** The app adds mailboxes itself; a browser only to the Cloud. */
export const canAddMailbox = (): boolean => !isWebVersion || useHome.getState().canAddMail
export const useCanAddMailbox = (): boolean => useHome((s) => !isWebVersion || s.canAddMail)

export const mailHere = (): boolean => useHome.getState().mail === 'here'
