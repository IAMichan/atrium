// A browser does not tell a page whether something was copied, and an iPhone asks its own "Paste"
// before a page may read what another app copied. What Atrium copied itself it gives at once. So
// this remembers that Atrium copied something, until something else can have taken its place.

let mine = false
const followers = new Set<() => void>()

function set(next: boolean): void {
  if (mine === next) return
  mine = next
  for (const follow of followers) follow()
}

/** Is what Atrium copied still on the clipboard, as far as a browser lets it know? */
export const hasCopied = (): boolean => mine

/** For when it turned out that the clipboard is empty or may not be read. */
export const forgetCopied = (): void => set(false)

export function watchCopied(follow: () => void): () => void {
  followers.add(follow)
  return () => void followers.delete(follow)
}

/** Hears of every copy, wherever in the app it is made. */
export function followCopies(): void {
  if (typeof Clipboard === 'undefined' || typeof navigator.clipboard?.read !== 'function') return
  const { prototype } = Clipboard
  for (const name of ['write', 'writeText'] as const) {
    const copy = prototype[name] as (this: Clipboard, what: unknown) => Promise<void>
    prototype[name] = function (this: Clipboard, what: unknown): Promise<void> {
      const done = copy.call(this, what)
      done.then(
        () => set(!document.hidden),
        () => undefined,
      )
      return done
    }
  }
  // An iPhone does not note that text from a field came from this page, so it would ask for that.
  const copied = (event: Event): void => {
    const field = (event.target as Element | null)?.closest?.('input, textarea')
    if (field) set(false)
    else if (event.defaultPrevented || document.getSelection()?.isCollapsed === false) set(true)
  }
  window.addEventListener('copy', copied)
  window.addEventListener('cut', copied)
  // In another app something else can be copied.
  document.addEventListener('visibilitychange', () => document.hidden && set(false))
}
