import { expect, it } from 'vitest'
import de from '../renderer/src/locales/de.json'
import es from '../renderer/src/locales/es.json'
import fr from '../renderer/src/locales/fr.json'
import nl from '../renderer/src/locales/nl.json'
import { shortcutIn, shortcutOf, SHORTCUTS, shortcuts } from './shortcuts'

it('has the names that Atrium itself uses', () => {
  for (const { en, ...others } of Object.values(SHORTCUTS))
    expect(others).toEqual({ nl: nl[en], de: de[en], fr: fr[en], es: es[en] })
})

it('finds the shortcut that Atrium was opened with, and nothing else', () => {
  for (const id of shortcuts) {
    expect(shortcutIn(['/apps/Atrium', '--no-sandbox', `--start=${id}`])).toBe(id)
    expect(shortcutOf(`#start=${id}`)).toBe(id)
  }
  expect(shortcutIn(['/apps/Atrium', '--hidden'])).toBeNull()
  expect(shortcutIn(['/apps/Atrium', '--start=toString'])).toBeNull()
  expect(shortcutOf('#start=')).toBeNull()
  expect(shortcutOf('#paste')).toBeNull()
})
