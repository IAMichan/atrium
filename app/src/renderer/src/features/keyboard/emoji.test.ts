import { describe, expect, it } from 'vitest'
import { loadEmoji } from '@/lib/emoji'
import { emojiSections } from './emoji'

describe('the emoji keys', () => {
  it('start with the ones you used last, in that order', async () => {
    const [recent] = emojiSections(await loadEmoji(), ['🐍', '🤤', '🦅'])
    expect(recent?.id).toBe('recent')
    expect(recent?.keys.map((k) => k.emoji)).toEqual(['🐍', '🤤', '🦅'])
  })

  it('keep the skin tone you used, and still have the others to choose from', async () => {
    const [recent] = emojiSections(await loadEmoji(), ['🙏🏻'])
    expect(recent?.keys[0]?.emoji).toBe('🙏🏻')
    expect(recent?.keys[0]?.entry.emoji).toBe('🙏')
    expect(recent?.keys[0]?.entry.skins).toHaveLength(5)
  })

  it('have the groups of an iPhone, without losing an emoji', async () => {
    const data = await loadEmoji()
    const [, ...groups] = emojiSections(data, [])
    expect(groups.map((g) => g.id)).toEqual([
      'smileys-emotion',
      'animals-nature',
      'food-drink',
      'activities',
      'travel-places',
      'objects',
      'symbols',
      'flags',
    ])
    expect(groups.flatMap((g) => g.keys)).toHaveLength(data.all.length)
  })
})
