import { useCallback, useEffect, useRef, useState } from 'react'
import { bridgeError } from '@/lib/ai'
import { listen } from '@/lib/speech'
import { canHear, NO_EAR, textOfSaid, warmComputer } from '@/lib/voiceText'
import { useStore } from '@/store'
import { micMessage } from '../thread-parts/ComposerParts'
import { setKeyboardOptions, useKeyboardOptions } from './options'
import { typeWithPhone } from './phone'
import { listenByPhone, phoneCanHear } from './phoneSpeech'

/** How long to wait for the next sentence before it stops by itself. */
const WAIT_MS = 6000
const NO_SPEECH = 'Atrium cannot hear you here. The keyboard of your phone can.'

/**
 * Whether Atrium itself could hear you the last time it was asked. A phone only opens its own
 * microphone in a tap, and looking first can take longer than a tap lasts.
 */
let earHere: boolean | null = null
const look = async (): Promise<boolean> => (earHere = await canHear().catch(() => false))

interface Dictation {
  on: boolean
  /** What it hears now, as far as the phone tells. */
  sofar: string
  /** You are quiet, and the last sentence is still being worked out. */
  working: boolean
}
const OFF: Dictation = { on: false, sofar: '', working: false }

interface Options {
  field: HTMLElement
  language: () => 'nl' | 'en'
  onText: (text: string) => void
  /** How loud it is, 0 to 1. */
  onLevel: (level: number) => void
}

/**
 * Dictation: what you say becomes text, sentence by sentence, while you go on talking. With the
 * speech of Atrium itself, on your computer or with your key in the cloud. Without those it asks
 * the phone, and when that cannot either there is the microphone on the keyboard of the phone.
 */
export function useDictation(options: Options) {
  const [state, setState] = useState(OFF)
  const ear = useRef<{ finish(): void; cancel(): void } | null>(null)
  /** Goes up at every stop, so a sentence that is still being opened knows that it is too late. */
  const turn = useRef(0)
  const gone = useRef(false)
  const now = useRef(options)
  useEffect(() => {
    now.current = options
  })

  const stop = useCallback((keep: boolean): void => {
    turn.current += 1
    if (keep) ear.current?.finish()
    else ear.current?.cancel()
    ear.current = null
    now.current.onLevel(0)
    setState(OFF)
  }, [])
  useEffect(() => {
    gone.current = false
    void look()
    return () => {
      gone.current = true
      stop(false)
    }
  }, [stop])

  const write = (text: string): void => {
    if (text && !gone.current) now.current.onText(text)
  }

  const withAtrium = async (mine: number): Promise<void> => {
    void warmComputer().catch(() => undefined)
    const language = now.current.language()
    let failed: unknown
    let busy = 0
    // In the order in which they were said, however long each takes.
    let writing = Promise.resolve()
    let first = true
    while (mine === turn.current && !failed) {
      const next = await listen({
        wait: WAIT_MS,
        before: !first,
        onLevel: (level) => now.current.onLevel(level),
      })
      if (mine !== turn.current) {
        next.cancel()
        break
      }
      first = false
      ear.current = next
      const said = await next.heard
      if (!said) break
      busy += 1
      if (mine === turn.current) setState((s) => ({ ...s, working: true }))
      const text = textOfSaid(said.samples, language)
      writing = Promise.all([text, writing])
        .then(([t]) => write(t))
        .catch((error: unknown) => {
          failed ??= error
          if (mine === turn.current) next.cancel()
        })
        .finally(() => {
          busy -= 1
          if (!busy && mine === turn.current) setState((s) => ({ ...s, working: false }))
        })
    }
    await writing
    if (failed) throw failed
  }

  const openPhone = (text: string): void => {
    const { field } = now.current
    useStore.getState().showToast(text, {
      action: { label: 'Use that one', run: () => typeWithPhone(field) },
    })
  }

  const withPhone = async (mine: number): Promise<void> => {
    const language = now.current.language()
    let wrote = false
    while (mine === turn.current) {
      const next = listenByPhone(language, (sofar) => {
        if (mine === turn.current) setState((s) => ({ ...s, sofar }))
      })
      ear.current = next
      const heard = await next.heard
      if ('problem' in heard) {
        // After a sentence it is only that the phone wants another tap.
        if (wrote || mine !== turn.current) return
        openPhone(
          heard.problem === 'refused'
            ? 'Your phone does not let Atrium listen. Its own keyboard can.'
            : NO_SPEECH,
        )
        return
      }
      write(heard.text)
      if (!heard.text) return
      wrote = true
      if (mine === turn.current) setState((s) => ({ ...s, sofar: '' }))
    }
  }

  const start = async (): Promise<void> => {
    const mine = ++turn.current
    const { showToast } = useStore.getState()
    setState({ ...OFF, on: true })
    try {
      const known = earHere
      // Looks again for the next time, when nothing is waiting for the answer.
      const looks = look()
      if (known ?? (await looks)) await withAtrium(mine)
      else if (mine !== turn.current) return
      else if (!phoneCanHear()) openPhone(NO_SPEECH)
      else if (useKeyboardOptions.getState().phoneSpeech) await withPhone(mine)
      else
        showToast('Your phone can write down what you say. Google can get the recording.', {
          action: {
            label: 'Use it',
            run: () => {
              setKeyboardOptions({ phoneSpeech: true })
              void start()
            },
          },
        })
    } catch (error) {
      // A browser error is about the microphone, the others say themselves what is wrong.
      const text = error instanceof DOMException ? micMessage(error) : bridgeError(error, NO_EAR)
      showToast(text, { tone: 'error' })
    }
    if (mine === turn.current) stop(false)
  }

  return { ...state, toggle: () => (state.on ? stop(true) : void start()) }
}
