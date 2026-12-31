import { Spinner } from '@/components/Spinner'
import { Check, CircleAlert, Info, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { glide, setGlide } from '@/lib/glide'
import { createThrowAway, type TouchSwipe } from '@/lib/touchSwipe'
import { useStore } from '@/store'

export interface ToastAction {
  label: string
  run: () => void
}

const ICONS = { info: Info, done: Check, undo: Undo2, error: CircleAlert }

/** One short sentence about what just happened, with at most one thing to do. */
interface Line {
  look: 'line'
  text: string
  tone?: keyof typeof ICONS
  action?: ToastAction
}

/** Something that came in. The whole card opens it. */
interface Arrival {
  look: 'arrival'
  picture: ReactNode
  title: string
  text: string
  onOpen: () => void
  /** One more thing to do than opening it, such as joining a call. */
  extra?: ReactNode
}

/** Something to decide on. It waits for an answer, so give it no `ms`. */
interface Card {
  look: 'card'
  picture: ReactNode
  title: string
  text: string | null
  /** A page with more about it. */
  link?: { label: string; href: string }
  action: ToastAction
  busy?: boolean
}

type Props = (Line | Arrival | Card) & {
  /** Goes away by itself after this long. A new `key` starts the time again. */
  ms?: number
  onClose: () => void
}

/**
 * Where toasts of one look show. Always on the page, also without toasts: a screen reader only
 * says what comes into a live region that was there already.
 */
export function Toasts({ look, children }: { look: Props['look']; children: ReactNode }) {
  return (
    <div className={`toasts toasts-${look}`} role="status" aria-live="polite">
      {children}
    </div>
  )
}

/** A finger swipes it away: to the edge of the window that it is at, or to a side (a setting). */
function useThrowAway(
  exit: 'up' | 'down',
  onClose: (() => void) | null,
): { ref: RefObject<HTMLDivElement | null>; swipe: TouchSwipe } {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(onClose)
  useEffect(() => {
    latest.current = onClose
  })
  const [swipe] = useState(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let leaving = false
    let at = { x: 0, y: 0 }
    const place = (el: HTMLElement, x: number, y: number): void => {
      at = { x, y }
      el.style.translate = `${x}px ${y}px`
    }
    const finger = createThrowAway({
      exit,
      allows: () => useStore.getState().prefs.swipeNotices,
      move(x, y, held, speed) {
        const el = ref.current
        if (!el) return
        if (!held) setGlide(el, glide(-(at.x || at.y), speed))
        el.classList.toggle('toast-held', held)
        place(el, x, y)
      },
      done(way, speed) {
        const el = ref.current
        if (!el) return
        const box = el.getBoundingClientRect()
        const { x, y } = at
        // Just out of the window, with room for its shadow.
        const to = {
          left: -box.right - 24,
          right: window.innerWidth - box.left + 24,
          up: -box.bottom - 24,
          down: window.innerHeight - box.top + 24,
        }[way]
        const go = glide(to, speed)
        setGlide(el, go)
        el.classList.remove('toast-held')
        const sideways = way === 'left' || way === 'right'
        place(el, sideways ? x + to : 0, sideways ? 0 : y + to)
        leaving = true
        timer = setTimeout(() => latest.current?.(), go.ms)
      },
    })
    return {
      ...finger,
      down(event: Parameters<TouchSwipe['down']>[0]) {
        if (!leaving && latest.current) finger.down(event)
      },
      // A newer toast can take the place of this one, which must not take that one along.
      end: () => clearTimeout(timer),
    }
  })
  useEffect(() => () => swipe.end(), [swipe])
  return { ref, swipe }
}

/**
 * Every message that floats over the page and takes no focus. For one sentence use `showToast` of
 * the store; it has one place, so a new one replaces the one before.
 */
export function Toast(props: Props) {
  const { look, ms, onClose } = props
  // Somebody on their way to it must not lose it: with the pointer or the focus on it, it stays.
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (held || ms === undefined) return
    const timer = setTimeout(onClose, ms)
    return () => clearTimeout(timer)
  }, [held, ms, onClose])
  const busy = look === 'card' && props.busy
  const { ref, swipe } = useThrowAway(look === 'arrival' ? 'up' : 'down', busy ? null : onClose)
  return (
    <div
      ref={ref}
      className={`toast toast-${look}${look === 'line' ? ` ${props.tone ?? 'info'}` : ''}`}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onPointerDown={swipe.down}
      onPointerMove={swipe.move}
      onPointerUp={swipe.up}
      onPointerCancel={swipe.cancel}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {look === 'line' ? (
        <LineBody {...props} />
      ) : look === 'arrival' ? (
        <ArrivalBody {...props} />
      ) : (
        <CardBody {...props} />
      )}
    </div>
  )
}

function Dismiss({ onClick, small }: { onClick: () => void; small?: boolean }) {
  return (
    <button
      type="button"
      className={small ? 'icon-btn small' : 'icon-btn'}
      aria-label="Dismiss"
      onClick={onClick}
    >
      <X size={16} aria-hidden="true" />
    </button>
  )
}

function LineBody({ text, tone = 'info', action, onClose }: Line & { onClose: () => void }) {
  const Icon = ICONS[tone]
  return (
    <>
      <Icon size={18} aria-hidden="true" />
      <span>{text}</span>
      {action && (
        <button
          type="button"
          className="toast-do"
          onClick={() => {
            // First, because the action may show a toast of its own.
            onClose()
            action.run()
          }}
        >
          {action.label}
        </button>
      )}
      <Dismiss onClick={onClose} small />
    </>
  )
}

function ArrivalBody({
  picture,
  title,
  text,
  onOpen,
  extra,
  onClose,
}: Arrival & { onClose: () => void }) {
  return (
    <>
      <button type="button" className="toast-open" onClick={onOpen}>
        {picture}
        <span className="toast-text">
          <b className="truncate">{title}</b>
          <span>{text}</span>
        </span>
      </button>
      {extra}
      <Dismiss onClick={onClose} />
    </>
  )
}

function CardBody(props: Card & { onClose: () => void }) {
  const { picture, title, text, link, action, busy = false, onClose } = props
  return (
    <>
      <div className="toast-head">
        {picture}
        <div className="toast-text">
          <b>{title}</b>
          <span>{text}</span>
          {link && (
            <a href={link.href} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          )}
        </div>
      </div>
      <div className="toast-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Later
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={action.run}>
          {busy && <Spinner />}
          {action.label}
        </button>
      </div>
    </>
  )
}
