/** Helps people see where a link really goes. Pure, no DOM. */

/** Letters of every alphabet, and the signs that look like a slash. */
const LOOKS_LIKE_ADDRESS =
  /^(?:[a-z][a-z0-9+.-]*:\/\/)?((?:[\p{L}\p{M}\p{N}-]+\.)+[\p{L}\p{M}\p{N}-]{2,})(?::\d+)?(?:[/?#\u2044\u2215\u29f8]\S*)?$/iu

/**
 * The text as a person sees it: without what takes no room, and with wide letters and dots as the
 * plain ones. Otherwise one invisible sign in "bank.com" would hide that it goes elsewhere.
 */
const seen = (text: string): string =>
  text
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .normalize('NFKC')
    .replace(/[\u3002\uff61]/g, '.')
    .trim()

/** A name as links have it: "m\u00fcnchen.de" is "xn--mnchen-3ya.de". */
function asInLink(host: string): string {
  try {
    return new URL(`https://${host}`).hostname
  } catch {
    return host
  }
}

function bare(host: string): string {
  return host
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '')
}

/** The host a link really points to, or null for a link without one (mailto:). */
export function realHost(href: string): string | null {
  try {
    const url = new URL(href)
    return url.hostname || null
  } catch {
    return null
  }
}

/**
 * When the visible text looks like a web address or host that differs from where the link goes,
 * the real host to show beside it. Otherwise null.
 */
export function misleadingHost(visibleText: string, href: string): string | null {
  const real = realHost(href)
  if (!real) return null
  const match = LOOKS_LIKE_ADDRESS.exec(seen(visibleText))
  const shown = match?.[1]
  if (!shown) return null
  return bare(asInLink(shown)) === bare(real) ? null : real
}
