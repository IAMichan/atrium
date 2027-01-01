// A browser does not tell a page whether something was copied, and reading it can make the phone ask
// the person. So there can be something, such as a screenshot from another app, until a paste finds
// nothing. Then there is nothing until Atrium copies something, or the person was somewhere else.

let maybe = typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function'
const followers = new Set<() => void>()

function set(next: boolean): void {
  if (maybe === next) return
  maybe = next
  for (const follow of followers) follow()
}

/** Can there be something on the clipboard, as far as a browser lets a page know? */
export const hasCopied = (): boolean => maybe

/** For when it turned out that there is nothing to paste. */
export const forgetCopied = (): void => set(false)

export function watchCopied(follow: () => void): () => void {
  followers.add(follow)
  return () => void followers.delete(follow)
}

/** Hears of every copy, wherever in the app it is made, and of leaving the app. */
export function followCopies(): void {
  if (typeof Clipboard === 'undefined' || typeof navigator.clipboard?.read !== 'function') return
  const { prototype } = Clipboard
  for (const name of ['write', 'writeText'] as const) {
    const copy = prototype[name] as (this: Clipboard, what: unknown) => Promise<void>
    prototype[name] = function (this: Clipboard, what: unknown): Promise<void> {
      const done = copy.call(this, what)
      done.then(
        () => set(true),
        () => undefined,
      )
      return done
    }
  }
  const copied = (): void => set(true)
  window.addEventListener('copy', copied)
  window.addEventListener('cut', copied)
  // In another app something can be copied. A screenshot opens over the page, which may stay visible.
  document.addEventListener('visibilitychange', copied)
  window.addEventListener('blur', copied)
}
