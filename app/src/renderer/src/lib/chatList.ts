import type { Chat } from '@/api/types'

type Chats = Record<string, Chat>

/** The person whose conversation a direct chat is part of; undefined for one that stands alone. */
function personOf(chat: Chat): string | undefined {
  return chat.kind === 'dm' ? chat.contact_id || undefined : undefined
}

export function conversationKey(chat: Chat): string {
  const person = personOf(chat)
  return person ? `c:${person}` : `chat:${chat.id}`
}

/** The chat a network uses to collect updates: not a conversation, so it stays out of the inbox. */
export const isStatusChat = (chat: Pick<Chat, 'kind'>): boolean => chat.kind === 'status'

/** Keep insertion order to break ties when two chats have the same timestamp. */
export function groupChats(all: readonly Chat[]) {
  const groups: Chat[][] = []
  const byKey = new Map<string, number>()
  const statuses: string[] = []
  for (const chat of all) {
    if (isStatusChat(chat)) {
      statuses.push(chat.id)
      continue
    }
    const key = conversationKey(chat)
    const at = byKey.get(key)
    if (at === undefined) {
      byKey.set(key, groups.length)
      groups.push([chat])
    } else groups[at]!.push(chat)
  }
  return { groups, byKey, statuses }
}

export interface InPlaceUpdate {
  from: WeakRef<Chats>
  group: number
  key: string
}

type ChatList = ReturnType<typeof groupChats> & {
  all: readonly Chat[]
  positions: Map<string, number>
  /** Set when updateChats changed a single conversation without affecting sort order. */
  inPlace?: InPlaceUpdate
}

const lists = new WeakMap<Chats, ChatList>()

/** The rail, badge, open conversation and inbox share the same list. */
export function chatList(chats: Chats): ChatList {
  let list = lists.get(chats)
  if (!list) {
    const all = Object.values(chats)
    const positions = new Map<string, number>()
    for (const [i, chat] of all.entries()) positions.set(chat.id, i)
    list = { all, positions, ...groupChats(all) }
    lists.set(chats, list)
  }
  return list
}

const anyLocked = new WeakMap<Chats, boolean>()

/** Whether there is a chat that only opens with the passcode. */
export function hasLocked(chats: Chats): boolean {
  let any = anyLocked.get(chats)
  if (any === undefined) {
    any = chatList(chats).all.some((c) => c.locked)
    anyLocked.set(chats, any)
  }
  return any
}

/** Whether the archive has something to show. Not for one where a part of the conversation is still in the inbox. */
export function hasArchived(chats: Chats, hiddenAccounts: readonly string[] = []): boolean {
  return chatList(chats).groups.some(
    (group) =>
      group.every((c) => c.archived) &&
      !group.some((c) => c.locked) &&
      !group.every((c) => hiddenAccounts.includes(c.account_id)),
  )
}

/** The chat itself is locked, or it is part of the conversation with a person that is. */
export function isLockedChat(chats: Chats, id: string): boolean {
  const chat = chats[id]
  if (!chat || !hasLocked(chats)) return false
  const { groups, byKey } = chatList(chats)
  return (groups[byKey.get(conversationKey(chat)) ?? -1] ?? [chat]).some((c) => c.locked)
}

/**
 * A message or a read receipt normally changes one chat, not which chats belong together.
 * Share the positions in that case. A new chat or a move to another person needs a fresh list.
 */
export function updateChats(chats: Chats, changes: Chats): Chats {
  const known = lists.get(chats)
  if (!known) return { ...chats, ...changes }
  const all = known.all.slice()
  const groups = known.groups.slice()
  const changed = Object.values(changes)
  let inPlace: InPlaceUpdate | undefined
  let sameOrder = changed.length > 0
  let singleGroup: number | undefined
  let singleKey: string | undefined
  for (const chat of changed) {
    const at = known.positions.get(chat.id)
    if (at === undefined) return { ...chats, ...changes }
    const old = all[at]!
    if (old.kind !== chat.kind || personOf(old) !== personOf(chat)) return { ...chats, ...changes }
    if (
      old.pinned !== chat.pinned ||
      old.last_activity_at !== chat.last_activity_at ||
      old.muted_until !== chat.muted_until ||
      old.snoozed_until !== chat.snoozed_until
    ) {
      sameOrder = false
    }
    all[at] = chat
    const key = conversationKey(chat)
    const group = known.byKey.get(key)
    if (group !== undefined) {
      groups[group] = groups[group]!.map((c) => (c === old ? chat : c))
      if (singleGroup === undefined) {
        singleGroup = group
        singleKey = key
      } else if (singleGroup !== group) {
        sameOrder = false
      }
    } else {
      sameOrder = false
    }
  }
  if (sameOrder && singleGroup !== undefined && singleKey !== undefined) {
    inPlace = { from: new WeakRef(chats), group: singleGroup, key: singleKey }
  }
  // We have the values already. Re-indexing them avoids enumerating thousands of properties.
  const next: Chats = Object.create(null)
  for (const chat of all) next[chat.id] = chat
  lists.set(next, { ...known, all, groups, inPlace })
  return next
}
