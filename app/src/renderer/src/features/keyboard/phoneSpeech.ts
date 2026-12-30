/**
 * The speech recognition of the phone or browser itself, for when Atrium has no ear: no speech model
 * on your computer and no key in the cloud. Apple or Google can get the recording. An iPhone asks
 * for that itself; elsewhere Atrium does (options.ts).
 */

interface Result {
  readonly isFinal: boolean
  readonly [n: number]: { readonly transcript: string }
}
interface Recognition extends EventTarget {
  lang: string
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
}
type Maker = new () => Recognition

const maker = (): Maker | undefined => {
  const page = globalThis as { SpeechRecognition?: Maker; webkitSpeechRecognition?: Maker }
  return page.SpeechRecognition ?? page.webkitSpeechRecognition
}
/** The desktop app has the object as well, but nothing behind it. */
export const phoneCanHear = (): boolean => !window.atrium && !!maker()

/** In an app on the home screen some versions of iOS start listening and then never say a word. */
const DEAD_MS = 12_000
/** Before that it can be waiting for you: the first time the phone asks whether it may. */
const ASKS_MS = 60_000
/** For the last words after you stop. */
const LAST_MS = 1500

/** `refused`: you said no. `deaf`: it does not work here. */
export type Heard = { text: string } | { problem: 'refused' | 'deaf' }

export interface PhoneEar {
  heard: Promise<Heard>
  finish(): void
  cancel(): void
}

/** Listens to one sentence. `sofar` gets what it makes of it up to now. */
export function listenByPhone(language: 'nl' | 'en', sofar: (text: string) => void): PhoneEar {
  let end: (heard: Heard) => void = () => undefined
  let text = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  // A new one for every sentence: one that is used again can hang on an iPhone.
  const ear = new (maker()!)()
  const heard = new Promise<Heard>((resolve) => {
    end = (result) => {
      clearTimeout(timer)
      end = () => undefined
      resolve(result)
    }
  })
  const watch = (ms = DEAD_MS): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      end(text ? { text } : { problem: 'deaf' })
      ear.abort()
    }, ms)
  }
  ear.lang = language === 'nl' ? 'nl-NL' : 'en-US'
  ear.interimResults = true
  ear.addEventListener('result', (event) => {
    const { results } = event as Event & { results: ArrayLike<Result> }
    text = Array.from(results, (r) => r[0]?.transcript.trim() ?? '')
      .filter(Boolean)
      .join(' ')
    sofar(text)
    watch()
  })
  ear.addEventListener('start', () => watch())
  ear.addEventListener('error', (event) => {
    const { error } = event as Event & { error: string }
    if (error === 'no-speech' || error === 'aborted') return end({ text })
    end(text ? { text } : { problem: error === 'not-allowed' ? 'refused' : 'deaf' })
  })
  ear.addEventListener('end', () => end({ text }))
  watch(ASKS_MS)
  try {
    ear.start()
  } catch {
    end({ problem: 'deaf' })
  }
  return {
    heard,
    finish() {
      ear.stop()
      clearTimeout(timer)
      timer = setTimeout(() => end({ text }), LAST_MS)
    },
    cancel() {
      end({ text: '' })
      ear.abort()
    },
  }
}
