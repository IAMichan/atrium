import { useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Chat } from '@/api/types'
import { Avatar } from '@/components/Avatar'
import { useNetwork } from '@/components/NetworkBadge'
import { displayName } from '@/lib/files'
import { useStore } from '@/store'

const SHOWN = 4

/** The groups that you and this person are both in. Nothing when there are none. */
export function CommonGroups({ contactId }: { contactId: string }) {
  const [groups, setGroups] = useState<Chat[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => {
    let live = true
    setGroups([])
    setAll(false)
    getClient()
      .contactGroups(contactId)
      .then((list) => live && setGroups(list.filter((c) => !c.locked)))
      // An older core does not know; then there is nothing to show.
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [contactId])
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
