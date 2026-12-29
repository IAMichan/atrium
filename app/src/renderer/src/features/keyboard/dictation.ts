import { useCallback, useEffect, useRef, useState } from 'react'
import { listen, type Ear } from '@/lib/speech'
import { canHear, NO_EAR, textOfSaid, warmComputer } from '@/lib/voiceText'
import { bridgeError } from '@/lib/ai'
import { useStore } from '@/store'
import { micMessage } from '../thread-parts/ComposerParts'

/** How long to wait for the next sentence before it stops by itself. */
const WAIT_MS = 6000

/**
 * Dictation: what you say becomes text with the speech of Atrium itself, sentence by sentence, on
 * your computer or with your key in the cloud. Nothing goes to the maker of the phone.
 */
export function useDictation(language: 'nl' | 'en', onText: (text: string) => void) {
  const [on, setOn] = useState(false)
  const ear = useRef<Ear | null>(null)
  /** Goes up at every stop, so a sentence that is still being opened knows that it is too late. */
  const turn = useRef(0)
  const write = useRef(onText)
  useEffect(() => {
    write.current = onText
  })

  const stop = useCallback((keep: boolean): void => {
    turn.current += 1
    if (keep) ear.current?.finish()
    else ear.current?.cancel()
    ear.current = null
    setOn(false)
  }, [])
  useEffect(() => () => stop(false), [stop])

  const start = async (): Promise<void> => {
    const mine = ++turn.current
    const { showToast } = useStore.getState()
    setOn(true)
    try {
      if (!(await canHear())) throw new Error(NO_EAR)
      void warmComputer().catch(() => undefined)
      while (mine === turn.current) {
        const next = await listen({ wait: WAIT_MS })
        if (mine !== turn.current) return next.cancel()
        ear.current = next
        const said = await next.heard
        if (!said) break
        const text = await textOfSaid(said.samples, language)
        if (text) write.current(text)
      }
    } catch (error) {
      // A browser error is about the microphone, the others say themselves what is wrong.
      const text = error instanceof DOMException ? micMessage(error) : bridgeError(error, NO_EAR)
      showToast(text, { tone: 'error' })
    }
    if (mine === turn.current) stop(false)
  }

  return { on, toggle: () => (on ? stop(true) : void start()) }
}
