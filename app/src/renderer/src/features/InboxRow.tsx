import { glide, setGlide } from '@/lib/glide'
import { haptic } from '@/lib/haptics'
import { AccountTags } from '@/components/AccountTag'
import {
  BarChart3,
  BellOff,
  CalendarDays,
  Bot,
  Camera,
  ChevronRight,
  Clock,
  Check,
  File as FileIcon,
  MapPin,
  Phone,
  PhoneMissed,
  Mic,
  MoreHorizontal,
  Pin,
  Smile,
  TriangleAlert,
  Video,
  type LucideIcon,
} from 'lucide-react'
import { displayName } from '@/lib/files'
import { reactionLine } from '@/lib/notification'
import { oneLine, type Part } from '@/lib/oneLine'
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
} from 'react'
import type { Label } from '@/api/types'
import { Avatar } from '@/components/Avatar'
import { GroupAvatar } from '@/components/GroupAvatar'
import { OneLine } from '@/components/OneLine'
import { usePhone } from '@/hooks/useNarrow'
import { useFaceSize } from '@/hooks/useFaceSize'
import { useNow } from '@/hooks/useNow'
import { keysOf, showCombo } from '@/lib/hotkeys'
import { formatShortcut, hasMod } from '@/lib/keys'
import { labelsOf } from '@/lib/labels'
import { type Conversation } from '@/lib/merge'
import {
  CHAT_ACTIONS,
  createSwipe,
  known,
  MAX_ROW_ACTIONS,
  SWIPE_AT,
  type ChatGesture,
} from '@/lib/quick'
import { formatRelative, formatWake } from '@/lib/time'
import { touchGesture, type Direction } from '@/lib/touchSwipe'
import type { Reminder } from '@/api/types'
import { useStore } from '@/store'
import { writeNext } from './commands'
import { openRowPhoto, RowPhoto } from './RowPhoto'
import { chatActionLook, chatActionWord, hasOwnWindow, runChatAction } from './chatActions'
import { SENT } from './thread-parts/sent'
import { useSwipeActions, type SwipeAction, type SwipeSides } from './SwipeActions'

const KINDS: [RegExp, LucideIcon][] = [
  [/^Missed (video )?call$/, PhoneMissed],
  [/^(Voice|Video|Group|Incoming( video)?) call$/, Phone],
  [/^Photo\b/, Camera],
  [/^Video\b/, Video],
  [/^(Voice message|Audio)\b/, Mic],
  [/^Sticker\b/, Smile],
  [/^File\b/, FileIcon],
  [/^Poll\b/, BarChart3],
  [/^Location\b/, MapPin],
  [/^Event\b/, CalendarDays],
]

interface Preview {
  /** Who wrote it, in front of the sign for a photo or call. */
  who?: string
  parts: Part[]
  icon?: LucideIcon | null
  /** An AI agent wrote it as itself. */
  agent?: boolean
  sent?: keyof typeof SENT
  suspicious?: boolean
}

function previewOf(c: Conversation, typing: string | undefined): Preview {
  if (typing) return { parts: [{ text: c.kind === 'dm' ? 'typing…' : `${typing} is typing…` }] }
  if (c.lastReaction) return { parts: [{ text: reactionLine(c.lastReaction, c.kind) }] }
  const last = c.lastMessage
  if (!last) return { parts: [] }
  const body = last.text.replace(/\s+/g, ' ').trim()
  const icon = KINDS.find(([pattern]) => pattern.test(body))?.[1] ?? null
  const call = icon === Phone || icon === PhoneMissed
  const who = last.is_me
    ? last.status || call
      ? ''
      : 'You: '
    : c.kind === 'dm'
      ? ''
      : `${(last.sender_name || '').split(' ')[0] ?? ''}: `.replace(/^: $/, '')
  return {
    who: displayName(who),
    parts: oneLine(last.text),
    icon,
    agent: last.agent,
    sent: last.is_me && !call ? last.status : undefined,
    suspicious: last.suspicious,
  }
}

/** In front of your own last message, instead of "You:": how far it got. */
function SentMark({ state }: { state: keyof typeof SENT }) {
  const { icon: Icon, label } = SENT[state]
  return <Icon size={13} className={`row-kind sent ${state}`} aria-label={`You, ${label}`} />
}

/** What a row says about its chat: your draft, or the last thing that happened. */
function PreviewLine({ preview, draft }: { preview: Preview; draft: string | undefined }) {
  const compact = useStore((s) => s.prefs.compact)
  if (draft)
    return (
      <>
        <b className="row-draft">Draft:</b> {draft}
      </>
    )
  const { who, parts, icon: Icon, agent, sent, suspicious } = preview
  return (
    <>
      {sent && <SentMark state={sent} />}
      {suspicious && (
        <TriangleAlert size={12} className="row-kind suspicious" aria-label="May be a trick" />
      )}
      {who}
      {agent && <Bot size={12} className="row-kind" aria-label="Agent" />}
      {Icon && !compact && <Icon size={12} className="row-kind" aria-hidden="true" />}
      <OneLine parts={parts} />
    </>
  )
}

const onPhoto = (event: MouseEvent): boolean =>
  event.target instanceof Element && !!event.target.closest('.row-photo')

interface RowProps {
  conversation: Conversation
  tabbable: boolean
  /** The number that opens this chat, shown while Ctrl or Cmd is held. 0 for none. */
  jump: number
  onMenu: (c: Conversation, x: number, y: number) => void
}

const reminderMaxCache = new WeakMap<Record<string, Reminder>, Map<string, number>>()

function reminderMaxByChat(reminders: Record<string, Reminder>): Map<string, number> {
  let map = reminderMaxCache.get(reminders)
  if (!map) {
    map = new Map()
    for (const id in reminders) {
      const r = reminders[id]!
      const prev = map.get(r.chat_id)
      if (prev === undefined || r.at > prev) map.set(r.chat_id, r.at)
    }
    reminderMaxCache.set(reminders, map)
  }
  return map
}

const HOVER_PRELOAD_MS = 80

export const Row = memo(function Row({ conversation: c, tabbable, jump, onMenu }: RowProps) {
  const active = useStore((s) => s.activeKey === c.key && s.view === 'inbox')
  const cursor = useStore((s) => s.cursorKey === c.key)
  const selected = useStore((s) => s.selected.includes(c.key))
  const [dropping, setDropping] = useState(false)
  const compact = useStore((s) => s.prefs.compact)
  const phone = usePhone()
  const face = useFaceSize()
  const draft = useStore((s) => s.drafts[c.key]?.text)
  const labelsById = useStore((s) => s.labels)
  const typing = useStore((s) => {
    const chatId = c.chatIds.find((id) => s.typing[id])
    return chatId ? s.typing[chatId]?.senderName : undefined
  })
  const now = useNow()
  const reminded = useStore((s) => {
    const map = reminderMaxByChat(s.reminders)
    for (const id of c.chatIds) {
      const at = map.get(id)
      if (at !== undefined && at > now) return true
    }
    return false
  })
  const labels = useMemo(() => labelsOf(c.labels, labelsById), [c.labels, labelsById])
  const said = previewOf(c, typing)
  const draftText = draft?.replace(/\s+/g, ' ').trim()
  // It stands with what happened last, not with a draft or who is typing. A picture of a stranger
  // waits until you open the request.
  const last = c.lastReaction ?? c.lastMessage
  const hidden = !!draftText || !!typing || c.request
  const photo = hidden ? undefined : (last?.photo_url ?? last?.video_url)
  const video = !last?.photo_url
  // The picture itself says more than the sign for one.
  const preview = photo && said.icon === (video ? Video : Camera) ? { ...said, icon: null } : said
  const title = c.title || 'Unnamed chat'
  // On a phone the community has a line of its own, in the place of the second line of the message.
  // Elsewhere it takes what the name of the group leaves.
  // In the list of the community itself it goes without saying.
  const inside = useStore((s) => s.communityFilter !== null)
  const community = compact || inside ? undefined : c.community
  const above = !!community && phone

  const openMenuAt = (x: number, y: number): void => onMenu(c, x, y)
  const onContext = (event: MouseEvent): void => {
    event.preventDefault()
    openMenuAt(event.clientX, event.clientY)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return
    event.preventDefault()
    const box = event.currentTarget.getBoundingClientRect()
    openMenuAt(box.left + 48, box.top + box.height / 2)
  }

  const onClick = (event: MouseEvent): void => {
    const s = useStore.getState()
    const onCommunity = event.target instanceof Element && event.target.closest('.row-community')
    if (
      onCommunity &&
      c.inCommunity &&
      s.selected.length === 0 &&
      !event.shiftKey &&
      !hasMod(event)
    )
      return s.openCommunity(c.inCommunity.id)
    if (onPhoto(event) && last && s.selected.length === 0 && !event.shiftKey && !hasMod(event))
      return void openRowPhoto(last)
    // Once some are selected a plain click goes on selecting, so a slip never loses the rest.
    if (event.shiftKey || hasMod(event) || s.selected.length > 0) {
      haptic()
      s.select(c.key, event.shiftKey)
    } else {
      s.openConversation(c.key)
      writeNext()
    }
  }
  const hasFiles = (event: DragEvent): boolean => event.dataTransfer.types.includes('Files')

  const gesture = (which: ChatGesture): void => {
    if (which !== 'none') runChatAction(c, which)
  }
  const fingers = useSwipeActions(() =>
    swipeSides(c, () => {
      const box = wrap.current?.getBoundingClientRect()
      openMenuAt((box?.right ?? 0) - 8, box?.bottom ?? 0)
    }),
  )
  const wrap = fingers.props.ref
  const [swiped, setSwiped] = useState<Exclude<ChatGesture, 'none'> | null>(null)
  const [side, setSide] = useState<'left' | 'right'>('left')
  const latestGesture = useRef(gesture)
  useEffect(() => {
    latestGesture.current = gesture
  })
  const swipeEnd = useRef<ReturnType<typeof setTimeout>>(undefined)
  const hoverPreload = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(
    () => () => {
      clearTimeout(swipeEnd.current)
      clearTimeout(hoverPreload.current)
    },
    [],
  )
  const showSwipe = (offset: number, bound: (direction: 'left' | 'right') => ChatGesture): void => {
    clearTimeout(swipeEnd.current)
    const el = wrap.current
    if (offset === 0 && el) {
      // The sign stays until the row is back over it.
      const way = glide(SWIPE_AT)
      setGlide(el, way)
      el.classList.add('swipe-back')
      el.classList.remove('swipe-ready')
      el.style.setProperty('--swipe', '0px')
      swipeEnd.current = setTimeout(() => {
        el.classList.remove('swipe-back')
        setSwiped(null)
      }, way.ms)
      return
    }
    el?.classList.remove('swipe-back')
    const direction = offset < 0 ? 'left' : 'right'
    const action = offset === 0 ? 'none' : bound(direction)
    const on = action !== 'none'
    wrap.current?.style.setProperty('--swipe', on ? `${offset}px` : '0px')
    wrap.current?.classList.toggle('swipe-ready', on && Math.abs(offset) >= SWIPE_AT)
    if (on) setSide(direction)
    setSwiped(on ? action : null)
  }
  const swipe = useRef<ReturnType<typeof createSwipe> | null>(null)
  useEffect(() => () => swipe.current?.stop(), [])
  const onWheel = (event: WheelEvent): void => {
    const { rowSwipeLeft, rowSwipeRight } = useStore.getState().prefs
    if (event.shiftKey || event.ctrlKey) return
    if (rowSwipeLeft === 'none' && rowSwipeRight === 'none') return
    const bound = (direction: 'left' | 'right'): ChatGesture => {
      const { prefs } = useStore.getState()
      return direction === 'left' ? prefs.rowSwipeLeft : prefs.rowSwipeRight
    }
    swipe.current ??= createSwipe(
      (offset) => showSwipe(offset, bound),
      (direction) => latestGesture.current(bound(direction)),
    )
    swipe.current.wheel(event.deltaX, event.deltaY)
  }
  const middle = (event: MouseEvent): boolean =>
    event.button === 1 && useStore.getState().prefs.rowMiddleClick !== 'none'

  return (
    <div
      {...fingers.props}
      className={`row-wrap ${compact ? 'compact' : ''} ${dropping ? 'dropping' : ''}`}
      onContextMenu={onContext}
      onWheel={onWheel}
      onMouseDown={(event) => {
        if (middle(event)) event.preventDefault() // no scrolling with the mouse
      }}
      onAuxClick={(event) => {
        if (middle(event)) gesture(useStore.getState().prefs.rowMiddleClick)
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return
        event.preventDefault()
        setDropping(false)
        useStore.getState().dropFiles(c.key, [...event.dataTransfer.files])
      }}
    >
      {fingers.buttons}
      {swiped && <SwipeHint c={c} direction={side} action={swiped} />}
      <button
        className={`row ${active ? 'active' : ''} ${cursor ? 'cursor' : ''} ${c.unread > 0 ? 'unread' : ''} ${selected ? 'selected' : ''}`}
        data-key={c.key}
        tabIndex={tabbable ? 0 : -1}
        aria-current={active || undefined}
        aria-pressed={selected || undefined}
        // Hover intent + half a click ahead: messages are ready before the button comes up.
        onPointerEnter={() => {
          if (useStore.getState().timelines[c.key]) return
          clearTimeout(hoverPreload.current)
          hoverPreload.current = setTimeout(() => {
            useStore.getState().preloadTimeline(c.key)
          }, HOVER_PRELOAD_MS)
        }}
        onPointerLeave={() => clearTimeout(hoverPreload.current)}
        onPointerDown={(event) => {
          clearTimeout(hoverPreload.current)
          if (event.button === 0 && !event.shiftKey && !hasMod(event))
            useStore.getState().preloadTimeline(c.key)
        }}
        onClick={onClick}
        onDoubleClick={(event) => {
          if (!onPhoto(event)) gesture(useStore.getState().prefs.rowDoubleClick)
        }}
        onKeyDown={onKeyDown}
      >
        <span className="row-face">
          {/* The number at the end of the row says it to a screen reader. */}
          {c.unread > 0 && (
            <span className={`mail-dot${c.muted ? ' quiet' : ''}`} aria-hidden="true" />
          )}
          {selected ? (
            <span className="row-check" aria-hidden="true">
              <Check size={compact ? 16 : 20} />
            </span>
          ) : above && c.inCommunity ? (
            <GroupAvatar conversation={c} size={face} />
          ) : (
            <Avatar
              name={title}
              seed={c.contactId ?? c.key}
              url={c.avatarUrl}
              size={face}
              networks={compact ? undefined : c.networks}
            />
          )}
        </span>
        <span className={`row-text${above ? ' in-community' : ''}`}>
          {above && (
            <span className="row-community">
              <bdi className="truncate">{displayName(community)}</bdi>
              <ChevronRight size={12} aria-hidden="true" />
            </span>
          )}
          <span className="row-line">
            <span className="row-name truncate">
              <bdi>{displayName(title)}</bdi>
            </span>
            {community && !above && (
              <span className="row-community truncate" title={community}>
                <bdi>{displayName(community)}</bdi>
              </span>
            )}
            <AccountTags accountIds={c.accountIds} compact={compact} />
            {compact && photo && <RowPhoto key={photo} url={photo} video={video} />}
            {compact && (
              <span className="row-preview truncate">
                <PreviewLine preview={preview} draft={draftText} />
              </span>
            )}
            {compact && <LabelDots labels={labels} />}
            {compact && <Marks c={c} reminded={reminded} />}
            <span className="row-time">
              {jump > 0 ? (
                <span className="kbd" aria-hidden="true">
                  {formatShortcut(['mod', String(jump)])}
                </span>
              ) : (
                <>
                  {c.snoozedUntil !== null ? (
                    <>
                      <Clock size={11} aria-hidden="true" /> {formatWake(c.snoozedUntil, now)}
                    </>
                  ) : (
                    formatRelative(c.lastActivityAt, now)
                  )}
                </>
              )}
            </span>
          </span>
          {!compact && (
            <span className="row-line">
              {photo && <RowPhoto key={photo} url={photo} video={video} />}
              <span className={`row-preview truncate ${typing ? 'typing' : ''}`}>
                <PreviewLine preview={preview} draft={draftText} />
              </span>
              <LabelDots labels={labels} />
              <Marks c={c} reminded={reminded} />
            </span>
          )}
        </span>
      </button>
      <div className="row-tools">
        <RowButtons c={c} />
        <button
          className="icon-btn small"
          aria-label={`Actions for ${title}`}
          title="More"
          tabIndex={-1}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            openMenuAt(box.right - 4, box.bottom + 4)
          }}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
    </div>
  )
})

/** The buttons you chose for a chat in the list. The shortcuts do the same, so Tab skips them. */
function RowButtons({ c }: { c: Conversation }) {
  const chosen = useStore((s) => s.prefs.rowActions)
  const hotkeys = useStore((s) => s.prefs.hotkeys)
  return known(chosen, CHAT_ACTIONS)
    .filter((action) => action !== 'window' || hasOwnWindow())
    .slice(0, MAX_ROW_ACTIONS)
    .map((action) => {
      const { label, icon: Icon, hotkey } = chatActionLook(c, action)
      const keys = hotkey ? showCombo(keysOf(hotkey, hotkeys)) : ''
      return (
        <button
          key={action}
          className="icon-btn small"
          aria-label={label}
          title={keys ? `${label} (${keys})` : label}
          tabIndex={-1}
          onClick={() => runChatAction(c, action)}
        >
          <Icon size={15} />
        </button>
      )
    })
}

/** The buttons that a finger swipes into view: the chosen action first, then what goes well with it. */
function swipeSides(c: Conversation, more: () => void): SwipeSides | null {
  const { prefs, selected } = useStore.getState()
  if (selected.length > 0) return null
  const button = (action: Exclude<ChatGesture, 'none'>): SwipeAction => ({
    id: action,
    label: chatActionWord(c, action),
    icon: chatActionLook(c, action).icon,
    run: () => runChatAction(c, action),
    leaves: action === 'archive',
  })
  const side = (direction: Direction): SwipeAction[] => {
    const first = touchGesture(direction, prefs)
    if (first === 'none') return []
    if (direction === 'left')
      return [button(first), { id: 'more', label: 'More', icon: MoreHorizontal, run: more }]
    return [button(first), button(first === 'pin' ? 'read' : 'pin')]
  }
  return { left: side('left'), right: side('right') }
}

/** What lets go of a swipe on a trackpad will do, in the space the row leaves. */
function SwipeHint(props: {
  c: Conversation
  direction: 'left' | 'right'
  action: Exclude<ChatGesture, 'none'>
}) {
  const { icon: Icon, label } = chatActionLook(props.c, props.action)
  return (
    <span className={`swipe-hint ${props.direction}`} aria-hidden="true">
      <Icon size={17} />
      <span>{label}</span>
    </span>
  )
}

/** Labels as small coloured dots, so every row keeps the same height. The names are in the tooltip. */
function LabelDots({ labels }: { labels: Label[] }) {
  if (labels.length === 0) return null
  return (
    <span className="row-dots" title={labels.map((l) => l.name).join(', ')}>
      {labels.slice(0, 3).map((l) => (
        <span key={l.id} className="label-dot" style={{ background: l.color }} />
      ))}
      <span className="sr-only">Labels: {labels.map((l) => l.name).join(', ')}</span>
    </span>
  )
}

/** Small signs after the preview: pinned, muted, reminder, mention and the unread count. */
function Marks({ c, reminded }: { c: Conversation; reminded: boolean }) {
  return (
    <>
      {c.pinned && <Pin size={12} className="row-muted" aria-label="Pinned" />}
      {reminded && <Clock size={12} className="row-muted" aria-label="Reminder set" />}
      {c.muted && <BellOff size={13} className="row-muted" aria-label="Muted" />}
      {c.mentions > 0 && (
        <span className="count" aria-label={`${c.mentions} mentions`}>
          @
        </span>
      )}
      {c.unread > 0 && (
        <span className={`count ${c.muted ? 'quiet' : ''}`} aria-label={`${c.unread} unread`}>
          {c.unread > 99 ? '99+' : c.unread}
        </span>
      )}
    </>
  )
}
