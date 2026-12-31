import { useCallback, useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Person } from '@/api/types'

export interface Members {
  people: Person[] | undefined
  /** Why the list could not be loaded. */
  error: unknown
  reload: () => void
}

/** Opening a chat again after this time asks who is in it now: people come and go. */
export const MEMBERS_TTL_MS = 60_000
/** The header, the panel and a dialog that open together ask only once. */
const TOGETHER_MS = 2000
const asked = new Map<string, { at: number; people: Promise<Person[]> }>()
/** The last answer of each group, to show while a new one is on its way. */
const answers = new Map<string, Person[]>()

function ask(chatId: string, maxAge: number): Promise<Person[]> {
  const known = asked.get(chatId)
  if (known && Date.now() - known.at < maxAge) return known.people
  const mine = { at: Date.now(), people: getClient().members(chatId) }
  asked.set(chatId, mine)
  mine.people.then(
    (list) => void answers.set(chatId, list),
    () => {
      if (asked.get(chatId) !== mine) return
      // Better who was in it before than nobody; the next time it asks again.
      if (known) asked.set(chatId, known)
      else asked.delete(chatId)
    },
  )
  return mine.people
}

/** Who is in a group. `maxAge` is how old an answer may be. */
export function useMembers(chatId: string | null, maxAge = TOGETHER_MS): Members {
  const [state, setState] = useState<{ chatId: string; people?: Person[]; error?: unknown }>()
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!chatId) return
    let live = true
    setState({ chatId, people: answers.get(chatId) })
    ask(chatId, round > 0 ? 0 : maxAge).then(
      (people) => live && setState({ chatId, people }),
      (error: unknown) => live && setState({ chatId, people: answers.get(chatId), error }),
    )
    return () => {
      live = false
    }
  }, [chatId, round, maxAge])

  const reload = useCallback(() => setRound((n) => n + 1), [])
  const now = state?.chatId === chatId ? state : undefined
  return { people: now?.people, error: now?.error, reload }
}

/** Who is in a group, for mentions. Without a connection it is who was in it before. */
export async function askMembers(chatId: string): Promise<Person[]> {
  try {
    return await ask(chatId, MEMBERS_TTL_MS)
  } catch (error) {
    const known = answers.get(chatId)
    if (known) return known
    throw error
  }
}
