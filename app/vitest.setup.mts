// Tests run as in CI, on every computer: Node tells the platform of the machine, and from version 25 it
// has a localStorage that does not work without a file. A test that needs another one sets it itself.
if (typeof navigator !== 'undefined')
  Object.defineProperty(navigator, 'platform', { value: 'Linux', configurable: true })
Object.defineProperty(globalThis, 'localStorage', {
  value: undefined,
  configurable: true,
  writable: true,
})
