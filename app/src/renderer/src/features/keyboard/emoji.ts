import { loadEmoji, type EmojiData, type EmojiEntry } from '@/lib/emoji'

/** Words of a chat that no emoji is called by. */
const EXTRA: Record<string, string> = {
  hart: '❤️',
  liefde: '❤️',
  love: '❤️',
  haha: '😂',
  koffie: '☕',
  coffee: '☕',
  taart: '🎂',
  bier: '🍺',
  trein: '🚆',
  zon: '☀️',
  feest: '🎉',
  party: '🎉',
  top: '👍',
}
const SHORTEST = 3

export const RECENT = 'recent'
/** The groups of an iPhone, in its order. People are there with the smileys. */
const GROUPS = [
  ['smileys-emotion', 'people-body'],
  ['animals-nature'],
  ['food-drink'],
  ['activities'],
  ['travel-places'],
  ['objects'],
  ['symbols'],
  ['flags'],
]

export interface EmojiKey {
  entry: EmojiEntry
  /** Exactly this one, with the skin tone it was used in. Without it the chosen tone counts. */
  emoji?: string
}

export interface EmojiSection {
  id: string
  name: string
  keys: EmojiKey[]
}

/** What is on the emoji keys from left to right: the ones you used last, then all groups. */
export function emojiSections(data: EmojiData, recent: readonly string[]): EmojiSection[] {
  const known = new Map<string, EmojiEntry>()
  for (const entry of data.all) {
    for (const emoji of [entry.emoji, ...entry.skins]) known.set(emoji, entry)
  }
  const used = recent.map((emoji) => ({
    emoji,
    entry: known.get(emoji) ?? { emoji, label: emoji, tags: [], group: 0, skins: [], codes: [] },
  }))
  const groups = GROUPS.flatMap((ids) => {
    const parts = ids.flatMap((id) => data.groups.find((g) => g.key === id) ?? [])
    const [first] = parts
    if (!first) return []
    const keys = parts.flatMap((g) => g.entries.map((entry) => ({ entry })))
    return [{ id: first.key, name: first.name, keys }]
  })
  return [{ id: RECENT, name: 'Recent', keys: used }, ...groups]
}

let byName: Map<string, string> | null = null
export let emojiData: EmojiData | null = null

/** The emoji with exactly this name, for the row with suggestions. */
export const emojiFor = (word: string): string | undefined =>
  word.length < SHORTEST ? undefined : byName?.get(word)

export async function readEmoji(): Promise<EmojiData> {
  const data = await loadEmoji()
  if (!byName) {
    byName = new Map()
    for (const { label, emoji } of data.all) {
      const name = label.toLowerCase()
      if (!name.includes(' ') && !byName.has(name)) byName.set(name, emoji)
    }
    for (const [name, emoji] of Object.entries(EXTRA)) byName.set(name, emoji)
  }
  emojiData = data
  return data
}
