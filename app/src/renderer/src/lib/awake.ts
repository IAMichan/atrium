/**
 * Keeps the screen on while something needs it. A phone that locks puts the page to sleep, and a call
 * or hands-free with it. The browser lets go of the screen by itself when the page is out of sight, so
 * this asks again when it comes back.
 */
const reasons = new Set<string>()
let lock: WakeLockSentinel | null = null
let asking = false
let watching = false

async function follow(): Promise<void> {
  if (asking) return
  const wanted = reasons.size > 0 && document.visibilityState === 'visible'
  if (!wanted) {
    const old = lock
    lock = null
    if (old && reasons.size === 0) await old.release().catch(() => undefined)
    return
  }
  if (lock && !lock.released) return
  asking = true
  try {
    lock = (await navigator.wakeLock?.request('screen')) ?? null
  } catch {
    lock = null // Such as with a battery that is almost empty. The next time that it is in sight it asks again.
  } finally {
    asking = false
  }
  // It can have ended while the browser was thinking.
  if (reasons.size === 0) await follow()
}

export function stayAwake(reason: string, on: boolean): void {
  if (reasons.has(reason) === on) return
  if (on) reasons.add(reason)
  else reasons.delete(reason)
  if (!watching) {
    watching = true
    document.addEventListener('visibilitychange', () => void follow())
  }
  void follow()
}
