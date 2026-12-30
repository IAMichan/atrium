/**
 * The rest of what you are writing, a few words at once: what you wrote in the same place in other
 * messages. Nothing is made up, and it needs more than one message that goes on that way.
 */

/** So many words at the most: a longer one is seldom right, and does not fit on its button. */
const LONGEST = 5
/** The words before that have to be the same. Without any, more letters have to be there. */
const CONTEXT = 3
const LETTERS_ALONE = 3
const OFTEN = 2
const OFTEN_ALONE = 3
/** It goes on for as long as this part of the messages goes on in the same way. */
const AGREE = 0.55

const PART = /[.!?…\n]+|[\p{L}\p{M}\p{N}'’-]+/gu
const LINK = /\S*(?:[@#/:_]|\d{4})\S*/g
const isWord = (part: string): boolean => /[\p{L}\p{N}]/u.test(part)
const keyOf = (word: string): string => word.toLowerCase().replace(/’/g, "'")

interface Sentence {
  /** As they were written, and to compare them by. */
  words: string[]
  keys: string[]
}
type Place = [sentence: Sentence, at: number]

function sentencesOf(text: string): string[][] {
  const out: string[][] = [[]]
  // Between two parts can be a sign, such as an emoji: what comes after it is something else.
  for (const part of text.replace(LINK, '.').match(PART) ?? [])
    if (isWord(part)) out.at(-1)!.push(part)
    else out.push([])
  return out.filter((words) => words.length > 0)
}

export class Phrases {
  /** Where each word is used, by what it is compared by. */
  private places = new Map<string, Place[]>()
  private starts: Place[] = []

  read(texts: readonly string[]): void {
    this.places = new Map()
    this.starts = []
    for (const text of texts)
      for (const words of sentencesOf(text)) {
        const sentence = { words, keys: words.map(keyOf) }
        this.starts.push([sentence, 0])
        sentence.keys.forEach((key, at) => {
          const known = this.places.get(key)
          if (known) known.push([sentence, at])
          else this.places.set(key, [[sentence, at]])
        })
      }
  }

  /** What comes after `before`, starting with `typed`. Null when it is less than two words. */
  after(before: string, typed = ''): string | null {
    const last = sentencesOf(/[.!?…\n]\s*$/.test(before) ? '' : before).at(-1) ?? []
    const context = last.map(keyOf)
    const start = keyOf(typed)
    const fits = ([s, at]: Place): boolean =>
      s.keys[at] !== undefined && s.keys[at].startsWith(start) && s.keys.length - at > 1
    if (context.length === 0) return this.longest(this.starts.filter(fits), start, OFTEN)
    const used = this.places.get(context.at(-1)!) ?? []
    for (let long = Math.min(CONTEXT, context.length); long > 0; long--) {
      const same = used
        .filter(([s, at]) => {
          if (long > at + 1) return false
          for (let i = 1; i < long; i++)
            if (s.keys[at - i] !== context[context.length - 1 - i]) return false
          return true
        })
        .map(([s, at]): Place => [s, at + 1])
        .filter(fits)
      const found = this.longest(same, start, OFTEN)
      if (found) return found
    }
    if (start.length < LETTERS_ALONE) return null
    const alone = [...this.places]
      .filter(([key]) => key.startsWith(start))
      // The first word of a sentence has a capital that does not belong here.
      .flatMap(([, places]) => places.filter((p) => p[1] > 0 && fits(p)))
    return this.longest(alone, start, OFTEN_ALONE)
  }

  /** The way that most of them go on. */
  private longest(places: Place[], typed: string, often: number): string | null {
    let left = places
    const out: string[] = []
    while (out.length < LONGEST) {
      const by = new Map<string, Place[]>()
      for (const place of left) {
        const key = place[0].keys[place[1] + out.length]
        if (key === undefined) continue
        const same = by.get(key)
        if (same) same.push(place)
        else by.set(key, [place])
      }
      const [best] = [...by.values()].sort((a, b) => b.length - a.length)
      if (!best || best.length < often) break
      // The first word may be one of many, the ones after it have to be clear.
      if (out.length > 0 && best.length < left.length * AGREE) break
      const [sentence, at] = best[0]!
      out.push(sentence.words[at + out.length]!)
      left = best
    }
    return out.length > 1 && out.join(' ').length > typed.length + 3 ? out.join(' ') : null
  }
}
