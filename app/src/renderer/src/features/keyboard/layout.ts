import type { Point } from './words'

export type Layer = 'letters' | 'numbers' | 'symbols'
export type KeyAction = 'char' | 'shift' | 'more' | 'delete' | 'layer' | 'space' | 'return'

export interface Key {
  /** The character, or the name of what it does. */
  id: string
  action: KeyAction
  row: number
  /** From the left and how wide, in hundredths of the keyboard. */
  left: number
  width: number
}

const CHARS: Record<Layer, readonly [string, string, string]> = {
  letters: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'],
  numbers: ['1234567890', '-/:;()€&@"', ".,?!'"],
  symbols: ['[]{}#%^*+=', '_\\|~<>$£¥•', ".,?!'"],
}

/** What you get by holding a key. */
const VARIANTS = new Map([
  ['a', 'àáâäæãåā'],
  ['e', 'éèëêēėę'],
  ['i', 'ïíîìīį'],
  ['o', 'óöôòõøōœ'],
  ['u', 'üúûùū'],
  ['y', 'ÿý'],
  ['c', 'çćč'],
  ['n', 'ñń'],
  ['s', 'ßśš'],
  ['l', 'ł'],
  ['z', 'žźż'],
  ['0', '°'],
  ['-', '–—•'],
  ['/', '\\'],
  ['€', '$£¥¢₩'],
  ['&', '§'],
  ['"', '„“”«»'],
  ['.', '…'],
  ['?', '¿'],
  ['!', '¡'],
  ["'", '‘’`'],
  ['%', '‰'],
  ['=', '≠≈'],
])
/**
 * The key itself first, or null when there is nothing more under it. The letters on top also have
 * the number that stands there on 123, first when it is the only thing.
 */
export function variantsOf(id: string): string[] | null {
  const more = VARIANTS.get(id) ?? ''
  const at = CHARS.letters[0].indexOf(id)
  const number = at < 0 ? '' : CHARS.numbers[0].charAt(at)
  if (number && !more) return [number, id]
  return more || number ? [id, ...more, ...number] : null
}

export const ROWS = 4
const WIDTH = 100
const LETTER = 10
/** Shift and delete, and the room between them and the row. */
const SIDE = 13
const GAP = 2

function make(layer: Layer): Key[] {
  const [first, second, third] = CHARS[layer]
  const chars = (row: number, text: string, width: number): Key[] => {
    const from = (WIDTH - text.length * width) / 2
    return [...text].map((id, i) => ({ id, action: 'char', row, left: from + i * width, width }))
  }
  const letters = layer === 'letters'
  const inner = WIDTH - 2 * (SIDE + GAP)
  return [
    ...chars(0, first, LETTER),
    ...chars(1, second, LETTER),
    letters
      ? { id: 'shift', action: 'shift', row: 2, left: 0, width: SIDE }
      : { id: 'more', action: 'more', row: 2, left: 0, width: SIDE },
    ...chars(2, third, inner / third.length),
    { id: 'delete', action: 'delete', row: 2, left: WIDTH - SIDE, width: SIDE },
    { id: 'layer', action: 'layer', row: 3, left: 0, width: 25 },
    { id: 'space', action: 'space', row: 3, left: 25, width: 50 },
    { id: 'return', action: 'return', row: 3, left: 75, width: 25 },
  ]
}

export const KEYS: Record<Layer, Key[]> = {
  letters: make('letters'),
  numbers: make('numbers'),
  symbols: make('symbols'),
}

export interface Size {
  width: number
  height: number
}

/** The key at a place. Beside a key the nearest one of that row counts, so no tap is lost. */
export function keyAt(layer: Layer, x: number, y: number, size: Size): Key {
  const row = Math.max(0, Math.min(ROWS - 1, Math.floor((y / size.height) * ROWS)))
  const at = (x / size.width) * WIDTH
  const off = (key: Key): number => Math.max(key.left - at, 0, at - key.left - key.width)
  return KEYS[layer].filter((k) => k.row === row).reduce((a, b) => (off(b) < off(a) ? b : a))
}

/** How far a place, in widths and heights of a key, is from the middle of a key. */
export function besideKey(key: Key, [x, y]: Point): Point {
  const middle = (key.left + key.width / 2) / LETTER
  // The space bar is good over all of its width.
  const wide = Math.max(0, key.width / LETTER - 1) / 2
  return [Math.max(0, Math.abs(x - middle) - wide), Math.abs(y - key.row - 0.5)]
}

/** A place in widths and heights of a key, as words.ts counts. */
export const inKeys = (x: number, y: number, size: Size): Point => [
  (x / size.width) * LETTER,
  (y / size.height) * ROWS,
]
