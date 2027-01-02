import { isPhoneApp, tellPhone } from './phone'

const LOOK_MS = 120

/** Whether a colour as getComputedStyle writes it is dark, null when what is under it shows. */
export function isDark(color: string): boolean | null {
  const [r, g, b, alpha = 1] = (color.match(/^rgba?\((.*)\)$/)?.[1] ?? '')
    .split(/[ ,/]+/)
    .map(Number)
  if (r === undefined || g === undefined || b === undefined || alpha < 0.5) return null
  return 0.299 * r + 0.587 * g + 0.114 * b < 128
}

/** What lies under the clock: a photo or a call is dark there, also when the rest of Atrium is light. */
function darkAtTop(): boolean {
  let at = document.elementFromPoint(window.innerWidth / 2, 4)
  for (; at; at = at.parentElement) {
    const dark = isDark(getComputedStyle(at).backgroundColor)
    if (dark !== null) return dark
  }
  return document.documentElement.dataset.theme === 'dark'
}

/** Lets the app for iPhone and iPad write the clock in white over something dark. */
export function followBar(): () => void {
  if (!isPhoneApp()) return () => undefined
  let told: boolean | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (): void => {
    timer = undefined
    const dark = darkAtTop()
    if (dark !== told) tellPhone('bar', { dark: (told = dark) })
  }
  const soon = (): void => void (timer ??= setTimeout(look, LOOK_MS))
  const watch = new MutationObserver(soon)
  watch.observe(document.body, { childList: true, subtree: true })
  watch.observe(document.documentElement, { attributes: true })
  soon()
  return () => {
    clearTimeout(timer)
    watch.disconnect()
  }
}
