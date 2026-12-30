import type { Deliveries, MessageDelivery, MessagePlay, MessageRead, Person } from '@/api/types'

export interface Reach {
  /** Got the message but, as far as is known, did not read it. */
  delivered: MessageDelivery[]
  /** Did not get it yet. Null when that is not known. */
  missing: Person[] | null
}

/** Who in a group got a message and who did not. Whoever read or played it is in neither list. */
export function reachOf(
  deliveries: Deliveries | null,
  reads: MessageRead[] | null,
  others: Person[] | null,
  plays: MessagePlay[] = [],
): Reach {
  // Without the readers, some of them would seem not to have it.
  if (!deliveries || !reads) return { delivered: [], missing: null }
  const read = new Set(reads.map((r) => r.person_id))
  for (const p of plays) read.add(p.person_id)
  const got = new Set(deliveries.people.map((d) => d.person_id))
  return {
    delivered: deliveries.people.filter((d) => !read.has(d.person_id)),
    missing:
      deliveries.complete && others
        ? others.filter((p) => !read.has(p.id) && !got.has(p.id))
        : null,
  }
}
