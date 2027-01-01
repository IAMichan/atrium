import { haptic } from '@/lib/haptics'
import { besideKey, inKeys, keyAt, KEYS, ROWS, variantsOf, type Key, type Size } from './layout'
import type { KeyboardOptions } from './options'
import type { Point } from './words'
import type { Writer } from './writer'

const HOLD_MS = 420
const SPACE_HOLD_MS = 380
const REPEAT_MS = 85
/** After this many letters, holding delete takes whole words. */
const LETTERS_FIRST = 16
const WORD_EVERY = 3
const DOUBLE_TAP_MS = 320
/** How far the finger goes for one place, and for one line, while the space bar is held. */
const CURSOR_PX = 8
const LINE_PX = 26
/** How far to the left the finger goes from delete for each word. */
const WIPE_PX = 24
export const VARIANT_PX = 34
/** So near the middle of a key it is always that one, in widths and heights of a key. */
const SURE = 0.3
/** How far fingers land beside the key they were meant for. */
const SPREAD = 0.25
/** A space in the middle of a word cannot be put right afterwards, a wrong letter can. */
const ENDS_WORD = 2
/**
 * How seldom somebody wants Delete or Shift where a word can go on, for a tap on their edge. Taking
 * them for a letter costs one tap more, the other way around it spoils the word.
 */
const EDGE = { delete: 4, shift: 3.5, shiftInside: 6 }
/** A finger rolls a little while it goes up. Only further than this it goes to another key. */
const ROLL = 0.35
/** In a quick tap the finger is on its way to the next key already. */
const QUICK_MS = 160
const QUICK_ROLL = 0.8

/** So many letters can be in sight at once: the one before fades while the next is there. */
const PLACES = 3

/** The letter above a finger, or what a held key has under it. */
export interface Bubble {
  finger: number
  /** Which of the places on the screen it has. */
  place: number
  /** As it was pressed: it is still in sight when Shift is off again. */
  capital: boolean
  key: Key
  variants: string[] | null
  picked: number
  /** In pixels from the left of the keys. */
  left: number
  cell: number
}

interface Finger {
  id: number
  key: Key
  first: Key
  x: number
  y: number
  startX: number
  startY: number
  since: number
  way: Point[]
  capital: boolean
  mode: 'tap' | 'swipe' | 'cursor' | 'slide' | 'variants' | 'wipe'
  bubble: Bubble | null
  timer?: ReturnType<typeof setTimeout>
  repeat?: ReturnType<typeof setInterval>
  /** Delete took something away already, so lifting the finger does not. */
  erased?: boolean
  /** What it did counts already; lifting it does nothing more. */
  done: boolean
}

interface Tools {
  writer: Writer
  options: () => KeyboardOptions
  onReturn: () => void
  /** Delete that erases while the finger is down would take the tick away: an iPhone. */
  ticksOnLift: () => boolean
  /** A key goes down: for its sound. */
  onPress: () => void
  /** What is pressed or shown above the keys has changed. */
  changed: () => void
  /** The way of a swipe in pixels, empty when it is over. */
  onSwipe: (way: readonly Point[]) => void
}

/** The fingers on the keys. It gets places in pixels and tells the writer what they mean. */
export class Touches {
  private readonly fingers = new Map<number, Finger>()
  private size: Size = { width: 1, height: 1 }
  private shiftTapped = -Infinity
  private readonly places = Array<Bubble | null>(PLACES).fill(null)
  private lastPlace = 0
  /** The way of the swipe in pixels. */
  private drawn: Point[] = []

  constructor(private readonly tools: Tools) {}

  get pressed(): string[] {
    return this.live.filter((f) => f.mode !== 'swipe').map((f) => f.key.id)
  }
  /** The last letter of every place, and whether a finger is still on it. */
  get bubbles(): { bubble: Bubble | null; on: boolean }[] {
    const live = this.live.map((f) => f.bubble)
    return this.places.map((bubble) => ({ bubble, on: !!bubble && live.includes(bubble) }))
  }
  get movesCursor(): boolean {
    return this.live.some((f) => f.mode === 'cursor')
  }
  private get live(): Finger[] {
    return [...this.fingers.values()].filter((f) => !f.done)
  }

  down(id: number, x: number, y: number, size: Size): void {
    this.size = size
    const { writer, options, onPress, changed } = this.tools
    // With two thumbs the next key also ends the one before.
    for (const f of this.live)
      if (f.mode !== 'cursor' && ['char', 'space'].includes(f.key.action)) this.commit(f)
    const key = this.keyFor(x, y)
    const finger: Finger = {
      id,
      key,
      first: key,
      x,
      y,
      startX: x,
      startY: y,
      since: performance.now(),
      way: [inKeys(x, y, size)],
      capital: writer.shift > 0,
      mode: 'tap',
      bubble: null,
      done: false,
    }
    this.fingers.set(id, finger)
    this.drawn = [[x, y]]
    onPress()
    if (key.action === 'char') {
      if (options().preview) finger.bubble = this.bubbleOf(finger, null)
      const variants = variantsOf(key.id)
      if (variants) finger.timer = setTimeout(() => this.showVariants(finger, variants), HOLD_MS)
    } else if (key.action === 'shift') this.tapShift()
    else if (key.action === 'delete') this.holdDelete(finger)
    else if (key.action === 'space') {
      finger.timer = setTimeout(() => {
        finger.mode = 'cursor'
        finger.startX = finger.x
        finger.startY = finger.y
        haptic()
        changed()
      }, SPACE_HOLD_MS)
    } else if (key.action === 'layer' || key.action === 'more') {
      const toNumbers = key.action === 'layer' && writer.layer === 'letters'
      if (key.action === 'more') writer.setLayer(writer.layer === 'numbers' ? 'symbols' : 'numbers')
      else writer.setLayer(toNumbers ? 'numbers' : 'letters')
      // From 123 straight on to a character, and back to the letters after it.
      if (toNumbers) finger.mode = 'slide'
      else finger.done = true
      finger.key = finger.first = keyAt(writer.layer, x, y, size)
    }
    changed()
  }

  move(id: number, points: readonly Point[]): void {
    const finger = this.fingers.get(id)
    const last = points.at(-1)
    if (!finger || finger.done || !last) return
    const [x, y] = last
    finger.x = x
    finger.y = y
    if (finger.mode === 'variants') return this.pickVariant(finger)
    if (finger.mode === 'cursor') return this.moveCursor(finger)
    if (finger.key.action === 'delete') return this.wipe(finger)
    if (finger.key.action !== 'char' && finger.mode !== 'slide') return
    const { writer, options, onSwipe, changed } = this.tools
    if (finger.mode === 'tap') {
      const far = Math.hypot(x - finger.startX, y - finger.startY)
      const letters = writer.layer === 'letters'
      if (letters)
        for (const p of points) {
          finger.way.push(inKeys(p[0], p[1], this.size))
          this.drawn.push(p)
        }
      if (letters && options().swipe && this.fingers.size === 1 && far > this.size.width / 10) {
        clearTimeout(finger.timer)
        finger.mode = 'swipe'
        finger.bubble = null
        onSwipe(this.drawn)
        return changed()
      }
    } else if (finger.mode === 'swipe') {
      for (const p of points) {
        finger.way.push(inKeys(p[0], p[1], this.size))
        this.drawn.push(p)
      }
      return onSwipe(this.drawn)
    }
    if (finger.mode === 'tap' && finger.key === finger.first && this.rolled(finger)) return
    const key = keyAt(writer.layer, x, y, this.size)
    if (key === finger.key || (key.action !== 'char' && finger.mode !== 'slide')) return
    clearTimeout(finger.timer)
    finger.key = key
    finger.bubble = key.action === 'char' && options().preview ? this.bubbleOf(finger, null) : null
    changed()
  }

  up(id: number): void {
    const finger = this.fingers.get(id)
    if (!finger) return
    const { writer, changed } = this.tools
    if (finger.key.action === 'shift') {
      // Held while other keys were tapped, it only counted for those.
      if (writer.holdsShift && finger.done) writer.shift = 0
      writer.holdsShift = false
    }
    if (!finger.done) {
      this.commit(finger)
      for (const f of this.live) if (f.key.action === 'shift') f.done = true
    }
    this.fingers.delete(id)
    changed()
  }

  /** The system took the finger away, or the keyboard goes. */
  cancel(id?: number): void {
    for (const f of [...this.fingers.values()]) {
      if (id !== undefined && f.id !== id) continue
      if (f.key.action === 'shift') this.tools.writer.holdsShift = false
      this.end(f)
      this.fingers.delete(f.id)
    }
    this.tools.onSwipe([])
    this.tools.changed()
  }

  private rolled({ x, y, startX, startY, since }: Finger): boolean {
    const [across, down] = inKeys(x - startX, y - startY, this.size)
    const quick = performance.now() - since < QUICK_MS
    return Math.hypot(across, down) < (quick ? QUICK_ROLL : ROLL)
  }

  /**
   * The key that a finger means: by how far this person taps beside the others, and between two keys
   * by what the word can go on with. An iPhone does the same, without showing it.
   */
  private keyFor(x: number, y: number): Key {
    const { writer } = this.tools
    const { width, height } = this.size
    const [offX, offY] = writer.aim
    const [atX, atY] = [x - offX * (width / 10), y - offY * (height / ROWS)]
    const nearest = keyAt(writer.layer, atX, atY, this.size)
    const types = ({ action }: Key): boolean => action === 'char' || action === 'space'
    const edge = nearest.action === 'delete' || nearest.action === 'shift'
    if (writer.layer !== 'letters' || !(types(nearest) || edge)) return nearest
    const at = inKeys(atX, atY, this.size)
    const off = (key: Key): number => Math.hypot(...besideKey(key, at))
    if (off(nearest) < SURE) return nearest
    const costs = writer.keyCosts()
    if (!costs) return nearest
    const byText = ({ id, action }: Key): number => {
      if (action === 'delete') return writer.hasErased ? 0 : EDGE.delete
      if (action === 'shift') return writer.insideWord ? EDGE.shiftInside : EDGE.shift
      return costs(id) + (action === 'space' && id !== nearest.id ? ENDS_WORD : 0)
    }
    const cost = (key: Key): number => (off(key) / SPREAD) ** 2 / 2 + byText(key)
    return KEYS.letters
      .filter((key) => types(key) && off(key) < 1)
      .reduce((a, b) => (cost(b) < cost(a) ? b : a), nearest)
  }

  private end(finger: Finger): void {
    clearTimeout(finger.timer)
    clearInterval(finger.repeat)
    finger.done = true
  }

  private commit(finger: Finger): void {
    const { writer, onReturn, onSwipe } = this.tools
    const { key, mode, bubble } = finger
    this.end(finger)
    if (mode === 'swipe') {
      onSwipe([])
      if (writer.swipe(finger.way, finger.capital)) haptic()
      return
    }
    if (mode === 'cursor') return writer.look()
    if (mode === 'slide' && key === finger.first) return
    if (key.action === 'char') {
      const char = mode === 'variants' ? (bubble?.variants?.[bubble.picked] ?? key.id) : key.id
      const letters = writer.layer === 'letters'
      // Where it came down says more than where it went up.
      const [x, y] = key === finger.first ? [finger.startX, finger.startY] : [finger.x, finger.y]
      const where = letters && mode === 'tap' ? inKeys(x, y, this.size) : null
      writer.type(letters && writer.shift ? capitalOf(char) : char, where)
      if (mode === 'slide') writer.setLayer('letters')
    } else if (key.action === 'space') writer.type(' ', null)
    else if (key.action === 'return') onReturn()
    else if (key.action === 'delete' && mode === 'tap' && !finger.erased) writer.erase()
  }

  private tapShift(): void {
    const { writer } = this.tools
    const now = performance.now()
    if (now - this.shiftTapped < DOUBLE_TAP_MS) {
      this.shiftTapped = -Infinity
      return writer.setShift(2)
    }
    this.shiftTapped = now
    writer.holdsShift = writer.shift === 0
    writer.setShift(writer.shift ? 0 : 1)
  }

  private holdDelete(finger: Finger): void {
    const { writer, ticksOnLift } = this.tools
    const first = (): void => {
      if (!finger.erased) writer.erase()
      finger.erased = true
    }
    if (!ticksOnLift()) first()
    let times = 0
    finger.timer = setTimeout(() => {
      first()
      finger.repeat = setInterval(() => {
        times += 1
        if (times < LETTERS_FIRST) writer.erase()
        else if (times % WORD_EVERY === 0) writer.erase(true)
        else return
        haptic()
      }, REPEAT_MS)
    }, HOLD_MS)
  }

  /** Sliding to the left from delete takes a word at a time. */
  private wipe(finger: Finger): void {
    while (finger.startX - finger.x >= WIPE_PX) {
      clearTimeout(finger.timer)
      clearInterval(finger.repeat)
      finger.mode = 'wipe'
      finger.startX -= WIPE_PX
      this.tools.writer.erase(true)
      haptic()
    }
  }

  private showVariants(finger: Finger, variants: string[]): void {
    if (finger.done || finger.mode !== 'tap') return
    finger.mode = 'variants'
    finger.bubble = this.bubbleOf(finger, variants)
    haptic()
    this.pickVariant(finger)
    this.tools.changed()
  }

  private pickVariant(finger: Finger): void {
    const { bubble } = finger
    if (!bubble?.variants) return
    const at = Math.floor((finger.x - bubble.left) / bubble.cell)
    const picked = Math.max(0, Math.min(bubble.variants.length - 1, at))
    if (picked === bubble.picked) return
    finger.bubble = this.places[bubble.place] = { ...bubble, picked }
    haptic()
    this.tools.changed()
  }

  private moveCursor(finger: Finger): void {
    const { writer } = this.tools
    const across = Math.trunc((finger.x - finger.startX) / CURSOR_PX)
    const down = Math.trunc((finger.y - finger.startY) / LINE_PX)
    if (across) {
      writer.moveCursor(across)
      finger.startX += across * CURSOR_PX
    }
    for (let i = 0; i < Math.abs(down); i++) writer.moveLine(down > 0)
    finger.startY += down * LINE_PX
  }

  private bubbleOf(finger: Finger, variants: string[] | null): Bubble {
    const { key } = finger
    const { width } = this.size
    const middle = ((key.left + key.width / 2) / 100) * width
    const wide = (key.width / 100) * width
    // Narrower when that keeps the first one above the key: people know where the others are.
    const room = (width - middle + wide / 2) / (variants?.length ?? 1)
    const cell = variants ? Math.max(Math.min(wide, room), VARIANT_PX) : wide + 14
    const all = cell * (variants?.length ?? 1)
    // The first one stands above the key itself, as long as the rest fits.
    const left = Math.max(0, Math.min(middle - cell / 2, width - all))
    // A finger keeps its place, another one takes the place that was used the longest ago.
    const place = finger.bubble?.place ?? (this.lastPlace = (this.lastPlace + 1) % PLACES)
    const { id, capital } = finger
    return (this.places[place] = {
      finger: id,
      place,
      capital: capital && this.tools.writer.layer === 'letters',
      key,
      variants,
      picked: 0,
      left,
      cell,
    })
  }
}

export const capitalOf = (char: string): string => (char === 'ß' ? char : char.toUpperCase())
