import { Tick } from '@/components/Tick'
import { AccountAvatar } from '@/components/AccountAvatar'
import { viaName } from '@/lib/accounts'
import {
  ArrowDownToLine,
  ArrowLeft,
  ChevronRight,
  LockKeyhole,
  Search,
  SquarePen,
  UserPlus,
} from 'lucide-react'
import { displayName } from '@/lib/files'
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { Virtualizer, type VirtualizerHandle } from 'virtua'
import { useShallow } from 'zustand/react/shallow'
import { Avatar } from '@/components/Avatar'
import { NetworkBadge } from '@/components/NetworkBadge'
import { useAllConversations, useVisibleConversations } from '@/hooks/useConversations'
import { useJumpHints } from '@/hooks/useJumpHints'
import { usePhone } from '@/hooks/useNarrow'
import { useHasArchived } from '@/hooks/usePhoneTabs'
import { useFaceSize } from '@/hooks/useFaceSize'
import { formatShortcut } from '@/lib/keys'
import { hasLocked } from '@/lib/chatList'
import { isHidden, type Conversation, type InboxTab } from '@/lib/merge'
import { mixRows } from '@/lib/mixed'
import { networkInfo } from '@/lib/networks'
import { isTouch } from '@/lib/screen'
import { useStore } from '@/store'
import { setAheadViewport } from '@/lib/ahead'
import { closeLockedChats } from '@/store/lockedChats'
import { lastRow, mixedMail, mixedMore, mixedView } from '@/store/selectors'
import { InboxEdge } from './InboxEdge'
import { InboxMailRow } from './mail/InboxMailRow'

const groupCount = (n: number): string => (n === 1 ? '1 group' : `${n} groups`)
import { MailMenu } from './mail/MailMenu'
import { NetworkMenu } from './NetworkMenu'
import { LabelIcon } from './labelIcon'
import { ChatMenu, ContextMenu } from './RowMenu'
import { LockedAway } from './lock/UnlockChats'
import { Row } from './InboxRow'
import { SelectionBar, FilterMenu } from './InboxFilter'
import { Health } from './InboxHealth'

const TABS: { id: InboxTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'later', label: 'Later' },
  { id: 'people', label: 'People' },
]

/** A phone has no lists beside the menu. */
const NO_TABS: readonly InboxTab[] = []

const TITLES: Record<InboxTab, string> = {
  all: 'Inbox',
  unread: 'Unread',
  later: 'Later',
  people: 'People',
  groups: 'Groups',
  channels: 'Channels',
  drafts: 'Drafts',
  unanswered: 'Unanswered',
  low: 'Low priority',
  requests: 'Message requests',
  archived: 'Archived',
  locked: 'Locked chats',
}

const EMPTY: Record<InboxTab, { title: string; text: string }> = {
  all: { title: 'All clear', text: 'New messages show up here.' },
  unread: { title: 'Nothing unread', text: 'You are up to date.' },
  later: {
    title: 'Nothing for later',
    text: 'Press H on a chat to bring it back at a better time.',
  },
  people: { title: 'No people yet', text: 'Direct chats show up here, one row per person.' },
  groups: { title: 'No groups yet', text: 'Group chats show up here.' },
  channels: {
    title: 'No channels yet',
    text: 'Channels you follow on WhatsApp or Telegram show up here.',
  },
  drafts: { title: 'No drafts', text: 'Messages you started but did not send show up here.' },
  unanswered: {
    title: 'Everyone has an answer',
    text: 'Chats waiting for your reply show up here.',
  },
  low: { title: 'Nothing here', text: 'Low priority chats stay out of your inbox and wait here.' },
  requests: { title: 'No requests', text: 'Messages from people you do not know show up here.' },
  archived: { title: 'No archived chats', text: 'Press E on a chat to archive it.' },
  locked: { title: 'No locked chats', text: 'Lock a chat from its menu, under More.' },
}

/** The same without a keyboard. */
const EMPTY_TOUCH: Partial<typeof EMPTY> = {
  later: {
    title: 'Nothing for later',
    text: 'Hold a chat and pick “Remind me later” to bring it back at a better time.',
  },
  archived: { title: 'No archived chats', text: 'Hold a chat and pick “Archive”.' },
}

type Item =
  | { type: 'mail'; id: string; mail: string }
  | { type: 'quiet'; id: 'requests' | 'low'; count: number }
  /** `at` counts the chats only, for the keys that open one by its number. */
  | { type: 'chat'; id: string; conversation: Conversation; at: number }

interface MenuState {
  about: Conversation | { mail: string }
  x: number
  y: number
}

export function Inbox() {
  const tab = useStore((s) => s.tab)
  const cursorKey = useStore((s) => s.cursorKey)
  const activeKey = useStore((s) => s.activeKey)
  const lastKey = useStore(lastRow)
  const loaded = useStore((s) => s.loaded)
  const loadError = useStore((s) => s.loadError)
  const networkFilter = useStore((s) => s.networkFilter)
  const accountFilter = useStore((s) => s.accountFilter)
  const accounts = useStore((s) => s.accounts)
  const labelFilter = useStore((s) => s.labelFilter)
  const communityFilter = useStore((s) => s.communityFilter)
  const label = useStore((s) => (s.labelFilter ? s.labels[s.labelFilter] : undefined))
  const networks = useStore((s) => s.networks)
  // Which chats have a draft, not what it says: typing must not render the inbox.
  const draftKeys = useStore((s) => Object.keys(s.drafts).join('\n'))
  const hiddenAccounts = useStore((s) => s.prefs.hiddenAccounts)
  const channelsInInbox = useStore((s) => s.prefs.channelsInInbox)
  const noAccounts = useStore((s) => Object.keys(s.accounts).length === 0)
  const { setTab, setPaletteOpen, loadAll, setNetworkFilter, setLabelFilter } = useStore.getState()
  const rawAll = useAllConversations()
  const deferredAll = useDeferredValue(rawAll)
  // When opening a chat in a large inbox, defer re-filtering all rows so the thread paints first.
  const all = rawAll.length > 200 && activeKey ? deferredAll : rawAll
  const visible = useVisibleConversations(all)
  const community = useMemo(
    () =>
      communityFilter
        ? all.find((c) => c.inCommunity?.id === communityFilter)?.inCommunity
        : undefined,
    [all, communityFilter],
  )
  const mixed = useStore((s) => mixedView(s) !== null)
  const mails = useStore(useShallow(mixedMail))
  const moreMail = useStore(mixedMore)
  const unreadMail = useStore((s) =>
    mixedView(s) ? s.mail.boxes.reduce((n, b) => n + b.unread, 0) : 0,
  )
  const unread = useVisibleConversations(all, 'unread').length + unreadMail
  const list = useRef<VirtualizerHandle>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // A community starts at its top, and going back brings you to where you were in the list.
  // By row: the list forgets the heights of rows that were gone.
  const listTop = useRef({ top: 0, row: 0, past: 0 })
  const inCommunity = communityFilter !== null
  const wasInCommunity = useRef(inCommunity)
  useLayoutEffect(() => {
    if (wasInCommunity.current === inCommunity) return
    wasInCommunity.current = inCommunity
    const { top, row, past } = listTop.current
    if (!inCommunity && row > 0) list.current?.scrollToIndex(row, { offset: past })
    else if (scroller.current) scroller.current.scrollTop = inCommunity ? 0 : top
  }, [inCommunity])
  const [filtersHeight, setFiltersHeight] = useState(0)
  const selecting = useStore((s) => s.selected.length > 0)
  const hints = useJumpHints()
  const phone = usePhone()
  const anyArchived = useHasArchived()
  const shut = useStore((s) => s.tab === 'locked' && !s.lockedOpen && hasLocked(s.chats))
  const [menu, setMenu] = useState<MenuState | null>(null)

  const counts = useMemo(() => {
    const drafts = new Set(draftKeys.split('\n'))
    const out = { requests: 0, low: 0, lowUnread: 0, drafts: 0 }
    const hidden = networkFilter || labelFilter ? [] : hiddenAccounts
    for (const c of all) {
      if (isHidden(c, hidden)) continue
      // A channel counts in its own list, not in that of the chats.
      if (!channelsInInbox && (c.kind === 'channel') !== (tab === 'channels')) continue
      const waiting = c.unread > 0 && c.snoozedUntil === null
      if (networkFilter && !c.networks.includes(networkFilter)) continue
      if (accountFilter && !c.accountIds.includes(accountFilter)) continue
      if (drafts.has(c.key)) out.drafts += 1
      if (c.archived) continue
      if (c.request) out.requests += 1
      else if (c.lowPriority) {
        out.low += 1
        if (waiting) out.lowUnread += 1
      }
    }
    return out
  }, [
    all,
    draftKeys,
    networkFilter,
    accountFilter,
    labelFilter,
    hiddenAccounts,
    channelsInInbox,
    tab,
  ])

  const items = useMemo<Item[]>(() => {
    const out: Item[] = []
    if (tab === 'all' && !labelFilter && !communityFilter) {
      if (counts.requests > 0) out.push({ type: 'quiet', id: 'requests', count: counts.requests })
      if (counts.lowUnread > 0) out.push({ type: 'quiet', id: 'low', count: counts.lowUnread })
    }
    let at = 0
    for (const row of mixRows(visible, mails, moreMail)) {
      if (row.type === 'mail') out.push({ type: 'mail', id: row.key, mail: row.id })
      else out.push({ type: 'chat', id: row.key, conversation: row.conversation, at: at++ })
    }
    return out
  }, [visible, mails, moreMail, tab, labelFilter, communityFilter, counts])

  const listed = loaded && items.length > 0
  useLayoutEffect(() => {
    if (listed && scroller.current) return showAtOnce(scroller.current)
  }, [listed])

  useEffect(() => {
    if (mixed) void useStore.getState().loadInboxMail()
  }, [mixed, tab])

  // Mail comes in pages; the next one is read before somebody gets to the end.
  const readAhead = useCallback((): void => {
    const h = list.current
    if (h && h.scrollOffset + h.viewportSize > h.scrollSize - AHEAD)
      void useStore.getState().loadMoreInboxMail()
  }, [])
  useEffect(() => {
    if (!moreMail) return
    const frame = requestAnimationFrame(readAhead)
    return () => cancelAnimationFrame(frame)
  }, [moreMail, items, readAhead])

  const itemIndex = useMemo(() => {
    const map = new Map<string, number>()
    let firstRow: string | null = null
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!
      if (item.type === 'quiet') continue
      map.set(item.id, i)
      firstRow ??= item.id
    }
    return { map, firstRow }
  }, [items])

  const focusKey = useMemo(() => {
    if (cursorKey && itemIndex.map.has(cursorKey)) return cursorKey
    if (activeKey && itemIndex.map.has(activeKey)) return activeKey
    if (lastKey && itemIndex.map.has(lastKey)) return lastKey
    return itemIndex.firstRow
  }, [itemIndex, cursorKey, activeKey, lastKey])

  const cursorIndex = cursorKey ? (itemIndex.map.get(cursorKey) ?? -1) : -1

  const onListScroll = useCallback((): void => {
    if (mixed) readAhead()
    const h = list.current
    if (!h) return
    const start = Math.max(0, h.findItemIndex(h.scrollOffset))
    const end = Math.min(items.length - 1, h.findItemIndex(h.scrollOffset + h.viewportSize) + 2)
    const keys: string[] = []
    for (let i = start; i <= end; i++) {
      const item = items[i]
      if (item?.type === 'chat') keys.push(item.id)
    }
    setAheadViewport(keys)
  }, [mixed, readAhead, items])
  useEffect(() => {
    if (cursorIndex < 0) return
    list.current?.scrollToIndex(cursorIndex, { align: 'nearest' })
    // Keyboard users keep their focus on the row the cursor moved to.
    const frame = requestAnimationFrame(() => {
      const root = scroller.current
      const focused = document.activeElement
      // The filters can be in the list too, and keep their focus.
      if (!root?.contains(focused) || !focused?.closest('.row-wrap')) return
      root.querySelector<HTMLElement>(`[data-key="${CSS.escape(cursorKey ?? '')}"]`)?.focus({
        preventScroll: true,
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [cursorIndex, cursorKey])

  // The list has to know how much is above its first row.
  const measureFilters = useCallback((el: HTMLDivElement) => {
    const measure = (): void => setFiltersHeight(el.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => {
      observer.disconnect()
      setFiltersHeight(0)
    }
  }, [])

  // Stable, so a row only renders again when its own chat changed.
  const openMenu = useCallback(
    (about: Conversation, x: number, y: number) => setMenu({ about, x, y }),
    [],
  )
  const openMailMenu = useCallback(
    (mail: string, x: number, y: number) => setMenu({ about: { mail }, x, y }),
    [],
  )

  const onListKey = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (!(event.target instanceof HTMLElement) || !event.target.closest('.row-wrap')) return
    event.preventDefault()
    useStore.getState().moveCursor(event.key === 'ArrowDown' ? 1 : -1)
  }

  // On a phone the other lists are behind one button beside the title, which leaves the chats.
  const extra = phone ? tab !== 'all' : !TABS.some((t) => t.id === tab)
  const network = networkFilter ? networkInfo(networks, networkFilter) : null
  const networkTitle =
    network && accountFilter ? viaName(accounts, accountFilter, network.name) : network?.name
  const filtered = extra || !!networkFilter || !!labelFilter || !!communityFilter
  const title = extra
    ? TITLES[tab]
    : communityFilter
      ? displayName(community?.name ?? 'Community')
      : (label?.name ?? networkTitle ?? (phone ? 'Chats' : 'Inbox'))
  const backToAll = (): void => {
    if (useStore.getState().leaveCommunity()) return
    setTab('all')
    setNetworkFilter(null)
    setLabelFilter(null)
  }

  let empty = (isTouch() && EMPTY_TOUCH[tab]) || EMPTY[tab]
  if (communityFilter) {
    empty = { title: 'No groups here', text: 'You are no longer in a group of this community.' }
  } else if (label) {
    empty = {
      title: `No chats with ${label.name}`,
      text: 'Add the label to a chat from its menu and it shows up here.',
    }
  } else if (network && tab === 'all') {
    empty = { title: `No ${network.name} chats`, text: 'Chats from this network show up here.' }
  }
  if (!filtered && Object.keys(accounts).every((id) => hiddenAccounts.includes(id))) {
    empty = {
      title: 'Every inbox is hidden',
      text: phone
        ? 'Show one here again from the filter menu.'
        : 'Click the logo of a network to open it, or show it here again from the filter menu.',
    }
  }
  if (noAccounts) {
    empty = { title: 'No chats yet', text: 'Connect an account and your chats show up here.' }
  }

  const search = (
    <button className="inbox-search" onClick={() => setPaletteOpen(true)}>
      <Search size={15} aria-hidden="true" />
      <span>{phone ? 'Search' : 'Search or run…'}</span>
      {!phone && <span className="kbd">{formatShortcut(['mod', 'K'])}</span>}
    </button>
  )

  const filter = (
    <FilterMenu
      counts={{ ...counts, unread }}
      tabs={phone ? NO_TABS : TABS.map((t) => t.id)}
      archived={anyArchived}
    />
  )

  const tabs = (
    <div className="tabs" role="group" aria-label="Show">
      <div className="tabs-row">
        {TABS.map((t) => (
          <button
            key={t.id}
            aria-pressed={tab === t.id}
            onClick={(e) => {
              setTab(t.id)
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
            }}
          >
            {t.label}
            {t.id === 'unread' && unread > 0 && (
              <span className="tab-count">{unread > 99 ? '99+' : unread}</span>
            )}
            <Tick />
          </button>
        ))}
      </div>
      {filter}
    </div>
  )

  return (
    <section className="inbox" aria-label="Inbox" role={phone ? 'main' : undefined}>
      {!phone && <InboxEdge />}
      <div className="inbox-head">
        {filtered || phone ? (
          <div className="inbox-title">
            {filtered && (
              <button
                className="icon-btn small back"
                aria-label={communityFilter ? 'Back' : 'Back to all chats'}
                title={communityFilter ? 'Back' : 'Back to all chats'}
                onClick={backToAll}
              >
                <ArrowLeft size={16} />
              </button>
            )}
            {community && (
              <Avatar
                name={community.name}
                seed={community.id}
                url={community.avatar_url}
                size={phone ? 36 : 28}
                square
              />
            )}
            {label && <LabelIcon label={label} size={18} />}
            {!label &&
              network &&
              (accountFilter ? (
                <AccountAvatar accountId={accountFilter} size={24} />
              ) : (
                <NetworkBadge id={network.id} size={20} />
              ))}
            {phone && !communityFilter ? (
              <NetworkMenu title={title} all={!filtered} onAll={backToAll} />
            ) : (
              <h1 className="truncate">{title}</h1>
            )}
            {tab === 'locked' && !shut && items.length > 0 && (
              <button
                className="icon-btn small"
                aria-label="Lock again"
                title="Lock again"
                onClick={closeLockedChats}
              >
                <LockKeyhole size={16} />
              </button>
            )}
            {phone && !communityFilter && !selecting && filter}
            {phone && !communityFilter && (
              <button
                className="inbox-new"
                aria-label="New chat"
                onClick={() => useStore.getState().openDialog({ type: 'new-chat' })}
              >
                <span className="rail-new">
                  <SquarePen size={16} />
                </span>
              </button>
            )}
          </div>
        ) : (
          <h1 className="sr-only">{title}</h1>
        )}
        {communityFilter && (
          <p className="inbox-community">Community · {groupCount(visible.length)}</p>
        )}
        {!phone && search}
        {selecting ? <SelectionBar visible={visible} /> : !phone && !communityFilter && tabs}
      </div>
      <div
        className="inbox-list inbox-chats scroll"
        ref={scroller}
        onKeyDown={onListKey}
        onScroll={(event) => {
          const top = event.currentTarget.scrollTop
          const row = list.current?.findItemIndex(top) ?? 0
          const start = filtersHeight + (list.current?.getItemOffset(row) ?? 0)
          if (!inCommunity) listTop.current = { top, row, past: top - start }
        }}
      >
        {/* On a phone it scrolls away with the chats, which leaves more room for those. */}
        {phone && (
          <div className="inbox-filters" ref={measureFilters}>
            {search}
          </div>
        )}
        {!loaded && !loadError && <Skeleton />}
        {!loaded && loadError && (
          <div className="empty">
            <h2>Could not load your chats</h2>
            <p>{loadError}</p>
            <button className="btn" onClick={() => void loadAll()}>
              Try again
            </button>
          </div>
        )}
        {loaded && shut && <LockedAway />}
        {loaded && !shut && items.length === 0 && (
          <div className="empty">
            <h2>{empty.title}</h2>
            <p>{empty.text}</p>
            {filtered && (
              <button className="btn" onClick={backToAll}>
                Show all chats
              </button>
            )}
          </div>
        )}
        {listed && (
          <Virtualizer
            ref={list}
            scrollRef={scroller}
            startMargin={filtersHeight}
            data={items}
            itemSize={phone ? 79 : 62}
            // Without it the first picture is an empty list, until its height is known.
            ssrCount={FIRST_ROWS}
            onScroll={onListScroll}
          >
            {(item) =>
              item.type === 'quiet' ? (
                <QuietRow key={item.id} id={item.id} count={item.count} />
              ) : item.type === 'mail' ? (
                <InboxMailRow
                  key={item.id}
                  id={item.mail}
                  tabbable={item.id === focusKey}
                  onMenu={openMailMenu}
                />
              ) : (
                <Row
                  key={item.id}
                  conversation={item.conversation}
                  tabbable={item.id === focusKey}
                  jump={hints ? jumpNumber(item.at) : 0}
                  onMenu={openMenu}
                />
              )
            }
          </Virtualizer>
        )}
      </div>
      <Health />
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={'mail' in menu.about ? 'Actions for this mail' : `Actions for ${menu.about.title}`}
          onClose={() => setMenu(null)}
        >
          {'mail' in menu.about ? (
            <MailMenu inInbox ids={[menu.about.mail]} close={() => setMenu(null)} />
          ) : (
            <ChatMenu inList conversation={menu.about} close={() => setMenu(null)} />
          )}
        </ContextMenu>
      )}
    </section>
  )
}

/** Fills a tall window. */
const FIRST_ROWS = 20

/** How far from the end the next mail is read. */
const AHEAD = 900

/** 1 to 9 for the chats that Ctrl or Cmd with that number opens, otherwise 0. */
const jumpNumber = (index: number): number => (index < 9 ? index + 1 : 0)

function QuietRow({ id, count }: { id: 'requests' | 'low'; count: number }) {
  const requests = id === 'requests'
  const Icon = requests ? UserPlus : ArrowDownToLine
  const text = requests
    ? `${count} message ${count === 1 ? 'request' : 'requests'}`
    : `${count} low priority ${count === 1 ? 'chat' : 'chats'} with new messages`
  return (
    <div className="row-wrap">
      <button className="row-quiet" onClick={() => useStore.getState().setTab(id)}>
        <span className="row-quiet-icon">
          <Icon size={15} aria-hidden="true" />
        </span>
        <span className="truncate">{text}</span>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
  )
}

/**
 * The list hides a row until it knows its height, which takes a frame or more: long enough to see
 * an empty list first. Until then the rows simply follow each other (`data-first` in shell.css),
 * which gives them the places that they get afterwards.
 */
function showAtOnce(list: HTMLElement): () => void {
  list.dataset.first = ''
  let frame = 0
  const look = (): void => {
    const waits = list.querySelector(':scope > div > div[style*="visibility: hidden"]')
    if (waits && list.scrollTop === 0) frame = requestAnimationFrame(look)
    else delete list.dataset.first
  }
  frame = requestAnimationFrame(look)
  return () => {
    cancelAnimationFrame(frame)
    delete list.dataset.first
  }
}

function Skeleton() {
  const face = useFaceSize()
  return (
    <div className="skeleton" role="status" aria-label="Loading chats">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="row">
          <span className="bone" style={{ width: face, height: face, borderRadius: '50%' }} />
          <span className="row-text">
            <span className="bone" style={{ width: `${40 + ((i * 17) % 30)}%`, height: 12 }} />
            <span className="bone" style={{ width: `${60 + ((i * 23) % 35)}%`, height: 10 }} />
          </span>
        </div>
      ))}
    </div>
  )
}
