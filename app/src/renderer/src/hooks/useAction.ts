import { useCallback, useRef, useState } from 'react'
import { errorMessage } from '@/lib/errorMessage'

/**
 * Runs one async action at a time and keeps its busy and error state for the dialog or the form.
 * `say` makes the text of an error, and has to be the same function every time.
 */
export function useAction(say: (error: unknown, fallback?: string) => string = errorMessage) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const run = useCallback(
    async (action: () => Promise<void>, fallback?: string) => {
      if (running.current) return
      running.current = true
      setBusy(true)
      setError(null)
      try {
        await action()
      } catch (e) {
        setError(say(e, fallback))
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [say],
  )
  return { busy, error, setError, run }
}
