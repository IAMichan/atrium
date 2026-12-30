import { create } from 'zustand'
import type { Languages, Learned } from './words'

/** How the own keyboard works on this phone. Whether it is used at all is `prefs.ownKeyboard`. */
export interface KeyboardOptions {
  languages: Languages
  correct: boolean
  suggest: boolean
  capitals: boolean
  /** Two spaces make a full stop. */
  fullStop: boolean
  swipe: boolean
  /** Shows the letter above your finger. */
  preview: boolean
  sound: boolean
  hand: 'left' | 'right' | null
  /** Dictate with the speech of the phone when Atrium has none. */
  phoneSpeech: boolean
  /** What you type, and what it becomes. */
  replacements: [from: string, to: string][]
}

const OPTIONS = 'atrium.keyboard'
const LEARNED = 'atrium.keyboard.words'
const MOST_WORDS = 1500
const MOST_PAIRS = 1500

const isApple = (): boolean =>
  typeof navigator !== 'undefined' && /iPhone|iPad|Macintosh/.test(navigator.userAgent)

const standard: KeyboardOptions = {
  languages: 'both',
  correct: true,
  suggest: true,
  capitals: true,
  fullStop: true,
  swipe: true,
  preview: true,
  sound: false,
  hand: null,
  // An iPhone asks for it itself.
  phoneSpeech: isApple(),
  replacements: [],
}

function read<T extends object>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T> | null) }
  } catch {
    return fallback
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Then only until the app closes.
  }
}

export const useKeyboardOptions = create<KeyboardOptions>()(() => read(OPTIONS, standard))

export function setKeyboardOptions(change: Partial<KeyboardOptions>): void {
  useKeyboardOptions.setState(change)
  write(OPTIONS, useKeyboardOptions.getState())
}

export const readLearned = (): Learned => read(LEARNED, { words: {}, pairs: {} })

/** Keeps what came back at least once, so no sentence can be read from it, and not without end. */
export function saveLearned({ words, pairs, aim }: Learned): void {
  const often = Object.entries(pairs).flatMap(([before, after]) =>
    Object.entries(after)
      .filter(([, count]) => count > 1)
      .map(([word, count]) => ({ before, word, count })),
  )
  const kept: Learned['pairs'] = {}
  for (const { before, word, count } of often
    .sort((a, b) => b.count - a.count)
    .slice(0, MOST_PAIRS))
    (kept[before] ??= {})[word] = count
  const most = Object.entries(words)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MOST_WORDS)
  write(LEARNED, { words: Object.fromEntries(most), pairs: kept, aim })
}

/** Goes up when everything that was learned has to go; an open keyboard then forgets it as well. */
export const useForgotten = create<{ times: number }>()(() => ({ times: 0 }))
export function forgetLearned(): void {
  try {
    localStorage.removeItem(LEARNED)
  } catch {
    // Nothing was kept then.
  }
  useForgotten.setState((s) => ({ times: s.times + 1 }))
}
