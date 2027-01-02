import { keepLook } from './look'
import { isPhoneApp } from './phone'
import { followManifest, followPicture } from './startScreen'

/**
 * True when Atrium was opened from its icon on the home screen, without the bars of a browser. The app
 * for iPhone and iPad is that too.
 */
export const isInstalled = (): boolean =>
  isPhoneApp() ||
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true

/** An iPhone or iPad. */
export const isAppleTouch = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  // An iPad says that it is a Mac.
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)

/**
 * A browser may throw away what a page keeps when the device gets full, and that signs you out. Who
 * installed Atrium wants it to stay. Not in a tab: Firefox would ask about it there.
 */
export async function protectStorage(): Promise<void> {
  const { storage } = navigator as { storage?: StorageManager }
  if (!isInstalled() || !storage?.persist) return
  try {
    if (!(await storage.persisted())) await storage.persist()
  } catch {
    // The browser decides.
  }
}

/**
 * Gives the bar of the phone above Atrium and its start screen the colour of the page, and keeps the
 * look for the next visit.
 */
export function followTheme(): () => void {
  const root = document.documentElement
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.append(meta)
  }
  const bar = meta
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const bg = getComputedStyle(root).getPropertyValue('--bg').trim()
      if (bg) {
        bar.content = bg
        keepLook(bg)
        const scheme = root.dataset.theme === 'dark' ? 'dark' : 'light'
        followManifest(bg, scheme, root.lang)
        if (isAppleTouch() && !isPhoneApp()) followPicture(scheme)
      }
    }, 300)
  }
  const watch = new MutationObserver(schedule)
  watch.observe(root, { attributes: true })
  schedule()
  return () => {
    clearTimeout(timer)
    watch.disconnect()
  }
}
