import { useCallback, useMemo, useRef, useState } from 'react'
import { toggled } from './flow'

const NOTHING: readonly string[] = []

type Lists = Readonly<Record<string, readonly string[] | undefined>>

/** Lists of what is left out, by their key. */
export interface LeftOut {
  ids: (key: string) => readonly string[]
  set: (key: string, id: string, out: boolean) => Promise<void>
}

/**
 * Lists of what is left out, that the person changes one name at a time. The choice shows at once, and
 * quick choices after each other in one list are kept in the same order.
 */
export function useLeftOut(
  saved: Lists,
  save: (key: string, ids: readonly string[]) => Promise<void>,
): LeftOut {
  const [wishes, setWishes] = useState<Lists>({})
  const last = useRef(new Map<string, readonly string[]>())
  const lines = useRef(new Map<string, Promise<void>>())
  const set = useCallback(
    (key: string, id: string, out: boolean): Promise<void> => {
      const next = toggled(last.current.get(key) ?? saved[key] ?? NOTHING, id, out)
      last.current.set(key, next)
      setWishes((now) => ({ ...now, [key]: next }))
      const done = (lines.current.get(key) ?? Promise.resolve()).then(async () => {
        if (last.current.get(key) !== next) return // a later choice has this one in it
        try {
          await save(key, next)
        } finally {
          if (last.current.get(key) === next) {
            last.current.delete(key)
            setWishes((now) => ({ ...now, [key]: undefined }))
          }
        }
      })
      lines.current.set(
        key,
        done.catch(() => undefined),
      )
      return done
    },
    [saved, save],
  )
  return useMemo(
    () => ({ ids: (key) => wishes[key] ?? saved[key] ?? NOTHING, set }),
    [wishes, saved, set],
  )
}
