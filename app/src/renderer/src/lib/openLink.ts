import { isAppleTouch, isInstalled } from '@/web/installed'
import { isPhoneApp } from '@/web/phone'
import { isWebVersion } from './web'

/** Who opens a link from Atrium on the home screen: a small browser over Atrium, or a real one. */
export const LINK_BROWSERS = ['atrium', 'safari', 'chrome', 'firefox', 'edge', 'brave'] as const
export type LinkBrowser = (typeof LINK_BROWSERS)[number]

const ask = (scheme: string) => (url: URL) =>
  `${scheme}://open-url?url=${encodeURIComponent(url.href)}`
const isSafe = (url: URL): boolean => url.protocol === 'https:'

/** The address that each browser on an iPhone or iPad listens to; null for what it does not take. */
const ADDRESS: Record<Exclude<LinkBrowser, 'atrium'>, (url: URL) => string | null> = {
  // Apple does not document this one, and it only works for https.
  safari: (url) => (isSafe(url) ? `x-safari-${url.href}` : null),
  chrome: (url) => url.href.replace(/^http(s?):/, 'googlechrome$1:'),
  firefox: ask('firefox'),
  edge: (url) => `microsoft-edge-${url.href}`,
  brave: ask('brave'),
}

/** The map has an app of its own, which a browser would only stand in front of. */
const OWN_APP = 'maps.apple.com'

/**
 * Whether there is something to choose: everywhere else links already open in the browser, also from
 * the app for iPhone and iPad.
 */
export const canChooseBrowser = (): boolean =>
  isWebVersion && isAppleTouch() && isInstalled() && !isPhoneApp()

let chosen: LinkBrowser = 'atrium'

/** The setting; start.tsx passes it on. */
export function chooseBrowser(browser: LinkBrowser): void {
  chosen = browser
}

/** Whether links leave Atrium for a real browser right now. */
export const linksLeave = (): boolean => chosen !== 'atrium' && canChooseBrowser()

/** The address that opens a link in that browser, or null for one that has to open as it always does. */
export function browserUrl(href: string, browser: LinkBrowser, own: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol)) return null
  // The sign-in of Atrium is not in the other browser.
  if (url.origin === own || url.hostname === OWN_APP) return null
  // The choice may come from a newer Atrium, with a browser that is not known here.
  return browser === 'atrium' ? null : (ADDRESS[browser]?.(url) ?? null)
}

/** What another app takes. In a window of its own it leaves that window behind, empty. */
const FOR_AN_APP = /^(mailto|tel|sms):/i

/** The address to go to from the page itself, or null for a link that opens a window. */
function elsewhere(href: string): string | null {
  if (!canChooseBrowser()) return null
  if (FOR_AN_APP.test(href)) return href
  return browserUrl(href, chosen, location.origin)
}

/** Opens a page outside Atrium, after a click. */
export function openLink(href: string): void {
  const address = elsewhere(href)
  if (address) location.href = address
  else window.open(href, '_blank', 'noopener')
}

/** Sends the links that somebody clicks to the browser they chose, and a mail address to the mail app. */
export function watchLinks(): void {
  if (!canChooseBrowser()) return
  // On the window, so that whatever does something else with the click has done so.
  window.addEventListener('click', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"]')
    const address = link && elsewhere(link.href)
    if (!address) return
    event.preventDefault()
    location.href = address
  })
}
