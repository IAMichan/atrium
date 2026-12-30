/** The mode that a field had of itself. */
export const OWN_MODE = 'data-own-mode'
const PHONE = 'data-phone-keyboard'

/** Without a mode the phone shows no keyboard of its own, and an iPhone also no bar above it. */
export function claim(field: Element): void {
  if (field.hasAttribute(OWN_MODE)) return
  field.setAttribute(OWN_MODE, field.getAttribute('inputmode') ?? '')
  field.setAttribute('inputmode', 'none')
}

export function giveBack(field: Element): void {
  const mode = field.getAttribute(OWN_MODE)
  if (mode) field.setAttribute('inputmode', mode)
  else field.removeAttribute('inputmode')
  field.removeAttribute(OWN_MODE)
}

export const wantsPhone = (field: Element): boolean => field.closest(`[${PHONE}]`) !== null

/**
 * Safari takes focus that comes back at once for no change, and then shows no keyboard at all. And
 * Atrium's own has to be away first, or Safari scrolls to where the field was above that one.
 */
const LET_GO_MS = 250

/** The keyboard of the phone, until you leave this field. Call it in a tap, or it does not come. */
export function typeWithPhone(field: HTMLElement): void {
  field.blur()
  giveBack(field)
  field.setAttribute(PHONE, '')
  setTimeout(() => {
    // With scrolling, because Safari itself brings the field above its keyboard.
    field.focus()
    field.addEventListener('blur', () => field.removeAttribute(PHONE), { once: true })
  }, LET_GO_MS)
}
