import { followOwnKeys, makeRoom, ownKeysHeight, takeRoomBack } from '@/lib/ownKeys'
import { isInstalled } from './installed'

/** Smaller differences are bars of the browser, not a keyboard. */
const KEYBOARD = 80
const LOOK_AGAIN_MS = 400

/**
 * What iOS sometimes leaves out of the height of its keyboard: the row with suggestions, about 48 on
 * iOS 26, the bar with the arrows and the check mark, about 67 with the room around it, or both.
 */
const LEFT_OUT = [
  { min: 40, max: 76 },
  { min: 98, max: 132 },
]
const KEYBOARDS_KEY = 'atrium.keyboards'
const FORGET_MS = 7 * 24 * 60 * 60 * 1000

/** The highest keyboard that iOS told, by the width of the page and the kind of field, and when it last did. */
type Keyboards = Record<string, { height: number; at: number }>

function readKeyboards(): Keyboards {
  try {
    return (JSON.parse(localStorage.getItem(KEYBOARDS_KEY) ?? '{}') as Keyboards | null) ?? {}
  } catch {
    return {}
  }
}

function saveKeyboards(keyboards: Keyboards): void {
  try {
    localStorage.setItem(KEYBOARDS_KEY, JSON.stringify(keyboards))
  } catch {
    // Then only until the app closes.
  }
}

/** Opened from the home screen of an iPhone. Nobody can resize that window, unlike on an iPad. */
const onIPhone = (): boolean => /iPhone|iPod/.test(navigator.userAgent) && isInstalled()

/** Is a field in use that an on-screen keyboard belongs to? */
const isWriting = (): boolean =>
  !!document.activeElement?.matches(
    'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="file"], [type="color"])',
  )

/** Fields with another keyboard, such as one for digits or without suggestions, count by themselves. */
const keyboardKey = (): string =>
  [
    window.innerWidth,
    ...['type', 'inputmode', 'autocomplete', 'autocorrect'].map((name) =>
      document.activeElement?.getAttribute(name),
    ),
  ]
    .filter(Boolean)
    .join(' ')

/** Scrolls to the field, or in a long text to the place where you write. */
function showField(): void {
  const field = document.activeElement as HTMLElement | null
  const caret = field?.isContentEditable ? window.getSelection()?.anchorNode : null
  const at = caret && caret.nodeType !== Node.ELEMENT_NODE ? caret.parentElement : caret
  ;((at as Element | null) ?? field)?.scrollIntoView({ block: 'nearest' })
}

/**
 * Keeps the message field above the on-screen keyboard. Safari lays the keyboard over the page
 * instead of making the page smaller; there the app takes the height that is still visible, and
 * leaves no room for the home bar, which is under the keyboard then. --keyboard-height stays after
 * the keyboard has gone, for the panel that takes its place (thread-parts/AddPanel.tsx).
 * --under-keyboard is the part of the page that the keyboard lies over. The keyboard of iOS 26 has
 * round corners and lets the page through, so the background of a chat goes on there.
 *
 * Opened from the home screen an iPhone can make the page smaller too, with the room for the home
 * bar still in it, and leave it that small after the keyboard has gone, 100dvh as well. So the app
 * remembers how tall the page was without a keyboard.
 *
 * There iOS 26 also sometimes leaves its bar with the arrows and the check mark, or the row with
 * suggestions, out of what it tells, and the keyboard then lies over the message field. So the app
 * remembers how high the keyboard is with them, and takes that when exactly those are missing. It
 * cannot see whether you turned the suggestions off: then there is some room above the keyboard
 * until it forgets, which is better than a field that you cannot see.
 *
 * And when you go to another app while you write and come back at once, iOS can put back only that
 * bar, without the keyboard, over the message field. So the field lets go when you leave.
 */
export function followKeyboard(): () => void {
  const view = window.visualViewport
  if (!view) return () => undefined
  const iPhone = onIPhone()
  let shown = 0 // the height that the field was last scrolled into
  const tallest = new Map<number, number>() // by width: upright and on its side
  let again: ReturnType<typeof setTimeout> | undefined
  const keyboards = iPhone ? readKeyboards() : {}

  if (iPhone) {
    // Lay the keyboard over the page in every version of iOS, so that the page keeps its height.
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    if (meta) meta.content = meta.content.replace(/,\s*interactive-widget=[\w-]+/, '')
  }

  const fullHeight = (): number => {
    const { innerWidth: width, innerHeight: height, screen } = window
    if (!iPhone) {
      if (!tallest.has(width)) tallest.clear() // another window size starts anew
      tallest.set(width, Math.max(height, tallest.get(width) ?? 0))
      return isWriting() ? tallest.get(width)! : height
    }
    const short = Math.min(screen.width, screen.height)
    const long = Math.max(screen.width, screen.height)
    const known = tallest.get(width) ?? 0
    // While the phone turns, the new width can come with the old height.
    if (height <= known || height > (width > short ? short : long)) return known || height
    tallest.set(width, height)
    return height
  }
  /** Only for a height that stayed: while the keyboard moves, iOS tells others too. */
  const learn = (height: number): void => {
    const key = keyboardKey()
    const known = keyboards[key]
    const now = Date.now()
    // Not seen for a week: another keyboard, or one without the bar or the suggestions.
    if (known && height < known.height && now - known.at < FORGET_MS) return
    if (known && height === known.height && now - known.at < FORGET_MS / 7) return
    keyboards[key] = { height, at: now }
    saveKeyboards(keyboards)
  }
  const withLeftOut = (height: number): number => {
    const known = keyboards[keyboardKey()]?.height ?? 0
    const missing = known - height
    return LEFT_OUT.some(({ min, max }) => missing >= min && missing <= max) ? known : height
  }
  const reset = (): void => {
    takeRoomBack()
    shown = 0
  }
  const cover = (full: number, covered: number): void => {
    const visible = Math.round(full - covered)
    // Nothing where the browser made the page smaller: going on there would let the page scroll.
    const page = iPhone ? full : window.innerHeight
    makeRoom(visible, covered, Math.max(0, Math.round(page - visible)))
    // The field can be further down in a dialog or a mail than what is left of it.
    if (shown !== visible && isWriting()) showField()
    shown = visible
  }
  const fit = (): void => {
    clearTimeout(again)
    // Zoomed in with two fingers the visible part is smaller too, but nothing covers the page.
    if (view.scale >= 1.05) return reset()
    const full = fullHeight()
    const own = ownKeysHeight()
    if (own) return cover(full, own)
    if (full - view.height <= KEYBOARD) return reset()
    const told = Math.round(full - view.height)
    if (iPhone) {
      const { innerWidth: width } = window
      const field = document.activeElement
      // iOS does not always tell that it closed.
      again = setTimeout(() => {
        const stayed =
          width === window.innerWidth &&
          field === document.activeElement &&
          told === Math.round(fullHeight() - view.height)
        if (stayed && view.scale < 1.05 && isWriting()) learn(told)
        fit()
      }, LOOK_AGAIN_MS)
    }
    if (iPhone && !isWriting()) {
      reset()
      document.documentElement.style.setProperty('--app-height', `${full}px`)
    } else {
      cover(full, iPhone ? withLeftOut(told) : told)
    }
    window.scrollTo(0, 0)
  }
  const leave = (): void => {
    // The own keyboard comes without that bar, so it can stay.
    if (iPhone && document.visibilityState === 'hidden' && isWriting() && !ownKeysHeight())
      (document.activeElement as HTMLElement).blur()
    fit()
  }
  view.addEventListener('resize', fit)
  view.addEventListener('scroll', fit)
  window.addEventListener('resize', fit)
  window.addEventListener('pageshow', fit)
  document.addEventListener('visibilitychange', leave)
  const leaveKeys = followOwnKeys(fit)
  fit()
  return () => {
    clearTimeout(again)
    leaveKeys()
    view.removeEventListener('resize', fit)
    view.removeEventListener('scroll', fit)
    window.removeEventListener('resize', fit)
    window.removeEventListener('pageshow', fit)
    document.removeEventListener('visibilitychange', leave)
    reset()
  }
}
