import { useEffect, useState } from 'react'

const secondsTo = (until: number): number => Math.max(0, Math.ceil((until - Date.now()) / 1000))

/** Seconds until the next try is allowed, and how many that were at first. */
export function useWait(until: number): [now: number, first: number] {
  const [now, setNow] = useState(() => Date.now())
  const [first, setFirst] = useState(() => secondsTo(until))
  const waiting = until > now
  useEffect(() => setFirst(secondsTo(until)), [until])
  useEffect(() => {
    setNow(Date.now())
    if (until <= Date.now()) return
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [until, waiting])
  return [Math.max(0, Math.ceil((until - now) / 1000)), first]
}
