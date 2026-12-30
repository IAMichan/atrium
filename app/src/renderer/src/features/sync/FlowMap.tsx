import {
  Calendar,
  Cloud,
  CloudUpload,
  Laptop,
  Lock,
  Mail,
  MessageCircle,
  Monitor,
  Smartphone,
  type LucideIcon,
} from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { NetworkBadge } from '@/components/NetworkBadge'
import { BoxMark } from '../mail/BoxMark'
import { Problem } from '../settings-parts/kit'
import { useSubmit } from './authKit'
import {
  wires,
  type FlowItem,
  type FlowKind,
  type FlowPlace,
  type FlowState,
  type FlowStream,
  type Wire,
} from './flow'

const KINDS: Record<FlowKind, { title: string; icon: LucideIcon }> = {
  chats: { title: 'Chats', icon: MessageCircle },
  mail: { title: 'Mail', icon: Mail },
  calendars: { title: 'Calendars', icon: Calendar },
}

/** For a screen reader, which does not see the lines. */
const STATES: Record<FlowState, string> = {
  on: 'Shows here',
  off: 'Does not show here',
  ask: 'Needs something from you',
  none: 'Nothing here',
}

/** This many names fit before the rest goes behind a button. */
const NAMES = 6
const DRAG = 'text/x-atrium-to-cloud'

export interface FlowScreen {
  kind: 'phone' | 'computer'
  title: string
  /** What shows there, in one or two sentences. */
  text: string
}

/** A map of what is where, with a line to the screen for everything that shows on it. */
export function FlowMap({
  places,
  screen,
  children,
}: {
  places: readonly FlowPlace[]
  screen: FlowScreen
  /** Above the map, such as the choice of the screen. */
  children?: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<Wire[]>([])
  const [dragged, setDragged] = useState<FlowItem | null>(null)
  const { busy, error, run } = useSubmit()

  useLayoutEffect(() => {
    const box = root.current
    if (!box) return
    const draw = (): void => {
      const from = box.getBoundingClientRect()
      // The app can be zoomed, and then these are not the pixels that the drawing counts in.
      const zoom = from.width / box.offsetWidth || 1
      const rect = (el: Element) => {
        const r = el.getBoundingClientRect()
        const of = (n: number, start: number): number => Math.round((n - start) / zoom)
        return {
          left: of(r.left, from.left),
          right: of(r.right, from.left),
          top: of(r.top, from.top),
          bottom: of(r.bottom, from.top),
        }
      }
      if (!target.current) return
      const rows = [...box.querySelectorAll<HTMLElement>('[data-wire]')].map((el) => ({
        key: el.dataset.wire ?? '',
        state: el.dataset.state as FlowState,
        place: Number(el.dataset.place),
        at: rect(el),
      }))
      const next = wires(rows, rect(target.current))
      setLines((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
    }
    draw()
    const watch = new ResizeObserver(draw)
    watch.observe(box)
    for (const el of box.querySelectorAll('[data-wire]')) watch.observe(el)
    return () => watch.disconnect()
  }, [places, screen])

  const ScreenIcon = screen.kind === 'phone' ? Smartphone : Monitor
  return (
    <section className="flow" id="s-map" aria-label="What shows where">
      {children}
      <div className="flow-map" ref={root}>
        <svg className="flow-lines" aria-hidden="true">
          {lines.map((l) => (
            <g key={l.key} data-state={l.state}>
              <path d={l.path} />
              {l.state === 'on' && <path className="flow-run" d={l.path} pathLength={100} />}
              <circle cx={l.x} cy={l.y} r={4} />
            </g>
          ))}
        </svg>
        <div className="flow-screen" ref={target}>
          <ScreenIcon size={28} strokeWidth={1.5} aria-hidden="true" />
          <b>{screen.title}</b>
          <p role="status">{screen.text}</p>
        </div>
        <div className="flow-places">
          {places.map((p, i) => (
            <Place
              key={p.id}
              place={p}
              index={i}
              busy={busy}
              run={run}
              dragged={dragged}
              onDrag={setDragged}
            />
          ))}
        </div>
      </div>
      {error && <Problem text={error} />}
    </section>
  )
}

type Run = (what: () => Promise<void>) => Promise<unknown>

function Place({
  place,
  index,
  busy,
  run,
  dragged,
  onDrag,
}: {
  place: FlowPlace
  index: number
  busy: boolean
  run: Run
  dragged: FlowItem | null
  onDrag: (item: FlowItem | null) => void
}) {
  const Icon = place.cloud ? Cloud : Laptop
  const [over, setOver] = useState(false)
  const takes = place.cloud && !place.away && !!dragged
  const title = useId()
  const shown = place.streams.filter((s) => s.state !== 'none' || s.why)
  return (
    <article
      className={`flow-place${place.away ? ' away' : ''}${takes ? ' takes' : ''}${takes && over ? ' over' : ''}`}
      aria-labelledby={title}
      onDragOver={(e: DragEvent) => {
        if (!takes) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!takes) return
        e.preventDefault()
        setOver(false)
        onDrag(null)
        dragged.move?.()
      }}
    >
      <header>
        <span className="flow-icon">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div>
          <h3 id={title}>
            <bdi>{place.name}</bdi>
          </h3>
          <span>{takes ? 'Drop it here to move it to the Cloud' : place.note}</span>
        </div>
      </header>
      {shown.length === 0 && (
        <div className="flow-stream">
          <p className="flow-why">Nothing is connected here yet.</p>
        </div>
      )}
      {shown.map((s) => (
        <Stream
          key={s.kind}
          stream={s}
          wire={`${place.id}:${s.kind}`}
          index={index}
          place={place.name}
          busy={busy}
          run={run}
          onDrag={onDrag}
        />
      ))}
    </article>
  )
}

function Stream({
  stream: s,
  wire,
  index,
  place,
  busy,
  run,
  onDrag,
}: {
  stream: FlowStream
  wire: string
  index: number
  place: string
  busy: boolean
  run: Run
  onDrag: (item: FlowItem | null) => void
}) {
  const { title, icon: Icon } = KINDS[s.kind]
  const [all, setAll] = useState(false)
  const shown = all ? s.items : s.items.slice(0, NAMES)
  const more = s.items.length - shown.length
  const why = useId()
  return (
    <div
      className="flow-stream"
      data-wire={wire}
      data-state={s.state}
      data-place={index}
      role="group"
      aria-label={[title, place].join(', ')}
    >
      <div className="flow-head">
        <Icon size={16} aria-hidden="true" />
        <b>{title}</b>
        {!s.onChange && <span className="sr-only">{STATES[s.state]}</span>}
        {s.onChange && (
          <label className="toggle flow-switch">
            <input
              type="checkbox"
              role="switch"
              aria-label={[title, place].join(', ')}
              aria-describedby={s.why ? why : undefined}
              checked={s.state === 'on' || s.state === 'ask'}
              disabled={busy}
              onChange={(e) => {
                const on = e.target.checked
                void run(async () => s.onChange?.(on))
              }}
            />
          </label>
        )}
      </div>
      {s.items.length > 0 && (
        <ul className="flow-items">
          {shown.map((item) => (
            <Item key={item.id} item={item} onDrag={onDrag} />
          ))}
          {more > 0 && (
            <li>
              <button type="button" className="flow-item" onClick={() => setAll(true)}>
                {more} more
              </button>
            </li>
          )}
        </ul>
      )}
      {(s.why || s.act) && (
        <div className="flow-why">
          {s.why && <p id={why}>{s.why}</p>}
          {s.act && (
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => void run(async () => s.act?.run())}
            >
              {s.act.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Item({ item, onDrag }: { item: FlowItem; onDrag: (item: FlowItem | null) => void }) {
  const mark = item.box ? (
    <BoxMark box={item.box} size={16} />
  ) : item.network ? (
    <NetworkBadge id={item.network} size={16} />
  ) : null
  const name = <bdi className="truncate">{item.name}</bdi>
  if (!item.move)
    return (
      <li className="flow-item" title={item.stays}>
        {mark}
        {name}
        {item.stays && (
          <>
            <Lock size={12} aria-hidden="true" />
            <span className="sr-only">{item.stays}</span>
          </>
        )}
      </li>
    )
  return (
    <li>
      <button
        type="button"
        className="flow-item"
        draggable
        title={`Move ${item.name} to the Cloud`}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(DRAG, item.id)
          onDrag(item)
        }}
        onDragEnd={() => onDrag(null)}
        onClick={item.move}
      >
        {mark}
        {name}
        <CloudUpload size={13} aria-hidden="true" />
      </button>
    </li>
  )
}
