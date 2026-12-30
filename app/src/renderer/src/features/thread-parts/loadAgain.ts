import { useEffect, useState } from 'react'

/** When to load a photo or video again that did not load, in ms. After that it takes a click. */
const LOAD_AGAIN = [1000, 5000, 20_000]

/** One failed request says little: the core may be restarting or the network changing. */
export function useLoadAgain() {
  const [broken, setBroken] = useState(false)
  const [tries, setTries] = useState(0)
  const pause = broken ? LOAD_AGAIN[tries] : undefined
  useEffect(() => {
    if (pause === undefined) return
    const timer = setTimeout(() => {
      setTries((n) => n + 1)
      setBroken(false)
    }, pause)
    return () => clearTimeout(timer)
  }, [pause])
  return {
    broken,
    gaveUp: broken && pause === undefined,
    failed: (): void => setBroken(true),
    loadAgain: (): void => {
      setTries(0)
      setBroken(false)
    },
  }
}
