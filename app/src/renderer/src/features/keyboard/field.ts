import { insertText } from '../thread-parts/typing'

/** What the keyboard writes in. */
export interface TextField {
  readonly text: string
  readonly start: number
  readonly end: number
  /** Does Return start a new line? */
  readonly lines: boolean
  /** Names, searches and the like: no capitals and corrections of its own. */
  readonly plain: boolean
  replace(text: string, from: number, to: number): void
  select(at: number): void
  /** The cursor a line up or down. */
  moveLine(down: boolean): void
  /** Lets the page know of the key first. False when the page did something with it. */
  press(key: 'Enter' | 'Backspace'): boolean
}

const PLAIN_TYPES = new Set(['search'])

/** A field of the page. It keeps the focus, so mentions, drafts and undo go on working. */
export class PageField implements TextField {
  readonly lines: boolean
  readonly plain: boolean

  constructor(readonly el: HTMLTextAreaElement | HTMLInputElement) {
    this.lines = el instanceof HTMLTextAreaElement
    this.plain =
      PLAIN_TYPES.has(el.type) ||
      // A search with its own list below it.
      el.getAttribute('role') === 'combobox' ||
      ['off', 'none'].includes(el.getAttribute('autocapitalize') ?? '') ||
      el.getAttribute('autocorrect') === 'off' ||
      // In a message that is only about the red lines.
      (!this.lines && el.spellcheck === false)
  }

  get text(): string {
    return this.el.value
  }
  get start(): number {
    return this.el.selectionStart ?? this.text.length
  }
  get end(): number {
    return this.el.selectionEnd ?? this.text.length
  }

  replace(text: string, from: number, to: number): void {
    if (text) return insertText(this.el, text, from, to)
    if (from === to) return
    this.el.setSelectionRange(from, to)
    if (document.execCommand('delete')) return
    this.el.setRangeText('', from, to, 'end')
    this.el.dispatchEvent(new Event('input', { bubbles: true }))
  }

  select(at: number): void {
    this.el.setSelectionRange(at, at)
  }

  moveLine(down: boolean): void {
    getSelection()?.modify('move', down ? 'forward' : 'backward', 'line')
  }

  press(key: 'Enter' | 'Backspace'): boolean {
    return this.el.dispatchEvent(
      new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
  }
}

/** A text that no field of the page has: the search for emoji, and the tests. */
export class OwnField implements TextField {
  text = ''
  start = 0
  end = 0

  constructor(
    readonly lines = false,
    readonly plain = true,
    private readonly changed: () => void = () => undefined,
  ) {}

  replace(text: string, from: number, to: number): void {
    this.text = this.text.slice(0, from) + text + this.text.slice(to)
    this.start = this.end = from + text.length
    this.changed()
  }
  select(at: number): void {
    this.start = this.end = at
  }
  moveLine(): void {}
  press(): boolean {
    return true
  }
}
