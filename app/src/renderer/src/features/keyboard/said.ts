/** What you say for a sign or a new line. Models write most signs themselves, a phone seldom does. */
const SIGNS: [said: RegExp, sign: string][] = [
  [/[\s,.]*(?<!\p{L})(?:nieuwe alinea|new paragraph)(?!\p{L})[\s,.]*/giu, '\n\n'],
  [/[\s,.]*(?<!\p{L})(?:nieuwe regel|new line)(?!\p{L})[\s,.]*/giu, '\n'],
  [/[\s,.]*(?<!\p{L})(?:vraagteken|question mark)(?!\p{L})[.,?]*/giu, '?'],
  [/[\s,.]*(?<!\p{L})(?:uitroepteken|exclamation mark)(?!\p{L})[.,!]*/giu, '!'],
  [/[\s,.]*(?<!\p{L})dubbele punt(?!\p{L})[.,:]*/giu, ':'],
  [/[\s,.]*(?<!\p{L})komma(?!\p{L})[.,]*/giu, ','],
]
/** At the end, unless it is about a point: een goed punt, het punt. */
const FULL_STOP =
  /(?<!(?:^|\s)(?:de|het|een|dit|dat|die|geen|goed|sterk|zwak|elk|welk|mijn|jouw|\p{L}+e))\s+punt[.]?$/iu
const TAKE_BACK = /^(?:wis|verwijder|schrap) dat[.!]?$|^(?:scratch|delete|undo) that[.!]?$/iu

/** The text to write, or null when you take back what you said last. */
export function writtenAs(said: string): string | null {
  let text = said.trim()
  if (TAKE_BACK.test(text)) return null
  text = text.replace(FULL_STOP, '.')
  for (const [words, sign] of SIGNS) text = text.replace(words, sign)
  return text.replace(
    /([.!?]\s+|\n)(\p{Ll})/gu,
    (_, end: string, c: string) => end + c.toUpperCase(),
  )
}
