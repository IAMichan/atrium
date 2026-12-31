import { isAppleTouch, isInstalled } from '@/web/installed'
import { isPhoneApp } from '@/web/phone'
import { isWebVersion } from './web'

/**
 * On the home screen of an iPhone or iPad a link opens in a small browser over Atrium. This address
 * hands it to Safari itself. Apple does not document it, so it is only used when somebody chose it.
 */
const SAFARI = 'x-safari-'

/** The map has an app of its own, which Safari would only stand in front of. */
const OWN_APP = 'maps.apple.com'

/**
 * Whether there is something to choose: everywhere else links already open in the browser, also from
 * the app for iPhone and iPad.
 */
export const canOpenInSafari = (): boolean =>
  isWebVersion && isAppleTouch() && isInstalled() && !isPhoneApp()

let chosen = false

/** The setting; start.tsx passes it on. */
export function openInSafari(on: boolean): void {
  chosen = on
}

/** Whether links go to Safari right now. */
export const linksToSafari = (): boolean => chosen && canOpenInSafari()

/** The address that opens a link in Safari, or null for one that has to open as it always does. */
export function safariUrl(href: string, own: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  // Safari only listens to this for https. The sign-in of Atrium is not in Safari.
  if (url.protocol !== 'https:' || url.origin === own || url.hostname === OWN_APP) return null
  return SAFARI + url.href
}

/** Opens a page outside Atrium, after a click. */
export function openLink(href: string): void {
  const safari = linksToSafari() ? safariUrl(href, location.origin) : null
  if (safari) location.href = safari
  else window.open(href, '_blank', 'noopener')
}

/** Sends the links that somebody clicks to Safari, when they chose that. */
export function watchLinks(): void {
  if (!canOpenInSafari()) return
  // On the window, so that whatever does something else with the click has done so.
  window.addEventListener('click', (event) => {
    if (!linksToSafari() || event.defaultPrevented || !(event.target instanceof Element)) return
    const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"]')
    const safari = link && safariUrl(link.href, location.origin)
    if (!safari) return
    event.preventDefault()
    location.href = safari
  })
}
