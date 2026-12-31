import { Check, CheckCheck, CircleAlert, Clock, Pin } from 'lucide-react'
import { useEffect, useState, type ComponentProps } from 'react'
import type { Message, Receipt } from '@/api/types'
import { Avatar } from '@/components/Avatar'
import { firstNames } from '@/lib/people'
import { formatClock, formatMoment } from '@/lib/time'
import { td } from '@/lib/i18n'
import { ROBOT_CHECK, ROBOT_FLOW } from '@/lib/robotCheck'
import { useStore } from '@/store'
import { HoverCard, useHoverCard } from './HoverCard'
import { SENT } from './sent'
import { useReads } from './useReads'

const MAX_SEEN = 5

const showInfo = (message: Message): void =>
  useStore.getState().openDialog({ type: 'message-info', message })

/** Small faces under a message in a group: who has read up to here. Point at them for names. */
export function SeenBy({ people, message }: { people: Receipt[]; message: Message }) {
  const { card, enter, leave, keep, close } = useHoverCard<true>()
  if (people.length === 0) return null
  const shown = people.slice(0, MAX_SEEN)
  return (
    <>
      <button
        type="button"
        className="seen"
        aria-label={`Seen by ${firstNames(people.map((p) => p.name))}. Show when`}
        onPointerEnter={(event) => enter(event, true)}
        onPointerLeave={leave}
        onClick={() => {
          close()
          showInfo(message)
        }}
      >
        {shown.map((p) => (
          <span key={p.person_id}>
            <Avatar name={p.name} seed={p.person_id} url={p.avatar_url} size={16} />
          </span>
        ))}
        {people.length > MAX_SEEN && <span className="seen-more">+{people.length - MAX_SEEN}</span>}
      </button>
      {card && (
        <ReadCard
          message={message}
          people={people}
          place={card.place}
          onKeep={keep}
          onLeave={leave}
          onClose={close}
        />
      )}
    </>
  )
}

/** Everyone who read the message, also those whose face has moved on to a later one. */
function ReadCard({
  message,
  people,
  ...card
}: { message: Message; people: Receipt[] } & Pick<
  ComponentProps<typeof HoverCard>,
  'place' | 'onKeep' | 'onLeave' | 'onClose'
>) {
  const { reads } = useReads(message)
  const now = Date.now()
  const list = reads && reads.length > 0 ? reads : people
  return (
    <HoverCard
      {...card}
      head={
        <>
          <CheckCheck size={15} aria-hidden="true" />
          Read by {list.length}
        </>
      }
      people={list.map((p) => ({
        id: p.person_id,
        name: p.name,
        avatar_url: p.avatar_url,
        note: p.read_at ? formatMoment(p.read_at, now) : undefined,
      }))}
      onAll={() => showInfo(message)}
    />
  )
}

function useSecondsLeft(until: number | undefined): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (until === undefined) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [until])
  return until === undefined ? 0 : Math.max(0, Math.ceil((until - now) / 1000))
}

/** "Sending in 3 s. Undo", for a message that is still being held back. */
export function HeldLine({ message }: { message: Message }) {
  const txn = message.client_txn_id ?? ''
  const until = useStore((s) => s.held[txn])
  const left = useSecondsLeft(until)
  if (until === undefined) return null
  return (
    <span className="msg-meta held">
      <Clock size={12} aria-hidden="true" />
      Sending in {left} s
      <button type="button" className="link-btn" onClick={() => useStore.getState().undoSend(txn)}>
        Undo
      </button>
    </span>
  )
}

/** Behind the time of your own message: how far it got. Point at it for when it was read. */
export function SentTicks({ message, readAt }: { message: Message; readAt?: number }) {
  // A message that failed says so in a line of its own.
  if (!message.sender.is_me || !message.status || message.status === 'failed') return null
  const { icon: Icon, label } = SENT[message.status]
  const at = message.status === 'read' && readAt ? ` ${formatMoment(readAt, Date.now())}` : ''
  const says = `${label}${at}`
  // Most messages leave within a second, so only a slow one shows that it is on its way.
  if (message.status === 'pending')
    return <Icon size={12} className="tick-mark pending" role="img" aria-label={says} />
  return (
    <button
      type="button"
      className={`tick-mark ${message.status}`}
      tabIndex={-1}
      title={says}
      aria-label={says}
      onClick={() => showInfo(message)}
    >
      <Icon size={14} aria-hidden="true" />
    </button>
  )
}

/** The small line under the last message of a group: time, and for your own message its state. */
export function MetaLine({
  message,
  ticks,
  withState,
  readAt,
  playedAt,
  seenBy,
  showTime = true,
}: {
  message: Message
  /** Show the state as ticks, which are in the bubble when there is one, instead of in words. */
  ticks: boolean
  withState: boolean
  readAt?: number
  playedAt?: number
  seenBy?: Receipt[]
  showTime?: boolean
}) {
  const time = formatClock(message.timestamp)
  if (message.status === 'pending') {
    return message.client_txn_id ? (
      <HeldOr message={message} time={showTime ? time : ''} ticks={ticks} />
    ) : null
  }
  if (message.status === 'failed') return null
  const state = withState && message.sender.is_me ? (playedAt ? 'read' : message.status) : null
  const at = playedAt ?? (state === 'read' ? readAt : undefined)
  const group = !!seenBy && seenBy.length > 0
  // The faces of a group say more than the words; ticks fit beside them.
  const words = state && !group && (!ticks || !!playedAt)
  return (
    <span className="msg-meta">
      {message.pinned_at && (
        <Pin size={11} className="meta-pin" role="img" aria-label="Pinned in this chat" />
      )}
      {showTime && <span className="meta-time">{time}</span>}
      {words && (
        <button type="button" className={`state ${state}`} onClick={() => showInfo(message)}>
          {state === 'sent' ? (
            <Check size={12} aria-hidden="true" />
          ) : (
            <CheckCheck size={12} aria-hidden="true" />
          )}
          {playedAt ? 'Played' : SENT[state].label}
          {at ? ` ${formatMoment(at, Date.now())}` : ''}
        </button>
      )}
      {state && ticks && !playedAt && <SentTicks message={message} readAt={readAt} />}
      {group && <SeenBy people={seenBy} message={message} />}
    </span>
  )
}

function HeldOr({ message, time, ticks }: { message: Message; time: string; ticks: boolean }) {
  const held = useStore((s) => s.held[message.client_txn_id ?? ''] !== undefined)
  // It goes out by itself once the network is back, so say what it waits for.
  const waiting = useStore((s) => {
    const state = s.accounts[message.account_id]?.state
    return state === 'connecting' || state === 'transient_disconnect'
  })
  if (held) return <HeldLine message={message} />
  return (
    <span className="msg-meta">
      {time && <span className="meta-time">{time}</span>}
      {/* Most messages leave within a second, so only a slow one says that it is on its way. */}
      {ticks && !waiting ? (
        <SentTicks message={message} />
      ) : (
        <span key={String(waiting)} className={`state pending ${waiting ? '' : 'slow'}`}>
          {waiting ? 'Waiting for a connection…' : 'Sending…'}
        </span>
      )}
    </span>
  )
}

export function FailedLine({ message }: { message: Message }) {
  const check = (): void => {
    const state = useStore.getState()
    state.setView('add-account')
    void state.startLogin(message.network, ROBOT_FLOW, message.account_id)
  }
  return (
    <span className="msg-failed" role="alert">
      <CircleAlert size={13} aria-hidden="true" />
      <span>Not sent{message.error ? `: ${td(message.error)}` : ''}</span>
      {message.error === ROBOT_CHECK && (
        <button type="button" className="link-btn" onClick={check}>
          Do the check
        </button>
      )}
      {(message.client_txn_id || !message.id.startsWith('pending:')) && (
        <button
          type="button"
          className="link-btn"
          onClick={() => void useStore.getState().retrySend(message)}
        >
          Try again
        </button>
      )}
    </span>
  )
}
