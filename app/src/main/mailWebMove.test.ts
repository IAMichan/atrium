import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MailWebBox } from '../shared/ipc'
import type { FolderFact, MailRow, PageFacts } from './util/mailWebRead'

vi.mock('electron', () => ({ app: {}, session: {}, shell: {}, net: {} }))
const { MailJob } = await import('./mailWebJobs')
const { MailPage } = await import('./mailWebPage')

const box: MailWebBox = {
  id: 'a',
  name: 'Work',
  provider: 'outlook',
  url: 'https://outlook.office.com/mail/',
  session: 'a',
}
const KEY = 'conversation-1'
type Place = 'Inbox' | 'Intern'

/** Outlook with two folders. Its list only shows what changed after the page loads again. */
class FakePage extends MailPage {
  open: Place = 'Inbox'
  presses = 0
  where: Record<Place, string[]> = { Inbox: [KEY, 'other'], Intern: ['old'] }
  private shown = this.where
  private dialog = false
  private chosen = false

  constructor(private readonly onMove: (page: FakePage) => void) {
    const contents = { on: () => undefined, isDestroyed: () => false, isLoading: () => false }
    super({ ...contents, isLoadingMainFrame: () => false } as unknown as WebContents, box)
  }

  override get url(): string {
    return box.url
  }

  moveIt(): void {
    this.where = { Inbox: ['other'], Intern: [KEY, 'old'] }
  }

  override go(): void {
    this.open = 'Inbox'
    this.shown = this.where
    this.dialog = false
  }

  override facts(): Promise<PageFacts> {
    const folder = (title: Place): FolderFact => ({
      ...{ name: '', title, label: '', text: title, icon: '', depth: 1 },
      selected: this.open === title,
    })
    return Promise.resolve({
      ...{ url: box.url, title: 'Mail', asksSignIn: false, app: true, lang: 'en' },
      ...{ searching: false, tabs: [], composing: false },
      folders: [folder('Inbox'), folder('Intern')],
    })
  }

  override rows(): Promise<MailRow[]> {
    return Promise.resolve(
      this.shown[this.open].map((key) => ({
        ...{ key, from: 'Ann', subject: key, snippet: '', date_text: '', date: 1, unread: false },
      })),
    )
  }

  override call<T>(name: string, ...args: (string | boolean)[]): Promise<T | null> {
    return Promise.resolve(this.answer(name, args) as T)
  }

  private answer(name: string, args: (string | boolean)[]): unknown {
    switch (name) {
      case 'pressFolder':
        this.open = String(args[0]).includes('Intern') ? 'Intern' : 'Inbox'
        return true
      case 'menuCommand':
        return (this.dialog = true)
      case 'moveDialog': {
        const row = { level: 1, disabled: false }
        return (
          this.dialog && {
            ready: this.chosen,
            rows: [
              { ...row, title: 'Inbox', disabled: true, current: false },
              { ...row, title: 'Intern', current: this.chosen },
            ],
          }
        )
      }
      case 'moveRow':
        return (this.chosen = true)
      case 'moveButton':
        this.dialog = this.chosen = false
        this.presses += 1
        this.onMove(this)
        return true
      case 'busy':
      case 'scroll':
        return false
      case 'command':
      case 'renewed':
      case 'open':
        return true
      default:
        return null
    }
  }
}

async function move(page: FakePage): Promise<unknown> {
  const state = { page, at: 'new' as const, pressedSend: false }
  const job = new MailJob(box, state, Date.now() + 55_000).run({
    ...{ id: 'j', mailbox_id: box.id, action: 'move', key: KEY, to: 'Intern' },
  })
  const answer = job.catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(60_000)
  return answer
}

describe('moving a mail while the list of Outlook stays old', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('sees in a new page that it worked, and moves nothing twice', async () => {
    const page = new FakePage((p) => p.moveIt())
    expect(await move(page)).toEqual({ done: true })
    expect(page.presses).toBe(1)
  })
  it('moves it once more when it is still where it was', async () => {
    const page = new FakePage((p) => p.presses === 2 && p.moveIt())
    expect(await move(page)).toEqual({ done: true })
    expect(page.presses).toBe(2)
  })
  it('does not take an older part of the conversation in that folder for proof', async () => {
    const page = new FakePage(() => undefined)
    page.where.Intern.push(KEY)
    expect(String(await move(page))).toContain('did not show that it worked')
    expect(page.presses).toBe(2)
  })
  it('says that it is not sure when the mail is in neither folder', async () => {
    const page = new FakePage((p) => (p.where = { Inbox: ['other'], Intern: ['old'] }))
    expect(String(await move(page))).toContain('did not show that it worked')
    expect(page.presses).toBe(1)
  })
})
