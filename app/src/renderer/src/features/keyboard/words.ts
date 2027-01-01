/**
 * Words for the own keyboard: what somebody meant, what comes next, and what a swipe spells.
 *
 * It weighs two things: how likely the taps are for a word (where each finger came down), and how
 * likely that word is after the one before, in Dutch and English at once. Costs are minus the
 * logarithm of a chance, so low is likely. The numbers were tuned on sentences that the lists in
 * data/ were not made from.
 */

export type Languages = 'both' | 'nl' | 'en'
type Language = 'nl' | 'en'
/** Where a finger was, in widths and heights of a key. */
export type Point = readonly [x: number, y: number]

/** A list of data/: first the words with what each costs, then for a word what often follows it. */
export type WordList = readonly [
  { lang: string; words: string; p: string },
  ...(readonly [before: number, after: string])[],
]

interface Word {
  /** As it is written, in small letters, and only its letters without accents. */
  text: string
  key: string
  bare: string
  codes: Uint8Array
  nl: number
  en: number
  /** The way of a finger over its letters; null when there is none, such as for "ooo". */
  path?: Path | null
}

interface Path {
  length: number
  points: Point[]
}

interface Taps {
  codes: Uint8Array
  x: Float64Array
  y: Float64Array
}

type Counts = Record<string, number>
/** What this person writes: words that are in no list, and which word came after which. */
export interface Learned {
  words: Counts
  pairs: Record<string, Counts>
  /** How far beside the middle of a key this person taps, and from how many taps that is known. */
  aim?: Aim
}
export type Aim = readonly [x: number, y: number, taps: number]

/** What was said in the chat that is open. */
export interface ChatText {
  texts: readonly string[]
  /** The ones that this person wrote. */
  mine: readonly string[]
  names: readonly string[]
}

const count = (counts: Counts, key: string, times = 1): void => {
  counts[key] = (counts[key] ?? 0) + times
}
/** Which word came after which. */
function pairsOf(texts: readonly string[]): Record<string, Counts> {
  const pairs: Record<string, Counts> = noCounts()
  for (const text of texts) {
    let before = ''
    for (const part of text.replace(LINK, '. ').match(/[\p{L}'’-]+|[.!?\n]+/gu) ?? []) {
      const key = part.toLowerCase().replace(/’/g, "'")
      if (/^[.!?\n]/.test(part)) before = ''
      else {
        count((pairs[before] ??= noCounts()), key)
        before = key
      }
    }
  }
  return pairs
}
/** Without the names that every object has: "constructor" is a word like any other. */
const noCounts = <T>(from: Record<string, T> = {}): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, from)
const total = (counts: Counts): number => Object.values(counts).reduce((a, b) => a + b, 0)

export const stripAccents = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
// Nearly every word is only letters, and there are a hundred thousand of them to load.
const lettersOf = (s: string): string =>
  /^[a-z]+$/.test(s) ? s : stripAccents(s).replace(/[^a-z]/g, '')
function codesOf(letters: string): Uint8Array {
  const codes = new Uint8Array(letters.length)
  for (let i = 0; i < codes.length; i++) codes[i] = letters.charCodeAt(i) - 97
  return codes
}

/** The middle of each letter, in widths and heights of a key. */
const KEY_X = new Float64Array(26)
const KEY_Y = new Float64Array(26)
;(
  [
    ['qwertyuiop', 0.5],
    ['asdfghjkl', 1],
    ['zxcvbnm', 2],
  ] as const
).forEach(([row, from], y) =>
  [...row].forEach((c, i) => {
    KEY_X[c.charCodeAt(0) - 97] = from + i
    KEY_Y[c.charCodeAt(0) - 97] = y + 0.5
  }),
)
export function middleOf(letter: string): Point | null {
  const code = lettersOf(letter).charCodeAt(0) - 97
  return code >= 0 ? [KEY_X[code]!, KEY_Y[code]!] : null
}

/** What is always meant, whatever the numbers say. */
const ALWAYS: Record<string, string> = {
  oke: 'oké',
  whatsapp: 'WhatsApp',
  iphone: 'iPhone',
  ipv: 'i.p.v.',
  tis: "'t is",
  smorgens: "'s morgens",
  smiddags: "'s middags",
  savonds: "'s avonds",
  snachts: "'s nachts",
}
/** Never suggested. Whoever types them keeps them. */
const RUDE = new Set(
  'kut klootzak hoer neuken neuk geneukt kutwijf lul lullen kanker tering tyfus nikker flikker slet fuck fucking fucked fucker shit bullshit bitch bitches cunt pussy dick cock nigger nigga faggot whore slut motherfucker asshole'.split(
    ' ',
  ),
)

const COST = {
  missing: 5,
  missingDouble: 3.4,
  extra: 5.4,
  extraDouble: 3,
  /** Less for an extra letter from a finger that touched two keys. */
  touchedTwo: 1.2,
  swapped: 4.4,
  /** The most that a tap beside the letter can cost: then it is just another letter. */
  wrong: 7.5,
  unknown: 17,
  /** For a pair of words that is not in the lists. */
  newPair: 1.1,
  newStart: 0.4,
}
/** The least that a letter too many or too few can cost. */
const LEAST_LETTER = Math.min(COST.extraDouble, COST.missingDouble)
/** How far fingers land beside the middle of a key. */
const SPREAD_X = 0.34
const SPREAD_Y = 0.37
/** How much better another word has to be before it takes the place of what was typed. */
const BETTER = { thanUnknown: 1.2, thanWord: 4, afterNext: 2, afterNextWord: 4 }
/** What a word costs that is not in every message. */
const RARE = 9
/** An unknown word of the chat counts as one after so many times: once can be a typing error. */
const SAID = 2
/** Endings that sound the same: ik word, hij wordt. */
const VERBS = new Set(
  'word vind houd rijd bied snijd meld onthoud verbied bevind leid scheid besteed'.split(' '),
)
const HE = new Set(['hij', 'zij', 'ze', 'men', 'iemand', 'niemand', 'iedereen'])
/** How much a text looks like Dutch before there is one. */
const LEAN = 0.8
/** The way somebody taps is only believed slowly, and never more than this. */
const AIM_AFTER = 80
const AIM_KEEPS = 600
const MOST_AIM = 0.3
/** After this many times a word of your own counts as a word. */
const LEARNED = 3
/** So many words that it could have been are weighed again with the next one. */
const NEAR = 8
const NEVER = 99
/** Words that cost more say nothing about the next letter. */
const LETTER_WORDS = 11
/** How much of the chance goes to letters that no word has here: a name can be anything. */
const ANY_LETTER = 0.12
/** The place of the space bar in what the letters cost. */
export const SPACE = 26
const MAX_LETTERS = 26

const isShouted = (s: string): boolean =>
  s.length > 1 && s === s.toUpperCase() && s !== s.toLowerCase()
/** The capitals of what was typed, on another word. */
const withCapitals = (typed: string, word: string): string => {
  if (isShouted(typed)) return word.toUpperCase()
  const first = typed.charAt(0)
  return first !== first.toLowerCase() ? word.replace(/\p{L}/u, (c) => c.toUpperCase()) : word
}

/** Typing errors, long and short, that take a real search. */
const WARM_UP = 'gebakjess morgrn vergaderimg somethimg wekr tomorriw planninf becausr'.split(' ')
/** So many words are loaded at once. */
const STEP = 6000
const SPOKEN = /\p{L}[\p{L}'’]*/gu
const LINK = /\S*[@#/:_\d]\S*/g
const PATH_POINTS = 32
/** The same number of points on every way, equally far apart. */
function pathOf(points: readonly Point[]): Path {
  const steps = points
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]))
  const length = steps.reduce((a, b) => a + b, 0)
  const first = points[0]!
  if (!length) return { length, points: Array<Point>(PATH_POINTS).fill(first) }
  const out: Point[] = [first]
  let i = 0
  let done = 0
  for (let k = 1; k < PATH_POINTS; k++) {
    const goal = (length * k) / (PATH_POINTS - 1)
    while (i < steps.length - 1 && done + steps[i]! < goal) done += steps[i++]!
    const part = steps[i] ? Math.min(1, (goal - done) / steps[i]!) : 0
    const [a, b] = [points[i]!, points[i + 1]!]
    out.push([a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part])
  }
  return { length, points: out }
}

const moreAfter = (before: string): number => (before ? COST.newPair : COST.newStart)
/** A word that is not `special` costs at least this much. */
const least = (word: Word, before: string): number => Math.min(word.nl, word.en) + moreAfter(before)

/** The few cheapest words, cheapest first. */
class Best {
  readonly list: [Word, number][] = []
  constructor(
    private readonly count: number,
    /** What a word has to cost less than. */
    public max = NEVER,
  ) {}
  add(word: Word, cost: number): void {
    if (cost >= this.max) return
    const at = this.list.findIndex(([, c]) => cost < c)
    this.list.splice(at < 0 ? this.list.length : at, 0, [word, cost])
    if (this.list.length > this.count) this.list.pop()
    if (this.list.length === this.count) this.max = this.list[this.count - 1]![1]
  }
}

export class Words {
  languages: Languages = 'both'
  learned: Learned = { words: noCounts(), pairs: noCounts() }
  /** Of the chat that is open: its own words, and what this person writes after what. */
  private here: Learned = { words: noCounts(), pairs: noCounts() }
  /** What this person wrote in all chats. */
  private past: Learned = { words: noCounts(), pairs: noCounts() }
  private owns: { at: number; after: Map<string, Counts> } = { at: -1, after: new Map() }
  private lean = LEAN

  private readonly byKey = new Map<string, Word>()
  /** By the first two letters, so only a few of the words have to be looked at. */
  private readonly starts: Word[][] = Array.from({ length: 26 * 26 }, () => [])
  private sorted = true
  private busy = false
  private specials: { before: string; at: number; words: Set<Word> } | null = null
  private letters: { key: string; costs: Float64Array | null } | null = null
  /** Goes up when there are other words. */
  private changes = 0
  private readonly lists = new Map<
    Language,
    { words: (Word | null)[]; rows: Map<string, string>; read: Map<string, Map<Word, number>> }
  >()
  /** The word before the one that is being typed, and how much this text looks like Dutch. */
  private before = ''
  private dutch = 0.6
  // Kept between two words, because making them again for each one would be slow.
  private rows: [Float64Array, Float64Array, Float64Array] = [
    new Float64Array(40),
    new Float64Array(40),
    new Float64Array(40),
  ]

  private get byStart(): Word[][] {
    if (!this.sorted)
      for (const words of this.starts)
        words.sort((a, b) => Math.min(a.nl, a.en) - Math.min(b.nl, b.en))
    this.sorted = true
    return this.starts
  }

  get ready(): boolean {
    return this.lists.size > 0 && !this.busy
  }

  load(list: WordList): void {
    for (const _ of this.loading([list]));
  }
  /** The same in small steps, so that you can go on typing in between. */
  *loading(lists: readonly WordList[]): Generator<void> {
    // With half of the words the other half would be put right.
    this.busy = true
    for (const list of lists) yield* this.loadingOne(list)
    void this.byStart
    this.busy = false
    this.changes += 1
  }

  /**
   * Looks for a few words that nobody asked for. The first searches take the browser many times as
   * long as the ones after, and would hold up the first words that somebody types.
   */
  *warmingUp(): Generator<void> {
    for (const typed of WARM_UP) {
      this.correct(typed, [...typed].map(middleOf))
      yield
      this.complete(typed.slice(0, 2), 3)
      this.letterCosts(typed.slice(0, 1))
      yield
    }
  }

  private *loadingOne(list: WordList): Generator<void> {
    const [{ lang, words: joined, p }, ...rows] = list
    const language: Language = lang === 'en' ? 'en' : 'nl'
    const texts = joined.split(' ')
    const words: (Word | null)[] = [null]
    for (const [i, text] of texts.entries()) {
      const word = this.wordOf(text)
      const cost = (p.charCodeAt(i) - 40) / 5
      // How a word is written comes from the language that uses it most: ben, and not the name Ben.
      if (cost < Math.min(word.nl, word.en)) word.text = text
      word[language] = cost
      words.push(word)
      if (i % STEP === STEP - 1) yield
    }
    const after = new Map(rows.map(([i, row]) => [words[i]?.key ?? '', row]))
    this.lists.set(language, { words, rows: after, read: new Map() })
    this.sorted = false
    yield
  }

  /** The names and words of a chat are right as well, and it tells the language to expect. */
  useChat(chat: ChatText | null): void {
    const words: Counts = noCounts()
    const pairs = pairsOf((this.ready && chat?.mine) || [])
    this.lean = LEAN
    const add = (text: string, times: number): void => {
      const key = text.toLowerCase().replace(/’/g, "'")
      const known = this.byKey.get(key)
      if (known && Math.min(known.nl, known.en) < RARE) return
      count(words, key, times)
      if ((words[key] ?? 0) < SAID) return
      const word = this.wordOf(text)
      if (Math.min(word.nl, word.en) >= COST.unknown) word.text = text
    }
    if (chat && this.ready) {
      const said = chat.texts.map((t) => t.replace(LINK, ' ').match(SPOKEN) ?? [])
      for (const text of said) for (const w of text) if (w.length > 2) add(w, 1)
      for (const name of chat.names) for (const w of name.match(SPOKEN) ?? []) add(w, SAID)
      const lately = said.slice(-12).flat()
      if (lately.length > 3)
        this.lean = Math.max(-2, Math.min(2, this.dutchness(lately.slice(-60)) / 8 + LEAN / 2))
    }
    this.here = { words, pairs }
    this.changes += 1
  }

  /** What this person wrote before, in all chats: the words they use, and what they write after what. */
  useHistory(texts: readonly string[]): void {
    const words: Counts = noCounts()
    for (const text of texts)
      for (const w of text.replace(LINK, ' ').match(SPOKEN) ?? []) {
        const key = w.toLowerCase().replace(/’/g, "'")
        count(words, key)
        const word = words[key] === LEARNED ? this.wordOf(w) : null
        // Of a word in no list the way it is written here is all there is.
        if (word && Math.min(word.nl, word.en) >= COST.unknown) word.text = w
      }
    // Once can be anything, and every word here is looked at while you type.
    for (const key of Object.keys(words)) if (words[key] === 1) delete words[key]
    this.past = { words, pairs: pairsOf(texts) }
    this.changes += 1
  }

  /** How far this person taps beside the middle of a key, in widths and heights of one. */
  get aim(): Point {
    const [x, y, taps] = this.learned.aim ?? [0, 0, 0]
    const sure = Math.min(1, taps / AIM_AFTER)
    const most = (off: number): number => Math.max(-MOST_AIM, Math.min(MOST_AIM, off)) * sure
    return [most(x), most(y)]
  }
  /** A word that came out right tells where the finger was for each of its letters. */
  learnAim(written: string, taps: readonly (Point | null)[]): void {
    const codes = codesOf(lettersOf(written))
    if (codes.length !== taps.length) return
    let [x, y, n] = this.learned.aim ?? [0, 0, 0]
    for (const [i, tap] of taps.entries()) {
      if (!tap) continue
      const dx = tap[0] - KEY_X[codes[i]!]!
      const dy = tap[1] - KEY_Y[codes[i]!]!
      // Another letter was hit: that says nothing about the way of tapping.
      if (Math.abs(dx) > 0.9 || Math.abs(dy) > 0.9) continue
      n = Math.min(AIM_KEEPS, n + 1)
      x += (dx - x) / n
      y += (dy - y) / n
    }
    this.learned.aim = [x, y, n]
  }

  /** More than nothing for Dutch, less for English. */
  private dutchness(words: readonly string[]): number {
    let score = 0
    for (const w of words) {
      const word = this.byKey.get(w.toLowerCase())
      if (word) score += Math.max(-2.5, Math.min(2.5, (word.en - word.nl) * 0.6))
    }
    return score
  }
  get isDutch(): boolean {
    return this.dutch >= 0.5
  }

  /** What stands before the word that is typed: it tells the word before and the language. */
  readContext(text: string): void {
    this.before =
      /(?:^|[\s"(])([\p{L}'’-]+)[ ,]*$/u.exec(text)?.[1]?.toLowerCase().replace(/’/g, "'") ?? ''
    if (this.languages !== 'both') {
      this.dutch = this.languages === 'nl' ? 0.97 : 0.03
      return
    }
    // Only the end: a long text would be read again at every key.
    const lately = text.slice(-120).match(/[\p{L}'’]+/gu) ?? []
    const score = this.lean + this.dutchness(lately.slice(-7))
    this.dutch = Math.max(0.04, Math.min(0.96, 1 / (1 + Math.exp(-score))))
  }

  isKnown(text: string): boolean {
    const key = text.toLowerCase()
    if (!this.ready || this.isOwn(key)) return true
    const word = this.byKey.get(key)
    return (word !== undefined && this.isUsed(word)) || this.isCompound(key)
  }

  /** The word to put in place of what was typed, or null to leave it. */
  correct(typed: string, taps?: readonly (Point | null)[] | null): string | null {
    const key = typed.toLowerCase()
    if (!this.ready || /\d/.test(typed)) return null
    const always = ALWAYS[key]
    if (always) {
      const text = withCapitals(typed, always)
      return text === typed ? null : text
    }
    const ending = this.ending(key)
    if (ending) return withCapitals(typed, ending)
    if (this.isLearned(key) || (isShouted(typed) && typed.length < 6)) return null
    const word = this.byKey.get(key)
    // Right already, except perhaps for its capital: amsterdam.
    const named = word && word.text !== word.key && typed === key ? word.text : null
    // One letter says too little to know better: S is not 's yet.
    if (this.isOwn(key) || key.length === 1) return named
    const read = this.readTaps(typed, taps)
    const cost = this.costAfter(this.before)
    const known = this.isKnown(typed)
    const asTyped =
      this.costAsTyped(read) +
      (word && Math.min(word.nl, word.en) < COST.unknown
        ? cost(word)
        : known
          ? 13.5
          : COST.unknown +
            1.5 +
            Math.max(0, read.codes.length - 5) * 0.5 -
            (this.learned.words[key] ?? 0) * 2)
    // Only what is this much better counts, so the search need not look further.
    const most = asTyped - (known ? BETTER.thanWord : BETTER.thanUnknown)
    const found = this.find(read, cost, key, most)
    const two = this.split(typed, read, cost, found?.[1] ?? most)
    const best = two?.[0] ?? found?.[0].text
    if (!best) return known ? named : null
    const text = withCapitals(typed, best)
    return text === typed ? null : text
  }

  /**
   * The word before the last one, now that the next is known: "ik hel" was "ik bel" when "je" comes
   * after it. `written` is what stands there now. Null to leave it.
   */
  reconsider(
    typed: string,
    taps: readonly (Point | null)[] | null,
    written: string,
    next: string,
  ): string | null {
    const following = this.byKey.get(next.toLowerCase())
    const now = this.byKey.get(written.toLowerCase())
    // A word that is in no list says nothing about the one before it.
    if (!this.ready || !following || !this.isUsed(following) || ALWAYS[typed.toLowerCase()])
      return null
    if (this.isLearned(written.toLowerCase()) || (isShouted(typed) && typed.length > 1)) return null
    const read = this.readTaps(typed, taps)
    const cost = this.costAfter(this.before)
    const both = (w: Word): number => cost(w) + this.costAfter(w.key)(following)
    const byTaps = (w: Word): number => this.costOfTaps(read, w.codes, NEVER)
    const unknown = COST.unknown + BETTER.thanUnknown + this.costAfter('')(following)
    const asIs = now ? byTaps(now) + both(now) : this.costAsTyped(read) + unknown
    let best: string | null = null
    // Whoever typed a real word mostly meant it.
    const meant = written.toLowerCase() === typed.toLowerCase() && this.isKnown(typed)
    let least = asIs - (meant ? BETTER.afterNextWord : BETTER.afterNext)
    const top = new Best(NEAR, least)
    this.find(read, cost, '', least, top)
    for (const [w, sofar] of top.list) {
      if (w === now) continue
      const sum = sofar + this.costAfter(w.key)(following)
      if (sum < least) [best, least] = [w.text, sum]
    }
    return best && withCapitals(typed, best)
  }

  /** "Ik wordt" and "hij vind" are never right. */
  private ending(key: string): string | null {
    if (this.languages === 'en') return null
    if (this.before === 'ik' && key.endsWith('dt') && VERBS.has(key.slice(0, -1)))
      return key.slice(0, -1)
    return HE.has(this.before) && VERBS.has(key) ? `${key}t` : null
  }

  /**
   * What each letter costs after this part of a word, and at SPACE that the word is done. Null when
   * no word goes on like this.
   */
  letterCosts(typed: string): Float64Array | null {
    if (!this.ready) return null
    const key = `${this.changes} ${this.languages} ${this.dutch.toFixed(2)} ${this.before} ${typed}`
    if (this.letters?.key === key) return this.letters.costs
    const costs = this.lookAtLetters(lettersOf(typed))
    this.letters = { key, costs }
    return costs
  }
  private lookAtLetters(letters: string): Float64Array | null {
    const cost = this.costAfter(this.before)
    const long = letters.length
    const chances = new Float64Array(SPACE + 1)
    let sum = 0
    const look = (w: Word): void => {
      if (!w.bare.startsWith(letters) || !(this.isUsed(w) || this.isOwn(w.key))) return
      const chance = Math.exp(-cost(w))
      chances[w.codes[long] ?? SPACE]! += chance
      sum += chance
    }
    const special = this.special(this.before)
    special.forEach(look)
    const first = long ? (letters.charCodeAt(0) - 97) * 26 : 0
    const starts =
      long > 1
        ? [this.byStart[first + letters.charCodeAt(1) - 97]!]
        : this.byStart.slice(first, long ? first + 26 : undefined)
    for (const start of starts)
      for (const w of start) {
        // Early in a word the common ones tell enough, and there are many.
        if (least(w, '') > (long > 1 ? COST.unknown : LETTER_WORDS)) break
        if (!special.has(w)) look(w)
      }
    if (!sum) return null
    return chances.map((c) => -Math.log(((1 - ANY_LETTER) * c) / sum + ANY_LETTER / chances.length))
  }

  /** Longer words that start with what was typed. */
  complete(typed: string, count: number): string[] {
    const letters = lettersOf(typed)
    if (!letters || !this.ready) return []
    const cost = this.costAfter(this.before)
    const first = (letters.charCodeAt(0) - 97) * 26
    const starts =
      letters.length > 1
        ? [this.byStart[first + letters.charCodeAt(1) - 97]!]
        : this.byStart.slice(first, first + 26)
    const most = letters.length < 3 ? 11 : 15
    const top = new Best(count)
    const look = (w: Word): void => {
      if (w.bare.length <= letters.length || !w.bare.startsWith(letters) || RUDE.has(w.key)) return
      if (Math.min(w.nl, w.en) < most || this.isOwn(w.key)) top.add(w, cost(w))
    }
    const special = this.special(this.before)
    special.forEach(look)
    for (const start of starts)
      for (const w of start) {
        if (least(w, this.before) >= top.max) break
        if (!special.has(w)) look(w)
      }
    return top.list.map(([w]) => withCapitals(typed, w.text))
  }

  /** What often comes after a word; without one, how a message often starts. */
  next(before: string, capital: boolean): string[] {
    if (!this.ready) return []
    const key = before.toLowerCase()
    const own = Object.keys(this.ownAfter(key))
    if (!key && own.length === 0) return (this.dutch < 0.4 ? 'I The You' : 'Ik De Het').split(' ')
    const cost = this.costAfter(key)
    const found = new Set<Word>([...this.after('nl', key).keys(), ...this.after('en', key).keys()])
    const add = (w: string): void => {
      const word = this.byKey.get(w)
      if (word) found.add(word)
    }
    own.forEach(add)
    for (const w of ['ik', 'de', 'het', 'the', 'en', 'is']) if (found.size < 3) add(w)
    return [...found]
      .filter((w) => !RUDE.has(w.key))
      .map((w): [Word, number] => [w, cost(w)])
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3)
      .map(([w]) => (capital ? withCapitals('A', w.text) : w.text))
  }

  /** The words that a finger sliding over the keys can spell, best first. */
  swipe(way: readonly Point[]): string[] {
    const from = way[0]
    const to = way.at(-1)
    if (!from || !to) return []
    const mine = pathOf(way)
    const cost = this.costAfter(this.before)
    const off = (code: number, p: Point): number =>
      Math.hypot(KEY_X[code]! - p[0], KEY_Y[code]! - p[1])
    const out: [Word, number][] = []
    for (let first = 0; first < 26; first++) {
      const start = off(first, from)
      if (start > 1.15) continue
      for (const words of this.byStart.slice(first * 26, first * 26 + 26))
        for (const w of words) {
          if (w.codes.length < 2 || !(this.isUsed(w) || this.isOwn(w.key)) || RUDE.has(w.key))
            continue
          const end = off(w.codes[w.codes.length - 1]!, to)
          if (end > 1.15) continue
          const path = (w.path ??= this.pathOfWord(w))
          if (!path) continue
          const longer = Math.abs(path.length - mine.length)
          if (longer > 1.5 + mine.length * 0.3) continue
          let beside = 0
          for (let k = 0; k < PATH_POINTS; k++) {
            const [a, b] = [path.points[k]!, mine.points[k]!]
            beside += Math.hypot(a[0] - b[0], a[1] - b[1])
          }
          beside /= PATH_POINTS
          if (beside >= 1.1) continue
          out.push([w, beside * 14 + (start * start + end * end) * 2 + longer * 0.6 + cost(w)])
        }
    }
    return out
      .sort((a, b) => a[1] - b[1])
      .slice(0, 4)
      .map(([w]) => ALWAYS[w.key] ?? w.text)
  }

  /** Somebody wrote this. A word that is in no list counts as one after a few times. */
  learn(text: string, times = 1): void {
    const key = text.toLowerCase()
    if (times === 1 && this.isKnown(key)) return
    const count = (this.learned.words[key] ?? 0) + times
    this.learned.words[key] = count
    this.changes += 1
    if (count >= LEARNED) this.wordOf(key)
  }

  /** This word came after that one. */
  learnPair(before: string, text: string): void {
    count((this.learned.pairs[before.toLowerCase()] ??= noCounts()), text.toLowerCase())
    this.changes += 1
  }

  useLearned(learned: Learned): void {
    this.learned = { words: noCounts(learned.words), pairs: noCounts(), aim: learned.aim }
    for (const [before, after] of Object.entries(learned.pairs))
      this.learned.pairs[before] = noCounts(after)
    this.changes += 1
    for (const [key, count] of Object.entries(learned.words)) if (count >= LEARNED) this.wordOf(key)
  }

  private wordOf(text: string): Word {
    const key = text.toLowerCase()
    const known = this.byKey.get(key)
    if (known) return known
    const bare = lettersOf(text)
    const codes = codesOf(bare)
    const word: Word = { text, key, bare, codes, nl: COST.unknown, en: COST.unknown }
    this.byKey.set(key, word)
    if (codes.length) this.starts[codes[0]! * 26 + (codes[1] ?? 0)]!.push(word)
    return word
  }

  private isLearned(key: string): boolean {
    return (this.learned.words[key] ?? 0) >= LEARNED
  }

  /** Of this person, or of the chat that is open. */
  private isOwn(key: string): boolean {
    return (
      this.isLearned(key) ||
      (this.here.words[key] ?? 0) >= SAID ||
      (this.past.words[key] ?? 0) >= LEARNED
    )
  }
  /** What this person wrote after a word. */
  private ownAfter(before: string): Counts {
    if (this.owns.at !== this.changes) this.owns = { at: this.changes, after: new Map() }
    const known = this.owns.after.get(before)
    if (known) return known
    const all: Counts = noCounts()
    for (const { pairs } of [this.learned, this.here, this.past])
      for (const [key, times] of Object.entries(pairs[before] ?? {})) count(all, key, times)
    this.owns.after.set(before, all)
    return all
  }

  /** Is it a word in the languages that are on? */
  private isUsed(word: Word): boolean {
    const cost = this.languages === 'both' ? Math.min(word.nl, word.en) : word[this.languages]
    return cost < COST.unknown
  }

  /** Two Dutch words written as one, such as verjaardagstaart. */
  private isCompound(key: string): boolean {
    if (this.languages === 'en' || this.dutch < 0.3 || key.length < 8) return false
    const common = (part: string): boolean => (this.byKey.get(part)?.nl ?? NEVER) < 12.2
    for (let i = 4; i <= key.length - 4; i++) {
      if (!common(key.slice(0, i))) continue
      if (common(key.slice(i))) return true
      if (key[i] === 's' && key.length - i > 4 && common(key.slice(i + 1))) return true
    }
    return false
  }

  /** What follows a word, with what that costs. Only read when it is needed. */
  private after(language: Language, key: string): Map<Word, number> {
    const list = this.lists.get(language)
    if (!list) return new Map()
    const known = list.read.get(key)
    if (known) return known
    const after = new Map<Word, number>()
    const row = list.rows.get(key)?.split(' ') ?? []
    for (let i = 0; i + 1 < row.length; i += 2) {
      const word = list.words[parseInt(row[i]!, 36)]
      if (word) after.set(word, parseInt(row[i + 1]!, 36) / 5)
    }
    if (list.read.size > 60) list.read.clear()
    list.read.set(key, after)
    return after
  }

  /** What a word costs after this one: in both languages, by how much the text is of each. */
  private costAfter(before: string): (word: Word) => number {
    const nl = this.after('nl', before)
    const en = this.after('en', before)
    const own = this.ownAfter(before)
    const all = total(own)
    const { words: here } = this.here
    const { words: past } = this.past
    const more = moreAfter(before)
    return (word) => {
      let chance =
        this.dutch * Math.exp(-(nl.get(word) ?? Math.min(word.nl + more, 19))) +
        (1 - this.dutch) * Math.exp(-(en.get(word) ?? Math.min(word.en + more, 19)))
      chance += Math.min(0.002, (this.learned.words[word.key] ?? 0) * 0.0001)
      chance += Math.min(0.002, (here[word.key] ?? 0) * 0.0004)
      chance += Math.min(0.002, (past[word.key] ?? 0) * 0.0001)
      chance += (0.35 * (own[word.key] ?? 0)) / (all + 6)
      return -Math.log(chance)
    }
  }

  /**
   * The words that can cost less than `least` says, because they often follow this one or are
   * your own. The others are sorted by what they cost, so a search looks at these first and then
   * stops as soon as the rest cannot be better.
   */
  private special(before: string): Set<Word> {
    const known = this.specials
    if (known?.before === before && known.at === this.changes) return known.words
    const words = new Set([...this.after('nl', before).keys(), ...this.after('en', before).keys()])
    for (const key of [
      ...Object.keys(this.learned.words),
      ...Object.keys(this.here.words),
      ...Object.keys(this.past.words),
      ...Object.keys(this.ownAfter(before)),
    ]) {
      const word = this.byKey.get(key)
      if (word) words.add(word)
    }
    this.specials = { before, at: this.changes, words }
    return words
  }

  private readTaps(typed: string, taps?: readonly (Point | null)[] | null): Taps {
    const codes = codesOf(lettersOf(typed))
    const where = taps?.length === codes.length && taps.every((p) => p !== null) ? taps : null
    const [offX, offY] = this.aim
    return {
      codes,
      x: Float64Array.from(codes, (c, i) => (where?.[i] ? where[i][0] - offX : KEY_X[c]!)),
      y: Float64Array.from(codes, (c, i) => (where?.[i] ? where[i][1] - offY : KEY_Y[c]!)),
    }
  }

  private costAsTyped({ codes, x, y }: Taps): number {
    let sum = 0
    for (let i = 0; i < codes.length; i++) {
      const dx = (KEY_X[codes[i]!]! - x[i]!) / SPREAD_X
      const dy = (KEY_Y[codes[i]!]! - y[i]!) / SPREAD_Y
      sum += Math.min(COST.wrong, (dx * dx + dy * dy) / 2)
    }
    return sum
  }

  /** What these taps cost when `codes` was meant. Stops as soon as it is over `max`. */
  private costOfTaps(taps: Taps, codes: Uint8Array, max: number): number {
    const { codes: typed, x: xs, y: ys } = taps
    const long = codes.length
    let [older, old, now] = this.rows
    old[0] = 0
    for (let j = 1; j <= long; j++)
      old[j] =
        old[j - 1]! + (j > 1 && codes[j - 1] === codes[j - 2] ? COST.missingDouble : COST.missing)
    let lowest = 0
    for (let i = 1; i <= typed.length; i++) {
      const code = typed[i - 1]!
      const x = xs[i - 1]!
      const y = ys[i - 1]!
      const double = i > 1 && typed[i - 2] === code
      let extra = double ? COST.extraDouble : COST.extra
      if (!double && i > 1 && Math.abs(xs[i - 2]! - x) < 1.3 && Math.abs(ys[i - 2]! - y) < 0.7)
        extra -= COST.touchedTwo
      let low = (now[0] = old[0]! + extra)
      for (let j = 1; j <= long; j++) {
        const meant = codes[j - 1]!
        const dx = (KEY_X[meant]! - x) / SPREAD_X
        const dy = (KEY_Y[meant]! - y) / SPREAD_Y
        let cost = old[j - 1]! + Math.min(COST.wrong, (dx * dx + dy * dy) / 2)
        const missing =
          now[j - 1]! + (j > 1 && meant === codes[j - 2] ? COST.missingDouble : COST.missing)
        if (missing < cost) cost = missing
        if (old[j]! + extra < cost) cost = old[j]! + extra
        if (i > 1 && j > 1 && code === codes[j - 2] && typed[i - 2] === meant) {
          const swapped = older[j - 2]! + COST.swapped
          if (swapped < cost) cost = swapped
        }
        now[j] = cost
        if (cost < low) low = cost
      }
      if (low > max && lowest + COST.swapped > max) return NEVER
      lowest = low
      ;[older, old, now] = [old, now, older]
    }
    return old[long]!
  }

  /** The word that these taps can be best, if it costs less than `max`. */
  private find(
    taps: Taps,
    cost: (word: Word) => number,
    typedKey: string,
    max: number,
    top = new Best(1, max),
  ): [Word, number] | undefined {
    const { codes, x, y } = taps
    const typed = codes.length
    if (!typed || typed > MAX_LETTERS) return
    const off = (code: number, i: number): number =>
      i < typed ? Math.hypot(KEY_X[code]! - x[i]!, KEY_Y[code]! - y[i]!) : 9
    /** Can a word start with these two letters? Allows one that is missing, extra or swapped. */
    const canStart = (a: number, b: number): boolean =>
      (off(a, 0) < 1.7 && (off(b, 1) < 1.8 || typed < 2 || off(b, 2) < 0.8 || typed > 3)) ||
      (off(a, 1) < 0.8 && (off(b, 0) < 0.8 || off(b, 2) < 1.2)) ||
      (off(b, 0) < 0.8 && typed > 2)
    const room = typed < 3 ? 7 : typed < 5 ? 10 : 15
    const look = (w: Word, byWord: number): void => {
      const longer = w.codes.length - typed
      if (longer > 2 || longer < -2 || (typed < 3 && longer < 0)) return
      if (w.key === typedKey || (!this.isUsed(w) && !this.isOwn(w.key))) return
      const most = Math.min(room, top.max - byWord)
      // Every letter more or less costs something, wherever it is.
      if (Math.abs(longer) * LEAST_LETTER > most) return
      const byTaps = this.costOfTaps(taps, w.codes, most)
      if (byTaps > room || RUDE.has(w.key)) return
      const marks = w.key.length !== w.bare.length ? 0.3 : w.bare !== w.key ? 0.4 : 0
      top.add(w, byTaps + cost(w) + marks)
    }
    const special = this.special(this.before)
    for (const w of special)
      if (w.codes.length && canStart(w.codes[0]!, w.codes[1] ?? 0)) look(w, 0)
    this.byStart.forEach((words, start) => {
      if (!words.length || !canStart(Math.floor(start / 26), start % 26)) return
      for (const w of words) {
        const byWord = least(w, this.before)
        if (byWord >= top.max) return
        if (!special.has(w)) look(w, byWord)
      }
    })
    return top.list[0]
  }

  /** Two words with the space forgotten, or with a letter hit in place of the space bar. */
  private split(
    typed: string,
    taps: Taps,
    cost: (word: Word) => number,
    max: number,
  ): [string, number] | null {
    const text = stripAccents(typed)
    const long = taps.codes.length
    if (long < 4 || text.length !== long) return null
    let best: [string, number] | null = null
    const part = (a: string): Word | null => {
      const word = this.byKey.get(a)
      const common = word && Math.min(word.nl, word.en) <= 10.5
      return common && (a.length > 1 || /[iau]/.test(a)) ? word : null
    }
    const look = (a: string, b: string, more: number): void => {
      const [first, second] = [part(a), part(b)]
      if (!first || !second) return
      const sum = more + cost(first) + this.costAfter(a)(second)
      if (sum < (best?.[1] ?? max)) best = [`${first.text} ${second.text}`, sum]
    }
    for (let i = 1; i < long; i++) {
      look(text.slice(0, i), text.slice(i), 5.5 + (long > 7 ? 1 : 0))
      if (i < long - 1 && 'cvbnm'.includes(text[i]!))
        look(text.slice(0, i), text.slice(i + 1), 4.5 - Math.max(0, (taps.y[i]! - 2.5) * 5))
    }
    return best
  }

  private pathOfWord(word: Word): Path | null {
    const codes = [...word.codes].filter((c, i, all) => c !== all[i - 1])
    return codes.length > 1 ? pathOf(codes.map((c): Point => [KEY_X[c]!, KEY_Y[c]!])) : null
  }
}
