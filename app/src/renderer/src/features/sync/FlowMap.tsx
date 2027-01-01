import { Problem } from '@/components/Problem'
import {
  Calendar,
  Check,
  Cloud,
  CloudUpload,
  EyeOff,
  Laptop,
  Lock,
  Mail,
  MessageCircle,
  Pencil,
  type LucideIcon,
} from 'lucide-react'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { NetworkBadge } from '@/components/NetworkBadge'
import { BoxMark } from '../mail/BoxMark'
import { useSubmit } from './authKit'
import {
  flows,
  isIn,
  once,
  wires,
  type FlowItem,
  type FlowKind,
  type FlowPlace,
  type FlowState,
  type FlowStream,
  type Wire,
} from './flow'
import { syncError } from './forms'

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
/** This many logos fit beside each other on the drawing of the screen. */
const MARKS = 4
const DRAG = 'text/x-atrium-to-cloud'

const heightOf = ({ top, bottom }: { top: number; bottom: number }) => ({ top, bottom })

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
  hint,
  children,
}: {
  places: readonly FlowPlace[]
  screen: FlowScreen
  /** How to choose what shows, when that is possible here. */
  hint?: string
  /** Above the map, such as the choice of the screen. */
  children?: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<Wire[]>([])
  const [dragged, setDragged] = useState<FlowItem | null>(null)
  const { busy, error, setError, run } = useSubmit()
  // These do not wait for each other, so that you can choose quickly.
  const choose = (what: () => Promise<void>): void => {
    setError(null)
    what().catch((e: unknown) => setError(syncError(e)))
  }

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
      const ports: Parameters<typeof wires>[2] = {}
      for (const el of target.current.querySelectorAll<HTMLElement>('[data-port]'))
        ports[el.dataset.port as FlowKind] = rect(el)
      const rows = [...box.querySelectorAll<HTMLElement>('[data-wire]')].map((el) => ({
        key: el.dataset.wire ?? '',
        state: el.dataset.state as FlowState,
        kind: el.dataset.kind as FlowKind,
        place: Number(el.dataset.place),
        // Beside its title, so that the lines stay clear of what is below it.
        at: el.firstElementChild
          ? { ...rect(el), ...heightOf(rect(el.firstElementChild)) }
          : rect(el),
      }))
      const next = wires(rows, rect(target.current), ports)
      setLines((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
    }
    draw()
    const watch = new ResizeObserver(draw)
    watch.observe(box)
    for (const el of box.querySelectorAll('[data-wire]')) watch.observe(el)
    return () => watch.disconnect()
  }, [places, screen])

  const place = (p: FlowPlace): ReactNode => (
    <Place
      key={p.id}
      place={p}
      index={places.indexOf(p)}
      busy={busy}
      run={run}
      choose={choose}
      dragged={dragged}
      onDrag={setDragged}
    />
  )
  const canPick = places.some((p) =>
    p.streams.some((s) => s.state !== 'off' && s.items.some((i) => i.pick)),
  )
  const clouds = places.filter((p) => p.cloud)
  const own = places.filter((p) => !p.cloud)
  return (
    <section className="flow" id="s-map" aria-label="What shows where">
      {children}
      {hint && canPick && <p className="flow-hint">{hint}</p>}
      <div className={`flow-map${clouds.length && own.length ? ' sides' : ''}`} ref={root}>
        <svg className="flow-lines" aria-hidden="true">
          {lines.map((l, i) => (
            <g key={l.key} data-state={l.state}>
              <path d={l.path} />
              {l.state === 'on' && (
                <path
                  className="flow-run"
                  d={l.path}
                  pathLength={100}
                  style={{ animationDelay: `${(i * -1.3).toFixed(1)}s` }}
                />
              )}
              <circle cx={l.x} cy={l.y} r={4} />
            </g>
          ))}
        </svg>
        <div className="flow-screen">
          <Device places={places} kind={screen.kind} box={target} />
          <div className="flow-about">
            <b>{screen.title}</b>
            <p role="status">{screen.text}</p>
          </div>
        </div>
        {clouds.length > 0 && <div className="flow-places">{clouds.map(place)}</div>}
        {own.length > 0 && <div className="flow-places own">{own.map(place)}</div>}
      </div>
      {error && <Problem text={error} />}
    </section>
  )
}

/** The screen itself, with what comes together on it. The rest of the map says the same in words. */
function Device({
  places,
  kind,
  box,
}: {
  places: readonly FlowPlace[]
  kind: FlowScreen['kind']
  box: Ref<HTMLDivElement>
}) {
  const streams = places.flatMap((p) => p.streams).filter((s) => flows(s) !== 'none')
  const kinds = (Object.keys(KINDS) as FlowKind[]).filter((k) => streams.some((s) => s.kind === k))
  return (
    <div className="flow-device" data-screen={kind} ref={box} aria-hidden="true">
      {kinds.map((k) => {
        const { icon: Icon, title } = KINDS[k]
        const on = streams.filter((s) => s.kind === k && flows(s) === 'on')
        const items = once(on.flatMap((s) => s.items).filter(isIn))
        const marks = items.filter((i) => i.box ?? i.network)
        const rest = marks.length - MARKS
        const plain = marks.length > 0 ? 0 : items.length
        return (
          <div key={k} className="flow-port" data-port={k} data-on={on.length > 0 || undefined}>
            <span className="flow-app">
              <Icon size={15} />
            </span>
            <span className="flow-app-name truncate">{title}</span>
            {plain > 0 && <small className="flow-marks">{plain}</small>}
            {marks.length > 0 && (
              <span className="flow-marks">
                {marks.slice(0, MARKS).map((i) => (
                  <Mark key={i.id} item={i} />
                ))}
                {rest > 0 && <small>+{rest}</small>}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Mark({ item }: { item: FlowItem }) {
  if (item.box) return <BoxMark box={item.box} size={16} />
  return item.network ? <NetworkBadge id={item.network} size={16} /> : null
}

type Run = (what: () => Promise<void>) => Promise<unknown>
type Choose = (what: () => Promise<void>) => void

function Place({
  place,
  index,
  busy,
  run,
  choose,
  dragged,
  onDrag,
}: {
  place: FlowPlace
  index: number
  busy: boolean
  run: Run
  choose: Choose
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
          <span className="flow-note">
            {takes ? 'Drop it here to move it to the Cloud' : place.note}
          </span>
        </div>
        {place.rename && (
          <button
            type="button"
            className="icon-btn flow-rename"
            title={`Rename ${place.name}`}
            aria-label={`Rename ${place.name}`}
            onClick={place.rename}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
        )}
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
          choose={choose}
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
  choose,
  onDrag,
}: {
  stream: FlowStream
  wire: string
  index: number
  place: string
  busy: boolean
  run: Run
  choose: Choose
  onDrag: (item: FlowItem | null) => void
}) {
  const { title, icon: Icon } = KINDS[s.kind]
  const state = flows(s)
  const [all, setAll] = useState(false)
  /** What was just chosen, until that is done. */
  const [wanted, setWanted] = useState<boolean | null>(null)
  const act = s.onChange ? undefined : s.act
  const shown = all ? s.items : s.items.slice(0, NAMES)
  const more = s.items.length - shown.length
  const why = useId()
  return (
    <div
      className="flow-stream"
      data-wire={wire}
      data-kind={s.kind}
      data-state={state}
      data-place={index}
      role="group"
      aria-label={[title, place].join(', ')}
    >
      <div className="flow-head">
        <Icon size={16} aria-hidden="true" />
        <b>{title}</b>
        {!s.onChange && <span className="sr-only">{STATES[state]}</span>}
        {s.onChange && (
          <label className="toggle flow-switch">
            <input
              type="checkbox"
              role="switch"
              aria-label={[title, place].join(', ')}
              aria-describedby={s.why ? why : undefined}
              checked={wanted ?? (s.state === 'on' || s.state === 'ask')}
              disabled={busy}
              onChange={(e) => {
                const on = e.target.checked
                setWanted(on)
                void run(async () => s.onChange?.(on)).finally(() => setWanted(null))
              }}
            />
          </label>
        )}
      </div>
      {s.items.length > 0 && (
        <ul className="flow-items">
          {shown.map((item) => (
            <Item
              key={item.id}
              // A check beside a name says that it shows, which nothing does while this is off.
              item={s.state === 'off' ? { ...item, pick: undefined } : item}
              choose={choose}
              onDrag={onDrag}
            />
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
      {(s.why || act) && (
        <div className="flow-why">
          {s.why && <p id={why}>{s.why}</p>}
          {act && (
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => void run(async () => act.run())}
            >
              {act.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function Item({
  item,
  choose,
  onDrag,
}: {
  item: FlowItem
  choose: Choose
  onDrag: (item: FlowItem | null) => void
}) {
  const mark = <Mark item={item} />
  const name = <bdi className="truncate">{item.name}</bdi>
  const { pick, move, stays } = item
  const drag = move && {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(DRAG, item.id)
      onDrag(item)
    },
    onDragEnd: () => onDrag(null),
  }
  if (pick)
    return (
      <li className="flow-pick">
        <button
          type="button"
          role="checkbox"
          aria-checked={pick.on}
          className="flow-item pick"
          title={pick.on ? `Leave out ${item.name}` : `Show ${item.name} again`}
          {...drag}
          onClick={() => choose(() => pick.set(!pick.on))}
        >
          {mark}
          {name}
          {pick.on ? (
            <Check size={13} aria-hidden="true" />
          ) : (
            <EyeOff size={13} aria-hidden="true" />
          )}
        </button>
        {move && (
          <button
            type="button"
            className="flow-move"
            title={`Move ${item.name} to the Cloud`}
            aria-label={`Move ${item.name} to the Cloud`}
            onClick={move}
          >
            <CloudUpload size={14} aria-hidden="true" />
          </button>
        )}
        {stays && (
          <span className="flow-stays" title={stays}>
            <Lock size={12} aria-hidden="true" />
            <span className="sr-only">{stays}</span>
          </span>
        )}
      </li>
    )
  if (!move)
    return (
      <li className="flow-item" title={stays}>
        {mark}
        {name}
        {stays && (
          <>
            <Lock size={12} aria-hidden="true" />
            <span className="sr-only">{stays}</span>
          </>
        )}
      </li>
    )
  return (
    <li>
      <button
        type="button"
        className="flow-item"
        {...drag}
        title={`Move ${item.name} to the Cloud`}
        onClick={move}
      >
        {mark}
        {name}
        <CloudUpload size={13} aria-hidden="true" />
      </button>
    </li>
  )
}
