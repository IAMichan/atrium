import type { WebContents } from 'electron'
import type { MailWebBox, MailWebPhoto } from '../shared/ipc'
import { MAIL_WORLD, mailCall, type MailCall } from './mailWebScript'
import {
  TAKE_LISTS,
  TAKE_PHOTOS,
  TAP,
  takeTalk,
  waitList as waitListCode,
  waitTalk as waitTalkCode,
} from './mailWebTap'
import { MailData, parsePhotos, parseTalk, type Talk } from './util/mailWebData'
import { parseRow, type MailRow, type PageFacts, type RawRow } from './util/mailWebRead'
import { onProvider } from './util/mailWebUrls'

const CALL_MS = 8000
const STEP_MS = 100
/** Chromium reports a load that was replaced by another one as failed. */
const ABORTED = -3
/** Going back to an answer to a form, which Chromium does not send again by itself. */
const FORM_IS_GONE = -400

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Asks and presses things in the page of a mailbox, from the world of the script there. */
export class MailPage {
  readonly kind: 'gmail' | 'outlook'
  /** The page did not load, or its process ended. */
  failed = false
  /** Asked when a step of the sign-in cannot be shown a second time. True when it starts again. */
  onFormGone: () => boolean = () => false
  /** What Outlook loaded for the page. Empty for every other web mail. */
  readonly data = new MailData()

  constructor(
    readonly contents: WebContents,
    box: MailWebBox,
  ) {
    this.kind = box.provider === 'gmail-web' ? 'gmail' : 'outlook'
    contents.on('did-fail-load', (_event, code, _text, _url, isMainFrame) => {
      if (!isMainFrame || code === ABORTED) return
      this.failed = !(code === FORM_IS_GONE && this.onFormGone())
    })
    contents.on('render-process-gone', () => (this.failed = true))
    if (this.kind !== 'outlook') return
    // As early as possible: the first list comes within a second.
    contents.on('did-navigate', (_event, url) => {
      this.data.clear()
      if (onProvider(box, url)) void this.inPage(TAP)
    })
  }

  get alive(): boolean {
    return !this.contents.isDestroyed() && !this.failed
  }

  get url(): string {
    return this.contents.isDestroyed() ? '' : this.contents.getURL()
  }

  /** Does not wait for the load: a web mail is ready when it shows mail, not when it has loaded. */
  go(url: string): void {
    this.failed = false
    void this.contents.loadURL(url).catch(() => undefined)
  }

  /** null when the page did not answer, for example because it went to another address. */
  async call<T>(name: MailCall, ...args: (string | boolean)[]): Promise<T | null> {
    if (!this.alive || !this.contents.getURL()) return null
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CALL_MS)
    })
    const answer = this.contents
      .executeJavaScriptInIsolatedWorld(MAIL_WORLD, [{ code: mailCall(name, args) }], true)
      .then(
        (value: unknown) => value as T,
        () => null,
      )
    try {
      return await Promise.race([answer, late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Runs a script in the world of the page. null when that did not work, or takes too long. */
  private async inPage(code: string): Promise<unknown> {
    if (!this.alive) return null
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CALL_MS)
    })
    // Not by the contents: those wait until the page has loaded.
    const answer = this.contents.mainFrame.executeJavaScript(code).catch(() => null)
    try {
      return await Promise.race([answer, late])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Outlook closes its window right after Send, and only then really sends. Without this the page
   * would be gone before a mail with a picture was out, and the mail would stay with the drafts.
   */
  async stayOpen(): Promise<void> {
    await this.inPage('window.close = () => {}; true')
  }

  /** The rows that are in the page now, as exact as it is known. */
  async rows(lang: string): Promise<MailRow[] | null> {
    const raw = await this.call<RawRow[]>('rows', this.kind)
    if (!raw) return null
    return this.exact(raw.map((row) => parseRow(row, lang)))
  }

  /** Keys of rows currently in view, without scraping leaves or computed styles. */
  rowKeys(): Promise<string[] | null> {
    return this.call<string[]>('rowKeys', this.kind)
  }

  /** One row by key, as exact as it is known, without scraping the rest of the list. */
  async rowOf(key: string, lang: string): Promise<MailRow | null> {
    const raw = await this.call<RawRow | null>('rowOf', this.kind, key)
    if (!raw) return null
    return (await this.exact([parseRow(raw, lang)]))[0] ?? null
  }

  /** Drains any list packets Outlook's worker delivered since the last check. */
  async takeLists(): Promise<void> {
    if (this.kind === 'outlook') this.data.take(await this.inPage(TAKE_LISTS))
  }

  /** Waits up to `ms` for Outlook's worker to deliver a new list packet, draining it immediately. */
  async waitList(ms: number): Promise<boolean> {
    if (this.kind !== 'outlook') return false
    const got = (await this.inPage(waitListCode(ms))) === true
    if (got) await this.takeLists()
    return got
  }

  async exact(rows: MailRow[]): Promise<MailRow[]> {
    if (this.kind !== 'outlook') return rows
    this.data.take(await this.inPage(TAKE_LISTS))
    return rows.map((row) => this.data.exact(row))
  }

  /** The mails of a conversation that Outlook loaded later than `after`, with their text. */
  async talk(key: string, after = 0): Promise<Talk | null> {
    return this.kind === 'outlook' ? parseTalk(await this.inPage(takeTalk(key, after))) : null
  }

  /** Waits up to `ms` for Outlook's worker to deliver a conversation newer than `after`. */
  async waitTalk(key: string, after = 0, ms = 500): Promise<Talk | null> {
    return this.kind === 'outlook'
      ? parseTalk(await this.inPage(waitTalkCode(key, after, ms)))
      : null
  }

  /** Waits until the main frame finishes loading, woken by Electron events instead of polling. */
  async waitLoaded(until: number): Promise<void> {
    await wait(20)
    if (!this.alive || !this.contents.isLoadingMainFrame()) return
    const left = until - Date.now()
    if (left <= 0) return
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.contents.off('did-stop-loading', check)
        this.contents.off('did-finish-load', check)
        this.contents.off('did-fail-load', check)
        this.contents.off('destroyed', done)
        resolve()
      }
      const check = (): void => {
        if (!this.alive || !this.contents.isLoadingMainFrame()) done()
      }
      const timer = setTimeout(done, left)
      this.contents.on('did-stop-loading', check)
      this.contents.on('did-finish-load', check)
      this.contents.on('did-fail-load', check)
      this.contents.on('destroyed', done)
      check()
    })
  }

  /** The photos of people that Outlook loaded since the last time. */
  async photos(): Promise<MailWebPhoto[]> {
    return this.kind === 'outlook' ? parsePhotos(await this.inPage(TAKE_PHOTOS)) : []
  }

  /** The start of the text on the page. */
  async text(): Promise<string> {
    if (!this.alive) return ''
    const code = 'document.body ? document.body.innerText.slice(0, 5000) : ""'
    const text: unknown = await this.contents
      .executeJavaScriptInIsolatedWorld(MAIL_WORLD, [{ code }])
      .catch(() => '')
    return typeof text === 'string' ? text : ''
  }

  facts(): Promise<PageFacts | null> {
    return this.call<PageFacts>('facts', this.kind)
  }

  /** Asks again until there is an answer, or gives null at `until` (a time) or when the page ends. */
  async poll<T>(
    ask: () => Promise<T | null | false>,
    until: number,
    step = STEP_MS,
  ): Promise<T | null> {
    // Progressive backoff for interactive polls: wake in 20 ms instead of burning a flat 200 ms.
    let delay = step >= 1000 ? step : Math.min(20, step)
    while (this.alive) {
      const answer = await ask()
      if (answer) return answer
      const left = until - Date.now()
      if (left <= 0) return null
      await wait(Math.min(delay, left))
      if (delay < step) delay = Math.min(step, Math.round(delay * 1.8))
    }
    return null
  }
}
