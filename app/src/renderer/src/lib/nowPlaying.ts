/**
 * What a phone shows on its lock screen, and a computer beside its volume, while a voice message
 * plays: who it is from, and buttons for it.
 */
const STEP = 10

interface Playing {
  title: string
  artist: string
  /** Plays the one after it, when there is one. */
  next?: () => void
}

let shown: HTMLMediaElement | null = null

const session = (): MediaSession | undefined => globalThis.navigator?.mediaSession

/** Not every browser knows every button. */
function on(action: MediaSessionAction, run: MediaSessionActionHandler | null): void {
  try {
    session()?.setActionHandler(action, run)
  } catch {
    // Then that button is not there.
  }
}

const BUTTONS: MediaSessionAction[] = [
  'play',
  'pause',
  'seekbackward',
  'seekforward',
  'seekto',
  'nexttrack',
]

/** How far it is, after it starts, jumps or changes its speed. */
export function tellPlace(el: HTMLMediaElement): void {
  const { duration, currentTime, playbackRate } = el
  if (shown !== el || !Number.isFinite(duration) || duration <= 0) return
  session()?.setPositionState?.({
    duration,
    playbackRate,
    position: Math.min(Math.max(currentTime, 0), duration),
  })
}

export function showPlaying(el: HTMLMediaElement, { title, artist, next }: Playing): void {
  const s = session()
  if (!s || typeof MediaMetadata === 'undefined') return
  shown = el
  s.metadata = new MediaMetadata({ title, artist })
  const jump = (to: number): void => {
    el.currentTime = Math.min(Math.max(to, 0), Number.isFinite(el.duration) ? el.duration : to)
    tellPlace(el)
  }
  on('play', () => void el.play().catch(() => undefined))
  on('pause', () => el.pause())
  on('seekbackward', (d) => jump(el.currentTime - (d.seekOffset ?? STEP)))
  on('seekforward', (d) => jump(el.currentTime + (d.seekOffset ?? STEP)))
  on('seekto', (d) => d.seekTime !== undefined && jump(d.seekTime))
  on('nexttrack', next ?? null)
  tellPlace(el)
}

/** It ended or left the screen: the name does not stay on the lock screen. */
export function hidePlaying(el: HTMLMediaElement | null): void {
  const s = session()
  if (!s || !el || shown !== el) return
  shown = null
  s.metadata = null
  s.setPositionState?.()
  for (const action of BUTTONS) on(action, null)
}
