import { useEffect, useState } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { later } from '@/lib/later'
import { isOnKeys, ownKeysHeight } from '@/lib/ownKeys'
import { isTouch } from '@/lib/screen'
import { useStore, type AppState } from '@/store'

/** Nobody may be left without a keyboard, so then the one of the phone comes back. */
function Broken() {
  useEffect(() => {
    const { setPref, showToast } = useStore.getState()
    setPref('ownKeyboard', false)
    showToast('The keyboard of Atrium did not start, so you have the one of your phone again.', {
      tone: 'error',
    })
  }, [])
  return null
}

const OwnKeyboard = later(() => import('./OwnKeyboard').then((m) => m.OwnKeyboard), Broken)

type Field = HTMLTextAreaElement | HTMLInputElement

/**
 * After the tap that brings or closes it. Sooner, the page would move between pressing and letting
 * go, and the tap would land on something else.
 */
const AFTER_TAP_MS = 60
const WARM_MS = 1500
/** So far down is not a tap that slipped. */
const PULL = 40
/** The mode that a field had of itself. */
const OWN_MODE = 'data-own-mode'
/** Fields for a password, a code, a number or an address: the phone has more to offer there. */
const LEAVE = /password|one-time-code|username|email|url|tel|cc-/

function takes(target: EventTarget | null): Field | null {
  if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) return null
  const mode = target.getAttribute(OWN_MODE) ?? target.getAttribute('inputmode') ?? ''
  const fits =
    ['textarea', 'text', 'search'].includes(target.type) &&
    ['', 'text', 'search'].includes(mode) &&
    !target.readOnly &&
    !target.disabled &&
    !LEAVE.test(target.autocomplete) &&
    // Behind an open chat the list is still there, but not to write in.
    target.checkVisibility?.({ visibilityProperty: true }) !== false &&
    !target.closest('[data-phone-keyboard]')
  return fits ? target : null
}

/** Without a mode the phone shows no keyboard of its own, and an iPhone also no bar above it. */
function claim(field: Field): void {
  if (field.hasAttribute(OWN_MODE)) return
  field.setAttribute(OWN_MODE, field.getAttribute('inputmode') ?? '')
  field.setAttribute('inputmode', 'none')
}
function giveBack(field: Element): void {
  const mode = field.getAttribute(OWN_MODE)
  if (mode) field.setAttribute('inputmode', mode)
  else field.removeAttribute('inputmode')
  field.removeAttribute(OWN_MODE)
}

/** What is open. With something else open you are no longer writing where you were. */
const placeOf = (s: AppState): string =>
  [s.view, s.activeKey, s.mail.openId, s.side?.type].map((part) => part ?? '').join(' ')

/** Lets go of the field, also when it is no longer on the page. */
const leave = (field: Field): void => {
  if (document.activeElement === field) field.blur()
}

/** Shows Atrium's own keyboard for the field you write in, when that is what you chose. */
export function KeyboardHost() {
  const wanted = useStore((s) => s.prefs.ownKeyboard)
  const on = wanted && isTouch()
  const [field, setField] = useState<Field | null>(null)

  // Ready before the first tap, but not while the app itself is still starting.
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => {
      void import('./OwnKeyboard')
      void import('./wordStore').then((m) => m.loadWords())
    }, WARM_MS)
    return () => clearTimeout(timer)
  }, [on])

  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const follow = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => setField(takes(document.activeElement)), AFTER_TAP_MS)
    }
    // Before the field gets the focus: that is when the phone decides about its keyboard.
    const onPress = (event: Event): void => {
      const pressed = takes(event.target)
      if (!pressed) return
      claim(pressed)
      if (pressed === document.activeElement) follow()
    }
    const onFocus = (event: FocusEvent): void => {
      const focused = takes(event.target)
      if (focused) claim(focused)
      follow()
    }
    // Somebody with a real keyboard does not need this one.
    const onKey = (event: KeyboardEvent): void => {
      if (!event.isTrusted || event.key === 'Unidentified' || isOnKeys(event.target)) return
      clearTimeout(timer)
      setField(null)
    }
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', follow)
    document.addEventListener('keydown', onKey, true)
    follow()
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', follow)
      document.removeEventListener('keydown', onKey, true)
      document.querySelectorAll(`[${OWN_MODE}]`).forEach(giveBack)
      setField(null)
    }
  }, [on])

  // Safari does not tell that a field lost the focus when it goes with the chat around it, such as
  // after a swipe back. Its size does tell: that is nothing from then on.
  useEffect(() => {
    if (!field) return
    const observer = new ResizeObserver(() => {
      if (takes(field)?.isConnected) return
      leave(field)
      setField((now) => (now === field ? null : now))
    })
    observer.observe(field)
    return () => observer.disconnect()
  }, [field])

  // Something else opened while the field still had the focus.
  useEffect(() => {
    if (!field) return
    let place = placeOf(useStore.getState())
    return useStore.subscribe((s) => {
      const now = placeOf(s)
      if (now === place) return
      place = now
      leave(field)
    })
  }, [field])

  // A finger that pulls the messages down onto the keys takes them away, as on an iPhone. So does
  // one that pulls the keyboard itself down, by its top or bottom row: over the keys it types.
  useEffect(() => {
    if (!field) return
    /** From here down it closes. */
    let end = Infinity
    const start = (event: TouchEvent): void => {
      const at = event.target as Element
      const [finger] = event.touches
      end = Infinity
      if (!finger || event.touches.length > 1 || field.contains(at)) return
      if (!isOnKeys(at)) end = window.innerHeight - ownKeysHeight()
      else if (at.closest('.keys-suggest, .keys-foot')) end = finger.clientY + PULL
    }
    const move = (event: TouchEvent): void => {
      if ((event.touches[0]?.clientY ?? 0) < end) return
      end = Infinity
      leave(field)
    }
    document.addEventListener('touchstart', start, { passive: true })
    document.addEventListener('touchmove', move, { passive: true })
    return () => {
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
    }
  }, [field])

  if (!on || !field?.isConnected) return null
  return (
    <ErrorBoundary fallback={() => <Broken />}>
      <OwnKeyboard field={field} />
    </ErrorBoundary>
  )
}
