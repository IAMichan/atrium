import { Both } from '@/api/both'
import { openReconnectingStream } from '@/api/stream'
import type { StreamHandle } from '@/api/client'
import type { Health } from '@/api/types'
import { webShowsBoth } from '@/features/sync/both'
import { lookInCloud } from '@/lib/cloudKeys'
import type { Can } from '@/lib/helper'
import { mailHere, useHome, type MailAsk, type MailState } from '@/lib/home'
import { useStore } from '@/store'
import { useCalendar } from '@/store/calendar'
import { computers } from './account'
import { sessionEnded } from './runtime'
import type { WebSession } from './session'
import { Tunnel } from './tunnel'

/**
 * Mail and the window of the app (with the keys for AI and GIFs) are only on a computer. When the chats
 * come from an always-on Atrium, this page keeps a second connection to a computer for those. Calendars
 * are in one of the two. Mailboxes can be in both: a computer that shows this Atrium has them together,
 * and otherwise those of the Atrium itself show. AI help comes from that computer too, or from another one when only that has it.
 */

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
}

interface Candidate {
  tunnel: Tunnel
  mail: MailState
  window: boolean
  ask?: MailAsk
  hasMail?: boolean
  hasCalendar?: boolean
  calendars?: boolean
  mailboxes?: boolean
  mailWith?: string
}

const LOOK_MS = 20_000
/** While the computer asks the person whether mail may be here. */
const ASKED_MS = 3000
/** While all is well, only to notice that mail was switched off. */
const CHECK_MS = 60_000
const ANSWER_MS = 25_000
/** Its window answers at once, or is not running. */
const AI_ANSWER_MS = 10_000

const RANK: Record<MailState, number> = { here: 4, off: 3, old: 2, away: 1, looking: 0 }

/** The best place for mail; with the same, the one that came first. */
export const best = <T extends { mail: MailState }>(list: readonly T[]): T | null =>
  list.reduce<T | null>((a, b) => (a && RANK[a.mail] >= RANK[b.mail] ? a : b), null)

/** These paths go to the computer; everything else to where the chats are. */
export const isForHome = (path: string): boolean => /^\/v1\/(mail|web)(\/|\?|$)/.test(path)

/** What asks the AI of a computer. */
const isForHelper = (path: string): boolean => /^\/v1\/web\/window\/ai(\?|$)/.test(path)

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

export class Home {
  private at: Tunnel | null = null
  /** The computer that does the AI help. */
  private helper: Tunnel | null = null
  private helperAt = 0
  private known = new Map<string, Tunnel>()
  private stream: StreamHandle | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private busy = false
  /** The chats come from an always-on Atrium. Not known until the first look. */
  private alwaysOn: boolean | undefined
  /** What that one last said about itself. */
  private cloud: Candidate | null = null
  /** The computer as it was at the last look. */
  private computer: Candidate | null = null

  constructor(
    private session: WebSession,
    private main: Tunnel,
  ) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.look()
    })
    useHome.subscribe((now, before) => {
      if (now.ask === 'waiting' && before.ask !== 'waiting') void this.look()
    })
  }

  tunnelFor = (path: string): Tunnel => {
    if (this.helper && isForHelper(path)) return this.helper
    if (isMail(path) && useHome.getState().cloudMail) return this.main
    const home = isForHome(path) || (isCalendar(path) && !useHome.getState().cloudCalendars)
    return (home && this.at) || this.main
  }

  /** With the chats of the computer beside those of the Cloud, when the person wants that. */
  readonly transport = new Both(
    {
      fetch: (path, init) => this.fetch(path, init),
      listen: (since) => this.main.listen(since),
    },
    null,
    false,
  )

  private async fetch(
    path: string,
    init: Parameters<Tunnel['fetch']>[1],
  ): ReturnType<Tunnel['fetch']> {
    const adds = addsMailbox(path, init.method)
    if (!this.alwaysOn || (!adds && !/^\/v1\/mail\/guess(\?|$)/.test(path)))
      return this.tunnelFor(path).fetch(path, init)
    const res = await this.main.fetch(path, init)
    // The first one there: from now on the mail comes from there, also what is asked right after this.
    if (adds && res.ok && this.cloud && !this.cloud.mailboxes) {
      this.cloud = { ...this.cloud, mailboxes: true }
      this.use(this.computer)
    }
    return res
  }

  /** For a file that is not where the chats of the Cloud are. */
  beside = (): Tunnel | null => (this.at !== this.main && webShowsBoth() ? this.at : null)

  /** Finds the computer, and keeps an eye on it. */
  async look(): Promise<void> {
    if (this.busy) return
    this.busy = true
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
      const { mail, ask } = useHome.getState()
      this.timer = setTimeout(
        () => void this.look(),
        mail === 'here' ? CHECK_MS : ask === 'waiting' ? ASKED_MS : LOOK_MS,
      )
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
    // The one in use stays as long as it is good, so nothing jumps to another computer.
    const now = this.at && (await this.ask(this.at))
    if (now?.mail === 'here' || now?.ask === 'waiting') return now
    const others = await Promise.all((await this.others()).map((tunnel) => this.ask(tunnel)))
    return best([...(now ? [now] : []), ...others])
  }

  /** The computers that are on, besides the one in use. */
  private async others(): Promise<Tunnel[]> {
    const list = (await computers(this.session)).filter(
      (c) => !c.alwaysOn && c.id !== this.main.host && c.id !== this.at?.host,
    )
    return list.map((c) => {
      let tunnel = this.known.get(c.id)
      if (!tunnel) {
        tunnel = new Tunnel(this.session, c.id)
        tunnel.onSignedOut = sessionEnded
        this.known.set(c.id, tunnel)
      }
      return tunnel
    })
  }

  /**
   * Without an AI key in the cloud a computer does the AI help: the one in use when it has an AI, or
   * else another one that does. The text goes there over the same sealed connection.
   */
  private async findHelper(): Promise<void> {
    const wait = this.helper ? CHECK_MS : LOOK_MS
    // The one that did it may be the one that just went off.
    if (Date.now() - this.helperAt < wait) return
    this.helperAt = Date.now()
    const cloud = this.alwaysOn ? (await lookInCloud()).keys?.ai : false
    const found = cloud ? null : await this.askForAi()
    this.helper = found?.tunnel ?? null
    this.tidy()
    const helper = found && { host: found.tunnel.host, ai_url: found.ai_url }
    // The same answer stays the same object, so nothing asks again because of it.
    if (JSON.stringify(helper) !== JSON.stringify(useHome.getState().helper))
      useHome.setState({ helper })
  }

  private async askForAi(): Promise<{ tunnel: Tunnel; ai_url: string } | null> {
    const ask = async (tunnel: Tunnel): Promise<{ tunnel: Tunnel; ai_url: string } | null> => {
      try {
        const res = await tunnel.fetch('/v1/web/window/can', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(AI_ANSWER_MS),
        })
        const can = res.ok ? ((await res.json()) as Can) : null
        return can?.ai ? { tunnel, ai_url: can.ai_url } : null
      } catch {
        return null
      }
    }
    for (const tunnel of new Set([this.at, this.helper])) {
      const found = tunnel && (await ask(tunnel))
      if (found) return found
    }
    const others = (await this.others()).filter((tunnel) => tunnel !== this.helper)
    return (await Promise.all(others.map(ask))).find((found) => found !== null) ?? null
  }

  /** Closes the connections to computers that do nothing for this page. */
  private tidy(): void {
    for (const [id, tunnel] of this.known) {
      if (tunnel === this.at || tunnel === this.helper) continue
      tunnel.close()
      this.known.delete(id)
    }
  }

  private async ask(tunnel: Tunnel): Promise<Candidate> {
    try {
      const signal = AbortSignal.timeout(ANSWER_MS)
      const res = await tunnel.fetch('/v1/web', { method: 'GET', signal })
      // 403: it does not know this address yet.
      if (res.status === 403 || res.status === 404) return { tunnel, mail: 'old', window: false }
      if (!res.ok) throw new Error(`status ${res.status}`)
      const info = (await res.json()) as Info
      return {
        tunnel,
        mail: info.mail ? 'here' : 'off',
        window: info.window,
        ask: info.mail_ask,
        hasMail: info.has_mail,
        hasCalendar: info.has_calendar,
        calendars: info.calendars,
        mailboxes: info.mailboxes,
        mailWith: info.mail_with,
      }
    } catch {
      return { tunnel, mail: 'away', window: false }
    }
  }

  private use(found: Candidate | null): void {
    this.computer = found
    const before = useHome.getState()
    const cloudMail = mailInCloud(this.cloud, found, this.main.host)
    const mail = cloudMail ? 'here' : (found?.mail ?? 'away')
    const next = found && found.mail !== 'away' ? found.tunnel : null
    const moved = next !== this.at
    const cloudCalendars = calendarsInCloud(this.cloud, found)
    this.at = next
    this.transport.setAside(this.beside())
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
    })
    const newMail = cloudMail !== before.cloudMail || (moved && !cloudMail)
    if (mail === 'here' && (newMail || before.mail !== 'here')) void useStore.getState().loadMail()
    // Calendars do not wait for the switch of mail.
    const newPlace = cloudCalendars !== before.cloudCalendars
    if (newPlace || (!cloudCalendars && moved && next && next !== this.main))
      void useCalendar.getState().load()
  }

  private follow(tunnel: Tunnel): StreamHandle {
    const store = useStore.getState
    return openReconnectingStream((since) => tunnel.listen(since), {
      onEvent: (event) => {
        if (event.type === 'calendar.changed') {
          if (!useHome.getState().cloudCalendars) useCalendar.getState().changed()
          void this.look() // they may have moved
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
