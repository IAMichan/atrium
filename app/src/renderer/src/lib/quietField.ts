/**
 * React also writes what you type into the default text of a field, which is a node inside it. With
 * every letter a node then goes and comes, and the browser looks again at every `:has()` above the
 * field: that took two thirds of the time of a letter. Nobody reads that default text, so the field
 * says that it is up to date already.
 */
export function quietDefaultText(field: HTMLTextAreaElement | null): void {
  if (!field || Object.hasOwn(field, 'defaultValue')) return
  Object.defineProperty(field, 'defaultValue', {
    configurable: true,
    get: () => field.value,
    set: () => undefined,
  })
}
