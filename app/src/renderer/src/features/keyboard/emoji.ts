import { loadEmoji, type EmojiData } from '@/lib/emoji'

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
