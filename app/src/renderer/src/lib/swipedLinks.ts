/** A finger that went this far to the side swiped, as in lib/touchSwipe.ts. */
const SLOP = 10
/** An iPhone can take this long to make a click of a finger that was lifted. */
const LATE_MS = 500

/**
 * A swipe that begins on a link does not open it. An iPhone can still make a click of a finger that
 * moved a few millimetres, so answering a message with a swipe could open the link in it.
 */
export function watchSwipedLinks(root: Window = window): () => void {
  let from: { id: number; x: number; y: number } | null = null
  let swiped = false
  let ended = 0

  const down = (event: PointerEvent): void => {
    if (!event.isPrimary) return
    swiped = false
    from =
      event.pointerType === 'touch'
        ? { id: event.pointerId, x: event.clientX, y: event.clientY }
        : null
  }
  const move = (event: PointerEvent): void => {
    if (!from || event.pointerId !== from.id) return
    const aside = Math.abs(event.clientX - from.x)
    if (aside > SLOP && aside > Math.abs(event.clientY - from.y)) swiped = true
  }
  const up = (event: PointerEvent): void => {
    if (!from || event.pointerId !== from.id) return
    move(event)
    from = null
    ended = event.timeStamp
  }
  const click = (event: MouseEvent): void => {
    if (!swiped || event.timeStamp - ended > LATE_MS) return
    if (!(event.target as Element | null)?.closest?.('a[href]')) return
    swiped = false
    event.preventDefault()
    event.stopPropagation()
  }

  const on = { capture: true, passive: true }
  root.addEventListener('pointerdown', down, on)
  root.addEventListener('pointermove', move, on)
  root.addEventListener('pointerup', up, on)
  root.addEventListener('pointercancel', up, on)
  root.addEventListener('click', click, true)
  return () => {
    root.removeEventListener('pointerdown', down, on)
    root.removeEventListener('pointermove', move, on)
    root.removeEventListener('pointerup', up, on)
    root.removeEventListener('pointercancel', up, on)
    root.removeEventListener('click', click, true)
  }
}
