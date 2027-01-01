import type { TextField } from './field'
import type { Layer } from './layout'
import type { KeyboardOptions } from './options'
import { dateOf } from './dates'
import { writtenAs } from './said'
import { answerOf } from './sums'
import { middleOf, SPACE, type Point, type Words } from './words'

export interface Suggestion {
  /** What goes into the text. */
  text: string
  /** What the button says, when that is less than the text. */
  label?: string
  /** Shown in quotes: what you typed, to keep it or to get it back. */
  typed?: boolean
  /** What the space bar takes. */
  first?: boolean
  kind:
    | 'word'
    /** The rest of what you wrote before in such a place. */
    | 'phrase'
    | 'keep'
    | 'undo'
    | 'swipe'
    | 'answer'
    | 'emoji'
    /** A whole answer to the last message. */
    | 'reply'
    /** What was just erased. */
    | 'back'
    /** For the word that the cursor is in. */
    | 'swap'
}

/** 1 for one capital, 2 until you tap Shift again. */
export type Shift = 0 | 1 | 2

/** Less than this is typed again sooner than it is looked for. */
const WORTH_KEEPING = 8
const FULL_STOP_MS = 800
const MOST_SUGGESTIONS = 3
const WORD = /[\p{L}\p{M}'’]/u
const isLetter = (c: string | undefined): boolean => !!c && WORD.test(c)
/** Before a name, an address, a code or a file: not a word of the sentence. */
const GLUED = /[@#/:_.\-\\\d]/

interface Current {
  from: number
  to: number
  text: string
  /** Part of an address, a name or a code: leave it alone. */
  glued: boolean
}

/** A word that was typed letter by letter. */
interface Typed {
  from: number
  typed: string
  written: string
  taps: (Point | null)[] | null
  /** The word that came before it. */
  before: string
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

interface Tools {
  words: Words
  options: () => KeyboardOptions
  emojiFor: (word: string) => string | undefined
  /** Short answers to the last message, while nothing is typed. */
  replies: () => string[]
  /** How you went on before, after this text and with these letters. */
  phraseFor: (before: string, typed: string) => string | null
  locale: string
  /** Something that shows has changed. */
  changed: () => void
  /** The words that were learned have to be kept. */
  learned: () => void
}

/** Everything the keys do to a text: capitals, corrections, suggestions and taking them back. */
export class Writer {
  shift: Shift = 0
  layer: Layer = 'letters'
  /** Shift is held while another key is tapped, so it stays on. */
  holdsShift = false
  /** Goes up when there can be other suggestions. */
  version = 0

  private taps: { at: number; where: Point | null }[] = []
  private fixed: { from: number; typed: string; to: string } | null = null
  /** A correction that was erased: whoever types the same again means it. */
  private refused: { from: number; typed: string } | null = null
  /** Where a word starts that must stay as it was typed. */
  private kept: number | null = null
  private ownSpace = false
  /** The word before, as long as only a space came after it: the next one can still change it. */
  private last: Typed | null = null
  private erased: { at: number; text: string } | null = null
  /** The correction of the word that is being typed, so it is not looked for twice. */
  private found: { version: number; from: number; text: string; to: string | null } | null = null
  private swiped: { from: number; words: string[] } | null = null
  private lastSpace = -Infinity
  /** What you said last, to take it back. */
  private said: { at: number; text: string } | null = null
  /** The text and the cursor as this left them, to see that something else changed them. */
  private left = { text: '', start: 0, end: 0 }
  /** The page hears of a change while it is being made, and then asks to look. */
  private writing = false

  constructor(
    private field: TextField,
    private readonly tools: Tools,
  ) {
    this.moved()
  }

  use(field: TextField): void {
    this.field = field
    this.layer = 'letters'
    this.shift = 0
    this.moved()
  }

  get isEmpty(): boolean {
    return this.field.text === ''
  }
  get aim(): Point {
    return this.tools.words.aim
  }
  /**
   * How unlikely a key is here, for a tap between two of them: what each letter costs, and the space
   * bar. Null when the text says nothing about it.
   */
  keyCosts(): ((id: string) => number) | null {
    this.look()
    const { field } = this
    const { text, start, end } = field
    if (field.plain || start !== end || isLetter(text[start])) return null
    // The next letter after a swipe starts another word.
    const current = this.swiped ? null : this.current()
    if (current ? current.glued : GLUED.test(text[start - 1] ?? '')) return null
    const { words } = this.tools
    words.readContext(text.slice(0, current?.from ?? start))
    const costs = words.letterCosts(current?.text ?? '')
    return costs && ((id) => costs[id === 'space' ? SPACE : id.charCodeAt(0) - 97] ?? 0)
  }
  get lines(): boolean {
    return this.field.lines
  }
  /** Was Delete the last key? */
  get hasErased(): boolean {
    return this.erased !== null
  }
  /** Does the cursor stand right after a letter? */
  get insideWord(): boolean {
    const { text, start } = this.field
    return isLetter(text[start - 1])
  }

  /** The cursor may have been moved, or the text sent. Then the word before no longer counts. */
  look(): void {
    if (this.writing) return
    const { text, start, end } = this.field
    const { left } = this
    if (text !== left.text || start !== left.start || end !== left.end) this.moved()
  }

  setShift(shift: Shift): void {
    this.shift = shift
    this.version += 1
    this.tools.changed()
  }
  /** The words were loaded, or are of another language. */
  refresh(): void {
    this.done()
  }
  setLayer(layer: Layer): void {
    this.layer = layer
    this.tools.changed()
  }

  type(char: string, where: Point | null, now = performance.now()): void {
    this.look()
    this.erased = null
    const { field } = this
    if (char === ' ' && this.ownSpace) {
      // The suggestion that was picked came with this one.
      this.ownSpace = false
      this.lastSpace = now
      return
    }
    if (isLetter(char)) {
      if (this.swiped && field.start === field.end && isLetter(field.text[field.start - 1]))
        this.put(' ')
      const at = field.start
      this.put(char)
      this.taps.push({ at, where: where ?? middleOf(char) })
      this.fixed = null
    } else {
      const closes = /^[.,!?;:)]$/.test(char)
      const spare = this.ownSpace && closes && field.text[field.start - 1] === ' '
      if (!spare && field.start === field.end) this.finishWord()
      const before = field.text.slice(0, field.start)
      if (
        char === ' ' &&
        this.tools.options().fullStop &&
        !field.plain &&
        field.start === field.end &&
        now - this.lastSpace < FULL_STOP_MS &&
        /[\p{L}\p{N})'"] $/u.test(before)
      ) {
        this.put('. ', field.start - 1)
        this.lastSpace = -Infinity
      } else {
        this.put(char, spare ? field.start - 1 : field.start)
        this.lastSpace = char === ' ' ? now : -Infinity
      }
      this.taps = []
    }
    if (char === ' ' || char === "'") this.layer = 'letters'
    this.ownSpace = false
    this.swiped = null
    if (this.shift === 1 && !this.holdsShift) this.shift = 0
    this.done()
  }

  newLine(): void {
    this.look()
    this.finishWord()
    this.put('\n')
    this.moved()
  }

  erase(wholeWord = false): void {
    this.look()
    const { field } = this
    if (!field.press('Backspace')) return this.moved()
    const { text, start, end } = field
    if (start !== end) {
      this.keepErased(start, text.slice(start, end))
      this.put('')
    } else if (start > 0) {
      let from = start - (lastGrapheme(text.slice(0, start)).length || 1)
      if (this.swiped && this.swiped.from < start) from = this.swiped.from
      else if (wholeWord) {
        from = start
        while (from && !isLetter(text[from - 1])) from--
        while (isLetter(text[from - 1])) from--
      }
      this.keepErased(from, text.slice(from, start))
      this.put('', from)
    }
    const { fixed } = this
    this.last = null
    this.fixed = fixed && field.start === fixed.from + fixed.to.length ? fixed : null
    if (fixed && !this.fixed) this.refused = { from: fixed.from, typed: fixed.typed }
    if (wholeWord) this.taps = []
    else this.taps.pop()
    this.swiped = null
    this.ownSpace = false
    this.done()
  }

  private keepErased(at: number, text: string): void {
    const more = this.erased?.at === at + text.length ? this.erased.text : ''
    this.erased = { at, text: text + more }
  }

  /** The cursor so many characters to the right, or to the left when it is less than nothing. */
  moveCursor(by: number): void {
    const { field } = this
    const { text } = field
    let at = by < 0 ? field.start : field.end
    if (by < 0) {
      const cuts = [...graphemes.segment(text.slice(0, at))].map((s) => s.index)
      at = cuts.at(by) ?? 0
    } else
      for (const { segment } of [...graphemes.segment(text.slice(at, at + by * 12))].slice(0, by))
        at += segment.length
    field.select(at)
  }
  moveLine(down: boolean): void {
    this.field.moveLine(down)
  }

  /** A finger went over the letters of a word. */
  swipe(way: readonly Point[], capital: boolean): boolean {
    this.look()
    const { field } = this
    const { words } = this.tools
    words.readContext(field.text.slice(0, field.start))
    const found = words.swipe(way).slice(0, MOST_SUGGESTIONS)
    if (found.length === 0) return false
    const texts = found.map((w) =>
      this.shift === 2 ? w.toUpperCase() : capital ? w.charAt(0).toUpperCase() + w.slice(1) : w,
    )
    if (field.start === field.end) this.finishWord()
    const before = field.text.slice(0, field.start)
    const space = field.start === field.end && /[\p{L}\p{N}.,!?;:)]$/u.test(before) ? ' ' : ''
    const from = field.start + space.length
    this.put(space + texts[0]!)
    this.taps = []
    this.fixed = null
    this.ownSpace = false
    this.kept = from
    this.swiped = { from, words: texts }
    if (this.shift === 1) this.shift = 0
    this.done()
    return true
  }

  /** Text that comes whole, such as an emoji or what you said. */
  insert(text: string): void {
    this.put(text)
    this.moved()
  }
  /** What you said, as a sentence of its own. */
  insertSaid(text: string): void {
    const { field } = this
    let written = writtenAs(text)
    if (written === null) {
      const { said } = this
      if (!said || field.text.slice(said.at, field.start) !== said.text) return
      this.put('', said.at)
      this.moved()
      return
    }
    if (field.plain) written = written.replace(/[.\s]+$/, '')
    const before = field.text.slice(0, field.start)
    if (/(^|[.!?]\s*|\n)$/.test(before) && !field.plain && this.tools.options().capitals)
      written = written.replace(/^\p{Ll}/u, (c) => c.toUpperCase())
    const space = before && !/\s$/.test(before) && !/^[\s.,!?:]/.test(written) ? ' ' : ''
    const at = field.start
    this.insert(space + written)
    this.said = { at, text: space + written }
  }

  choose(suggestion: Suggestion): void {
    const { field } = this
    const { words } = this.tools
    const { text, kind } = suggestion
    if (kind === 'reply' || kind === 'back') return this.insert(text)
    if (kind === 'swap') {
      const word = this.current(true)
      if (word) this.put(text, word.from, word.to)
      return this.moved()
    }
    if (kind === 'answer') {
      const before = field.text.slice(0, field.start)
      this.put(`${/\s$/.test(before) ? '' : ' '}${text} `)
      return this.movedWithSpace()
    }
    if (kind === 'undo' && this.fixed) {
      const { from, to } = this.fixed
      this.put(text + field.text.slice(from + to.length, field.start), from)
      for (const word of text.split(' ')) words.learn(word, 3)
      this.tools.learned()
      this.moved()
      this.kept = from
      return
    }
    if (kind === 'swipe' && this.swiped) {
      this.put(text, this.swiped.from)
      return this.done()
    }
    const current = this.current()
    const from = current?.from ?? field.start
    if (kind === 'keep') words.learn(text, 3)
    else if (kind === 'word' && !text.includes(' ')) words.learnPair(this.wordBefore(from), text)
    else if (kind === 'phrase')
      text
        .split(' ')
        .reduce((last, word) => (words.learnPair(last, word), word), this.wordBefore(from))
    this.tools.learned()
    this.put(`${text} `, from)
    this.movedWithSpace()
  }

  suggestions(): Suggestion[] {
    const { field } = this
    const { words, options, locale } = this.tools
    if (!options().suggest) return []
    const current = this.current()
    const before = field.text.slice(0, current?.from ?? field.start)
    words.readContext(before)
    const { swiped, fixed } = this
    if (swiped) {
      const now = field.text.slice(swiped.from, field.start)
      return swiped.words.map((text) => ({ text, kind: 'swipe', first: text === now }))
    }
    const out: Suggestion[] = []
    const add = (s: Suggestion): void => {
      if (out.length < MOST_SUGGESTIONS && !out.some((o) => o.text === s.text)) out.push(s)
    }
    const answer = answerOf(before, locale)
    if (answer) add({ text: answer, kind: 'answer', first: true })
    const { erased } = this
    if (erased && erased.at === field.start && erased.text.trim().length >= WORTH_KEEPING)
      add({ text: erased.text, kind: 'back' })
    if (fixed) add({ text: fixed.typed, kind: 'undo', typed: true })
    if (current?.glued) return out
    const inside = current || field.plain ? null : this.current(true)
    if (inside && !inside.glued) {
      words.readContext(field.text.slice(0, inside.from))
      const to = words.correct(inside.text)
      for (const text of [...(to ? [to] : []), ...words.complete(inside.text, MOST_SUGGESTIONS)])
        add({ text, kind: 'swap' })
      return out
    }
    if (current) {
      const to = this.replacementFor(current)
      if (to) {
        add({ text: current.text, kind: 'keep', typed: true })
        add({ text: to, kind: 'word', first: true })
      } else if (!words.isKnown(current.text))
        add({ text: current.text, kind: 'keep', typed: true })
      const date = field.plain ? null : dateOf(current.text, before)
      if (date) add({ text: date, kind: 'word', label: date.slice(current.text.length + 1) })
      for (const text of words.complete(current.text, MOST_SUGGESTIONS + 1))
        add({ text, kind: 'word' })
      if (out.length === 0) add({ text: current.text, kind: 'word' })
      const phrase = this.phrase(before, current.text)
      const emoji = this.tools.emojiFor(current.text.toLowerCase())
      const last: Suggestion | null = phrase ?? (emoji ? { text: emoji, kind: 'emoji' } : null)
      if (last) out.splice(MOST_SUGGESTIONS - 1, 1, last)
    } else if (field.start === field.end && !field.plain) {
      if (!field.text) for (const text of this.tools.replies()) add({ text, kind: 'reply' })
      const starts = /[.!?]\s*$|^$|\n$/.test(before)
      for (const text of words.next(starts ? '' : this.wordBefore(field.start), this.shift > 0))
        add({ text, kind: 'word' })
      const phrase = field.text.trim() ? this.phrase(before, '') : null
      if (phrase) out.splice(MOST_SUGGESTIONS - 1, 1, phrase)
    }
    return out
  }

  private phrase(before: string, typed: string): Suggestion | null {
    if (this.field.plain) return null
    const found = this.tools.phraseFor(before, typed)
    if (!found) return null
    const first = typed.charAt(0)
    const capital = typed ? first !== first.toLowerCase() : this.shift > 0
    return { text: capital ? capitalised(found) : found, kind: 'phrase' }
  }

  /** The word is done: puts right what was meant, and remembers it. */
  finishWord(): void {
    const { field } = this
    const current = this.current()
    if (!current || current.glued || field.plain) return
    const { words } = this.tools
    words.readContext(field.text.slice(0, current.from))
    const to = this.replacementFor(current)
    if (to) {
      this.put(to, current.from)
      this.fixed = { from: current.from, typed: current.text, to }
    } else {
      this.fixed = null
      words.learn(current.text)
    }
    const written = to ?? current.text
    const taps = this.tapsOf(current)
    if (taps && words.isKnown(written)) words.learnAim(written, taps)
    const from = current.from + this.fixBefore(current.from, written)
    this.settle()
    const before = this.wordBefore(from)
    this.last = { from, typed: current.text, written, taps, before }
    // What was given back by hand does not change any more.
    if (this.kept === current.from) this.settle()
    this.tools.learned()
  }

  /** The word before stays as it is. Only now it counts for what this person writes after what. */
  private settle(): void {
    const { last } = this
    this.last = null
    if (last && !/\s/.test(last.written)) this.tools.words.learnPair(last.before, last.written)
  }

  /** Looks at the word before again, now that the next one is there. Gives how far that moved. */
  private fixBefore(from: number, next: string): number {
    const { field, last } = this
    const { words, options } = this.tools
    if (!last || !options().correct) return 0
    const { from: at, typed, written, taps } = last
    const end = at + written.length
    if (field.text.slice(at, from) !== `${written} `) return 0
    // Erased before, so it was meant.
    if (this.refused?.from === at && this.refused.typed.startsWith(`${typed} `)) return 0
    words.readContext(field.text.slice(0, at))
    const to = words.reconsider(typed, taps, written, next)
    if (!to || to === written) return 0
    const { fixed } = this
    this.last = { ...last, written: to }
    const cursor = field.start + to.length - written.length
    this.put(to, at, end)
    field.select(cursor)
    this.remember()
    // One button gives back both.
    const now = fixed ? fixed.typed : next
    this.fixed = { from: at, typed: `${typed} ${now}`, to: `${to} ${next}` }
    return to.length - written.length
  }

  /** Where the finger was for each letter, when all of the word was typed. */
  private tapsOf({ from, text }: Current): (Point | null)[] | null {
    const { taps } = this
    const whole = taps.length === text.length && taps[0]?.at === from
    return whole ? taps.map((t) => t.where) : null
  }

  private replacementFor(current: Current): string | null {
    const { from, text } = current
    const { found, version } = this
    if (found?.version === version && found.from === from && found.text === text) return found.to
    const to = this.lookFor(current)
    this.found = { version, from, text, to }
    return to
  }
  private lookFor(current: Current): string | null {
    const { words, options } = this.tools
    if (this.field.plain || this.kept === current.from) return null
    const { replacements, correct } = options()
    if (this.refused?.from === current.from && this.refused.typed === current.text) return null
    const typed = current.text.toLowerCase()
    const own = replacements.find(([from]) => from.toLowerCase() === typed)?.[1]
    if (own) return own === current.text ? null : own
    if (!correct) return null
    return words.correct(current.text, this.tapsOf(current))
  }

  /** The word that ends at the cursor, or with `inside` the one that it stands in. */
  private current(inside = false): Current | null {
    const { text, start, end } = this.field
    if (start !== end || isLetter(text[end]) !== inside) return null
    let from = end
    let to = end
    while (isLetter(text[from - 1])) from--
    while (isLetter(text[to])) to++
    if (from === end) return null
    return { from, to, text: text.slice(from, to), glued: GLUED.test(text[from - 1] ?? '') }
  }
  private wordBefore(at: number): string {
    return /([\p{L}'’]+)[ ,]*$/u.exec(this.field.text.slice(0, at))?.[1] ?? ''
  }

  private put(text: string, from = this.field.start, to = this.field.end): void {
    this.writing = true
    try {
      this.field.replace(text, from, to)
    } finally {
      this.writing = false
    }
    this.remember()
  }
  private remember(): void {
    const { text, start, end } = this.field
    this.left = { text, start, end }
  }

  private moved(): void {
    this.taps = []
    this.erased = null
    this.fixed = null
    this.settle()
    this.refused = null
    this.kept = null
    this.ownSpace = false
    this.swiped = null
    this.remember()
    this.done()
  }
  private movedWithSpace(): void {
    this.moved()
    this.ownSpace = true
  }
  private done(): void {
    const { field } = this
    this.version += 1
    if (this.shift !== 2 && !this.holdsShift) {
      const starts = /(^|[.!?]["')]?\s+|\n)$/.test(field.text.slice(0, field.start))
      this.shift = this.tools.options().capitals && !field.plain && starts ? 1 : 0
    }
    this.tools.changed()
  }
}

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

function lastGrapheme(text: string): string {
  // Only the end: cutting up a long text at every key would be slow.
  return [...graphemes.segment(text.slice(-40))].at(-1)?.segment ?? ''
}
