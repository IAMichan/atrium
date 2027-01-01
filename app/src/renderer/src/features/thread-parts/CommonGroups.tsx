import { useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Chat } from '@/api/types'
import { Avatar } from '@/components/Avatar'
import { useNetwork } from '@/components/NetworkBadge'
import { displayName } from '@/lib/files'
import { useStore } from '@/store'

const SHOWN = 4
const GROUPS_TTL_MS = 60_000
const groupsCache = new Map<string, { at: number; epoch: number; list: Chat[] }>()

/** The groups that you and this person are both in. Nothing when there are none. */
export function CommonGroups({ contactId }: { contactId: string }) {
  const epoch = useStore((s) => s.epoch)
  const hit = groupsCache.get(contactId)
  const fresh = hit && hit.epoch === epoch && Date.now() - hit.at < GROUPS_TTL_MS ? hit.list : null
  const [groups, setGroups] = useState<Chat[]>(() => fresh ?? [])
  const [all, setAll] = useState(false)
  useEffect(() => {
    setAll(false)
    const cached = groupsCache.get(contactId)
    if (cached && cached.epoch === epoch && Date.now() - cached.at < GROUPS_TTL_MS) {
      setGroups(cached.list)
      return
    }
    let live = true
    setGroups([])
    getClient()
      .contactGroups(contactId)
      .then((list) => {
        const filtered = list.filter((c) => !c.locked)
        groupsCache.set(contactId, { at: Date.now(), epoch, list: filtered })
        if (live) setGroups(filtered)
      })
      // An older core does not know; then there is nothing to show.
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [contactId, epoch])
  if (groups.length === 0) return null
  return (
    <section>
      <h3 className="section-label">{`Groups in common · ${groups.length}`}</h3>
      <ul className="members">
        {(all ? groups : groups.slice(0, SHOWN)).map((c) => (
          <Group key={c.id} chat={c} />
        ))}
      </ul>
      {!all && groups.length > SHOWN && (
        <button className="link-btn panel-merge" onClick={() => setAll(true)}>
          Show all {groups.length}
        </button>
      )}
    </section>
  )
}

function Group({ chat }: { chat: Chat }) {
  const { name } = useNetwork(chat.network)
  const title = displayName(chat.title)
  return (
    <li>
      <Avatar name={title} seed={`chat:${chat.id}`} url={chat.avatar_url} size={32} />
      <button
        type="button"
        className="member-text member-open"
        onClick={() => {
          const s = useStore.getState()
          // One that is archived or old may not be in the list yet.
          s.adoptChats([chat])
          s.openChat(chat.id)
        }}
      >
        <span className="truncate">
          <bdi>{title}</bdi>
        </span>
        <span className="truncate">{chat.community ? displayName(chat.community) : name}</span>
      </button>
    </li>
  )
}
