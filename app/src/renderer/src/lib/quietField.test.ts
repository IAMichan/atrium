import { expect, it } from 'vitest'
import { quietDefaultText } from './quietField'

/** A field that counts how often its default text is written, as the browser does with a node. */
class Field {
  value = ''
  written = 0
  get defaultValue(): string {
    return ''
  }
  set defaultValue(_: string) {
    this.written += 1
  }
}

it('leaves the default text of a field alone, and says that it is what you typed', () => {
  const field = new Field()
  const asField = field as unknown as HTMLTextAreaElement
  quietDefaultText(asField)
  quietDefaultText(asField) // the same field once more
  quietDefaultText(null)
  for (const text of ['h', 'ho', 'hoi']) {
    // What React does with a field that it controls.
    field.value = text
    if (field.defaultValue !== text) field.defaultValue = text
  }
  field.defaultValue = 'something else'
  expect([field.defaultValue, field.written]).toEqual(['hoi', 0])
})
