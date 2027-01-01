import { Both } from '@/api/both'
import type { Transport } from '@/api/http'
import { openReconnectingStream } from '@/api/stream'
import type { StreamHandle } from '@/api/client'
import type { CalendarOverview } from '@/api/calendar'
import type { Mailbox } from '@/api/mail'
import type { Account, Health } from '@/api/types'
import { besideHere, renameBeside, webShowsBoth } from '@/features/sync/both'
import { toggled } from '@/features/sync/flow'
import { lookInCloud } from '@/lib/cloudKeys'
import type { Can } from '@/lib/helper'
import {
  mailHere,
  useHome,
  type Desk,
  type DeskState,
  type MailAsk,
  type MailState,
} from '@/lib/home'
import { useStore } from '@/store'
import { useCalendar } from '@/store/calendar'
import { computers, type Computer } from './account'
import {
  hiddenHere,
  keepDesk,
  lastDesk,
  mailFrom,
  NO_DESK,
  setHiddenHere,
  setMailFrom,
} from './desk'
import { sessionEnded } from './runtime'
import type { WebSession } from './session'
import { Tunnel } from './tunnel'

/**
 * Mail and the window of the app (with the keys for AI and GIFs) are only on a computer. When the chats
 * come from an always-on Atrium, this page keeps a second connection to a computer for those. Calendars
 * are in one of the two. Mailboxes can be in both: a computer that shows this Atrium has them together,
 * and otherwise those of the Atrium itself show. AI help comes from that computer too, or from another one when only that has it.
 */

interface Named {
  id: string
  name: string
}

/** A computer whose chats show beside the others, besides the one that has the mail. */
interface Extra {
  tunnel: Tunnel
  way: Transport
  layer: Both
}

/** What does not come to this browser. */
interface Hidden {
  /** This browser can leave things out there. */
  can: boolean
  /** What it left out, and which of that is on that Atrium. */
  ids: string[]
  accounts: Account[]
  mailboxes: Mailbox[]
  calendars: Named[]
  /** How much that computer keeps to itself, whatever a browser wants. */
  kept: { chats: number; mail: number; calendars: number }
}

/** The computers that do something with AI for this page. */
interface Helpers {
  helper: { tunnel: Tunnel; ai_url: string } | null
  completer: Tunnel | null
}

/** What GET /v1/web says. */
interface Info {
  /** It has a window that can do things for this page. */
  window: boolean
  mail: boolean
  /** Not there in an older Atrium. */
  mail_ask?: MailAsk
  has_mail?: boolean
  has_calendar?: boolean
  /** Calendars are connected there. An older Atrium does not say it. */
  calendars?: boolean
  /** Mailboxes are there, and may be here. An older Atrium does not say it. */
  mailboxes?: boolean
  /** The always-on Atrium whose mail that computer shows with its own. */
  mail_with?: string
  /** Not there in an older Atrium. */
  hidden?: Hidden
}

interface Candidate {
  id: string
  tunnel: Tunnel
  mail: MailState
  window: boolean
  ask?: MailAsk
  hasMail?: boolean
  hasCalendar?: boolean
  calendars?: boolean
  mailboxes?: boolean
  mailWith?: string
  hidden?: Hidden
}

/** What is on one of the Atriums of the person, for the map in the settings. */
export interface Surveyed extends Computer {
  /** The chats of this page come from it. */
  main: boolean
  mail: MailState
  ask?: MailAsk
  mailWith?: string
  /** Also what this browser leaves out, just as the two below. */
  accounts: Account[]
  /** Its own, not those of the Cloud that it shows as well. */
  boxes: Mailbox[]
  calendars: Named[]
  /** This browser can leave things out there. */
  canHide: boolean
  kept?: Hidden['kept']
}

/** With what was left out in its own place again. */
function withHidden<T extends { id: string }>(
  shown: readonly T[],
  hidden: readonly T[] | undefined,
  order: (a: T, b: T) => number,
): T[] {
  const more = (hidden ?? []).filter((h) => !shown.some((s) => s.id === h.id))
  return more.length ? [...shown, ...more].sort(order) : [...shown]
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id))

const LOOK_MS = 20_000
/** While the computer asks the person whether mail may be here. */
const ASKED_MS = 3000
/** While all is well, only to notice that mail was switched off. */
const CHECK_MS = 60_000
const ANSWER_MS = 25_000
/** Its window answers at once, or is not running. */
const AI_ANSWER_MS = 10_000

const RANK: Record<MailState, number> = { here: 4, off: 3, old: 2, away: 1, looking: 0 }

type ForMail = Pick<Candidate, 'id' | 'mail' | 'mailWith' | 'mailboxes'>

/**
 * The best place for mail; with the same, the one that came first. A computer that has the mail of
 * the Cloud (host) with its own goes before one that would show only half of it.
 */
export function best<T extends ForMail>(
  list: readonly T[],
  host?: string,
  wanted?: string | null,
): T | null {
  const score = (c: T): number =>
    RANK[c.mail] * 8 +
    (host && c.mailWith === host ? 4 : 0) +
    (c.mailboxes ? 2 : 0) +
    (c.id === wanted ? 1 : 0)
  return list.reduce<T | null>((a, b) => (a && score(a) >= score(b) ? a : b), null)
}

/** How it goes with the mail of a computer beside that of the Cloud. */
export function deskState(
  cloud: Pick<Candidate, 'mailboxes'> | null,
  computer: Pick<Candidate, 'mail' | 'mailWith'>,
  host: string,
  from: string | null,
): DeskState {
  if (from === NO_DESK) return 'hidden'
  if (computer.mail === 'off' || computer.mail === 'old') return computer.mail
  if (computer.mail !== 'here') return 'away'
  return cloud?.mailboxes && computer.mailWith !== host ? 'apart' : 'with'
}

/** These paths go to the computer; everything else to where the chats are. */
export const isForHome = (path: string): boolean => /^\/v1\/(mail|web)(\/|\?|$)/.test(path)

/** What asks the AI of a computer. */
const isForHelper = (path: string): boolean => /^\/v1\/web\/window\/ai(\?|$)/.test(path)

/** What asks its model for the rest of a message. */
const isForCompleter = (path: string): boolean => /^\/v1\/web\/window\/complete(\?|$)/.test(path)

const isCalendar = (path: string): boolean => /^\/v1\/calendar(\/|\?|$)/.test(path)

const isMail = (path: string): boolean => /^\/v1\/mail(\/|\?|$)/.test(path)

type Calendars = Pick<Candidate, 'hasCalendar' | 'calendars'>

/**
 * Whether the calendars come from the always-on Atrium: when there are any, or when no computer has them.
 * Then the first one is connected there.
 */
export const calendarsInCloud = (
  cloud: Calendars | null,
  computer: (Calendars & { mail: MailState }) | null,
): boolean => {
  if (!cloud?.hasCalendar) return false
  // An old one is from before calendars.
  const none = !computer || computer.mail === 'away' || computer.mail === 'old'
  return !!cloud.calendars || none || computer.calendars === false
}

/** Whether the mail comes from the always-on Atrium itself: it has some, and no computer that has it too. */
export const mailInCloud = (
  cloud: Pick<Candidate, 'mailboxes'> | null,
  computer: Pick<Candidate, 'mail' | 'mailWith'> | null,
  host: string,
): boolean => !!cloud?.mailboxes && !(computer?.mail === 'here' && computer.mailWith === host)

/**
 * Whether a mailbox can be added to the always-on Atrium from here. Not while a computer shows only its
 * own mail: the first mailbox there would take the place of those on this page.
 */
export const canAddToCloud = (
  cloud: Pick<Candidate, 'hasMail' | 'mailboxes'> | null,
  computer: Pick<Candidate, 'mail' | 'mailboxes' | 'mailWith'> | null,
  host: string,
): boolean =>
  !!cloud?.hasMail &&
  (!!cloud.mailboxes ||
    computer?.mail !== 'here' ||
    computer.mailboxes === false ||
    computer.mailWith === host)

/** Adding a mailbox, which a browser only does in the Cloud. */
const addsMailbox = (path: string, method: string | undefined): boolean =>
  method === 'POST' && path === '/v1/mail/mailboxes'

let current: Home | null = null
/** The one of this page, once it is connected. */
export const theHome = (): Home | null => current

export class Home {
  private at: Tunnel | null = null
  /** The computer that does the AI help. */
  private helper: Tunnel | null = null
  /** The computer with a model of its own for the rest of a message. */
  private completer: Tunnel | null = null
  private helperAt = 0
  private known = new Map<string, Tunnel>()
  private stream: StreamHandle | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private busy = false
  private looking: Promise<void> = Promise.resolve()
  /** The chats come from an always-on Atrium. Not known until the first look. */
  private alwaysOn: boolean | undefined
  /** What that one last said about itself. */
  private cloud: Candidate | null = null
  /** The computer as it was at the last look. */
  private computer: Candidate | null = null
  private names = new Map<string, string>()
  /** The map is asking every computer, so their connections stay. */
  private surveys = 0
  /** Choices of what to leave out go one after the other. */
  private saving: Promise<void> = Promise.resolve()
  /** With the chats of the computer beside those of the Cloud, when the person wants that. */
  private readonly deskLayer: Both
  private readonly extras: Extra[] = []
  /** The chats of everything that shows here, in one list. */
  readonly transport: Transport

  constructor(
    private session: WebSession,
    private main: Tunnel,
  ) {
    this.deskLayer = new Both(
      {
        fetch: (path, init) => this.fetch(path, init),
        listen: (since) => this.main.listen(since),
      },
      null,
      false,
    )
    let all = this.deskLayer
    for (const { id, name } of besideHere()) {
      if (id === main.host) continue
      const tunnel = this.tunnelTo(id)
      const way = this.wayTo(tunnel)
      all = new Both(all, way, false, name)
      this.extras.push({ tunnel, way, layer: all })
    }
    this.transport = all
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the settings ask it things
    current = this
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.look()
    })
    useHome.subscribe((now, before) => {
      if (now.ask === 'waiting' && before.ask !== 'waiting') void this.look()
    })
  }

  tunnelFor = (path: string): Tunnel => {
    if (this.helper && isForHelper(path)) return this.helper
    if (this.completer && isForCompleter(path)) return this.completer
    if (isMail(path) && useHome.getState().cloudMail) return this.main
    const home = isForHome(path) || (isCalendar(path) && !useHome.getState().cloudCalendars)
    return (home && this.at) || this.main
  }

  /** To a computer that hears first what to leave out, each time that it comes on. */
  private wayTo(tunnel: Tunnel): Transport {
    let agreed: Promise<void> | null = null
    const agree = (): Promise<void> => {
      const asked = this.ask(tunnel).then(({ mail }) => {
        if (mail === 'away') throw new Error('It does not answer')
      })
      agreed = asked
      asked.catch(() => {
        if (agreed === asked) agreed = null
      })
      return asked
    }
    return {
      fetch: async (path, init) => {
        await (agreed ?? agree())
        return tunnel.fetch(path, init)
      },
      listen: async (since) => {
        await agree()
        return tunnel.listen(since)
      },
    }
  }

  private async fetch(
    path: string,
    init: Parameters<Tunnel['fetch']>[1],
  ): ReturnType<Tunnel['fetch']> {
    const adds = addsMailbox(path, init.method)
    if (!this.alwaysOn || (!adds && !/^\/v1\/mail\/guess(\?|$)/.test(path)))
      return this.orFromCloud(path, init)
    const res = await this.main.fetch(path, init)
    // The first one there: from now on the mail comes from there, also what is asked right after this.
    if (adds && res.ok && this.cloud && !this.cloud.mailboxes) {
      this.cloud = { ...this.cloud, mailboxes: true }
      this.use(this.computer)
    }
    return res
  }

  /**
   * A computer can go off at any moment. What is read of the mail then comes from the Cloud at once,
   * instead of nothing until the next look.
   */
  private async orFromCloud(
    path: string,
    init: Parameters<Tunnel['fetch']>[1],
  ): ReturnType<Tunnel['fetch']> {
    const tunnel = this.tunnelFor(path)
    try {
      return await tunnel.fetch(path, init)
    } catch (error) {
      const other = tunnel !== this.main && isMail(path) && this.cloud?.mailboxes
      if (!other || init.signal?.aborted) throw error
      if (init.method !== 'GET') {
        void this.look()
        throw error
      }
      // When this fails too, it is this device that has no connection.
      const res = await this.main.fetch(path, init)
      if (tunnel === this.at && this.computer) {
        this.use({ ...this.computer, mail: 'away' })
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.look(), ASKED_MS)
      }
      return res
    }
  }

  /** For a file that is not where the chats of the Cloud are. */
  beside = (): Tunnel | null => (this.at !== this.main && webShowsBoth() ? this.at : null)

  besides = (): Tunnel[] => {
    const desk = this.beside()
    const extras = this.extras.map((e) => e.tunnel)
    return desk && !extras.includes(desk) ? [desk, ...extras] : extras
  }

  /** Finds the computer, and keeps an eye on it. */
  async look(): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.looking = this.lookNow()
    await this.looking
  }

  private async lookNow(): Promise<void> {
    clearTimeout(this.timer)
    try {
      if (document.visibilityState === 'visible') {
        this.use(await this.find())
        await this.findHelper()
      }
    } catch (error) {
      console.error('Could not look for the computer with your mail', error)
    } finally {
      this.busy = false
      const { mail, ask, desk } = useHome.getState()
      // Also while the Cloud has mail: a computer that comes on has the other mailboxes.
      const complete =
        mail === 'here' && (!desk || desk.state === 'with' || desk.state === 'hidden')
      const wait = ask === 'waiting' ? ASKED_MS : complete ? CHECK_MS : LOOK_MS
      this.timer = setTimeout(() => void this.look(), wait)
    }
  }

  private async find(): Promise<Candidate | null> {
    if (this.alwaysOn === undefined) {
      const res = await this.main.fetch('/v1/health', { method: 'GET' })
      if (!res.ok) throw new Error(`status ${res.status}`)
      this.alwaysOn = ((await res.json()) as Health).always_on ?? false
    }
    if (!this.alwaysOn) return this.ask(this.main)
    const [computer, cloud] = await Promise.all([this.findComputer(), this.ask(this.main)])
    // Without an answer the calendars stay where they were.
    if (cloud.mail !== 'away') this.cloud = cloud
    return computer
  }

  private async findComputer(): Promise<Candidate | null> {
    const wanted = mailFrom()
    // The one in use stays as long as it is good, so nothing jumps to another computer.
    const now = this.at && (await this.ask(this.at))
    if (now?.ask === 'waiting') return now
    const chosen = !wanted || wanted === NO_DESK || wanted === now?.id
    if (now?.mail === 'here' && now.mailWith === this.main.host && now.mailboxes && chosen)
      return now
    const others = await Promise.all((await this.others()).map((tunnel) => this.ask(tunnel)))
    return best([...(now ? [now] : []), ...others], this.main.host, wanted)
  }

  /** The computers that are on, besides the one in use. */
  private async others(): Promise<Tunnel[]> {
    const all = await computers(this.session)
    for (const c of all) this.names.set(c.id, c.name)
    return all
      .filter((c) => !c.alwaysOn && c.id !== this.main.host && c.id !== this.at?.host)
      .map((c) => this.tunnelTo(c.id))
  }

  private tunnelTo(id: string): Tunnel {
    if (id === this.main.host) return this.main
    if (this.at?.host === id) return this.at
    let tunnel = this.known.get(id)
    if (!tunnel) {
      tunnel = new Tunnel(this.session, id)
      tunnel.onSignedOut = sessionEnded
      this.known.set(id, tunnel)
    }
    return tunnel
  }

  /** What is on every Atrium that is on now. One that does not answer has nothing in it. */
  async survey(): Promise<Surveyed[]> {
    this.surveys += 1
    try {
      const all = await computers(this.session)
      renameBeside(all)
      return await Promise.all(all.map((c) => this.surveyOne(c)))
    } finally {
      this.surveys -= 1
      if (!this.busy) this.tidy()
    }
  }

  private async surveyOne(c: Computer): Promise<Surveyed> {
    const tunnel = this.tunnelTo(c.id)
    const { mail, ask, mailWith, calendars, mailboxes, hidden } = await this.ask(tunnel)
    const list = async <T>(wants: boolean, path: string, none: T): Promise<T> => {
      if (!wants || mail === 'away') return none
      try {
        const signal = AbortSignal.timeout(ANSWER_MS)
        const res = await tunnel.fetch(path, { method: 'GET', signal })
        return res.ok ? ((await res.json()) as T) : none
      } catch {
        return none
      }
    }
    const [accounts, boxes, overview] = await Promise.all([
      list<Account[]>(true, '/v1/accounts', []),
      list<Mailbox[]>(mail === 'here' && !!mailboxes, '/v1/mail/mailboxes', []),
      list<Pick<CalendarOverview, 'accounts'>>(!!calendars, '/v1/calendar', { accounts: [] }),
    ])
    return {
      ...c,
      main: tunnel === this.main,
      mail,
      ask,
      mailWith,
      accounts: withHidden(
        accounts,
        hidden?.accounts,
        (a, b) => (a.created_at ?? 0) - (b.created_at ?? 0),
      ),
      boxes: withHidden(boxes, hidden?.mailboxes, (a, b) => a.position - b.position).filter(
        (b) => c.alwaysOn || !b.in_cloud,
      ),
      calendars: withHidden<Named>(overview.accounts, hidden?.calendars, (a, b) =>
        a.name.localeCompare(b.name),
      ).map(({ id, name }) => ({ id, name })),
      canHide: hidden?.can ?? false,
      kept: hidden?.kept,
    }
  }

  /**
   * Leaves an account, mailbox or calendar account of `at` out of this browser, or brings it back. Every
   * Atrium gets the same list: a mailbox of the Cloud also comes in through a computer.
   */
  leaveOut(id: string, out: boolean, at: string): Promise<void> {
    setHiddenHere(toggled(hiddenHere() ?? [], id, out))
    const done = this.saving.then(async () => {
      try {
        await this.tellHidden(this.tunnelTo(at))
      } catch (error) {
        setHiddenHere(toggled(hiddenHere() ?? [], id, !out))
        throw error
      }
      void this.tellOthers(at)
    })
    this.saving = done.catch(() => undefined)
    return done
  }

  private async tellHidden(tunnel: Tunnel): Promise<void> {
    const res = await tunnel.fetch('/v1/web/hidden', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: hiddenHere() ?? [] }),
      signal: AbortSignal.timeout(ANSWER_MS),
    })
    if (!res.ok) throw new Error(`status ${res.status}`)
  }

  /** One that is off hears it when it is on again, see agree. */
  private async tellOthers(than: string): Promise<void> {
    this.surveys += 1
    try {
      const others = (await computers(this.session)).filter((c) => c.id !== than)
      await Promise.allSettled(others.map((c) => this.tellHidden(this.tunnelTo(c.id))))
    } catch {
      // The same: at the next look.
    } finally {
      this.surveys -= 1
      if (!this.busy) this.tidy()
    }
  }

  /** Lets an Atrium leave out what was chosen in this browser, before anything of it shows. */
  private async agree(tunnel: Tunnel, hidden: Hidden | undefined): Promise<void> {
    if (!hidden?.can) return
    const mine = hiddenHere()
    if (!mine) {
      if (hidden.ids.length) setHiddenHere(hidden.ids)
      return
    }
    if (sameIds(mine, hidden.ids)) return
    try {
      await this.tellHidden(tunnel)
    } catch (error) {
      console.error('Could not say what to leave out', error)
    }
  }

  /** Shows the mail of this computer from now on, of the best one (null), or of none (NO_DESK). */
  async takeMailFrom(id: string | null): Promise<void> {
    setMailFrom(id)
    // A look that is going on may have begun with the choice of before.
    while (this.busy) await this.looking
    await this.look()
  }

  /** Lets that computer ask the person whether its mail may be in a browser. */
  async askMail(id: string): Promise<void> {
    const res = await this.tunnelTo(id).fetch('/v1/web/mail/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) throw new Error(`status ${res.status}`)
    await this.takeMailFrom(id)
  }

  /**
   * Without an AI key in the cloud a computer does the AI help: the one in use when it has an AI, or
   * else another one that does. The text goes there over the same sealed connection. A model that was
   * chosen only for the rest of a message is on a computer too, also when the cloud has a key.
   */
  private async findHelper(): Promise<void> {
    const wait = this.helper || this.completer ? CHECK_MS : LOOK_MS
    // The one that did it may be the one that just went off.
    if (Date.now() - this.helperAt < wait) return
    this.helperAt = Date.now()
    const cloud = this.alwaysOn ? (await lookInCloud()).keys?.ai : false
    const found = await this.askForAi(!cloud, useStore.getState().prefs.completeMessages)
    this.helper = found.helper?.tunnel ?? null
    this.completer = found.completer
    this.tidy()
    const helper = found.helper && { host: found.helper.tunnel.host, ai_url: found.helper.ai_url }
    const completer = found.completer?.host ?? null
    const now = useHome.getState()
    // The same answer stays the same object, so nothing asks again because of it.
    if (JSON.stringify(helper) !== JSON.stringify(now.helper)) useHome.setState({ helper })
    if (completer !== now.completer) useHome.setState({ completer })
  }

  /** Asks no more computers than it takes to find what is wanted. */
  private async askForAi(ai: boolean, complete: boolean): Promise<Helpers> {
    const found: Helpers = { helper: null, completer: null }
    const enough = (): boolean => (!ai || !!found.helper) && (!complete || !!found.completer)
    const ask = async (tunnel: Tunnel): Promise<Can | null> => {
      try {
        const res = await tunnel.fetch('/v1/web/window/can', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(AI_ANSWER_MS),
        })
        return res.ok ? ((await res.json()) as Can) : null
      } catch {
        return null
      }
    }
    const take = (tunnel: Tunnel, can: Can | null): void => {
      if (ai && can?.ai) found.helper ??= { tunnel, ai_url: can.ai_url }
      if (can?.complete) found.completer ??= tunnel
    }
    if (enough()) return found
    const known = new Set([this.at, this.helper, this.completer])
    for (const tunnel of known) {
      if (tunnel) take(tunnel, await ask(tunnel))
      if (enough()) return found
    }
    const others = (await this.others()).filter((tunnel) => !known.has(tunnel))
    const answers = await Promise.all(others.map(ask))
    others.forEach((tunnel, i) => take(tunnel, answers[i] ?? null))
    return found
  }

  /** Closes the connections to computers that do nothing for this page. */
  private tidy(): void {
    if (this.surveys > 0) return
    for (const [id, tunnel] of this.known) {
      if (tunnel === this.at || tunnel === this.helper || tunnel === this.completer) continue
      if (this.extras.some((e) => e.tunnel === tunnel)) continue
      tunnel.close()
      this.known.delete(id)
    }
  }

  private async ask(tunnel: Tunnel): Promise<Candidate> {
    try {
      const signal = AbortSignal.timeout(ANSWER_MS)
      const res = await tunnel.fetch('/v1/web', { method: 'GET', signal })
      // 403: it does not know this address yet.
      if (res.status === 403 || res.status === 404)
        return { id: tunnel.host, tunnel, mail: 'old', window: false }
      if (!res.ok) throw new Error(`status ${res.status}`)
      const info = (await res.json()) as Info
      await this.agree(tunnel, info.hidden)
      return {
        id: tunnel.host,
        tunnel,
        mail: info.mail ? 'here' : 'off',
        window: info.window,
        ask: info.mail_ask,
        hasMail: info.has_mail,
        hasCalendar: info.has_calendar,
        calendars: info.calendars,
        mailboxes: info.mailboxes,
        mailWith: info.mail_with,
        hidden: info.hidden,
      }
    } catch {
      return { id: tunnel.host, tunnel, mail: 'away', window: false }
    }
  }

  private use(found: Candidate | null): void {
    this.computer = found
    const before = useHome.getState()
    // Without mail in the Cloud there is nothing to show instead.
    const hidden = mailFrom() === NO_DESK && !!this.cloud?.mailboxes
    const cloudMail = hidden || mailInCloud(this.cloud, found, this.main.host)
    const mail = cloudMail ? 'here' : (found?.mail ?? 'away')
    const next = found && found.mail !== 'away' ? found.tunnel : null
    const moved = next !== this.at
    const cloudCalendars = calendarsInCloud(this.cloud, found)
    this.at = next
    const beside = this.beside()
    // Its chats come in through one of the two.
    for (const e of this.extras) e.layer.setAside(e.tunnel === beside ? null : e.way)
    this.deskLayer.setAside(beside)
    if (moved) {
      this.stream?.close()
      this.stream = null
    }
    // The changes of the main connection come in with those of the chats.
    if (next && next !== this.main && found) this.stream ??= this.follow(next)
    else {
      this.stream?.close()
      this.stream = null
    }
    this.tidy()
    useHome.setState({
      mail,
      ask: (next && found?.ask) ?? null,
      window: next && found?.window ? next.host : null,
      cloudCalendars,
      cloudMail,
      canAddMail: canAddToCloud(this.cloud, found, this.main.host),
      mailWithChats: cloudMail || next === this.main,
      desk: this.alwaysOn ? this.desk(found) : null,
    })
    const newMail = cloudMail !== before.cloudMail || (moved && !cloudMail)
    if (mail === 'here' && (newMail || before.mail !== 'here')) void useStore.getState().loadMail()
    // Calendars do not wait for the switch of mail.
    const newPlace = cloudCalendars !== before.cloudCalendars
    if (newPlace || (!cloudCalendars && moved && next && next !== this.main))
      void useCalendar.getState().load()
  }

  private desk(found: Candidate | null): Desk | null {
    const last = lastDesk()
    const from = this.cloud?.mailboxes ? mailFrom() : null
    if (!found || found.mail === 'away')
      return last && { ...last, state: from === NO_DESK ? 'hidden' : 'away' }
    const { id } = found
    const state = deskState(this.cloud, found, this.main.host, from)
    const name = this.names.get(id) ?? (last?.id === id ? last.name : '')
    // Its mailboxes are only counted once they are on this page.
    const now = useHome.getState().desk
    const shown = state === 'with' && now?.id === id && now.state === 'with'
    const known = last?.id === id ? last.boxes : undefined
    const boxes = shown ? useStore.getState().mail.boxes.filter((b) => !b.in_cloud).length : known
    keepDesk({ id, name, boxes })
    return { id, name, state, boxes }
  }

  private follow(tunnel: Tunnel): StreamHandle {
    const store = useStore.getState
    return openReconnectingStream((since) => tunnel.listen(since), {
      onEvent: (event) => {
        if (event.type === 'calendar.changed') {
          if (!useHome.getState().cloudCalendars) useCalendar.getState().changed()
          void this.look() // they may have moved
        } else if (event.type === 'web.limit') {
          if (!useHome.getState().cloudCalendars) useCalendar.getState().changed()
          if (mailHere() && !useHome.getState().cloudMail) void store().loadMail()
          void this.look()
        } else if (event.type.startsWith('mail.')) {
          if (mailHere() && !useHome.getState().cloudMail) store().mailEvent(event)
        } else if (event.type === 'hello' && (event.data as { resync?: boolean }).resync) {
          useCalendar.getState().changed()
          if (mailHere() && !useHome.getState().cloudMail) void store().loadMail()
        }
      },
      onStatus: () => undefined,
    })
  }
}
