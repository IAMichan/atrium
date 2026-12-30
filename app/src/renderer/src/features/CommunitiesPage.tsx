import { ChevronRight, Megaphone } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { Avatar } from '@/components/Avatar'
import { useAllConversations } from '@/hooks/useConversations'
import { useNow } from '@/hooks/useNow'
import { communitiesOf, type CommunityRow } from '@/lib/community'
import { displayName } from '@/lib/files'
import type { Conversation } from '@/lib/merge'
import { formatRelative } from '@/lib/time'
import { useStore } from '@/store'

/** How many groups a card shows before you open the community. */
const SHOWN = 4

export const groupCount = (n: number): string => (n === 1 ? '1 group' : `${n} groups`)

/** The communities of WhatsApp. Each one shows a few of its groups, and opens the list of all. */
export function CommunitiesPage() {
  const all = useAllConversations()
  const loaded = useStore((s) => s.loaded)
  const list = useMemo(() => communitiesOf(all), [all])
  useEffect(() => {
    // A community can have archived groups only.
    if (loaded) void useStore.getState().loadArchived()
  }, [loaded])

  return (
    <main className="page all-files scroll">
      <div className="all-files-in calls-page">
        <header>
          <h1>Communities</h1>
          <p>The WhatsApp communities you are in, with their groups.</p>
        </header>
        {loaded && list.length === 0 && (
          <div className="empty">
            <h2>No communities yet</h2>
            <p>Communities you join on WhatsApp show up here.</p>
          </div>
        )}
        <div className="community-cards">
          {list.map((community) => (
            <Card key={community.id} community={community} />
          ))}
        </div>
      </div>
    </main>
  )
}

function Card({ community: c }: { community: CommunityRow }) {
  const now = useNow()
  const open = (): void => useStore.getState().openCommunity(c.id)
  return (
    <section className="community-card">
      <button type="button" className="community-row" onClick={open}>
        <Avatar name={c.name} seed={c.id} url={c.avatar_url} size={48} square />
        <span className="calls-text">
          <strong className="truncate">
            <bdi>{displayName(c.name)}</bdi>
          </strong>
          <span className="calls-what">{groupCount(c.groups)}</span>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      <ul>
        {c.chats.slice(0, SHOWN).map((chat) => (
          <li key={chat.key}>
            <GroupRow chat={chat} now={now} />
          </li>
        ))}
      </ul>
      {c.chats.length > SHOWN && (
        <button type="button" className="community-all" onClick={open}>
          Show all {c.chats.length}
        </button>
      )}
    </section>
  )
}

function GroupRow({ chat: c, now }: { chat: Conversation; now: number }) {
  // The announcements have no name of their own, only that of the community.
  const news = !c.community
  return (
    <button
      type="button"
      className="community-group"
      onClick={() => useStore.getState().openConversation(c.key)}
    >
      {news ? (
        <span className="community-news">
          <Megaphone size={16} aria-hidden="true" />
        </span>
      ) : (
        <Avatar name={c.title} seed={c.key} url={c.avatarUrl} size={32} />
      )}
      <span className="community-name truncate">
        {news ? 'Announcements' : <bdi>{displayName(c.title)}</bdi>}
      </span>
      {c.archived && <span className="tag">Archived</span>}
      {c.lastActivityAt > 0 && (
        <span className="calls-time">{formatRelative(c.lastActivityAt, now)}</span>
      )}
      {c.unread > 0 && (
        <span className="count" data-muted={c.muted || undefined} aria-label={`${c.unread} unread`}>
          {c.unread}
        </span>
      )}
    </button>
  )
}
