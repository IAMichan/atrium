import { useCallback, useRef, useState } from 'react'
import { getClient } from '@/api/session'
import { toggled } from './flow'
import { refreshSyncStatus } from './syncState'

const NOTHING: readonly string[] = []

/**
 * What this computer keeps off every phone and browser. The choice shows at once, and quick choices
 * after each other are kept in the same order.
 */
export function useLeftOut(saved: readonly string[] = NOTHING) {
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
          await getClient().syncOptions({ web_hidden: next })
          await refreshSyncStatus()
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
    [saved],
  )
  return { ids: wish ?? saved, set }
}
