/**
 * An iPhone or iPad stops the music of other apps for every sound of a page, also for the short one
 * of a new message. A page can say that its sound goes along with the music. Only Safari has this,
 * so elsewhere nothing here does anything.
 */
interface AudioSession {
  type: 'auto' | 'ambient'
}

const session = (): AudioSession | undefined =>
  (globalThis.navigator as { audioSession?: AudioSession } | undefined)?.audioSession

/** What needs the sound for itself: a phone that rings, or a microphone that is being opened. */
let holds = 0
let mics: MediaStream[] = []
let listening = false

const isHeard = (el: HTMLMediaElement): boolean => !el.paused && !el.muted

function isBusy(): boolean {
  mics = mics.filter((mic) => mic.getTracks().some((t) => t.readyState === 'live'))
  return (
    holds > 0 ||
    mics.length > 0 ||
    !!globalThis.speechSynthesis?.speaking ||
    [...document.querySelectorAll<HTMLMediaElement>('audio, video')].some(isHeard)
  )
}

function takeSound(): void {
  const s = session()
  if (s && s.type !== 'auto') s.type = 'auto'
}

/**
 * Call before a sound that music may go on under. It stays so until something else needs the sound:
 * back to normal right after it would still stop the music.
 */
export function playAlong(): void {
  const s = session()
  // A microphone does not work in this way, and a voice message would follow the silent switch.
  if (!s || isBusy()) return
  if (!listening) {
    listening = true
    const heard = ({ target }: Event): void => {
      if (target instanceof HTMLMediaElement && isHeard(target)) takeSound()
    }
    // These do not bubble. The second is for a video that gets its sound while it plays.
    document.addEventListener('play', heard, true)
    document.addEventListener('volumechange', heard, true)
  }
  s.type = 'ambient'
}

/** Takes the sound for Atrium alone, until the answer is called. */
export function holdSound(): () => void {
  let held = true
  holds += 1
  takeSound()
  return () => {
    if (held) holds -= 1
    held = false
  }
}

/** Opens a microphone with the sound for Atrium alone, for as long as it is on. */
export async function withMic(open: () => Promise<MediaStream>): Promise<MediaStream> {
  const release = holdSound()
  try {
    const mic = await open()
    if (session()) mics.push(mic)
    return mic
  } finally {
    release()
  }
}
