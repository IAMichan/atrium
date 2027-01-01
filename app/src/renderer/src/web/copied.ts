// A browser does not tell a page whether something was copied, and reading it can make the phone ask
// the person. So it can be that they copied something, such as a screenshot, before Atrium opened and
// each time they come back from another app. Once that is pasted, or there was nothing, it is over.
// What Atrium copied itself is sure, and can be pasted in more than one chat.

type Copied = 'no' | 'maybe' | 'sure'
let copied: Copied =
  typeof navigator !== 'undefined' && typeof navigator.clipboard?.read === 'function'
    ? 'maybe'
    : 'no'
const followers = new Set<() => void>()

function set(next: Copied): void {
  if (copied === next) return
  copied = next
  for (const follow of followers) follow()
}

/** Can there be something on the clipboard, as far as a browser lets a page know? */
export const hasCopied = (): boolean => copied !== 'no'

/** For when it turned out that there is nothing to paste. */
export const forgetCopied = (): void => set('no')

export function watchCopied(follow: () => void): () => void {
  followers.add(follow)
  return () => void followers.delete(follow)
}

/** Hears of every copy, wherever in the app it is made, of every paste, and of leaving the app. */
export function followCopies(): void {
  if (typeof Clipboard === 'undefined' || typeof navigator.clipboard?.read !== 'function') return
  const { prototype } = Clipboard
  for (const name of ['write', 'writeText'] as const) {
    const copy = prototype[name] as (this: Clipboard, what: unknown) => Promise<void>
    prototype[name] = function (this: Clipboard, what: unknown): Promise<void> {
      const done = copy.call(this, what)
      done.then(
        () => set('sure'),
        () => undefined,
      )
      return done
    }
  }
  const sure = (): void => set('sure')
  window.addEventListener('copy', sure)
  window.addEventListener('cut', sure)
  // Also the one that the button makes (features/keyboard/paste.ts). First, as a field can keep it.
  window.addEventListener('paste', () => copied === 'maybe' && set('no'), true)
  // In another app something can be copied. A screenshot opens over the page, which may stay visible.
  const away = (): void => set('maybe')
  document.addEventListener('visibilitychange', away)
  window.addEventListener('blur', away)
}
