import type { Community } from '@/api/types'
import type { Conversation } from './merge'

export interface CommunityRow extends Community {
  groups: number
  /** Its announcements first, then the most recently active group; archived ones last. */
  chats: Conversation[]
  /** How many of its groups have something new, without the muted ones. */
  unread: number
  lastActivityAt: number
}

/** The communities that the chats are in, the most recently active one first. */
export function communitiesOf(conversations: readonly Conversation[]): CommunityRow[] {
  const found = new Map<string, CommunityRow>()
  for (const c of conversations) {
    if (!c.inCommunity || c.request || c.locked) continue
    const row = found.get(c.inCommunity.id) ?? {
      ...c.inCommunity,
      groups: 0,
      chats: [],
      unread: 0,
      lastActivityAt: 0,
    }
    row.groups += 1
    row.chats.push(c)
    if (c.unread > 0 && !c.muted && !c.archived) row.unread += 1
    row.lastActivityAt = Math.max(row.lastActivityAt, c.lastActivityAt)
    found.set(row.id, row)
  }
  for (const row of found.values())
    row.chats.sort(
      (a, b) =>
        Number(!!a.community) - Number(!!b.community) ||
        Number(a.archived) - Number(b.archived) ||
        b.lastActivityAt - a.lastActivityAt,
    )
  return [...found.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt)
}
