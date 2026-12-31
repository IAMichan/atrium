import { describe, expect, it } from 'vitest'
import { COMMAND_BAR_SETTINGS, SETTING_ENTRIES } from './entries'
import { searchSettings } from './search'
import { SECTION_TITLES, SETTINGS_MENU } from './sections'

const first = (q: string): string | undefined =>
  searchSettings(COMMAND_BAR_SETTINGS, q, SECTION_TITLES)[0]?.id

describe('SETTING_ENTRIES', () => {
  it('has every setting once', () => {
    const ids = SETTING_ENTRIES.map((e) => e.id)
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
  })
  it('has every page in the menu once, with something to find on it', () => {
    const menu = SETTINGS_MENU.flatMap((group) => group.sections)
    expect([...menu].sort()).toEqual(Object.keys(SECTION_TITLES).sort())
    for (const id of menu)
      expect(
        SETTING_ENTRIES.some((e) => e.section === id),
        id,
      ).toBe(true)
  })
  it('finds the key for GIFs by what people call it', () => {
    for (const q of ['gif', 'gif api key', 'giphy', 'gif key', 'gif api key toevoegen'])
      expect(first(q), q).toBe('giphy-key')
  })
  it('finds the switch for agent messages', () =>
    expect(first('agent messages')).toBe('agent-messages'))
  it('finds the key for AI', () => expect(first('ai api key')).toBe('ai-key'))
})
