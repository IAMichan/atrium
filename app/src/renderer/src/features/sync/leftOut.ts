import { useCallback, useMemo, useRef, useState } from 'react'
import { toggled } from './flow'

const NOTHING: readonly string[] = []

/**
 * A list of what is left out, that the person changes one name at a time. The choice shows at once, and
 * quick choices after each other are kept in the same order.
 */
export function useLeftOut(
  saved: readonly string[] = NOTHING,
  save: (ids: readonly string[]) => Promise<void>,
) {
  const [wish, setWish] = useState<readonly string[] | null>(null)
  const last = useRef<readonly string[] | null>(null)
  const line = useRef<Promise<void>>(Promise.resolve())
  const set = useCallback(
    (id: string, out: boolean): Promise<void> => {
      const next = toggled(last.current ?? saved, id, out)
      last.current = next
      setWish(next)
      const done = line.current.then(async () => {
        if (last.current !== next) return // a later choice has this one in it
        try {
          await save(next)
        } finally {
          if (last.current === next) {
            last.current = null
            setWish(null)
          }
        }
      })
      line.current = done.catch(() => undefined)
      return done
    },
    [saved, save],
  )
  const ids = wish ?? saved
  return useMemo(() => ({ ids, set }), [ids, set])
}
