import type {
  MailWebAnswer,
  MailWebBox,
  MailWebChanged,
  MailWebFile,
  MailWebFolder,
  MailWebJob,
  MailWebNear,
  MailWebPart,
  MailWebPicture,
  MailWebPlace,
  MailWebRecent,
  MailWebWhole,
  MailWebNode,
} from '../shared/ipc'
import { openAll, openTree, toFolder } from './mailWebFolders'
import { wait, type MailPage } from './mailWebPage'
import { expectFile } from './mailWebSession'
import { isWhole, parsePerson, wholeOf, type Talk } from './util/mailWebData'
import { parseMailDate } from './util/mailWebDate'
import {
  COMMANDS,
  SAVED_WORDS,
  answerNotAsAsked,
  bodyHas,
  bodyHolds,
  draftsFolder,
  draftsOf,
  goesOnWith,
  INSIDE,
  goesTo,
  foldersNamed,
  foldersOf,
  gmailFolders,
  inboxKey,
  inboxName,
  inboxTabs,
  inboxTotal,
  inSentItems,
  isSentIn,
  moveStep,
  namesOf,
  nodeWords,
  notAsAsked,
  pictureLine,
  readFacts,
  saysSaved,
  saysSent,
  saysWait,
  sentFolder,
  showsInbox,
  signatureAfter,
  sameSign,
  signatureIn,
  stepTo,
  draftPeople,
  draftVersion,
  tidy,
  typedIn,
  type ComposeFacts,
  type DraftFacts,
  type Extent,
  type MailPiece,
  type PageFacts,
  type PageSign,
  type MailRow,
  type MoveRow,
  type Notices,
  type Question,
  type Wanted,
} from './util/mailWebRead'
import {
  atSentItems,
  composeUrl,
  folderUrl,
  gmailListUrl,
  gmailSearchUrl,
  messageUrl,
  sharedAddress,
} from './util/mailWebUrls'

/** An empty list looks the same as one that is still on its way. */
const EMPTY_MS = 6000
/** Confirm a non-empty list quickly. Empty lists and changes of folder can take seconds. */
const ROWS_MS = 16
/** Draw the next rows sooner while scrolling. The helper slows down again after the job. */
const SCROLL_FPS = 60
const FIND_MS = 12_000
/** Give a stalled Sent Items list a fresh page promptly. */
export const SENT_PAGE_MS = 2000
/** How long a page may take to start searching, and then to find something. */
const SEARCH_MS = 15_000
/** Nothing found, once the page no longer says that it is searching. */
const NONE_MS = 1500
const NO_RESULTS =
  "^(we couldn['’]t find anything|no results found|er is niets gevonden|geen resultaten gevonden|es wurde nichts gefunden|keine ergebnisse gefunden)[.!]?$"
const EFFECT_MS = 8000
const NOTICE_MS = 15_000
/** The same where the sent mail is in the same page: looking there does not disturb the sending. */
const PROOF_MS = 30_000
/** Between two looks at the page while it writes or sends a mail. Each takes a few milliseconds. */
const WRITE_STEP_MS = 60
/** Whoever sends a mail gets a new page when this one shows nothing for so long. */
const PATIENCE_MS = 40_000
/** The list of sent mail, in a page that has loaded. An empty one takes the longest. */
const SENT_LIST_MS = 9000
/** The page presses nothing twice in this time, so a slow folder is not asked for over and over. */
const PRESS_AGAIN_MS = 3000
/** How long a window that asks something has to stay before it counts. */
const ASKS_MS = 1200
/** How long a mail waits for its pictures to be at the server, and for how long between two tries. */
const LOADS_MS = 15_000
const LOADS_AGAIN_MS = 200
/** The list of sent mail can stay old while the mail is out. After this long it is opened once more. */
const SENT_STALE_MS = 1000
/** Sending starts only with this much time left to see what comes of it. */
const SEND_NEEDS_MS = 20_000
/** How often to look in the sent mail when the page says nothing, and how long between two looks. */
const SENT_LOOKS = 3
const SENT_AGAIN_MS = 2000
/** The people and the files of a draft can come a moment after its text. */
const DRAFT_STEP_MS = 250
const DRAFT_LOOKS = 3
const DRAFT_EMPTY_MS = 2500
/** A draft that did not open to write in by then has a button for that. */
const DRAFT_BUTTON_MS = 3000
/** How long a draft that looks different may take to become the one that was read. */
const DRAFT_SAME_MS = 6000
/** A signature can come a moment after the mail opens. */
const SIGN_MS = 2500
const PICTURE_MS = 8000
/** How long a page may take to show a file that was given to it, before it gets it another way. */
const FILE_SHOWN_MS = 8000
/** How long the page may take to make people of the addresses, and between two ways to ask for it. */
const PEOPLE_MS = 3000
const PEOPLE_AGAIN_MS = 400
/** How long pasted people take to show. */
const PASTED_MS = 1500
/** The last look before Send: how long the mail may be different, and when Atrium puts it back. */
const LAST_LOOK_MS = 6000
const PUT_BACK_MS = 1200
/** How long it has to stay as asked, after it was different and after Atrium put something back. */
const SAME_AGAIN_MS = 300
const STAYS_MS = 1000
/** Taking away the draft of a mail that did not go: in all, and how long nothing more may come. */
const SWEEP_MS = 25_000
const SWEPT_MS = 2000
/** How long a draft may take to leave the list, before the list loads again to look for it. */
const DRAFT_GONE_MS = 4000
/** After so many mails in a row that did not work, the next one will not either. */
const FAILS_IN_ROW = 3
/** How long it may take to send that file to its server. */
const FILE_SENT_MS = 150_000
/** Less than a script can be, and whole bytes in base64. */
const FILE_PIECE = 1_000_000
/** Opening all folders of a mailbox with hundreds of them. */
const TREE_MS = 25_000
/** So few mails fit in the page at once. */
const FIT = 20
/**
 * How long nothing new may come before it is the end of a folder. Outlook gets a long list in parts,
 * and now and then one of those takes seconds.
 */
const endOf = (total = Infinity): number => (total <= FIT ? 1 : Math.min(12_000, 2000 + total * 20))
/** The next part of a list that Outlook says is longer. */
const MORE_MS = 6000
/** How long a page of a list in Gmail may take. */
const PAGE_MS = 15_000
/** How long All mail may look the same as the list before it. */
const SAME_MS = 3000
/** How many conversations a page of Gmail can have, by its settings. */
const GMAIL_SIZES = [10, 15, 20, 25, 50, 100]
/** Older than this, a list that Outlook loaded says nothing about what is below the rows in view. */
const FRESH_MS = 60_000
/** How long the other part of the inbox may still show rows of the one before. */
const TAB_MS = 4000
/** How long Outlook may take to load a conversation, before the page itself is read. */
const TALK_MS = 2500
const TALK_STEP_MS = 50
/** The files of a mail show a moment after its text. The second is for when the list says it has some. */
const FILES_MS = 700
const HAS_FILES_MS = 3000
/** With less time than this left, no next mail is changed: it could end halfway. */
const CHANGE_NEEDS_MS = 8000
/** How much of the inbox is read to know what is new. */
export const RECENT = 30
/** How long the page may take to get the pictures inside a mail, and to show that there are any. */
const PICTURES_MS = 12_000
const NO_PICTURES_MS = 3000
/** Of one picture and of all in a mail, in bytes. */
const MAX_PICTURE = 8_000_000
const MAX_PICTURES = 12_000_000
const PICTURE_TYPES = /^image\/(png|jpeg|gif|webp|bmp)$/
/** The core has the same limit. */
const MAX_FILE = 30 * 1024 * 1024
/** A mail that was open already can still show the one before, for a moment. */
const TURN_MS = 1000
/** How long a menu or window of the page may take to come. */
const MENU_MS = 5000
/** How long the toolbar may take to have a command for the mail that opened, before the menu of its row. */
const BAR_MS = 3000
/** A folder that is not in the window to move after this long is not there. */
const NO_FOLDER_MS = 2500
/** With less time than this left, a mail that stayed where it was does not go a second time. */
const AWAY_AGAIN_MS = 15_000
/** Gmail has these on its buttons in every language. */
const GMAIL_ACT = { archive: '7', trash: '10', seen: '1', unread: '2' } as const

type Change = keyof typeof GMAIL_ACT | 'star' | 'unstar'
/** The two folders that a mail can move to without a name for them. */
type MovePlace = 'inbox' | 'junk'
/** What takes a mail out of its folder. Each has the name of the folder where it goes. */
export type Away = 'archive' | 'trash'
export const isAway = (change: string | undefined): change is Away =>
  change === 'archive' || change === 'trash'
type Several = NonNullable<MailWebJob['keys']>
export type Part = NonNullable<MailWebNear['tab']>
type Mail = NonNullable<MailWebJob['mail']>
type Signature = Pick<
  MailWebJob,
  'signature' | 'picture' | 'formatted' | 'pictures' | 'own_sign' | 'keep_sign'
>
type Formatted = Pick<MailWebJob, 'body' | 'body_pictures'>
type Answer = Signature & Formatted & Pick<MailWebJob, 'reply_all' | 'forward' | 'with' | 'near'>
/**
 * Who put the signature under a mail. text: Atrium, but the page did not take the picture in it.
 * unknown: the page does not show whether it did.
 */
type Signed = 'page' | 'atrium' | 'text' | 'none' | 'unknown'

interface ShownMessage {
  html?: string
  draft?: boolean
  subject: string
  from: string
  date: string
  text: string
}

/** Why a mail does not go out that another try cannot change. */
export class Final extends Error {
  /** `keep`: the draft stays in the page, for the person to go on with. */
  constructor(
    message: string,
    readonly keep = false,
  ) {
    super(message)
  }
}

/** A button was pressed, and the page did not show what came of it. */
export class Doubt extends Error {}

/** What Atrium did last in the page, so the next job knows where it is. */
export interface JobPage {
  page: MailPage
  /** Nobody will see this page, so it can stay on the last tab it read. */
  helper?: boolean
  at: 'new' | 'inbox' | 'browsing' | 'elsewhere'
  /** Set right before Send is pressed: from then on nobody may say that nothing was sent. */
  pressedSend: boolean
  /** The mail was seen with the sent mail, so the page can go. */
  isOut?: boolean
  /** Looks whether it is there by now, without leaving the page. */
  looksOut?: () => Promise<boolean>
  /** The quick way to write a mail did not work: now each step gets a page of its own. */
  careful?: boolean
  /** A job opened a mail with a press on its row, which stays selected. */
  opened?: boolean
  /** The part of the inbox that was open, when a job went to the other one. */
  part?: Part
  /** Chooses the account of the mailbox when the sign-in only asks for that. */
  pick?: () => Promise<boolean>
  /** How many drafts there were before Atrium began to write, and when that was. */
  drafts?: { total: number; since: number }
  /** Somebody else needs the page now, so reading ends with what there is. */
  stopped?: () => boolean
}

/** Where a mail has to go: the whole key of a folder, or one that every mailbox has. */
export type Target = { key: string } | { place: MovePlace }
export const moveTarget = ({ to, folder }: MailWebJob): Target =>
  to ? { key: to } : { place: folder === 'junk' ? 'junk' : 'inbox' }

const datesOf = (rows: MailRow[]): Map<string, number> =>
  new Map(rows.map(({ key, date }) => [key, date]))

export class MailJob {
  private readonly page: MailPage
  private lang = ''
  /** How long the page may show nothing. */
  private patience = Infinity
  private readonly since = Date.now() - FRESH_MS

  constructor(
    private readonly box: MailWebBox,
    private readonly state: JobPage,
    private readonly until: number,
  ) {
    this.page = state.page
  }

  run(job: MailWebJob): Promise<unknown> {
    switch (job.action) {
      case 'list':
        if ((job.quiet || job.check) && job.path) {
          return this.page.kind === 'gmail'
            ? this.gmailPages(job.path, job.limit ?? 25, job.page ?? 1)
            : this.everything(job.path, job.limit ?? 25)
        }
        return this.list(job.limit ?? 25, job.folder, job.path)
      case 'recent':
        return this.recent(RECENT).then((parts) => ({ parts }))
      case 'warm':
        return this.toInbox()
      case 'folders':
        return this.folders()
      case 'search':
        return this.search(job.text ?? '', job.limit ?? 25, job.folder, job.path)
      case 'read':
        if (job.draft) return this.readDraft(job.key ?? '')
        if (job.whole) return this.whole(job.key ?? '', job.near)
        return this.read(job.key ?? '', job.near)
      case 'send':
      case 'draft':
        if (job.draft) return this.sendDraft(job.key ?? '', job.version ?? '')
        if (!job.mail) throw new Error('There is no mail to write.')
        if (job.action === 'send') this.patience = PATIENCE_MS
        if (job.key) {
          return this.reply(job.key, job.mail, job.action, job)
        }
        return this.write(job.mail, job.action, job)
      case 'pictures':
        return this.pictures(job.key ?? '', job.near, job.cids)
      case 'file':
        return this.file(job.key ?? '', job.name ?? '', job.near, job.item)
      case 'move':
        if (job.keys) return this.moveAll(job.keys, moveTarget(job))
        return this.move(job.key ?? '', moveTarget(job), job.near)
      default:
        if (job.keys) return this.changeAll(job.keys, job.action)
        return this.change(job.key ?? '', job.action, job.near)
    }
  }

  private by(ms: number): number {
    return Math.min(this.until, Date.now() + ms)
  }

  private go(url: string, at: JobPage['at'] = 'elsewhere'): void {
    this.state.at = at
    this.page.go(url)
  }

  /** Waits until the page shows mail, or says clearly why it does not. */
  private async ready(): Promise<PageFacts> {
    let away = 0
    const found = await this.page.poll(async () => {
      this.goOn()
      const facts = await this.page.facts()
      if (!facts) return null
      const { status } = readFacts(this.box, facts)
      this.lang = facts.lang
      if (status === 'ready') return { status, facts }
      if (status === 'signed_out') return { status, facts }
      // Passing by a sign-in page is normal, staying there is not.
      if (status !== 'elsewhere' || this.page.contents.isLoading()) away = 0
      else if (await this.state.pick?.()) away = 0
      else if ((away ||= Date.now()) < Date.now() - 5000)
        return { status: 'signed_out' as const, facts }
      return null
    }, this.by(this.patience))
    if (found?.status === 'signed_out') {
      throw new Final(`You are signed out of ${this.box.name}. Open it in Atrium and sign in.`)
    }
    if (found) return found.facts
    throw new Error(
      this.page.alive
        ? `The page of ${this.box.name} took too long to open. Try again in a moment.`
        : `The page of ${this.box.name} could not be opened. Check your internet connection.`,
    )
  }

  private async rows(): Promise<MailRow[] | null> {
    return this.page.rows(this.lang)
  }

  /** Wakes as soon as the list empties or changes, for waitListChange. */
  private async waitTree(ms = 500): Promise<void> {
    await this.page.call<boolean>(
      'waitTreeChange',
      String(Math.min(ms, Math.max(50, this.until - Date.now()))),
    )
  }

  private async waitList(
    oldKeys: readonly string[],
    requireReplaced: boolean,
    ms = 800,
  ): Promise<void> {
    await this.page.call<boolean>(
      'waitListChange',
      this.page.kind,
      oldKeys.length ? JSON.stringify(oldKeys) : '',
      requireReplaced,
      String(Math.min(ms, Math.max(50, this.until - Date.now()))),
    )
  }

  private async isComposing(): Promise<boolean> {
    const fast = await this.page.call<boolean>('isComposing')
    if (fast !== null) return fast
    return !!(await this.page.call<ComposeFacts>('compose'))?.open
  }

  private async messageState(
    key: string,
  ): Promise<{ selected: boolean; here: boolean; fresh: boolean } | null> {
    const fast = await this.page.call<{ selected: boolean; here: boolean; fresh: boolean }>(
      'messageState',
      this.page.kind,
      key,
    )
    if (fast !== null) return fast
    return this.page.call<{ selected: boolean; here: boolean; fresh: boolean }>(
      'message',
      this.page.kind,
      key,
    )
  }

  /** Fast single-row lookup in view without scraping leaves of every other row. */
  private async rowInView(key: string): Promise<MailRow | undefined> {
    const one = await this.page.rowOf(key, this.lang)
    if (one) return one
    const has = await this.page.call<boolean>('hasRow', this.page.kind, key)
    if (has === false) return undefined
    return (await this.rows())?.find((r) => r.key === key)
  }

  /** Keys currently in view, falling back to full rows when the helper is unavailable. */
  private async keysInView(): Promise<string[] | null> {
    const keys = await this.page.rowKeys()
    if (keys !== null) return keys
    const rows = await this.rows()
    return rows ? rows.map((r) => r.key) : null
  }

  /** The rows once they stay the same for a moment. */
  private async settledRows(
    accept?: (rows: MailRow[]) => Promise<boolean>,
    empty?: 'inbox' | { key: string },
    until = this.by(this.patience),
    settleMs = ROWS_MS,
  ): Promise<MailRow[]> {
    let emptySince = 0
    let zeroSince = 0
    const rows = await this.page.poll(async () => {
      this.goOn()
      const now = await this.rows()
      if (!now || (accept && !(await accept(now)))) {
        emptySince = zeroSince = 0
        return null
      }
      if (now.length === 0) {
        if ((await this.page.call<boolean>('busy')) !== false) {
          emptySince = zeroSince = 0
          return null
        }
        emptySince ||= Date.now()
        // A zero total is for both tabs. An absent count or zero unread says nothing.
        if (empty && this.page.kind === 'outlook') {
          const facts = await this.page.facts()
          const zero =
            facts &&
            !facts.searching &&
            (empty === 'inbox'
              ? showsInbox(this.box, facts) && inboxTotal(facts) === 0
              : foldersOf(this.box, facts).some(
                  (f) => f.selected && f.key === empty.key && f.total === 0,
                ))
          if (zero) {
            zeroSince ||= Date.now()
            if (Date.now() - zeroSince >= 200) return now
          } else zeroSince = 0
        }
        return Date.now() - emptySince > EMPTY_MS ? now : null
      }
      emptySince = zeroSince = 0
      const notBusy = (await this.page.call<boolean>('busy')) === false
      if (settleMs === 0 && notBusy) return now
      await wait(notBusy ? settleMs : 120)
      this.goOn()
      // Confirm list stability by key order when not busy, avoiding a second full leaves scrape.
      if (notBusy) {
        const nextKeys = await this.page.rowKeys()
        if (nextKeys !== null) {
          if (nextKeys.length !== now.length || nextKeys.some((k, i) => k !== now[i]?.key)) {
            return null
          }
          if (accept && !(await accept(now))) return null
          return now
        }
      }
      const next = await this.rows()
      if (!next || next.length !== now.length || next.some((row, i) => row.key !== now[i]?.key))
        return null
      if (accept && !(await accept(next))) return null
      return next
    }, until)
    if (!rows)
      throw new Error(`The list of ${this.box.name} did not appear. Try again in a moment.`)
    return rows
  }

  /** Back in the inbox. From a search or another folder that takes no new page. */
  async toInbox(knownInboxKey?: string): Promise<PageFacts> {
    if (this.state.at === 'browsing' && this.page.kind === 'outlook') {
      const facts = knownInboxKey ? null : await this.page.facts()
      const key = knownInboxKey || (facts && inboxKey(facts))
      if (key && (await this.page.call<boolean>('pressFolder', key, 'open'))) {
        await this.waitTree(400)
        const there = await this.page.poll(async () => {
          const now = await this.page.facts()
          return now && showsInbox(this.box, now) ? now : null
        }, this.by(3000))
        if (there) {
          this.state.at = 'inbox'
          this.lang = there.lang
          return there
        }
      }
    }
    if (this.state.at !== 'inbox') {
      this.go(folderUrl(this.box, 'inbox', this.page.url), 'inbox')
      await this.leave()
    }
    return this.ready()
  }

  private async openFolder(folder: MailWebPlace): Promise<MailRow[]> {
    if (folder !== 'inbox') {
      // On an already-loaded Outlook page, clicking the folder in the tree avoids a full page reload.
      if (
        this.page.kind === 'outlook' &&
        (this.state.at === 'inbox' || this.state.at === 'browsing')
      ) {
        const facts = await this.page.facts()
        const target = facts && foldersOf(this.box, facts).find((f) => f.role === folder)
        if (target) {
          this.lang = facts.lang
          if (target.selected) {
            await this.page.call('scroll', this.page.kind, true)
            return this.settledRows(undefined, { key: target.key })
          }
          const step = stepTo(facts, target.key, 'open')
          if (step && step !== 'there') {
            await this.page.call('remember', this.page.kind)
            this.state.at = 'browsing'
            if (await this.page.call<boolean>('pressFolder', step.press, 'open')) {
              await this.waitTree(500)
              const opened = await this.page.poll(async () => {
                const now = await this.page.facts()
                return (
                  !!now && foldersOf(this.box, now).some((f) => f.key === target.key && f.selected)
                )
              }, this.by(3000))
              if (opened) {
                await this.waitList([], false, 500)
                return this.settledRows(
                  async (now) =>
                    now.length === 0 ||
                    !!(await this.page.call<boolean>('renewed', this.page.kind)),
                  { key: target.key },
                )
              }
            }
          }
        }
      }
      this.go(folderUrl(this.box, folder, this.page.url), 'browsing')
      await this.leave()
      await this.ready()
      const rows = await this.settledRows()
      // Outlook opens the inbox for a folder that it does not have.
      const facts = await this.page.facts()
      if (!facts || showsInbox(this.box, facts)) {
        throw new Error(`The page of ${this.box.name} did not open that folder.`)
      }
      return rows
    }
    const facts = await this.toInbox()
    await this.page.call('scroll', this.page.kind, true)
    const rows = await this.settledRows(undefined, 'inbox')
    const tabs = inboxTabs(facts)
    return tabs && tabs.selected !== 'focused' ? this.openTab(tabs.focused, rows) : rows
  }

  /** Switch an idle Outlook page to Sent Items. Check both the folder and the address. */
  private async openSent(path: string | undefined, limit: number, initialFacts?: PageFacts) {
    const facts = initialFacts ?? (await this.page.facts())
    if (!facts || facts.composing || !showsInbox(this.box, facts) || !inboxKey(facts)) return null
    const sent = sentFolder(facts)
    // The idle page can stop drawing after a few rows. Use it only for a full result.
    if (!sent || (path && sent.key.toLowerCase() !== path.toLowerCase())) return null
    if (sent.total !== undefined && sent.total < limit) return null
    const step = stepTo(facts, sent.key, 'open')
    if (!step || step === 'there') return null
    const address = folderUrl(this.box, 'sent', facts.url)
    this.lang = facts.lang
    await this.page.call('remember', this.page.kind)
    this.goOn()
    if (!(await this.page.call<boolean>('pressFolder', step.press, 'open'))) return null
    this.state.at = 'browsing'
    await this.waitTree(400)
    const selected = async (): Promise<boolean> => {
      this.goOn()
      const current = await this.page.facts()
      if (!current || current.searching || current.url !== address) return false
      const folder = sentFolder(current)
      return !!folder?.selected && folder.key === sent.key
    }
    if (!(await this.page.poll(selected, this.by(1500), 50))) return null
    return selected
  }

  /** Only press an exact conversation that is already in view. Leave scrolling to the hidden page. */
  async readSentHere(
    key: string,
    path?: string,
    initialFacts?: PageFacts,
  ): Promise<MailWebWhole | null> {
    const selected = await this.openSent(path, 1, initialFacts)
    if (!selected) return null
    await this.waitList([], true, 500)
    const row = await this.page.poll(
      async () => {
        this.goOn()
        if (!(await this.page.call<boolean>('replaced', this.page.kind))) return null
        return (await this.rowInView(key)) ?? false
      },
      this.by(500),
      TALK_STEP_MS,
    )
    if (!row || !(await selected())) return null
    return this.wholeOfRow(row)
  }

  /** List Sent Items on an idle Outlook page, without loading Outlook again. */
  async sentHere(
    limit: number,
    path?: string,
    initialFacts?: PageFacts,
  ): Promise<{ messages: MailRow[]; complete: false } | null> {
    if (this.state.helper && this.page.alive) this.page.contents.setFrameRate(SCROLL_FPS)
    const selected = await this.openSent(path, limit, initialFacts)
    if (!selected) return null
    let emptySince = 0
    const rows = await this.settledRows(
      async (now) => {
        if (!(await selected())) return false
        if (now.length === 0) {
          // A stalled awake page that stays empty with busy=false should fall back promptly.
          if ((await this.page.call<boolean>('busy')) === false) {
            emptySince ||= Date.now()
            if (!this.state.helper && Date.now() - emptySince > 450) {
              throw new Error('stalled sent')
            }
          } else emptySince = 0
          return true
        }
        emptySince = 0
        return !!(await this.page.call<boolean>('replaced', this.page.kind))
      },
      undefined,
      this.by(SENT_PAGE_MS),
      0,
    )
    const list = await this.sentFromTop(rows, limit)
    if (!list) return null
    return list.scrolled && !(await selected())
      ? null
      : { messages: list.messages, complete: false }
  }

  /** Outlook shows recipients here. Do not mix in senders from the data behind the page. */
  private async sentFromTop(
    rows: MailRow[],
    limit: number,
  ): Promise<{ messages: MailRow[]; complete: false; scrolled: boolean } | null> {
    if (!(await this.page.call<boolean>('atTop', this.page.kind))) return null
    const { rows: shown, scrolled } = await this.collect(
      rows,
      (found) => found.size >= limit,
      this.by(SENT_PAGE_MS),
      0,
      'sent',
    )
    if (scrolled) await this.page.call('scroll', this.page.kind, true)
    if (shown.length < limit) return null
    // A full page says nothing about older mail in the archive.
    return { messages: shown.slice(0, limit), complete: false, scrolled }
  }

  /** All folders, also those inside others. What was closed is closed again afterwards. */
  private async folders(): Promise<{ folders: MailWebFolder[] }> {
    await this.toInbox()
    const { folders, opened } = await openAll(this.page, this.box, this.by(TREE_MS))
    this.goOn()
    if (folders.length === 0) {
      throw new Error(
        `The page of ${this.box.name} did not show its folders. Try again in a moment.`,
      )
    }
    if (!this.state.helper) {
      for (const key of opened.reverse()) await toFolder(this.page, key, 'collapse', this.by(1500))
    }
    return { folders }
  }

  /** The folder that is meant, which may be inside one that is closed. */
  private async folderNamed(asked: string): Promise<string> {
    const facts = await this.page.facts()
    const known = facts ? foldersOf(this.box, facts) : []
    // A name can be there more than once, and then the others may still be hidden.
    const exact = known.find((f) => f.key.toLowerCase() === asked.toLowerCase())
    if (exact) return exact.key
    const { folders } = await openAll(this.page, this.box, this.by(TREE_MS))
    const found = foldersNamed(folders, asked)
    if (found.length === 1) return found[0]!.key
    if (found.length === 0) throw new Error(`There is no folder “${asked}” in ${this.box.name}.`)
    const which = found.slice(0, 5).map((f) => f.key)
    throw new Error(`${this.box.name} has several folders “${asked}”: ${which.join('; ')}.`)
  }

  /** Any folder of the mailbox, by its key or its name. */
  private async openPath(asked: string): Promise<MailRow[]> {
    if (this.page.kind === 'gmail') return this.gmailPage(this.gmailFolder(asked), 1, FIND_MS)
    if (this.state.at !== 'inbox' && this.state.at !== 'browsing') await this.toInbox()
    // For an explicit nested path (e.g. "Inbox > Customers > Years"), expand only its ancestors
    // via toFolder instead of expanding every folder in the mailbox with openAll().
    let key: string | null = null
    if (asked.includes(' > ')) {
      const facts = await this.page.facts()
      const hit =
        facts && foldersOf(this.box, facts).find((f) => f.key.toLowerCase() === asked.toLowerCase())
      if (hit) {
        key = hit.key
        if (hit.selected) return this.settledRows(undefined, { key })
      } else {
        await this.page.call('remember', this.page.kind)
        this.state.at = 'browsing'
        if (await toFolder(this.page, asked, 'open', this.by(FIND_MS))) {
          await this.waitTree(500)
          const opened = await this.page.poll(async () => {
            const now = await this.page.facts()
            return (
              now &&
              foldersOf(this.box, now).find(
                (f) => f.selected && f.key.toLowerCase() === asked.toLowerCase(),
              )?.key
            )
          }, this.by(FIND_MS))
          if (opened) {
            await this.waitList([], false, 500)
            return this.settledRows(
              async (now) =>
                now.length === 0 || !!(await this.page.call<boolean>('renewed', this.page.kind)),
              { key: opened },
            )
          }
        }
      }
    }
    key ??= await this.folderNamed(asked)
    const selected = async (): Promise<boolean> => {
      const facts = await this.page.facts()
      return !!facts && foldersOf(this.box, facts).some((f) => f.key === key && f.selected)
    }
    if (await selected()) return this.settledRows(undefined, { key })
    await this.page.call('remember', this.page.kind)
    this.state.at = 'browsing'
    await toFolder(this.page, key, 'open', this.by(FIND_MS))
    await this.waitTree(500)
    if (!(await this.page.poll(selected, this.by(FIND_MS)))) {
      throw new Error(`The page of ${this.box.name} did not open that folder.`)
    }
    await this.waitList([], false, 500)
    return this.settledRows(
      async (now) => {
        return now.length === 0 || !!(await this.page.call<boolean>('renewed', this.page.kind))
      },
      { key },
    )
  }

  private async tabs(): Promise<ReturnType<typeof inboxTabs>> {
    const facts = await this.page.facts()
    return facts && inboxTabs(facts)
  }

  /**
   * Another part of the inbox. Its rows come a moment after it is selected, and until then the page can
   * draw those of the part before again. `before` is what was seen of that.
   */
  private async openTab(
    name: string,
    before: readonly Pick<MailRow, 'key'>[] = [],
  ): Promise<MailRow[]> {
    const oldKeys = before.length ? before.map((row) => row.key) : ((await this.keysInView()) ?? [])
    const old = new Set(oldKeys)
    const from = Date.now()
    await this.page.call('remember', this.page.kind)
    if (!(await this.page.call<boolean>('pressTab', name))) {
      throw new Error(`The list of ${this.box.name} did not appear. Try again in a moment.`)
    }
    await this.waitList(oldKeys, false, 1200)
    return this.settledRows(
      async (now) => {
        // A mail is in one part only. When it went to the other meanwhile, new rows are enough.
        if (Date.now() - from < TAB_MS && now.some((row) => old.has(row.key))) return false
        return now.length === 0 || !!(await this.page.call<boolean>('renewed', this.page.kind))
      },
      undefined,
      this.by(this.patience),
      0,
    )
  }

  /** Shows one part of the inbox, when it has two and the other one is open. */
  async toPart(part: Part | undefined): Promise<void> {
    const tabs = part && (await this.tabs())
    if (!tabs || !tabs.selected || tabs.selected === part) return
    this.state.part ??= tabs.selected
    await this.openTab(tabs[part])
  }

  /** All mail in a folder for the archive, as far as there is time. */
  private async everything(
    path: string,
    limit: number,
  ): Promise<{ messages: MailRow[]; complete: boolean }> {
    const opened = await this.openPath(path)
    const facts = await this.page.facts()
    const left = (): number => this.until - Date.now() - 1000
    if (facts && showsInbox(this.box, facts) && inboxTabs(facts)) {
      const parts = await this.recent(limit, left() / 2, endOf())
      const messages = parts.flatMap((part) => part.messages as MailRow[])
      return { messages, complete: parts.every((part) => part.complete) }
    }
    const moved = await this.page.call<boolean>('scroll', this.page.kind, true)
    const total = facts ? foldersOf(this.box, facts).find((f) => f.selected)?.total : undefined
    const until = this.by(left())
    const enough = (found: number): boolean => found >= Math.min(limit, total ?? limit)
    const first = moved === false ? opened : await this.settledRows()
    const { rows, all } = await this.collect(
      first,
      (found) => enough(found.size),
      until,
      endOf(total),
    )
    const ended = Date.now() < until && !this.state.stopped?.() && rows.length < limit
    const complete =
      all === null
        ? ended && (enough(rows.length) || (await this.page.call<boolean>('busy')) === false)
        : all && rows.length <= limit
    return { messages: rows.slice(0, limit), complete }
  }

  private gmailFolder(asked: string): string {
    const found = foldersNamed(gmailFolders(), asked)[0]
    if (found) return found.key
    throw new Error('In Gmail on the web only the standard folders can be opened from here.')
  }

  /** One page of a list in Gmail, by its address. */
  private async gmailPage(key: string, page: number, ms: number): Promise<MailRow[]> {
    if (this.state.at === 'new') await this.toInbox()
    const url = gmailListUrl(this.box, key, page, this.page.url)
    // Until the list comes, the page still shows the one before.
    const before = new Set(
      this.page.url === url ? [] : ((await this.rows()) ?? []).map((row) => row.key),
    )
    this.go(url, 'browsing')
    await this.leave()
    await this.ready()
    const from = Date.now()
    return this.settledRows(
      async (now) =>
        now.length === 0 ||
        before.size === 0 ||
        now.some((row) => !before.has(row.key)) ||
        // All mail can start with just what the inbox has.
        (key === '#all' && page === 1 && Date.now() - from > SAME_MS),
      undefined,
      this.by(ms),
    )
  }

  /**
   * A list of Gmail for the archive, from one of its pages on. `next` is where to go on. Gmail does not
   * say how many there are, so a page after the last one tells that it is the end.
   */
  private async gmailPages(
    path: string,
    limit: number,
    from: number,
  ): Promise<{ messages: MailRow[]; complete: boolean; next?: number }> {
    const key = this.gmailFolder(path)
    const found = new Map<string, MailRow>()
    let page = from
    let full = 0
    let short = false // the page before was not full, so this one is likely not there
    while (page === from || (found.size < limit && this.until - Date.now() > PAGE_MS + 5000)) {
      let rows: MailRow[]
      try {
        rows = await this.gmailPage(key, page, short ? EMPTY_MS + 2000 : PAGE_MS)
      } catch (error) {
        if (page === from) throw error
        // What came in counts, also when somebody else needs the page.
        if (short && this.page.alive && !this.state.stopped?.()) {
          return { messages: [...found.values()], complete: true }
        }
        break
      }
      const size = found.size
      for (const row of rows) if (!found.has(row.key)) found.set(row.key, row)
      if (found.size === size) return { messages: [...found.values()], complete: true }
      short = rows.length < full || !GMAIL_SIZES.includes(rows.length)
      full = Math.max(full, rows.length)
      page += 1
    }
    return { messages: [...found.values()], complete: false, next: page }
  }

  private async total(): Promise<number | undefined> {
    const facts = await this.page.facts()
    return facts ? inboxTotal(facts) : undefined
  }

  /** The newest mail in the inbox, for each part of it. */
  async recent(
    limit: number,
    ms = FIND_MS,
    patience?: number,
    initialFacts?: PageFacts,
  ): Promise<Omit<MailWebRecent, 'id'>[]> {
    const part = async (
      tab: MailWebRecent['tab'],
      first: MailRow[],
    ): Promise<Omit<MailWebRecent, 'id'>> => {
      const until = this.by(ms)
      const { rows, all, scrolled } = await this.collect(
        first,
        (found) => found.size >= limit,
        until,
        patience,
      )
      // A page that is slow or still busy may have more than it showed.
      const ended = rows.length < limit && Date.now() < until && !this.state.stopped?.()
      const complete =
        all === null
          ? ended && (await this.page.call<boolean>('busy')) === false
          : all && rows.length <= limit
      if (scrolled) await this.page.call('scroll', this.page.kind, true)
      return { tab, complete, messages: rows.slice(0, limit) }
    }
    const alreadyInbox = this.state.at === 'inbox'
    const inboxFacts =
      alreadyInbox && initialFacts
        ? ((this.lang = initialFacts.lang), initialFacts)
        : await this.toInbox()
    const scrolled = await this.page.call<boolean>('scroll', this.page.kind, true)
    const first = await this.settledRows(
      undefined,
      'inbox',
      this.by(this.patience),
      alreadyInbox && scrolled === false ? 0 : ROWS_MS,
    )
    const facts = first.length > 0 ? inboxFacts : await this.page.facts()
    const tabs = facts && inboxTabs(facts)
    const total = facts && inboxTotal(facts)
    if (first.length === 0 && facts && showsInbox(this.box, facts) && total === 0) {
      const empty = (tab: MailWebRecent['tab']) => ({ tab, complete: true, messages: [] })
      return tabs ? [empty('focused'), empty('other')] : [empty('')]
    }
    // Nothing to scroll for when every item in an unsplit inbox is already on screen.
    if (
      !tabs &&
      facts &&
      this.page.kind === 'outlook' &&
      first.length < limit &&
      first.length === total &&
      showsInbox(this.box, facts) &&
      (await this.page.call<boolean>('busy')) === false
    ) {
      return [{ tab: '', complete: true, messages: first }]
    }
    // A page that does not draw looks empty, and still says how much mail there is.
    const believed = async (parts: Omit<MailWebRecent, 'id'>[]): Promise<typeof parts> => {
      const empty = parts.every(({ messages }) => messages.length === 0)
      if (!empty || !total || !(await this.total())) return parts
      throw new Error(`The list of ${this.box.name} did not appear. Try again in a moment.`)
    }
    if (!tabs) return believed([await part('', first)])
    // Start where Outlook is. Only a person's page needs to go back to Focused.
    const start = tabs.selected || 'focused'
    const next = start === 'focused' ? 'other' : 'focused'
    const initial = await part(
      start,
      tabs.selected ? first : await this.openTab(tabs.focused, first),
    )
    const second = await part(next, await this.openTab(tabs[next], initial.messages))
    if (!this.state.helper && next === 'other') {
      await this.openTab(tabs.focused, second.messages)
    }
    return believed(start === 'focused' ? [initial, second] : [second, initial])
  }

  /** Waits until the page of before is gone, so nothing is read from it. */
  private async leave(): Promise<void> {
    if (this.page.kind === 'gmail') {
      await wait(200)
      return
    }
    await this.page.waitLoaded(this.until)
  }

  /**
   * Long lists only have the rows that are in view, so scroll until there are enough. With patience
   * it is only the end when nothing new came for so many ms.
   *
   * When it is known which list Outlook loaded, that also gives the rows out of view, and how many
   * there are: `all` says whether these are all of them. null is when only the page could tell.
   * To press a row or read the recipients of sent mail, use only rows actually in view.
   */
  private async collect(
    first: MailRow[],
    enough: (rows: Map<string, MailRow>) => boolean,
    until: number,
    patience = 0,
    source: 'list' | 'visible' | 'sent' = 'list',
  ): Promise<{ rows: MailRow[]; all: boolean | null; scrolled: boolean }> {
    const found = new Map<string, MailRow>()
    let total: number | null = null
    let matchedFolder = ''
    let scrolled = false
    const add = (shown: MailRow[]): void => {
      const list = source === 'list' ? this.page.data.listOf(shown, this.since) : null
      if (list) ({ total, folder: matchedFolder } = list)
      for (const row of [...shown, ...(list?.rows ?? [])]) {
        if (!found.has(row.key)) found.set(row.key, row)
      }
    }
    const addByKeys = (keys: string[]): boolean => {
      const list = matchedFolder ? this.page.data.listByKeys(keys, matchedFolder, this.since) : null
      if (!list) return false
      total = list.total
      for (const row of list.rows) {
        if (!found.has(row.key)) found.set(row.key, row)
      }
      return true
    }
    add(first)
    let stuck = 0
    let newest = Date.now()
    const ended = (): boolean => {
      if (total !== null)
        return found.size >= total || Date.now() - newest > Math.max(patience, MORE_MS)
      return patience ? stuck > 0 && Date.now() - newest > patience : stuck >= 3
    }
    if (this.state.helper && this.page.alive && !enough(found) && !ended()) {
      this.page.contents.setFrameRate(SCROLL_FPS)
    }
    while (!enough(found) && !ended() && Date.now() < until && !this.state.stopped?.()) {
      const { kind } = this.page
      const moved =
        total === null
          ? await this.page.call<boolean | 'none'>('scroll', kind, false)
          : await this.page.call<boolean | 'none'>('toEnd', kind)
      if (moved === 'none') break
      if (moved) scrolled = true
      const patient = total !== null || patience > 1000
      if (!moved && patient && stuck > 0) await this.page.call('nudge', kind)
      // A hidden page can reach the last loaded row before Outlook adds the next batch.
      if (!moved && source === 'sent' && !this.state.helper) break
      if (!moved) {
        if (total !== null) await this.page.waitList(250)
        else await wait(source === 'sent' ? 80 : 180)
      }
      const size = found.size
      if (matchedFolder && source === 'list') {
        await this.page.takeLists()
        const keys = await this.page.rowKeys()
        if (!keys || !addByKeys(keys)) {
          const next = (await this.rows()) ?? []
          add(next)
        }
      } else {
        const next = (await this.rows()) ?? []
        // We scroll less than one screen. A gap means Outlook skipped rows. Retry on a fresh page.
        if (source === 'sent' && !next.some((row) => found.has(row.key))) break
        add(next)
      }
      stuck = found.size > size ? 0 : stuck + 1
      if (stuck === 0) newest = Date.now()
    }
    return { rows: [...found.values()], all: total === null ? null : found.size >= total, scrolled }
  }

  private async upTo(
    first: MailRow[],
    limit: number,
    source: 'list' | 'visible' = 'list',
  ): Promise<{ messages: MailRow[] }> {
    // A settled empty list has no row to scroll from.
    if (!first.length) return { messages: [] }
    const { rows } = await this.collect(
      first,
      (found) => found.size >= limit,
      this.by(FIND_MS),
      0,
      source,
    )
    await this.page.call('scroll', this.page.kind, true)
    return { messages: rows.slice(0, limit) }
  }

  /** A hidden page can still be in the folder we just listed. Always start at its top. */
  private async resumeFolder(folder?: MailWebPlace, path?: string): Promise<MailRow[] | null> {
    if (!this.state.helper || this.state.at !== 'browsing' || this.page.kind !== 'outlook')
      return null
    if (!path && (!folder || folder === 'inbox')) return null
    const facts = await this.page.facts()
    if (!facts || facts.composing || facts.searching || showsInbox(this.box, facts)) return null
    if (folder === 'sent' && (!sentFolder(facts)?.selected || !atSentItems(this.box, facts.url)))
      return null
    if (path) {
      if (
        !foldersOf(this.box, facts).some(
          (f) => f.selected && f.key.toLowerCase() === path.toLowerCase(),
        )
      )
        return null
    } else if (folder && folder !== 'sent') {
      if (!foldersOf(this.box, facts).some((f) => f.selected && f.role === folder)) return null
    }
    this.lang = facts.lang
    await this.page.call('scroll', this.page.kind, true)
    const rows = await this.rows()
    if (!rows?.length || !(await this.page.call<boolean>('atTop', this.page.kind))) return null
    return rows
  }

  private async list(
    limit: number,
    folder?: MailWebPlace,
    path?: string,
  ): Promise<{ messages: MailRow[] }> {
    if (
      this.state.helper &&
      this.page.kind === 'outlook' &&
      this.box.provider !== 'owa' &&
      inSentItems({ action: 'list', folder, path })
    ) {
      // Only a complete screenful counts. Otherwise fall through to a fresh folder.
      if (this.state.at === 'inbox') {
        const shown = await this.sentHere(limit, path).catch(() => null)
        if (shown) return shown
      } else {
        const rows = await this.resumeFolder('sent', path)
        if (rows && (await this.page.call<boolean>('busy')) === false) {
          const shown = await this.sentFromTop(rows, limit)
          if (shown) return { messages: shown.messages }
        }
      }
    }
    if (path) return this.upTo(await this.openPath(path), limit)
    if (folder && folder !== 'inbox') return this.upTo(await this.openFolder(folder), limit)
    const parts = await this.recent(limit)
    const messages = parts.flatMap((part) => part.messages as MailRow[])
    // Two parts become one list, unless a time in it could not be read.
    if (parts.length > 1 && messages.every((m) => m.date)) messages.sort((a, b) => b.date - a.date)
    return { messages: messages.slice(0, limit) }
  }

  private async search(
    text: string,
    limit: number,
    folder?: MailWebPlace,
    path?: string,
  ): Promise<{ messages: MailRow[] }> {
    const first = await this.find(text, folder, path)
    if (this.page.kind === 'outlook' && first.length > 0 && first.length < limit) {
      // The results have settled. A short list without a scrollbar needs no scroll retries.
      const extent = await this.page.call<Extent>('extent', this.page.kind)
      if (extent?.fits && !extent.busy && (await this.page.call('waiting')) === false)
        return { messages: first }
    }
    // A single result also matches the inbox list Outlook loaded before the search.
    // Only the rows in the search itself can tell us what else belongs here.
    return this.upTo(first, limit, 'visible')
  }

  /** The first results. A search goes through all folders, unless it has to stay in one. */
  private async find(text: string, folder?: MailWebPlace, path?: string): Promise<MailRow[]> {
    if (this.page.kind === 'gmail' && !path) {
      if (this.state.at === 'new') await this.toInbox()
      await this.page.call('remember', 'gmail')
      this.go(gmailSearchUrl(this.box, text, this.page.url, folder))
      await this.leave()
      await this.ready()
      return this.settledRows()
    }
    // Outlook searches in the folder that is open, and from the inbox in all of them.
    if (path) await this.openPath(path)
    else if (folder && folder !== 'inbox') await this.openFolder(folder)
    else await this.toInbox()
    this.state.at = 'browsing'
    await this.startSearch(text)
    const rows = await this.results()
    if (rows.length > 0 || folder || path) return rows
    const wider = await this.page.call<boolean>('button', COMMANDS.everywhere)
    return wider ? this.results() : rows
  }

  private goOn(): void {
    if (this.state.stopped?.()) throw new Error('Somebody else needs this page now.')
  }

  /** The field does nothing for a while after the page opens, so press Enter until it searches. */
  private async startSearch(text: string): Promise<void> {
    const from = Date.now()
    let field = false
    const started = await this.page.poll(async () => {
      this.goOn()
      if (!(await this.page.call<boolean>('search', this.page.kind, text))) return false
      field = true
      return this.page.poll(
        async () => {
          if ((await this.page.call<boolean>('inFolder')) === false) return true
          // A page that does not show it this way: then only by what is in the list.
          return Date.now() - from > 4000 && this.page.call<boolean>('replaced', this.page.kind)
        },
        // Outlook can keep the folder selected briefly after accepting Enter. A second
        // submission would replace the rows while the first result is being read.
        this.by(Date.now() - from < 2000 ? 400 : 800),
        25,
      )
    }, this.by(SEARCH_MS))
    if (started) return
    throw new Error(
      field
        ? `The page of ${this.box.name} did not start to search. Try again in a moment.`
        : `Atrium did not find where to search in the page of ${this.box.name}.`,
    )
  }

  /** What a search found. Nothing only counts when the page is done, never because it is slow. */
  private async results(): Promise<MailRow[]> {
    let before = ''
    let emptySince = 0
    let sawWaiting = false
    const rows = await this.page.poll(
      async () => {
        this.goOn()
        const keysNow = await this.keysInView()
        if (!keysNow) return null
        if (keysNow.length === 0) {
          before = ''
          const waiting = await this.page.call<boolean>('waiting')
          if (waiting !== false) {
            if (waiting) {
              sawWaiting = true
              await this.page.call('waitForSearch', this.page.kind, NO_RESULTS)
            }
            emptySince = 0
            return null
          }
          // After widening the search the old empty notice may still be on screen.
          if (sawWaiting && (await this.page.call<boolean>('says', NO_RESULTS))) return []
          emptySince ||= Date.now()
          return emptySince && Date.now() - emptySince > NONE_MS ? [] : null
        }
        emptySince = 0
        // Rows of before must never pass for results.
        if (!(await this.page.call<boolean>('renewed', this.page.kind))) return null
        const keys = keysNow.join()
        if (sawWaiting && (await this.page.call<boolean>('busy')) === false) {
          const parsed = await this.rows()
          if (parsed && parsed.length > 0 && parsed.map((r) => r.key).join() === keys) return parsed
          before = keys
          return null
        }
        const same = keys === before
        before = keys
        if (same) {
          const parsed = await this.rows()
          if (parsed && parsed.map((r) => r.key).join() === keys) return parsed
          return null
        }
        if ((await this.page.call('busy')) !== false) await wait(35)
        return null
      },
      this.by(SEARCH_MS),
      TALK_STEP_MS,
    )
    if (rows) return rows
    throw new Error(`The page of ${this.box.name} took too long to search. Try again in a moment.`)
  }

  /** Scrolls down using only row keys until `key` is visible, then parses just that one row. */
  private async scrollToKey(first: MailRow[], key: string, ms = FIND_MS): Promise<MailRow | null> {
    const immediate = first.find((row) => row.key === key)
    if (immediate) return immediate
    const until = this.by(ms)
    const { kind } = this.page
    const initialKeys = await this.page.rowKeys()
    if (initialKeys === null) {
      const { rows } = await this.collect(first, (found) => found.has(key), until, 0, 'visible')
      return rows.find((row) => row.key === key) ?? null
    }
    const seen = new Set(initialKeys)
    if (seen.has(key)) return (await this.rowInView(key)) ?? null
    if (this.state.helper && this.page.alive) this.page.contents.setFrameRate(SCROLL_FPS)
    let stuck = 0
    while (stuck < 3 && Date.now() < until && !this.state.stopped?.()) {
      const moved = await this.page.call<boolean | 'none'>('scroll', kind, false)
      if (moved === 'none') break
      if (!moved) await wait(160)
      const before = seen.size
      const next = (await this.page.rowKeys()) ?? []
      if (next.includes(key)) return (await this.rowInView(key)) ?? null
      for (const k of next) seen.add(k)
      stuck = seen.size > before ? 0 : stuck + 1
    }
    return null
  }

  /** Finds a message in what the page shows, then where it was seen, and else in the inbox. */
  private async locate(
    key: string,
    near?: MailWebJob['near'],
    resume = false,
  ): Promise<MailRow | null> {
    if (this.state.at !== 'new') {
      const here = await this.rowInView(key)
      if (here) return here
    }
    const look = (first: MailRow[], ms = FIND_MS): Promise<MailRow | null> =>
      this.scrollToKey(first, key, ms)
    if (resume && near && !near.text) {
      const rows = await this.resumeFolder(near.folder, near.path)
      const match = rows && (await look(rows, SENT_PAGE_MS))
      if (match) return match
    }
    let found: MailRow | null
    if (near?.text) found = await look(await this.find(near.text, near.folder, near.path))
    else if (near?.path) found = await look(await this.openPath(near.path))
    else if (near?.folder && near.folder !== 'inbox') {
      found = await look(await this.openFolder(near.folder))
    } else {
      const rows = await this.openFolder('inbox')
      const tabs = await this.tabs()
      // Going through one part of a long inbox takes seconds, so first the part where it was.
      if (tabs && near?.tab === 'other') {
        found = await look(await this.openTab(tabs.other, rows))
        found ??= await look(await this.openTab(tabs.focused))
      } else {
        found = await look(rows)
        if (!found && tabs) found = await look(await this.openTab(tabs.other, rows))
      }
    }
    // It may have been moved since.
    return found || !near?.subject ? found : look(await this.find(near.subject))
  }

  private notFound(): Error {
    return new Error(`That mail is not in ${this.box.name} any more. List or search again.`)
  }

  /** Opens a mail for the person who looks at the page. False when it is not where it was. */
  async show(key: string, near: MailWebJob['near']): Promise<boolean> {
    const row = await this.locate(key, near)
    return !!row && !!(await this.page.call<boolean>('open', this.page.kind, key))
  }

  /** Opens a mail for the person who looks at the page, and starts an answer to it. */
  async answer(key: string, near: MailWebJob['near'], how: MailWebAnswer): Promise<boolean> {
    const { kind } = this.page
    if (kind === 'gmail') await this.openByAddress(key, near)
    const open = await this.messageState(key)
    const press = kind !== 'gmail' && !open?.here
    if (press) {
      if (!(await this.locate(key, near))) return false
      await this.pressRow(key)
    }
    // Never the mail that was open before: the answer would go to somebody else.
    await this.message(key, press)
    this.goOn()
    // A draft opens to write in, and then there is nothing to answer.
    if (await this.isComposing()) return false
    const start = (pattern: string): Promise<boolean | null> =>
      this.page.poll(async () => {
        this.goOn()
        return this.page.call<boolean>('button', pattern)
      }, this.by(4000))
    if (await start(COMMANDS[how])) return true
    // A mail to one person can have no button to answer everybody.
    return how === 'replyAll' && !!(await start(COMMANDS.reply))
  }

  private async pressRow(key: string): Promise<void> {
    this.state.opened = true
    this.goOn()
    await this.page.call('open', this.page.kind, key, true)
  }

  /**
   * A whole conversation, as Outlook loads it for its page: then nothing has to be drawn first. The
   * page itself is what is left for another web mail, or when Outlook gives it another way.
   */
  private async whole(key: string, near?: MailWebJob['near']): Promise<MailWebWhole> {
    if (this.page.kind === 'gmail') {
      await this.openByAddress(key, near)
      return this.shownWhole(key, null, await this.message(key, false))
    }
    const row = await this.locate(key, near, true)
    if (!row) throw this.notFound()
    return this.wholeOfRow(row)
  }

  /** The same, only from what the page has now. null when the mail is not there. */
  async wholeHere(
    key: string,
    part?: Part,
    initialFacts?: PageFacts,
  ): Promise<MailWebWhole | null> {
    if (this.page.data.works) {
      const talk = await this.page.talk(key)
      if (talk && isWhole(talk, this.page.data.dateOf(key))) return wholeOf('', talk.parts)
    }
    this.lang = (initialFacts ?? (await this.page.facts()))?.lang ?? ''
    const row = await this.rowInView(key)
    if (row) return this.wholeOfRow(row)
    // Below the rows in view the list still says when its newest mail came.
    const talk = await this.page.talk(key)
    if (talk && isWhole(talk, this.page.data.dateOf(key))) return wholeOf('', talk.parts)
    await this.toPart(part)
    const there = await this.rowInView(key)
    return there ? this.wholeOfRow(there) : null
  }

  private async wholeOfRow(row: MailRow): Promise<MailWebWhole> {
    const { key, subject, date } = row
    const known = await this.page.talk(key)
    if (known && isWhole(known, date)) return wholeOf(subject, known.parts)
    this.goOn()
    const open = await this.messageState(key)
    const shows = !!open?.here && open.fresh
    if (!shows) await this.pressRow(key)
    const fresh = !shows && !open?.here
    const fromPage = shows || !this.page.data.works
    const until = this.by(fromPage ? TALK_MS / 5 : TALK_MS)
    // Without list data Outlook may only give us the reading pane. Watch for the new body
    // instead of waiting for the whole timeout, but prefer a conversation if one came too.
    if (!this.page.data.works && !known) {
      const shown = await this.page.call<ShownMessage>('waitMessage', this.page.kind, key, subject)
      this.goOn()
      if (shown) {
        const talk = await this.page.talk(key)
        if (!talk) return this.shownWhole(key, row, shown, 0, shows)
        if (isWhole(talk, date)) return wholeOf(subject, talk.parts)
      }
    }
    let late = known
    let talk: Talk | null = null
    while (this.page.alive && Date.now() < until) {
      this.goOn()
      const left = until - Date.now()
      const next = await this.page.waitTalk(key, late?.at ?? 0, Math.min(400, left))
      if (next) {
        late = next
        if (isWhole(next, date)) {
          talk = next
          break
        }
      } else if (Date.now() >= until) {
        break
      }
    }
    if (talk) return wholeOf(subject, talk.parts)
    // It came just now, so its date only looks older than what the row says.
    if (late && late !== known && isWhole(late, 0)) return wholeOf(subject, late.parts)
    return this.shownWhole(key, row, await this.message(key, fresh), late?.at, shows)
  }

  /**
   * The files that the page shows with a mail, or the conversation itself when Outlook gives that
   * only now, later than `after`.
   */
  private async lateParts(
    key: string,
    row: MailRow | null,
    after: number,
    alreadyOpen = false,
  ): Promise<{ talk?: Talk; files: MailWebPart['files'] }> {
    if (this.page.kind === 'gmail') return { files: [] }
    if (row?.files === false && !this.page.data.works) return { files: [] }
    let files =
      (await this.page.call<{ name: string; mail: string }[]>('files', this.page.kind)) ?? []
    if (files.length > 0 || (alreadyOpen && !this.page.data.works)) {
      return { files: files.map((file) => ({ ...file, type: '', size: 0 })) }
    }
    const maxWait = row?.files
      ? HAS_FILES_MS
      : this.page.data.works
        ? Math.min(FILES_MS, 350)
        : (await this.page.call<boolean>('hasCards'))
          ? 350
          : 60
    let before = ''
    const talk = await this.page.poll(
      async () => {
        this.goOn()
        if (this.page.data.works) {
          const next = await this.page.talk(key, after)
          if (next && isWhole(next, 0)) return next
        }
        files = (await this.page.call<typeof files>('files', this.page.kind)) ?? []
        const same = files.length > 0 && JSON.stringify(files) === before
        before = JSON.stringify(files)
        return same ? 'files' : null
      },
      this.by(maxWait),
      TALK_STEP_MS,
    )
    if (talk && talk !== 'files') return { talk, files: [] }
    return { files: files.map((file) => ({ ...file, type: '', size: 0 })) }
  }

  /** The mail that is open, as one part, from the page itself. */
  private async shownWhole(
    key: string,
    row: MailRow | null,
    message: ShownMessage,
    after = 0,
    alreadyOpen = false,
  ): Promise<MailWebWhole> {
    const { talk, files } = await this.lateParts(key, row, after, alreadyOpen)
    if (talk) return wholeOf(row?.subject || message.subject, talk.parts)
    const page =
      message.html !== undefined
        ? message
        : await this.page.call<{ html: string; draft: boolean }>('html', this.page.kind)
    const from = row?.from ?? message.from
    const email = /<([^<>]*)>$/.exec(from)?.[1] ?? (/^\S+@\S+$/.test(from) ? from : '')
    const subject = row?.subject || message.subject
    const part: MailWebPart = {
      ...{ id: key, from: parsePerson({ name: from.replace(/\s*<[^<>]*>$/, ''), email }) },
      ...{
        to: [],
        cc: [],
        date: row?.date ?? parseMailDate(message.date, this.lang, Date.now()),
        subject,
      },
      snippet: row?.snippet || tidy(message.text).slice(0, 200),
      ...{ html: page?.html ?? '', text: message.text, draft: page?.draft === true },
      ...{ unread: row?.unread ?? false, files },
    }
    return wholeOf(subject, [part])
  }

  private noFiles(): Error {
    return new Error(`The page of ${this.box.name} cannot give this. Open the mail there.`)
  }

  /** Makes the page show a mail, of which the text does not matter. */
  private async bring(key: string): Promise<void> {
    const look = () => this.messageState(key)
    const was = await look()
    if (was?.here && was.fresh) return
    await this.pressRow(key)
    const from = Date.now()
    const there = await this.page.poll(async () => {
      const now = await look()
      // The mail that was open already stays as it is.
      return !!now?.here && (now.fresh || (!!was?.here && Date.now() - from > TURN_MS))
    }, this.by(FIND_MS))
    if (!there) throw new Error(`${this.box.name} did not show that mail. List or search again.`)
  }

  private async bringNear(key: string, near?: MailWebJob['near']): Promise<void> {
    if (this.page.kind === 'gmail') throw this.noFiles()
    if (!(await this.locate(key, near))) throw this.notFound()
    await this.bring(key)
  }

  /**
   * Works on a mail that is in the list the page has now. null when it is not, or when somebody
   * comes to look at the page: then the hidden one does it.
   */
  private async onHere<T>(
    key: string,
    part: Part | undefined,
    task: () => Promise<T>,
  ): Promise<T | null> {
    try {
      this.lang = (await this.page.facts())?.lang ?? ''
      const inView = async (): Promise<boolean> => {
        const has = await this.page.call<boolean>('hasRow', this.page.kind, key)
        if (has !== null) return has
        return !!(await this.rows())?.some((row) => row.key === key)
      }
      if (!(await inView())) {
        await this.toPart(part)
        if (!(await inView())) return null
      }
      await this.bring(key)
    } catch {
      return null
    }
    try {
      return await task()
    } catch (error) {
      if (this.state.stopped?.()) return null
      throw error
    }
  }

  /** The pictures inside a mail. Those that the page does not get in time are left out. */
  private async pictures(
    key: string,
    near?: MailWebJob['near'],
    cids?: string[],
  ): Promise<{ pictures: MailWebPicture[] }> {
    // The helper often still shows the message whose text it just returned.
    if (this.page.kind === 'gmail') throw this.noFiles()
    const open = await this.messageState(key)
    if (!open?.selected || !open.fresh) await this.bringNear(key, near)
    return this.shownPictures(cids)
  }

  picturesHere(
    key: string,
    part?: Part,
    cids?: string[],
  ): Promise<{ pictures: MailWebPicture[] } | null> {
    return this.onHere(key, part, () => this.shownPictures(cids))
  }

  private async shownPictures(cids: string[] = []): Promise<{ pictures: MailWebPicture[] }> {
    const { kind } = this.page
    const from = Date.now()
    const ids = [...new Set(cids.map((cid) => cid.toLowerCase()))]
    const wanted = JSON.stringify(ids)
    let seen: { cid: string; ready: boolean }[] = []
    await this.page.poll(
      async () => {
        this.goOn()
        seen = (await this.page.call<typeof seen>('pictures', kind, wanted)) ?? seen
        if (seen.length === 0) return Date.now() - from > NO_PICTURES_MS
        if (seen.length < ids.length && Date.now() - from < NO_PICTURES_MS) return false
        return seen.every((picture) => picture.ready)
      },
      this.by(PICTURES_MS),
      25,
    )
    const readyCids = seen.filter((p) => p.ready).map((p) => p.cid)
    if (readyCids.length === 0) return { pictures: [] }
    const got =
      (await this.page.call<MailWebPicture[]>(
        'picturesData',
        kind,
        JSON.stringify(readyCids),
        String(MAX_PICTURE),
        String(MAX_PICTURES),
      )) ?? []
    return { pictures: got.filter((p) => p.data && PICTURE_TYPES.test(p.type)) }
  }

  /** A file of a mail, by its name. */
  private async file(
    key: string,
    name: string,
    near?: MailWebJob['near'],
    item?: string,
  ): Promise<MailWebFile> {
    await this.bringNear(key, near)
    return this.shownFile(name, item)
  }

  fileHere(key: string, name: string, part?: Part, item?: string): Promise<MailWebFile | null> {
    return this.onHere(key, part, () => this.shownFile(name, item))
  }

  private async shownFile(name: string, item = ''): Promise<MailWebFile> {
    const { kind } = this.page
    const count = await this.page.poll(async () => {
      this.goOn()
      return this.page.call<number>('fileMenu', kind, name, item)
    }, this.by(MENU_MS))
    if (!count) {
      throw new Error(`The page of ${this.box.name} does not show that file. Open the mail there.`)
    }
    if (count > 1) {
      throw new Error(`That mail has several files with this name. Open it in ${this.box.name}.`)
    }
    const expected = await expectFile(this.page.contents, MAX_FILE)
    try {
      const pressed = await this.page.poll(
        () => this.page.call<boolean>('menuCommand', COMMANDS.download),
        this.by(MENU_MS),
      )
      if (!pressed) {
        await this.page.call('escape')
        throw new Error(`Atrium did not find how to download in the page of ${this.box.name}.`)
      }
      const late = wait(Math.max(0, this.until - Date.now())).then(() => null)
      const file = await Promise.race([expected.file, late])
      if (!file) throw new Error(`The page of ${this.box.name} took too long to give this file.`)
      return { name, type: file.type, data: file.data.toString('base64') }
    } finally {
      await expected.stop()
    }
  }

  /** Opens a mail with a press on its row, and gives its text. */
  private async openRow(key: string): Promise<{ subject: string; text: string }> {
    const open = await this.messageState(key)
    // After a mail went away the next one is selected, while the page can still show the old one.
    const shows = !!open?.here && open.fresh
    if (!shows) await this.pressRow(key)
    return this.message(key, !shows)
  }

  private async read(key: string, near?: MailWebJob['near']): Promise<unknown> {
    // Gmail has an address for every mail. Elsewhere a press on the row is what surely works.
    const row = this.page.kind === 'gmail' ? null : await this.locate(key, near)
    if (row) {
      const message = await this.openRow(key)
      return {
        subject: message.subject || row.subject,
        from: row.from,
        date_text: row.date_text,
        text: message.text,
      }
    }
    await this.openByAddress(key, near)
    const { subject, from, date, text } = await this.message(key, false)
    return { subject, from, date_text: date, text }
  }

  private async openByAddress(key: string, near?: MailWebNear): Promise<void> {
    const url = messageUrl(this.box, key, this.page.url, near)
    if (!url) throw this.notFound()
    this.go(url)
    await this.leave()
    await this.ready()
  }

  private async message(key: string, fresh: boolean): Promise<ShownMessage> {
    let before = ''
    const message = await this.page.poll(async () => {
      const now = await this.page.call<ShownMessage & { here: boolean; fresh: boolean }>(
        'message',
        this.page.kind,
        key,
      )
      if (!now?.here || !now.text || (fresh && !now.fresh)) return null
      const same = now.text === before
      before = now.text
      return same ? now : null
    }, this.by(FIND_MS))
    if (!message) throw new Error(`${this.box.name} did not show that mail. List or search again.`)
    return message
  }

  private rowHasAction = new Map<Change, boolean>()
  private multiSelect: boolean | null = null

  /** Waits via MutationObserver for one or more rows to leave the list (or move in search). */
  private async waitRemoved(
    keys: string[],
    ms = EFFECT_MS,
    confirmFolder = '',
    searchMoveName = '',
  ): Promise<string[] | null> {
    const budget = Math.min(ms, Math.max(0, this.until - Date.now()))
    if (budget <= 0) return []
    return this.page.call<string[]>(
      'waitGone',
      this.page.kind,
      JSON.stringify(keys),
      String(budget),
      confirmFolder,
      searchMoveName,
    )
  }

  /** Confirms a single row left the list, using MutationObserver with fallback to polling. */
  private async confirmAway(key: string, change: Away, ms = EFFECT_MS): Promise<boolean> {
    const gone = await this.waitRemoved([key], ms)
    if (gone !== null) return gone.includes(key)
    return !!(await this.page.poll(() => this.did(key, change), this.by(ms)))
  }

  /** Confirms a non-away row state change (seen/unread/star/unstar) with MutationObserver. */
  private async confirmState(key: string, change: Change, ms = EFFECT_MS): Promise<{ done: true }> {
    const until = this.by(ms)
    const { kind } = this.page
    while (this.page.alive && Date.now() < until) {
      const row = await this.rowInView(key)
      if (this.isSo(row, change)) return { done: true }
      const raw = await this.page.call<{ label: string; buttons?: string[] } | null>(
        'rowOf',
        kind,
        key,
      )
      if (raw === null) {
        if (await this.page.poll(() => this.did(key, change), until)) return { done: true }
        break
      }
      const left = Math.min(1500, Math.max(0, until - Date.now()))
      if (left <= 0) break
      const mutated = await this.page.call<boolean>(
        'waitRowMutation',
        kind,
        key,
        raw.label,
        change === 'star' || change === 'unstar' ? JSON.stringify(raw.buttons ?? []) : '',
        String(left),
      )
      if (mutated === null) {
        if (await this.page.poll(() => this.did(key, change), until)) return { done: true }
        break
      }
    }
    throw this.unsure()
  }

  /**
   * Attempts to apply `change` to multiple currently visible rows at once via Outlook's row
   * checkboxes and toolbar. Returns the keys confirmed done, or empty when checkboxes are absent
   * or cannot be verified safely.
   */
  private async tryBatchChange(keys: Several, change: Change): Promise<string[]> {
    if (
      this.multiSelect === false ||
      this.page.kind !== 'outlook' ||
      change === 'star' ||
      change === 'unstar' ||
      keys.length < 2
    ) {
      return []
    }
    const { kind } = this.page
    const visible = await this.keysInView()
    if (!visible) return []
    const visibleSet = new Set(visible)
    const candidates = keys.map((k) => k.key).filter((k) => visibleSet.has(k))
    if (candidates.length < 2) return []
    const picked = await this.page.call<{ supported: boolean; keys: string[] }>(
      'checkRows',
      kind,
      JSON.stringify(candidates),
    )
    if (!picked?.supported || picked.keys.length < 2) {
      if (picked && !picked.supported && candidates.length >= 2) this.multiSelect = false
      return []
    }
    this.multiSelect = true
    try {
      const pressed = await this.page.call<boolean>(
        'toolbarCommand',
        kind,
        COMMANDS[change],
        isAway(change),
      )
      if (!pressed) {
        await this.page.call('clearChecks', kind)
        return []
      }
      if (isAway(change)) {
        const gone = (await this.waitRemoved(picked.keys, EFFECT_MS)) ?? []
        if (gone.length < picked.keys.length) await this.page.call('clearChecks', kind)
        return gone
      }
      const done: string[] = []
      const until = this.by(EFFECT_MS)
      await this.page.poll(async () => {
        for (const k of picked.keys) {
          if (done.includes(k)) continue
          const row = await this.rowInView(k)
          if (this.isSo(row, change)) done.push(k)
        }
        return done.length === picked.keys.length
      }, until)
      await this.page.call('clearChecks', kind)
      return done
    } catch {
      await this.page.call('clearChecks', kind).catch(() => undefined)
      return []
    }
  }

  private async change(
    key: string,
    change: Change,
    near?: MailWebNear,
    again = true,
  ): Promise<{ done: true }> {
    if (this.page.kind === 'gmail') return this.changeInGmail(key, change, near)
    // A draft that is open does not go away: it opens or saves itself again. So close it first.
    if (await this.isComposing()) this.state.at = 'new'
    const row = await this.locate(key, near)
    if (!row) throw this.notFound()
    if (this.isSo(row, change)) return { done: true }
    const facts = await this.page.facts()
    if (change === 'trash') {
      // A search also finds what is in the trash, and there Delete is for good.
      if (!near?.text && (await this.isInTrash(key, facts))) return { done: true }
      if (this.showsDrafts(facts)) return this.trashDraft(key)
    }
    const from = isAway(change) ? this.placeFrom(facts) : null
    const done = (): Promise<boolean> => this.did(key, change)
    // A flag has its button on the row. Opening the mail for it could mark it as read.
    const pressed =
      change === 'star' || change === 'unstar'
        ? await this.page.poll(() => this.pressOn(key, change), this.by(3000))
        : await this.pressCommand(key, change, done, !!facts?.searching)
    if (!pressed) {
      throw new Error(`Atrium did not find the button for this in the page of ${this.box.name}.`)
    }
    if (!isAway(change)) return this.confirmState(key, change)
    if (await this.confirmAway(key, change, EFFECT_MS)) return { done: true }
    return this.settle(key, change, from, again)
  }

  /**
   * Looks whether a mail went to the archive or the trash after the button for it was pressed, and
   * presses it once more when the mail is still in its folder.
   */
  async settle(
    key: string,
    change: Away,
    from: MailWebNear | null,
    again = true,
  ): Promise<{ done: true }> {
    const went = from && (await this.wentTo(key, { folder: change }, from).catch(() => null))
    if (went) return { done: true }
    if (went === false && again && this.until - Date.now() > AWAY_AGAIN_MS) {
      return this.change(key, change, from ?? undefined, false)
    }
    throw this.unsure()
  }

  private async isInTrash(key: string, facts?: PageFacts | null): Promise<boolean> {
    const current = facts === undefined ? await this.page.facts() : facts
    if (!current?.searching) return false
    const trash = foldersOf(this.box, current).find(({ role }) => role === 'trash')
    return !!trash && !!(await this.page.call<boolean>('rowSays', this.page.kind, key, trash.name))
  }

  private showsDrafts(facts: PageFacts | null): boolean {
    return !!facts && !facts.searching && !!draftsFolder(facts)?.selected
  }

  /**
   * Throws a draft away without opening it: one that is open saves itself again, and then stays. When
   * the list keeps showing it, a new list tells whether it is really still there.
   */
  private async trashDraft(key: string): Promise<{ done: true }> {
    const gone = (): Promise<boolean> => this.did(key, 'trash')
    const press = async (): Promise<boolean> =>
      (await this.pressOnRow(key)) || (await this.pressCommand(key, 'trash', gone))
    if ((await press()) && (await this.confirmAway(key, 'trash', DRAFT_GONE_MS))) {
      return { done: true }
    }
    this.state.at = 'new'
    if (!(await this.locate(key, { folder: 'drafts' }))) return { done: true }
    if (!(await press())) {
      throw new Error(`Atrium did not find the button for this in the page of ${this.box.name}.`)
    }
    if (await this.confirmAway(key, 'trash', DRAFT_GONE_MS)) return { done: true }
    throw this.unsure()
  }

  private rowHasTrash = true
  /** Throws away with the button of the row or else its menu, so that nothing opens. */
  private async pressOnRow(key: string): Promise<boolean> {
    const fast = await this.page.call<'hover' | 'menu' | 'missing' | 'none'>(
      'quickAction',
      this.page.kind,
      key,
      COMMANDS.trash,
      true,
      String(this.rowHasTrash ? 150 : 0),
      '1200',
      false,
    )
    if (fast === 'hover' || fast === 'menu') {
      this.rowHasTrash = fast === 'hover'
      return true
    }
    if (fast !== null) return false
    // Fallback for pages without quickAction.
    const until = this.by(this.rowHasTrash ? 1000 : 0)
    this.rowHasTrash = !!(await this.page.poll(() => this.pressOn(key, 'trash'), until))
    if (this.rowHasTrash) return true
    await this.page.call('menu', this.page.kind, key)
    const inMenu = (): Promise<boolean | null> =>
      this.page.call<boolean>('menuCommand', COMMANDS.trash)
    if (await this.page.poll(inMenu, this.by(1500))) return true
    await this.page.call('escape')
    return false
  }

  /**
   * Attempts to move multiple visible rows in one Move dialog via Outlook's row checkboxes.
   * Returns confirmed moved keys, or empty when checkboxes are unsupported.
   */
  private async tryBatchMove(
    keys: Several,
    folder: string,
    from: MailWebNear | null,
    searching: boolean,
  ): Promise<string[]> {
    if (this.multiSelect === false || this.page.kind !== 'outlook' || keys.length < 2) return []
    const { kind } = this.page
    const visible = await this.keysInView()
    if (!visible) return []
    const visibleSet = new Set(visible)
    const candidates = keys.map((k) => k.key).filter((k) => visibleSet.has(k))
    if (candidates.length < 2) return []
    const picked = await this.page.call<{ supported: boolean; keys: string[] }>(
      'checkRows',
      kind,
      JSON.stringify(candidates),
    )
    if (!picked?.supported || picked.keys.length < 2) {
      if (picked && !picked.supported && candidates.length >= 2) this.multiSelect = false
      return []
    }
    this.multiSelect = true
    const cleanup = async (): Promise<void> => {
      await this.page.call('moveButton', COMMANDS.cancel).catch(() => undefined)
      await this.page.call('escape').catch(() => undefined)
      await this.page.call('clearChecks', kind).catch(() => undefined)
    }
    try {
      const opened = await this.page.call<boolean>('toolbarCommand', kind, COMMANDS.moveTo, false)
      const menu = opened && (await this.waitMenuItem(COMMANDS.otherFolder, 1200, 450))
      if (!menu) {
        await cleanup()
        return []
      }
      const result = await this.choose(folder)
      if (result === 'here') {
        await cleanup()
        return picked.keys
      }
      const name = folder.split(INSIDE).at(-1)!
      if (!(await this.page.call<boolean>('moveButton', COMMANDS.moveNow, kind))) {
        await cleanup()
        return []
      }
      const confirmName = from?.folder === 'junk' || searching ? name : name
      const gone =
        (await this.waitRemoved(picked.keys, EFFECT_MS, confirmName, searching ? name : '')) ?? []
      if (gone.length < picked.keys.length) await this.page.call('clearChecks', kind)
      return gone
    } catch (error) {
      await cleanup()
      if (error instanceof Final) throw error
      return []
    }
  }

  private async moveAll(keys: Several, to: Target): Promise<MailWebChanged> {
    const done: string[] = []
    let folder = 'key' in to ? to.key : ''
    if (this.page.kind === 'outlook' && keys.length >= 2 && this.state.at !== 'new') {
      const facts = await this.page.facts()
      if (facts && !facts.composing) {
        folder ||= this.nameFrom(facts, 'place' in to ? to.place : 'inbox')
        if (folder) {
          const moved = await this.tryBatchMove(
            keys,
            folder,
            this.placeFrom(facts),
            facts.searching,
          )
          done.push(...moved)
        }
      }
    }
    const remaining = keys.filter(({ key }) => !done.includes(key))
    if (remaining.length === 0) return { done, left: [] }
    const rest = await this.several(
      remaining,
      async (left) => (await this.nextOf(left)) ?? left[0],
      ({ key, near }) => this.move(key, to, near),
    )
    return {
      done: [...done, ...rest.done],
      left: rest.left,
      ...(rest.error && { error: rest.error }),
      ...(rest.failed && { failed: rest.failed }),
    }
  }

  /**
   * Moves one mail in the inbox of the awake page via its context menu, without opening it.
   * Returns null when the mail is not in view or the page cannot open the move dialog.
   */
  async moveHere(
    key: string,
    to: Target,
    part?: Part,
    initialFacts?: PageFacts,
  ): Promise<{ done: true } | null> {
    const { kind } = this.page
    if (kind !== 'outlook') return null
    const facts = initialFacts ?? (await this.page.facts())
    if (!facts || facts.composing || facts.searching) return null
    this.lang = facts.lang
    const folder = 'key' in to ? to.key : this.nameFrom(facts, to.place)
    if (!folder) return null
    let inView = (await this.page.call<boolean>('hasRow', kind, key)) === true
    if (!inView && part) {
      const there = await this.toPart(part).then(
        () => true,
        () => false,
      )
      if (there) inView = (await this.page.call<boolean>('hasRow', kind, key)) === true
    }
    if (!inView) return null
    const cleanup = async (): Promise<void> => {
      await this.page.call('moveButton', COMMANDS.cancel).catch(() => undefined)
      await this.page.call('escape').catch(() => undefined)
    }
    try {
      if (!(await this.askFolder(key, true))) {
        await cleanup()
        return null
      }
      if ((await this.choose(folder)) === 'here') {
        await this.page.call('moveButton', COMMANDS.cancel)
        return { done: true }
      }
      const name = folder.split(INSIDE).at(-1)!
      if (!(await this.page.call<boolean>('moveButton', COMMANDS.moveNow, kind))) {
        await cleanup()
        return null
      }
      const gone = await this.waitRemoved([key], EFFECT_MS, name)
      if (gone?.includes(key)) return { done: true }
      throw this.unsure()
    } catch (error) {
      await cleanup()
      if (this.state.stopped?.()) return null
      throw error
    }
  }

  /**
   * Moves as many visible inbox mails as possible in the awake page without opening any mail.
   * Uses multi-select checkboxes when available, otherwise fast context-menu moves.
   */
  async moveAllHere(
    keys: Several,
    to: Target,
    initialFacts?: PageFacts,
  ): Promise<MailWebChanged | null> {
    const facts = initialFacts ?? (await this.page.facts())
    if (!facts || facts.composing || facts.searching) return null
    this.lang = facts.lang
    const folder = 'key' in to ? to.key : this.nameFrom(facts, to.place)
    if (!folder) return null
    const done: string[] = []
    const been = new Set<Part>()
    const pickInView = async (left: Several): Promise<Several[number] | undefined> => {
      const visible = new Set((await this.keysInView()) ?? [])
      return left.find(({ key }) => visible.has(key))
    }
    const inOtherPart = async (left: Several): Promise<Several[number] | undefined> => {
      const selected = (await this.tabs())?.selected
      const part = left
        .map(({ near }) => near?.tab)
        .find((t) => t && t !== selected && !been.has(t))
      if (!selected || !part) return undefined
      been.add(part)
      await this.toPart(part)
      return pickInView(left)
    }
    // Try multi-select batch move on currently visible rows first.
    if (keys.length >= 2) {
      const moved = await this.tryBatchMove(keys, folder, this.placeFrom(facts), false)
      done.push(...moved)
    }
    const remaining = keys.filter(({ key }) => !done.includes(key))
    if (remaining.length === 0) return { done, left: [] }
    const rest = await this.several(
      remaining,
      async (left) => (await pickInView(left)) ?? (await inOtherPart(left).catch(() => undefined)),
      async ({ key }) => this.moveHere(key, { key: folder }),
    )
    if (done.length === 0 && rest.done.length === 0 && !rest.error) return null
    return {
      done: [...done, ...rest.done],
      left: rest.left,
      ...(rest.error && { error: rest.error }),
      ...(rest.failed && { failed: rest.failed }),
    }
  }

  /** Looks whether a mail moved after Move was pressed in the awake page, retrying once if still in place. */
  async settleMove(
    key: string,
    to: Target,
    from: MailWebNear | null,
    again = true,
  ): Promise<{ done: true }> {
    const there: MailWebNear =
      'key' in to ? { path: to.key } : to.place === 'inbox' ? {} : { folder: to.place }
    const went = from ? await this.wentTo(key, there, from).catch(() => null) : null
    if (went) return { done: true }
    if (went === false && again && this.until - Date.now() > AWAY_AGAIN_MS) {
      return this.move(key, to, from ?? undefined, false)
    }
    throw this.unsure()
  }

  /**
   * Moves a mail to a folder, by its whole key, or to the inbox or junk. It goes through the
   * window of the page that shows all folders, and only on when exactly that folder is chosen.
   */
  private async move(
    key: string,
    to: Target,
    near?: MailWebNear,
    again = true,
  ): Promise<{ done: true }> {
    const { kind } = this.page
    if (kind === 'gmail')
      throw new Error('In Gmail on the web Atrium cannot move mail to a folder.')
    if (await this.isComposing()) this.state.at = 'new'
    if (!(await this.locate(key, near))) throw this.notFound()
    const facts = await this.page.facts()
    const folder = 'key' in to ? to.key : this.nameFrom(facts, to.place)
    if (!folder) throw new Error(`Atrium did not find that folder in ${this.box.name}.`)
    const from = this.placeFrom(facts)
    const searching = !!facts?.searching
    const noButton = new Error(
      `Atrium did not find how to move a mail in the page of ${this.box.name}.`,
    )
    // Nothing moved yet, so it can start again in a new page: this one can be busy with something else.
    const startAgain = (): Promise<{ done: true }> => {
      if (!again || this.until - Date.now() < AWAY_AGAIN_MS) throw noButton
      this.state.at = 'new'
      return this.move(key, to, from ?? near, false)
    }
    // In search results the toolbar has no Move button, so go straight to the row context menu.
    if (!searching) await this.pressRow(key)
    if (!(await this.askFolder(key, searching))) return startAgain()
    try {
      if ((await this.choose(folder)) === 'here') {
        await this.page.call('moveButton', COMMANDS.cancel)
        return { done: true }
      }
    } catch (error) {
      await this.page.call('moveButton', COMMANDS.cancel)
      throw error
    }
    // What a search found stays in the list. Then only the name of its folder changes there.
    const name = folder.split(INSIDE).at(-1)!
    const says = (): Promise<boolean | null> => this.page.call<boolean>('rowSays', kind, key, name)
    const isNew = searching && (await says()) === false
    if (!(await this.page.call<boolean>('moveButton', COMMANDS.moveNow, kind))) {
      await this.page.call('moveButton', COMMANDS.cancel)
      return startAgain()
    }
    const goneFast = await this.waitRemoved([key], EFFECT_MS, name, isNew ? name : '')
    if (goneFast !== null) {
      if (goneFast.includes(key)) return { done: true }
    } else {
      let agreed = false
      const gone = async (): Promise<boolean> => {
        agreed ||= !!(await this.page.call<boolean>('confirmMove', name))
        const rows = await this.rows()
        if (rows && !rows.some((row) => row.key === key)) return true
        return isNew && !!(await says())
      }
      if (await this.page.poll(gone, this.by(EFFECT_MS))) return { done: true }
    }
    // Outlook can keep showing a mail that it did move, such as right after an answer went out.
    const there = 'key' in to || to.place !== 'inbox' ? { path: folder } : {}
    const went = from || isNew ? await this.wentTo(key, there, from).catch(() => null) : null
    if (went) return { done: true }
    if (went === false && from && again && this.until - Date.now() > AWAY_AGAIN_MS) {
      return this.move(key, to, from, false)
    }
    throw this.unsure()
  }

  /** The folder that is open, as a place to look for a mail. null for what a search found. */
  private placeFrom(facts: PageFacts | null): MailWebNear | null {
    if (!facts || facts.searching) return null
    if (showsInbox(this.box, facts)) {
      const tab = inboxTabs(facts)?.selected
      return tab ? { tab } : {}
    }
    const path = foldersOf(this.box, facts).find((folder) => folder.selected)?.key
    return path ? { path } : null
  }

  /**
   * Looks in a new page whether a mail moved. false: it is still where it was. null: not sure. Only
   * finding it in the new folder is no proof, because a part of the conversation can be there already.
   */
  private async wentTo(
    key: string,
    there: MailWebNear,
    from: MailWebNear | null,
  ): Promise<boolean | null> {
    this.state.at = 'new'
    if (from && (await this.locate(key, from))) return false
    return (await this.locate(key, there)) ? true : null
  }

  /** Waits via MutationObserver for a menu item and clicks it, failing fast when no menu opened. */
  private async waitMenuItem(pattern: string, ms: number, noMenuMs = 450): Promise<boolean> {
    const budget = Math.min(ms, Math.max(50, this.until - Date.now()))
    const res = await this.page.call<'pressed' | 'no-menu' | 'timeout'>(
      'waitMenu',
      pattern,
      String(budget),
      String(Math.min(noMenuMs, budget)),
    )
    if (res !== null) return res === 'pressed'
    return !!(await this.page.poll(
      () => this.page.call<boolean>('menuCommand', pattern),
      this.by(ms),
    ))
  }

  /**
   * Opens the window that asks for a folder, with the button of the toolbar or else the menu of the
   * row. Outlook draws both again when something changes, such as right after an answer went out, and
   * a menu that was open is gone then. Nothing moves before a folder is chosen, so it can try again.
   */
  private async askFolder(key: string, menuOnly = false): Promise<boolean> {
    const { kind } = this.page
    const fromBar = async (): Promise<boolean> => {
      const clicked = await this.page.poll(
        () => this.page.call<boolean>('command', kind, key, COMMANDS.moveTo),
        this.by(BAR_MS),
      )
      return !!clicked && (await this.waitMenuItem(COMMANDS.otherFolder, 1500, 450))
    }
    const fromRow = async (): Promise<boolean> => {
      if (!(await this.page.call<boolean>('menu', kind, key))) return false
      if (!(await this.waitMenuItem(COMMANDS.moveTo, 1500, 450))) return false
      return this.waitMenuItem(COMMANDS.otherFolder, 2000, 600)
    }
    const attempts = menuOnly ? [fromRow, fromRow] : [fromBar, fromRow, fromBar, fromRow]
    for (const attempt of attempts) {
      this.goOn()
      if (await attempt()) return true
      await this.page.call('escape')
    }
    return false
  }

  private async isSearching(): Promise<boolean> {
    return !!(await this.page.facts())?.searching
  }

  /** While Outlook searches, its toolbar is about the search and has nothing for a mail. */
  private async barUntil(searching?: boolean): Promise<number> {
    return (searching ?? (await this.isSearching())) ? Date.now() : this.by(BAR_MS)
  }

  /** What the page calls one of its own folders. */
  private nameFrom(facts: PageFacts | null, place: MovePlace): string {
    if (!facts) return ''
    if (place === 'inbox') return inboxName(facts)
    return foldersOf(this.box, facts).find((folder) => folder.role === place)?.key ?? ''
  }

  /** Chooses a folder in the window that asks for one. here: the mail is in it already. */
  private async choose(folder: string): Promise<'chosen' | 'here'> {
    type Dialog = { ready: boolean; rows: (MoveRow & { current: boolean })[] }
    const look = (): Promise<Dialog | null> =>
      this.page.call<Dialog>('moveDialog', COMMANDS.moveNow)
    const waitDialog = async (prevSig: string, ms: number): Promise<Dialog | null> => {
      const budget = Math.min(ms, Math.max(50, this.until - Date.now()))
      const fast = await this.page.call<Dialog | null>(
        'waitMoveDialog',
        COMMANDS.moveNow,
        prevSig,
        String(budget),
      )
      return fast !== null ? fast : look()
    }
    const unsure = new Error(
      `Atrium could not choose the folder “${folder}” for sure in the page of ${this.box.name}. Nothing was moved.`,
    )
    let missing = 0
    let last = { row: -1, at: 0 }
    let prevSig = ''
    const findUntil = this.by(FIND_MS)
    let step:
      'here' | 'missing' | { row: number; how: 'choose'; title: string; now: Dialog } | null = null
    while (this.page.alive && Date.now() < findUntil) {
      this.goOn()
      const now = await waitDialog(prevSig, Math.min(600, findUntil - Date.now()))
      if (!now) {
        await wait(25)
        continue
      }
      prevSig = JSON.stringify(now)
      const next = moveStep(now.rows, folder)
      if (next === 'here') {
        step = 'here'
        break
      }
      if (!next) {
        missing ||= Date.now()
        if (Date.now() - missing > NO_FOLDER_MS) {
          step = 'missing'
          break
        }
        await wait(40)
        continue
      }
      missing = 0
      if (next.how === 'choose') {
        step = { row: next.row, how: 'choose', title: now.rows[next.row]!.title, now }
        break
      }
      if (last.row === next.row && Date.now() - last.at < NO_FOLDER_MS) {
        await wait(40)
        continue
      }
      last = { row: next.row, at: Date.now() }
      await this.page.call('moveRow', String(next.row), now.rows[next.row]!.title, 'expand')
    }
    if (step === 'here') return step
    if (step === 'missing') {
      throw new Final(`There is no folder “${folder}” in ${this.box.name}. Nothing was moved.`)
    }
    // Before the choice nothing may be chosen: then it is sure what the button is about.
    if (!step || step.now.ready) throw unsure
    if (!(await this.page.call<boolean>('moveRow', String(step.row), step.title, 'choose'))) {
      throw unsure
    }
    const chooseUntil = this.by(MENU_MS)
    let chosen = false
    while (this.page.alive && Date.now() < chooseUntil) {
      const now = await waitDialog(prevSig, Math.min(500, chooseUntil - Date.now()))
      if (!now) break
      prevSig = JSON.stringify(now)
      if (now.ready) {
        const next = moveStep(now.rows, folder)
        if (next && next !== 'here' && next.how === 'choose') {
          const current = now.rows.flatMap((row, i) => (row.current ? [i] : []))
          if (current.length === 1 && current[0] === next.row) {
            chosen = true
            break
          }
        }
      }
    }
    if (!chosen) throw unsure
    return 'chosen'
  }

  /** The next one to change: first what is in the page now, whatever the order was. */
  private async nextOf(left: Several): Promise<Several[number] | undefined> {
    if (this.state.at === 'new' || this.page.kind === 'gmail') return undefined
    const shown = new Set((await this.keysInView()) ?? [])
    return left.find(({ key }) => shown.has(key))
  }

  /** Goes on after a mail that does not work, unless the next one would not work either. */
  private async several(
    keys: Several,
    next: (left: Several) => Promise<Several[number] | undefined>,
    change: (one: Several[number]) => Promise<unknown>,
  ): Promise<MailWebChanged> {
    const done: string[] = []
    const failed: string[] = []
    const left = (): Several => keys.filter(({ key }) => !done.includes(key))
    const todo = (): Several => left().filter(({ key }) => !failed.includes(key))
    let error: string | undefined
    let inRow = 0
    while (todo().length > 0 && this.until - Date.now() > CHANGE_NEEDS_MS) {
      const one = await next(todo())
      if (!one || this.state.stopped?.()) break
      try {
        if (!(await change(one))) break
      } catch (e) {
        error ??= e instanceof Error ? e.message : String(e)
        inRow += 1
        if (e instanceof Final || !this.page.alive || inRow >= FAILS_IN_ROW) {
          return { done, left: left().map(({ key }) => key), error }
        }
        failed.push(one.key)
        // What is open or half pressed there may not get in the way of the next one.
        if (this.state.helper) this.state.at = 'new'
        continue
      }
      inRow = 0
      done.push(one.key)
    }
    return { done, left: left().map(({ key }) => key), ...(error && { error, failed }) }
  }

  /** Changes mails one after another, or in a multi-select batch when checkboxes exist. */
  private async changeAll(keys: Several, change: Change): Promise<MailWebChanged> {
    const done: string[] = []
    if (this.page.kind === 'outlook' && keys.length >= 2 && this.state.at !== 'new') {
      const batch = await this.tryBatchChange(keys, change)
      done.push(...batch)
    }
    const remaining = keys.filter(({ key }) => !done.includes(key))
    if (remaining.length === 0) return { done, left: [] }
    const rest = await this.several(
      remaining,
      async (left) => (await this.nextOf(left)) ?? left[0],
      ({ key, near }) => this.change(key, change, near),
    )
    return {
      done: [...done, ...rest.done],
      left: rest.left,
      ...(rest.error && { error: rest.error }),
      ...(rest.failed && { failed: rest.failed }),
    }
  }

  /**
   * As many as can be done with the buttons of the rows in view, their context menu, or checkboxes.
   * The rows below come up when others go away.
   */
  async quickAll(keys: Several, change: Change): Promise<MailWebChanged> {
    const done: string[] = []
    if (keys.length >= 2) {
      const batch = await this.tryBatchChange(keys, change)
      done.push(...batch)
    }
    const remaining = keys.filter(({ key }) => !done.includes(key))
    if (remaining.length === 0) return { done, left: [] }
    const been = new Set<Part>()
    const pickInView = async (left: Several): Promise<Several[number] | undefined> => {
      const visible = new Set((await this.keysInView()) ?? [])
      return left.find(({ key }) => visible.has(key))
    }
    const inOtherPart = async (left: Several): Promise<Several[number] | undefined> => {
      const selected = (await this.tabs())?.selected
      const part = left
        .map(({ near }) => near?.tab)
        .find((t) => t && t !== selected && !been.has(t))
      if (!selected || !part) return undefined
      been.add(part)
      await this.toPart(part)
      // Try batching on the other tab too!
      const batch = await this.tryBatchChange(left, change)
      if (batch.length > 0) {
        done.push(...batch)
        return pickInView(left.filter(({ key }) => !done.includes(key)))
      }
      return pickInView(left)
    }
    const rest = await this.several(
      remaining,
      async (left) => {
        const todo = left.filter(({ key }) => !done.includes(key))
        return (await pickInView(todo)) ?? (await inOtherPart(todo).catch(() => undefined))
      },
      ({ key }) => this.quick(key, change),
    )
    return {
      done: [...done, ...rest.done],
      left: rest.left.filter((key) => !done.includes(key)),
      ...(rest.error && { error: rest.error }),
      ...(rest.failed && { failed: rest.failed }),
    }
  }

  /**
   * Acts on a row in view without opening it: first its hover button, then its context menu
   * (for non-flag actions). null when not in view or nothing could be pressed.
   */
  async quick(
    key: string,
    change: Change,
    part?: Part,
    knownRow?: MailRow,
  ): Promise<{ done: true } | null> {
    const away = isAway(change)
    let row = knownRow
    if (away) {
      let present =
        !!knownRow || (await this.page.call<boolean>('hasRow', this.page.kind, key)) === true
      if (!present && part) {
        const there = await this.toPart(part).then(
          () => true,
          () => false,
        )
        if (there) present = (await this.page.call<boolean>('hasRow', this.page.kind, key)) === true
      }
      if (!present) return null
    } else {
      row ??= await this.rowInView(key)
      if (!row && part) {
        const there = await this.toPart(part).then(
          () => true,
          () => false,
        )
        if (there) row = await this.rowInView(key)
      }
      if (!row) return null
      if (this.isSo(row, change)) return { done: true }
    }
    const star = change === 'star' || change === 'unstar'
    const tryHover = this.rowHasAction.get(change) !== false
    const fast = await this.page.call<'hover' | 'menu' | 'missing' | 'none'>(
      'quickAction',
      this.page.kind,
      key,
      COMMANDS[change],
      away,
      String(tryHover ? (star ? 200 : 120) : 0),
      String(star ? 0 : 600),
      !star,
    )
    if (fast === 'hover' || fast === 'menu') {
      this.rowHasAction.set(change, fast === 'hover')
      if (away) {
        if (await this.confirmAway(key, change, EFFECT_MS)) return { done: true }
        throw this.unsure()
      }
      return this.confirmState(key, change)
    }
    if (fast !== null) return null
    // Fallback for pages without quickAction.
    const pressed = await this.page.poll(() => this.pressOn(key, change), this.by(400), 20)
    return pressed ? this.confirm(() => this.did(key, change)) : null
  }

  private isSo(row: MailRow | undefined, change: Change): boolean {
    if (change === 'seen' || change === 'unread') return row?.unread === (change === 'unread')
    if (change === 'star' || change === 'unstar') return row?.starred === (change === 'star')
    return !row
  }

  private async did(key: string, change: Change): Promise<boolean> {
    if (isAway(change)) {
      const has = await this.page.call<boolean>('hasRow', this.page.kind, key)
      if (has !== null) return !has
    }
    const rows = await this.rows()
    return (
      !!rows &&
      this.isSo(
        rows.find((r) => r.key === key),
        change,
      )
    )
  }

  private async confirm(done: () => Promise<boolean>, ms = EFFECT_MS): Promise<{ done: true }> {
    if (await this.page.poll(done, this.by(ms))) return { done: true }
    throw this.unsure()
  }

  private unsure(): Error {
    return new Doubt(
      `The page of ${this.box.name} did not show that it worked. Look there before you try again.`,
    )
  }

  /** What the page shows now is old once the mail is gone, so nobody reads it as the next one. */
  private async pressOn(key: string, change: Change): Promise<boolean | null> {
    return this.page.call<boolean>(
      'command',
      this.page.kind,
      key,
      COMMANDS[change],
      '',
      isAway(change),
    )
  }

  /** Presses the command once: a second press could hit the next message. */
  private async pressCommand(
    key: string,
    change: Change,
    done: () => Promise<boolean>,
    searching?: boolean,
  ): Promise<boolean> {
    const { kind } = this.page
    const pattern = COMMANDS[change]
    const away = isAway(change)
    // Try row hover button (or toolbar if already sole-selected), then context menu without opening.
    const fast = await this.page.call<'hover' | 'menu' | 'missing' | 'none'>(
      'quickAction',
      kind,
      key,
      pattern,
      away,
      String(this.rowHasAction.get(change) !== false ? 80 : 0),
      '600',
      true,
    )
    if (fast === 'hover' || fast === 'menu') {
      this.rowHasAction.set(change, fast === 'hover')
      return true
    }
    if (fast === null && (await this.pressOn(key, change))) return true
    await this.page.call('open', kind, key)
    const pressed = await this.page.poll(
      async () =>
        // Opening a mail may already have marked it as read.
        (change === 'seen' && (await done())) || (await this.pressOn(key, change)),
      await this.barUntil(searching),
    )
    if (pressed) return true
    await this.page.call('menu', kind, key)
    return this.waitMenuItem(pattern, 3000, 800)
  }

  private async changeInGmail(
    key: string,
    change: Change,
    near?: MailWebNear,
  ): Promise<{ done: true }> {
    if (change === 'star' || change === 'unstar') {
      throw new Error('In Gmail on the web Atrium cannot add or remove a star.')
    }
    await this.openByAddress(key, near)
    await this.message(key, false)
    // Gmail marks a mail as read when it opens.
    if (change === 'seen') return { done: true }
    const pressed = await this.page.poll(
      () => this.page.call<boolean>('command', 'gmail', key, COMMANDS[change], GMAIL_ACT[change]),
      this.by(4000),
    )
    if (!pressed) {
      throw new Error(`Atrium did not find the button for this in the page of ${this.box.name}.`)
    }
    // Each of these closes the mail and goes back to the list.
    const left = await this.page.poll(async () => {
      const now = await this.messageState(key)
      return !!now && !now.here
    }, this.by(EFFECT_MS))
    if (left) return { done: true }
    throw this.unsure()
  }

  private async withSubject(folder: MailWebPlace, subject: string): Promise<Set<string>> {
    const rows = await this.openFolder(folder)
    const same = rows.filter((row) => !subject || tidy(row.subject).endsWith(tidy(subject)))
    return new Set(same.map((row) => row.key))
  }

  /** The last step of the text: the signature that the person saw, or else any. */
  private async finish(
    text: string,
    more: Signature,
    answer: boolean,
    kept: boolean,
  ): Promise<Signed> {
    if (!more.own_sign) return this.sign(text, more, answer)
    if (kept) return 'page'
    if (!more.formatted?.length) return 'none'
    return this.addFormatted(text, more.formatted, more.pictures ?? [])
  }

  /**
   * Makes sure there is a signature under the text: that of the page, and when it puts none there the
   * one from Atrium. Not every mailbox has one in Outlook for new mail.
   */
  private async sign(
    text: string,
    { signature = '', picture, formatted, pictures = [] }: Signature,
    answer: boolean,
  ): Promise<Signed> {
    let signed: Signed = 'none'
    await this.page.poll(
      async () => {
        const page = await this.page.call<ComposeFacts>('compose')
        if (page) signed = signatureIn(page, text, answer)
        return signed !== 'none'
      },
      this.by(SIGN_MS),
      WRITE_STEP_MS,
    )
    if (signed !== 'none' || !signature) return signed
    if (formatted?.length) return this.addFormatted(text, formatted, pictures)
    const more = signatureAfter(text, signature)
    if (more) await this.page.call('addBelow', text, more)
    const there = await this.page.poll(async () => {
      const page = await this.page.call<ComposeFacts>('compose')
      return !!page && bodyHas(page.body, `${text}\n${more}`)
    }, this.by(5000))
    if (!there) {
      throw new Error(`The page of ${this.box.name} did not take the signature. Nothing was sent.`)
    }
    return !picture || (await this.addPicture(picture)) ? 'atrium' : 'text'
  }

  /**
   * Looks at the signature of the page before anything is written, for a mail of which the person saw
   * the signature in Atrium. That of the page stays when it is the same one: its pictures are there
   * already. True when it stays. Otherwise there is none left, and `sign` puts the right one there.
   */
  private async ownSign(
    { formatted = [], pictures = [], keep_sign: keep }: Signature,
    answer: boolean,
  ): Promise<boolean> {
    const look = (): Promise<PageSign | null> => this.page.call<PageSign>('sign', answer)
    const there = await this.page.poll(async () => {
      const now = await look()
      return now?.sure ? now : null
    }, this.by(SIGN_MS))
    const page = there ?? (await look())
    if (!page) return false
    if (keep && sameSign(page, formatted, pictures)) return true
    if (!page.sure) return false
    await this.page.call('dropSign', answer)
    // A page that is still busy can put it back.
    await wait(300)
    if (await this.page.poll(async () => !(await look())?.sure, this.by(3000))) return false
    throw new Error(
      `The page of ${this.box.name} keeps its own signature under this mail. Nothing was sent.`,
    )
  }

  /** The signature with its fonts, links and pictures, as somebody had it in another program. */
  private async addFormatted(
    text: string,
    formatted: MailWebNode[],
    pictures: NonNullable<Signature['pictures']>,
  ): Promise<Signed> {
    await this.page.call('addFormatted', text, JSON.stringify(formatted))
    const bare = (value: string): string => value.replace(/[\s\u200b\ufeff]+/g, '').toLowerCase()
    const words = bare(nodeWords(formatted))
    const there = await this.page.poll(async () => {
      const page = await this.page.call<ComposeFacts>('compose')
      return !!page && bare(page.body).includes(words)
    }, this.by(5000))
    if (!there) {
      throw new Error(`The page of ${this.box.name} did not take the signature. Nothing was sent.`)
    }
    let all = true
    for (const picture of pictures) all = (await this.addPicture(picture)) && all
    return all ? 'atrium' : 'text'
  }

  /** Puts the logo or photo in the signature. A mail without it is still a good mail. */
  private async addPicture(picture: NonNullable<Signature['pictures']>[number]): Promise<boolean> {
    const { name, type, width, data, link = '' } = picture
    const src = `data:${type};base64,${data}`
    if (!(await this.page.call<boolean>('addPicture', pictureLine(name), name, src))) return false
    const there = await this.page.poll(
      () => this.page.call<boolean>('sizePicture', String(width), name, link),
      this.by(PICTURE_MS),
    )
    // The page sends it to its server before the mail can be saved with it.
    if (there) await wait(1500)
    return !!there
  }

  private async write(
    mail: Mail,
    action: 'send' | 'draft',
    more: Signature & Formatted,
  ): Promise<{ done: true; signature: Signed }> {
    // Formatting does not go in the address, so then only the rest does.
    const plain = more.body ? { ...mail, text: '' } : mail
    if (action === 'send') return this.writeAndSend(mail, plain, more)
    // What is there now, to know the new one by when the page itself says nothing.
    const before = await this.withSubject('drafts', mail.subject)
    await this.openCompose(plain)
    await this.fill(plain, true)
    const kept = !!more.own_sign && (await this.ownSign(more, false))
    const text = await this.putText(mail.text, more)
    await this.attachAll(mail.files ?? [])
    const signature = await this.finish(text, more, false, kept)
    if ((await this.save()) || (await this.appeared('drafts', mail.subject, before))) {
      return { done: true, signature }
    }
    throw new Error(`The page of ${this.box.name} did not show that the draft was saved.`)
  }

  private async openCompose(mail: Mail): Promise<void> {
    this.go(composeUrl(this.box, mail, this.page.url))
    await this.leave()
    await this.ready()
  }

  /**
   * A new mail, written in the page where the mail is, as a person does it: nothing has to load, and
   * the sent mail beside it shows that it went out. When that does not work there, the page to write
   * in opens by its address, which takes a load for each step.
   */
  private async writeAndSend(
    mail: Mail,
    plain: Mail,
    more: Signature & Formatted,
  ): Promise<{ done: true; signature: Signed }> {
    const quick = await this.newBesideSent()
    let before = quick
    if (!before) {
      before = datesOf(await this.openFolder('sent'))
      await this.countDrafts()
      await this.openCompose(plain)
    }
    const words = more.body ? nodeWords(more.body) : mail.text
    return this.orDiscard(
      async () => {
        await this.fill(plain, false, !!quick)
        const kept = !!more.own_sign && (await this.ownSign(more, false))
        const text = await this.putText(mail.text, more)
        await this.attachAll(mail.files ?? [])
        const signature = await this.finish(text, more, false, kept)
        await this.sameFiles((mail.files ?? []).map(({ name }) => name))
        const wrong = await this.lastLook((page) => {
          const now = this.wrongIn(page, plain, !!quick)
          return more.body && !now.includes('body') && !bodyHolds(page.body, text)
            ? [...now, 'body']
            : now
        }, plain)
        if (wrong.length > 0) {
          throw new Error(
            `The mail in ${this.box.name} changed meanwhile (${namesOf(wrong)}). Nothing was sent.`,
          )
        }
        await this.press({ subject: mail.subject, text: mail.text, before }, !!quick)
        return { done: true, signature }
      },
      { subject: mail.subject, text: words },
    )
  }

  /**
   * What is not as asked. `sure`: an address that is still plain text counts too, because there is
   * another way to write the mail, where the page fills in the people by itself.
   */
  private wrongIn(page: ComposeFacts, mail: Mail, sure: boolean): MailPiece[] {
    const wrong = notAsAsked(page, mail)
    return sure ? [...new Set([...typedIn(page, mail), ...wrong])] : wrong
  }

  /**
   * The last look before Send, and what is still wrong at the end of it. The page can put its own back
   * after a moment, such as an empty subject, and draws the people again when it saves. So something
   * that is different gets a moment to come back, and then `mail` is put there once more.
   */
  private async lastLook(
    wrongIn: (page: ComposeFacts) => MailPiece[],
    mail?: Mail,
  ): Promise<MailPiece[]> {
    // The last that was wrong: at the end it can just be right for a moment.
    let wrong: MailPiece[] = []
    let answered = false
    let calm = 0
    let wrongSince = 0
    let sameSince = 0
    const same = await this.page.poll(
      async () => {
        const page = await this.page.call<ComposeFacts>('compose')
        if (!page) return null
        answered = true
        const now = wrongIn(page)
        if (now.length === 0) {
          sameSince ||= Date.now()
          if (mail && typedIn(page, mail).length > 0) calm = STAYS_MS
          return Date.now() - sameSince >= calm
        }
        wrong = now
        sameSince = 0
        wrongSince ||= Date.now()
        calm = Math.max(calm, SAME_AGAIN_MS)
        if (mail && calm < STAYS_MS && Date.now() - wrongSince > PUT_BACK_MS) {
          calm = STAYS_MS
          await this.address(mail, wrong)
          await this.takePeople(mail)
          if (wrong.includes('subject')) await this.page.call('setSubject', mail.subject)
        }
        return null
      },
      this.by(LAST_LOOK_MS),
      WRITE_STEP_MS,
    )
    if (same) return []
    if (answered && wrong.length > 0) return wrong
    throw new Error(`The page of ${this.box.name} did not answer any more. Nothing was sent.`)
  }

  /** Remembers how many drafts there are. The list of folders says so, so nothing has to open for it. */
  private async countDrafts(): Promise<void> {
    if (this.state.drafts || this.page.kind !== 'outlook') return
    const facts = await this.page.facts()
    const total = facts ? draftsFolder(facts)?.total : undefined
    if (total !== undefined) this.state.drafts = { total, since: Date.now() }
  }

  /**
   * Takes away what the page saved of a mail that did not go. Closing the mail is not enough for that:
   * the page may still be saving it. Only when there are more drafts than before, and only this mail.
   */
  private async sweep(mail: { subject: string; text: string }): Promise<void> {
    const { drafts } = this.state
    if (!drafts) return
    const until = this.by(SWEEP_MS)
    this.go(folderUrl(this.box, 'drafts', this.page.url), 'browsing')
    await this.leave()
    await this.ready()
    const pressed = new Map<string, number>()
    // The number can still be that of before one went, so it never takes more than there came.
    let most = 0
    let calm = 0
    await this.page.poll(async () => {
      const facts = await this.page.facts()
      const folder = facts && !facts.searching ? draftsFolder(facts) : null
      const rows = await this.rows()
      if (!facts || !folder?.selected || !rows) return null
      this.lang = facts.lang
      const more = (folder.total ?? 0) - drafts.total
      most = Math.max(most, more)
      const own =
        more > 0
          ? draftsOf(rows, { ...mail, since: drafts.since }).find(
              ({ key }) => pressed.has(key) || pressed.size < most,
            )
          : undefined
      if (!own) {
        calm ||= Date.now()
        return Date.now() - calm > SWEPT_MS
      }
      calm = 0
      if (Date.now() - (pressed.get(own.key) ?? 0) < DRAFT_GONE_MS) return null
      if (await this.pressOnRow(own.key)) pressed.set(own.key, Date.now())
      return null
    }, until)
  }

  /**
   * Opens a new mail next to the list of sent mail, and gives what was in that list. null when the
   * page does not do that as Atrium knows it. Nothing is written yet then.
   */
  private async newBesideSent(): Promise<Map<string, number> | null> {
    if (this.page.kind !== 'outlook' || this.box.provider === 'owa' || this.state.careful) {
      return null
    }
    if (this.state.at === 'browsing') await this.ready()
    else await this.toInbox()
    const look = (): Promise<ComposeFacts | null> => this.page.call<ComposeFacts>('compose')
    const rows = await this.showSent().catch(() => null)
    // A mail that is open there already is not the one to write in.
    if (!rows || (await look())?.open !== false) return null
    await this.countDrafts()
    this.state.at = 'elsewhere'
    const pressed = await this.page.poll(
      () => this.page.call<boolean>('button', COMMANDS.newMail),
      this.by(1500),
      WRITE_STEP_MS,
    )
    if (!pressed) return null
    const shared = sharedAddress(this.box)
    // Around the mail are other addresses, so here only its own form tells who sends it.
    const right = await this.page.poll(
      async () => {
        const page = await look()
        return !!page?.open && page.to.found && (!shared || !!page.sender?.includes(shared))
      },
      this.by(4000),
      WRITE_STEP_MS,
    )
    return right ? datesOf(rows) : null
  }

  /** The newest sent mail, in the page as it is: without a load, so what it is sending goes on. */
  private async showSent(): Promise<MailRow[]> {
    const until = this.by(SENT_LIST_MS)
    const open = await this.page.poll(() => this.toSent(), until, WRITE_STEP_MS)
    if (!open) throw new Error(`The page of ${this.box.name} did not open the sent mail.`)
    return this.settledRows(() => this.toSent(), undefined, until)
  }

  /** Opens the inbox in the page as it is, so that the sent mail comes as a new list after that. */
  private async leaveSent(): Promise<boolean> {
    const facts = await this.page.facts()
    const inbox = facts && !facts.composing && inboxKey(facts)
    if (!inbox || !(await this.page.call<boolean>('pressFolder', inbox, 'open'))) return false
    await this.page.poll(async () => {
      const now = await this.page.facts()
      return !!now && !sentFolder(now)?.selected
    }, this.by(1500))
    this.sentPressed = 0
    return true
  }

  private sentPressed = 0
  /** True once the page lists the sent mail and nothing of the folder before it. */
  private async toSent(): Promise<boolean> {
    const facts = await this.page.facts()
    if (!facts) return false
    this.lang = facts.lang
    const sent = sentFolder(facts)
    if (sent?.selected && !facts.searching) {
      if (!this.sentPressed) return true
      // Until its rows come, those of the other folder are still there.
      const old = (await this.rows())?.length && !(await this.page.call('replaced', this.page.kind))
      return !old
    }
    if (Date.now() - this.sentPressed < PRESS_AGAIN_MS) return false
    if (!sent) {
      if (await openTree(this.page, facts)) this.sentPressed = Date.now()
      return false
    }
    const step = stepTo(facts, sent.key, 'open')
    if (!step || step === 'there') return false
    await this.page.call('remember', this.page.kind)
    if (await this.page.call<boolean>('pressFolder', step.press, 'open')) {
      this.sentPressed = Date.now()
      this.state.at = 'browsing'
    }
    return false
  }

  /**
   * Does the rest of a mail. When that fails before Send, its half written draft goes too. `mail`: a
   * new one, by which its draft can be known.
   */
  private async orDiscard<T>(
    task: () => Promise<T>,
    mail?: { subject: string; text: string },
  ): Promise<T> {
    try {
      return await task()
    } catch (error) {
      const keep = error instanceof Final && error.keep
      if (!this.state.pressedSend && !keep) {
        await this.discard()
        // What went wrong with the mail is what counts, also when this does not work.
        if (mail) await this.sweep(mail).catch(() => undefined)
      }
      throw error
    }
  }

  /** Throws away the mail that Atrium was writing, or the next try would find it in the way. */
  private async discard(): Promise<void> {
    const texts = (await this.questions()).map(({ text }) => text)
    const press = (): Promise<boolean | null> => this.page.call<boolean>('button', COMMANDS.discard)
    if (!(await this.page.poll(press, Math.max(this.by(1000), Date.now() + 200)))) return
    await this.page.poll(
      async () => {
        const asked = (await this.questions()).find(({ text }) => !texts.includes(text))
        if (asked) await this.page.call('answer', asked.text, COMMANDS.discardNow)
        return (await this.page.call<Notices>('notices'))?.composing === false
      },
      Math.max(this.by(2000), Date.now() + 500),
      150,
    )
  }

  private async questions(): Promise<Question[]> {
    return (await this.page.call<Question[]>('questions')) ?? []
  }

  /** Puts a text with formatting in the mail. Gives the words to know it by, or the plain text. */
  private async putText(text: string, { body, body_pictures = [] }: Formatted): Promise<string> {
    if (!body) return text
    await this.page.call('putBody', JSON.stringify(body))
    const words = nodeWords(body)
    const there = await this.page.poll(async () => {
      const page = await this.page.call<ComposeFacts>('compose')
      return !!page && bodyHolds(page.body, words)
    }, this.by(5000))
    if (!there) {
      throw new Error(`The page of ${this.box.name} did not take the text. Nothing was sent.`)
    }
    for (const picture of body_pictures) {
      if (await this.addPicture(picture)) continue
      throw new Error(
        `The page of ${this.box.name} did not take a picture in the text. Nothing was sent.`,
      )
    }
    return body_pictures.reduce((left, { name }) => left.replace(pictureLine(name), ''), words)
  }

  /** The names that the mail shows as a file, once nothing is on its way any more. */
  private async shownFiles(names: string[], ms: number, were = false): Promise<string[]> {
    let seen: string[] = []
    let calm = 0
    let gone = 0
    await this.page.poll(async () => {
      const now = await this.page.call<{ names: string[]; busy: boolean }>(
        'attached',
        JSON.stringify(names),
      )
      seen = now?.names ?? []
      calm = now && !now.busy && seen.length === names.length ? calm + 1 : 0
      // `were`: they were there. The page takes a file away when it cannot send it to its server.
      gone = were && seen.length < names.length ? gone || Date.now() : 0
      if (gone && Date.now() - gone > FILE_SHOWN_MS) return true
      // Twice, because a page can show the name before it says that it is busy.
      return calm > 1
    }, this.by(ms))
    return calm > 1 ? seen : seen.slice(0, names.length - 1)
  }

  /** Adds the files one by one. A mail without one of them must not go out. */
  private async attachAll(files: NonNullable<Mail['files']>): Promise<void> {
    for (const { name, type, data } of files) {
      const problem = new Error(
        `The page of ${this.box.name} did not take the file “${name}”. Nothing was sent.`,
      )
      for (let at = 0; at < data.length; at += FILE_PIECE) {
        await this.page.call('filePiece', name, data.slice(at, at + FILE_PIECE))
      }
      const seen = async (): Promise<boolean> =>
        !!(await this.page.call<{ names: string[] }>('attached', JSON.stringify([name])))?.names
          .length
      if (await seen()) throw problem // the page says that name already, so nothing would be sure
      // A picture that is pasted goes in the text.
      const ways = type.startsWith('image/') ? ['drop'] : ['paste', 'drop']
      let there = false
      for (const how of ways) {
        await this.page.call('attach', name, type, how)
        there = !!(await this.page.poll(seen, this.by(FILE_SHOWN_MS)))
        if (there) break
      }
      await this.page.call('dropFiles')
      if (!there || (await this.shownFiles([name], FILE_SENT_MS, true)).length === 0) throw problem
    }
  }

  /** Looks once more, right before sending, whether every file is in the mail. */
  private async sameFiles(names: string[], ms = 10_000): Promise<void> {
    if (names.length === 0) return
    const seen = await this.shownFiles(names, ms)
    if (seen.length === names.length) return
    throw new Error(
      `The page of ${this.box.name} does not show all files in this mail. Nothing was sent.`,
    )
  }

  /**
   * Presses Send, and only comes back when the mail went out: the page says so, or the mail is with
   * the sent mail. `beside`: that folder can open in this page while it is still sending. Any other
   * page has to load it, so that waits until the mail must be out.
   */
  private async press(mail: Omit<Wanted, 'since'>, beside: boolean): Promise<void> {
    let old = await this.page.call<Notices>('notices')
    if (old && saysSent(old) && !beside) {
      // Of the mail before this one.
      await this.page.poll(async () => {
        old = await this.page.call<Notices>('notices')
        return !!old && !saysSent(old)
      }, this.by(5000))
    }
    const says = !!old && !saysSent(old)
    if (this.until - Date.now() < SEND_NEEDS_MS || !old || (!says && !beside)) {
      throw new Error(`${this.box.name} was too slow to send this mail. Nothing was sent.`)
    }
    const asked = (await this.questions()).map(({ text }) => text)
    await this.page.stayOpen()
    const wanted: Wanted = { ...mail, since: Date.now() }
    this.state.isOut = false
    this.state.pressedSend = true
    if ((await this.page.call<boolean>('send', COMMANDS.send)) === false) {
      this.state.pressedSend = false
      throw new Error(
        `Atrium did not find the Send button in the page of ${this.box.name}. Nothing was sent.`,
      )
    }
    const isThere = async (): Promise<boolean> => {
      if (!(await this.toSent())) return false
      this.state.isOut = isSentIn((await this.rows()) ?? [], wanted)
      return this.state.isOut
    }
    if (beside) this.state.looksOut = () => isThere().catch(() => false)

    let reminded = false
    const question = { text: '', since: 0 }
    const loads = { since: 0, closed: 0 }
    let waits = 0
    const end = await this.page.poll(
      async (): Promise<'sent' | 'asks' | null> => {
        const now = await this.page.call<Notices>('notices')
        if (!now) return null
        if (says && saysSent(now)) return 'sent'
        if (!now.composing) {
          if (!beside) return null
          if (await isThere()) return 'sent'
          waits ||= Date.now()
          if (Date.now() - waits > SENT_STALE_MS && (await this.leaveSent())) waits = Date.now()
          return null
        }
        const asks = (await this.questions()).find(({ text }) => !asked.includes(text))
        if (!asks) {
          question.text = ''
          if (loads.closed && Date.now() - loads.closed > LOADS_AGAIN_MS) {
            // The page said that nothing went, and the mail is still open.
            loads.closed = 0
            await this.page.call('send', COMMANDS.send)
          }
          return null
        }
        if (saysWait(asks) && Date.now() - (loads.since ||= Date.now()) < LOADS_MS) {
          if (await this.page.call<boolean>('answer', asks.text, COMMANDS.understood))
            loads.closed = Date.now()
          return null
        }
        const goOn = reminded ? null : goesOnWith(asks)
        if (goOn) {
          reminded = !!(await this.page.call<boolean>('answer', asks.text, COMMANDS.sendAnyway))
          return null
        }
        if (question.text !== asks.text) {
          Object.assign(question, { text: asks.text, since: Date.now() })
        }
        return Date.now() - question.since > ASKS_MS ? 'asks' : null
      },
      this.by(beside ? PROOF_MS : NOTICE_MS),
      WRITE_STEP_MS,
    )
    if (end === 'sent') {
      // The next mail can go on from here.
      if (beside) this.state.at = 'browsing'
      return
    }
    const page = await this.page.call<Notices>('notices')
    // With the mail and the question both still open, it did not go.
    if (end === 'asks' && page?.composing && !reminded) {
      this.state.pressedSend = false
      throw new Final(
        `${this.box.name} asks something first: “${question.text.slice(0, 150)}”. Nothing was sent. Send this mail in the page of the mailbox.`,
        true,
      )
    }
    // An open mail means the page refuses something: leave it, and do not say it went.
    if (page && !page.composing) {
      // A mail with pictures can take a moment to show there.
      for (let look = 0; look < SENT_LOOKS && Date.now() < this.until; look++) {
        if (look > 0) await wait(SENT_AGAIN_MS)
        const rows = await this.openFolder('sent').catch(() => [])
        this.state.isOut = isSentIn(rows, wanted)
        if (this.state.isOut) return
      }
    }
    throw new Error(
      `${this.box.name} did not show that the mail was sent. Look in your sent mail before you try again.`,
    )
  }

  /**
   * An answer to a mail, left with the drafts or sent. The page fills in who gets it, the subject and
   * the mail that it answers, as it does for a person. Tells who it is for, because that is the one
   * thing nobody asked for in so many words. It only sends to exactly the people of `mail`.
   */
  private async reply(
    key: string,
    mail: Mail,
    action: 'send' | 'draft',
    more: Answer,
  ): Promise<{ done: true; to: string[]; signature: Signed }> {
    const { kind } = this.page
    const { near, forward } = more
    if (kind === 'gmail') {
      await this.openByAddress(key, near)
      await this.message(key, false)
    } else {
      if (!(await this.locate(key, near))) throw this.notFound()
      await this.openRow(key)
    }
    const look = (): Promise<ComposeFacts | null> => this.page.call<ComposeFacts>('compose')
    if ((await look())?.open) {
      throw new Error(`An answer to that mail is already open in ${this.box.name}. Look there.`)
    }
    const press = (pattern: string): Promise<boolean | null> =>
      this.page.poll(() => this.page.call<boolean>('button', pattern), this.by(4000))
    this.state.at = 'elsewhere'
    // A mail to one person can have no button to answer everybody.
    const pressed = forward
      ? await press(COMMANDS.forward)
      : (more.reply_all && (await press(COMMANDS.replyAll))) || (await press(COMMANDS.reply))
    if (!pressed) {
      throw new Error(`Atrium did not find the button to answer in the page of ${this.box.name}.`)
    }
    const opened = await this.page.poll(async () => {
      const page = await look()
      if (!page?.open) return null
      return forward || page.to.people > 0 || page.to.emails.length > 0 ? page : null
    }, this.by(FIND_MS))
    if (!opened) throw new Error(`${this.box.name} did not open an answer. Nothing was saved.`)
    const finish = (): Promise<{ done: true; to: string[]; signature: Signed }> =>
      this.finishReply(key, mail, action, more)
    return action === 'send' ? this.orDiscard(finish) : finish()
  }

  /** The rest of an answer that is open: who gets it, the text and the files. */
  private async finishReply(
    key: string,
    mail: Mail,
    action: 'send' | 'draft',
    more: Answer,
  ): Promise<{ done: true; to: string[]; signature: Signed }> {
    const { forward } = more
    const look = (): Promise<ComposeFacts | null> => this.page.call<ComposeFacts>('compose')
    if (forward) await this.address(mail)
    if (action === 'send') {
      // The names can come a moment after the answer opens.
      const right = await this.page.poll(
        async () => {
          const page = await look()
          return !!page && goesTo(page, mail)
        },
        this.by(5000),
        WRITE_STEP_MS,
      )
      if (!right) {
        throw new Final(
          `${this.box.name} would send this ${forward ? 'mail' : 'answer'} to other people than you see here. Nothing was sent. Answer it in the page of the mailbox.`,
        )
      }
    }
    const kept = !!more.own_sign && (await this.ownSign(more, true))
    if (!more.body && mail.text.trim()) await this.page.call('setBody', mail.text)
    const text = await this.putText(mail.text, more)
    const holds = (body: string): boolean =>
      more.body ? bodyHolds(body, text) : bodyHas(body, text)
    const filled = await this.page.poll(
      async () => {
        const page = await look()
        return page && holds(page.body) ? page : null
      },
      this.by(5000),
      WRITE_STEP_MS,
    )
    if (!filled) {
      throw new Error(`The page of ${this.box.name} did not take the text of the answer.`)
    }
    await this.attachAll(mail.files ?? [])
    const signed = await this.finish(text, more, true, kept)
    const to = [...new Set([...filled.to.emails, ...filled.cc.emails])]
    if (action === 'send') {
      const wrong = await this.lastLook((page) => answerNotAsAsked(page, mail, holds))
      if (wrong.length > 0) {
        throw new Error(
          `The answer in ${this.box.name} changed meanwhile (${namesOf(wrong)}). Nothing was sent.`,
        )
      }
      if (!(await this.showsShared())) {
        const shared = sharedAddress(this.box)
        throw new Error(
          `The page does not show that this mail goes out from ${shared}. Nothing was sent. Write it in Atrium yourself.`,
        )
      }
      const own = (mail.files ?? []).map(({ name }) => name)
      await this.sameFiles([...new Set([...own, ...(more.with ?? [])])], 30_000)
      await this.press({ key, subject: '', text: mail.text }, this.page.kind === 'outlook')
      return { done: true, to, signature: signed }
    }
    if (!(await this.save())) {
      throw new Error(
        `The page of ${this.box.name} did not show that the answer was saved. Look in the drafts.`,
      )
    }
    return { done: true, to, signature: signed }
  }

  /**
   * Opens the draft of a conversation. Only the folder with drafts will do: the same conversation in
   * another folder is the mail that it answers. `version`: what it has to be, as far as it gets there.
   */
  private async openDraft(
    key: string,
    version?: string,
  ): Promise<{ row: MailRow; draft: DraftFacts }> {
    if (this.page.kind === 'gmail') throw this.noFiles()
    // A page that has it open already can show how it was before.
    this.state.at = 'new'
    const first = await this.openFolder('drafts')
    const { rows } = await this.collect(
      first,
      (found) => found.has(key),
      this.by(FIND_MS),
      0,
      'visible',
    )
    const row = rows.find((one) => one.key === key)
    if (!row) throw new Final(`That draft is not in ${this.box.name} any more.`)
    this.goOn()
    const look = (): Promise<[DraftFacts | null, { here: boolean } | null]> =>
      Promise.all([this.page.call<DraftFacts>('draft', false), this.messageState(key)])
    const [shown, was] = await look()
    if (!shown?.fresh || !was?.here) await this.pressRow(key)
    const from = Date.now()
    let last: DraftFacts | null = null
    let before = ''
    let calm = 0
    let shownAt = 0
    let asked = false
    const draft = await this.page.poll(
      async () => {
        this.goOn()
        const [now, open] = await look()
        if (!now?.fresh || !open?.here) {
          calm = 0
          if (!asked && open?.here && Date.now() - from > DRAFT_BUTTON_MS) {
            asked = !!(await this.page.call<boolean>('button', COMMANDS.goOnWriting))
          }
          return null
        }
        shownAt ||= Date.now()
        const is = draftVersion(now)
        calm = is === before && !now.busy ? calm + 1 : 1
        before = is
        if (calm < DRAFT_LOOKS) return null
        last = now
        const since = Date.now() - shownAt
        if (version && is !== version && since < DRAFT_SAME_MS) return null
        return draftPeople(now).length > 0 || since > DRAFT_EMPTY_MS ? now : null
      },
      this.by(FIND_MS),
      DRAFT_STEP_MS,
    )
    const found = draft ?? last
    if (!found) throw new Error(`${this.box.name} did not open that draft. Open it there.`)
    return { row, draft: found }
  }

  /** A draft with everybody who gets it, which only its own form shows. */
  private async readDraft(key: string): Promise<MailWebWhole> {
    const { row, draft } = await this.openDraft(key)
    const [whole, talk] = await Promise.all([
      this.page.call<DraftFacts>('draft', true),
      this.page.talk(key),
    ])
    const known = talk?.parts.filter((part) => part.draft).at(-1)
    const subject = tidy(draft.subject)
    const names = draft.files.length > 0 ? draft.files : (known?.files ?? []).map((f) => f.name)
    const part: MailWebPart = {
      ...{ id: key, from: known?.from ?? { name: '', email: '' } },
      ...{ to: draft.to, cc: draft.cc, bcc: draft.bcc, version: draftVersion(draft) },
      ...{ date: row.date, subject, snippet: tidy(draft.text).slice(0, 200) },
      ...{ html: whole?.html ?? '', text: draft.text, draft: true, unread: false },
      files: names.map(
        (name) => known?.files.find((f) => f.name === name) ?? { name, type: '', size: 0 },
      ),
    }
    // The next job must not find it open: a page that is left with it could save it again.
    this.state.at = 'new'
    return wholeOf(subject, [part])
  }

  /** Sends a draft as it is, when it is still what somebody read. Whatever goes wrong, it stays. */
  private async sendDraft(key: string, version: string): Promise<{ done: true }> {
    this.patience = PATIENCE_MS
    try {
      let { draft } = await this.openDraft(key, version)
      // Without words only what was there before tells which of the sent mail is this one.
      let before: Map<string, number> | undefined
      if (!tidy(draft.text)) {
        before = datesOf(await this.openFolder('sent'))
        draft = (await this.openDraft(key, version)).draft
      }
      if (draft.open > 1) {
        throw new Final('There are several drafts in this conversation. Send it in Outlook.')
      }
      if (draftPeople(draft).length === 0) {
        throw new Final('This draft has no recipients. Add one in Outlook first.')
      }
      if (draftVersion(draft) !== version) {
        throw new Final('This draft was changed in the meantime. Look at it again.')
      }
      const shared = sharedAddress(this.box)
      if (shared) {
        const page = await this.page.call<ComposeFacts>('compose', true)
        if (!page?.emails.includes(shared)) {
          throw new Final(`The page does not show that this draft goes out from ${shared}.`)
        }
      }
      await this.press({ key, subject: '', text: draft.text, ...(before && { before }) }, true)
      return { done: true }
    } catch (error) {
      if (this.state.pressedSend || !(error instanceof Error)) throw error
      if (!error.message.includes('Nothing was sent')) error.message += ' Nothing was sent.'
      throw error
    }
  }

  /** Saves the mail that is open. False when the page does not say that it did. */
  private async save(): Promise<boolean> {
    const says = async (): Promise<boolean> =>
      (await this.sees(saysSaved)) || !!(await this.page.call<boolean>('says', SAVED_WORDS))
    const before = await says()
    await this.page.call('save')
    // It can still say so of a moment ago, when the text was not there yet.
    if (before) await wait(2500)
    return !!(await this.page.poll(says, this.by(NOTICE_MS)))
  }

  private async sees(says: (notices: Notices) => boolean): Promise<boolean> {
    const notices = await this.page.call<Notices>('notices')
    return !!notices && says(notices)
  }

  private async appeared(
    folder: MailWebPlace,
    subject: string,
    before: Set<string>,
  ): Promise<boolean> {
    // Without a subject any other mail that comes in would count.
    if (!subject) return false
    return [...(await this.withSubject(folder, subject))].some((key) => !before.has(key))
  }

  /** Fills in who gets the mail that is open, as far as that is not there yet. */
  private async address(mail: Mail, missing: string[] = ['to', 'cc', 'bcc']): Promise<void> {
    for (const kind of ['to', 'cc', 'bcc'] as const) {
      if (!missing.includes(kind) || mail[kind].length === 0) continue
      const page = await this.page.call<ComposeFacts>('compose')
      // Only an empty field: adding to a half filled one could address someone twice.
      if (page && (page[kind].people > 0 || page[kind].emails.length > 0)) continue
      const people = mail[kind].map((p) => p.email).join('; ')
      const add = (how: 'paste' | 'type'): Promise<string | false | null> =>
        this.page.poll(
          () => this.page.call<string | false>('addPeople', kind, people, how),
          this.by(2000),
        )
      if ((await add('paste')) !== 'pasted') continue
      const field = async (): Promise<ComposeFacts['to'] | undefined> =>
        (await this.page.call<ComposeFacts>('compose'))?.[kind]
      const isIn = (now?: ComposeFacts['to']): boolean =>
        !!now && (now.people > 0 || now.emails.length > 0)
      if (await this.page.poll(async () => isIn(await field()), this.by(PASTED_MS))) continue
      // The page said that it took them, and nothing came.
      if ((await field()) && !isIn(await field())) await add('type')
    }
  }

  /**
   * Waits until the page made people of the addresses. One that stays plain text looks right, but the
   * page can drop it as soon as something else is written.
   */
  private async takePeople(mail: Mail): Promise<boolean> {
    const ways = ['enter', 'next', 'leave']
    let turn = 0
    let asked = Date.now()
    return !!(await this.page.poll(
      async () => {
        const page = await this.page.call<ComposeFacts>('compose')
        if (!page) return null
        const typed = typedIn(page, mail)
        if (typed.length === 0) return true
        if (Date.now() - asked < PEOPLE_AGAIN_MS) return null
        for (const kind of typed) await this.page.call('takePeople', kind, ways[turn % 3]!)
        turn += 1
        asked = Date.now()
        return null
      },
      this.by(PEOPLE_MS),
      WRITE_STEP_MS,
    ))
  }

  /** Whether the page says that the mail goes out from the shared mailbox, when this is one. */
  private async showsShared(): Promise<boolean> {
    const shared = sharedAddress(this.box)
    if (!shared) return true
    return !!(await this.page.poll(
      async () => !!(await this.page.call<ComposeFacts>('compose', true))?.emails.includes(shared),
      this.by(2000),
      WRITE_STEP_MS,
    ))
  }

  /**
   * Makes the page hold exactly this mail, or gives up before anything is sent. `empty`: it opened
   * without anything in it, so nothing comes by itself.
   */
  private async fill(mail: Mail, touch: boolean, empty = false): Promise<void> {
    const look = (): Promise<ComposeFacts | null> => this.page.call<ComposeFacts>('compose')
    const opened = await this.page.poll(
      async () => {
        const page = await look()
        return page?.open ? page : null
      },
      this.by(FIND_MS),
      WRITE_STEP_MS,
    )
    if (!opened) {
      throw new Error(`${this.box.name} did not open a new mail. Nothing was sent.`)
    }
    // The page fills in the address by itself, a moment after it opens.
    let wrong = notAsAsked(opened, mail)
    const good = async (): Promise<boolean> => {
      const page = await look()
      if (page) wrong = this.wrongIn(page, mail, empty)
      return !!page && wrong.length === 0
    }
    if (!empty) await this.page.poll(good, this.by(2500), WRITE_STEP_MS)

    await this.address(mail, wrong)
    const taken = await this.takePeople(mail)
    // A page keeps a draft only after a change.
    if (touch || wrong.includes('subject')) await this.page.call('setSubject', mail.subject)
    if (wrong.includes('body')) await this.page.call('setBody', mail.text)

    // Without the people it goes the other way, and what is written tells which draft it was.
    const ms = taken || !empty ? 5000 : 1000
    if (!(await this.page.poll(good, this.by(ms), WRITE_STEP_MS))) {
      throw new Error(
        `The page of ${this.box.name} did not take ${namesOf(wrong)} as asked. Nothing was sent.`,
      )
    }
    if (!(await this.showsShared())) {
      const shared = sharedAddress(this.box)
      throw new Final(
        `The page does not show that this mail goes out from ${shared}. Nothing was sent. Write it in Atrium yourself.`,
      )
    }
  }
}
