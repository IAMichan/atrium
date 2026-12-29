import { Clock } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { GROUP_ICONS } from '@/components/EmojiGrid'
import { Tick } from '@/components/Tick'
import {
  recentEmoji,
  rememberEmoji,
  searchEmoji,
  setSkinTone,
  skinTone,
  withSkin,
  type EmojiData,
  type EmojiEntry,
} from '@/lib/emoji'
import { haptic } from '@/lib/haptics'
import { emojiData, readEmoji } from './emoji'
import { DeleteIcon } from './icons'

const ROWS = 5
/** Drawn together. All of them at once would stop the phone for seconds. */
const COLUMNS = 6
const BLOCK = ROWS * COLUMNS
const HOLD_MS = 420
const TONES = [0, 1, 2, 3, 4, 5]
const RECENT = 'recent'

interface Section {
  id: string
  name: string
  entries: EmojiEntry[]
}

interface Props {
  /** What is searched for, or null for all of them. */
  query: string | null
  /** The search gets the keys below it, or loses them. */
  onSearch: () => void
  onPick: (emoji: string) => void
  onLetters: () => void
  onErase: () => void
}

/** All emoji in the place of the keys, from left to right, as on the keyboard of a phone. */
export function EmojiKeys({ query, onSearch, onPick, onLetters, onErase }: Props) {
  const [data, setData] = useState<EmojiData | null>(emojiData)
  const [failed, setFailed] = useState(false)
  const [tone, setTone] = useState(skinTone)
  const [held, setHeld] = useState<EmojiEntry | null>(null)
  const [here, setHere] = useState(RECENT)
  const [recent] = useState(recentEmoji)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (data) return
    readEmoji().then(setData, () => setFailed(true))
  }, [data])

  const sections = useMemo<Section[]>(() => {
    if (!data) return []
    const groups = data.groups.map((g) => ({ id: g.key, name: g.name, entries: g.entries }))
    if (recent.length === 0) return groups
    const byEmoji = new Map(data.all.map((e) => [e.emoji, e]))
    const entries = recent.map(
      (emoji) =>
        byEmoji.get(emoji) ?? { emoji, label: emoji, tags: [], group: 0, skins: [], codes: [] },
    )
    return [{ id: RECENT, name: 'Recent', entries }, ...groups]
  }, [data, recent])
  const found = useMemo(() => (data && query ? searchEmoji(data, query, 60) : null), [data, query])

  const pick = (emoji: string): void => {
    rememberEmoji(emoji)
    onPick(emoji)
  }
  const onScroll = (): void => {
    const box = scroller.current
    if (!box) return
    const all = [...box.querySelectorAll<HTMLElement>('[data-section]')]
    const at = all.findLast((s) => s.offsetLeft <= box.scrollLeft + 40)
    if (at?.dataset.section) setHere(at.dataset.section)
  }
  const jump = (id: string): void => {
    const box = scroller.current
    const section = box?.querySelector<HTMLElement>(`[data-section="${id}"]`)
    if (box && section) box.scrollLeft = section.offsetLeft
  }

  return (
    <div className="keys-emoji" data-searching={query !== null || undefined}>
      <button type="button" className="keys-search" onClick={onSearch}>
        {query ? <span>{query}</span> : <span className="hint">Search emoji</span>}
        {query !== null && <i aria-hidden="true" />}
      </button>
      {held ? (
        <div className="keys-tones" role="group" aria-label="Skin tone">
          {TONES.map((t) => (
            <button
              type="button"
              key={t}
              onClick={() => {
                setTone(t)
                setSkinTone(t)
                setHeld(null)
                pick(withSkin(held, t))
              }}
            >
              {withSkin(held, t)}
              <Tick />
            </button>
          ))}
        </div>
      ) : failed ? (
        <p className="keys-note">Could not load the emoji list. Close this and try again.</p>
      ) : found?.length === 0 ? (
        <p className="keys-note">No emoji for “{query}”.</p>
      ) : (
        <div className="keys-emoji-scroll" ref={scroller} onScroll={onScroll}>
          {found
            ? found.length > 0 && (
                <Block entries={found} tone={tone} rows={1} onPick={pick} onHold={setHeld} />
              )
            : sections.map((s) => (
                <section key={s.id} data-section={s.id} aria-label={s.name}>
                  {Array.from({ length: Math.ceil(s.entries.length / BLOCK) }, (_, i) => (
                    <Block
                      key={i}
                      entries={s.entries.slice(i * BLOCK, (i + 1) * BLOCK)}
                      tone={tone}
                      rows={query === null ? ROWS : 1}
                      onPick={pick}
                      onHold={setHeld}
                    />
                  ))}
                </section>
              ))}
        </div>
      )}
      {query === null && (
        <div className="keys-groups">
          <button type="button" className="keys-letters" onClick={onLetters}>
            ABC
          </button>
          {sections.map((s) => {
            const Icon = GROUP_ICONS[s.id] ?? Clock
            return (
              <button
                type="button"
                key={s.id}
                aria-label={s.name}
                aria-current={here === s.id || undefined}
                onClick={() => jump(s.id)}
              >
                <Icon size={19} aria-hidden="true" />
              </button>
            )
          })}
          <EraseButton onErase={onErase} />
        </div>
      )}
    </div>
  )
}

function Block(props: {
  entries: EmojiEntry[]
  tone: number
  rows: number
  onPick: (emoji: string) => void
  onHold: (entry: EmojiEntry) => void
}) {
  const { entries, tone, rows, onPick, onHold } = props
  const [near, setNear] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** Holding it opened the skin tones, so letting go picks nothing. */
  const held = useRef(false)

  useEffect(() => {
    if (near || !box.current) return
    const observer = new IntersectionObserver(
      (seen) => seen.some((s) => s.isIntersecting) && setNear(true),
      { root: box.current.closest('.keys-emoji-scroll'), rootMargin: '0px 400px' },
    )
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [near])
  useEffect(() => () => clearTimeout(timer.current), [])

  const release = (): void => clearTimeout(timer.current)
  return (
    <div
      className="keys-block"
      ref={box}
      style={{
        gridTemplateRows: `repeat(${rows}, 1fr)`,
        width: `calc(var(--emoji-cell) * ${Math.ceil(entries.length / rows)})`,
      }}
    >
      {near &&
        entries.map((entry) => (
          <button
            type="button"
            key={entry.emoji}
            aria-label={entry.label}
            onPointerDown={() => {
              held.current = false
              if (entry.skins.length === 0) return
              timer.current = setTimeout(() => {
                held.current = true
                haptic()
                onHold(entry)
              }, HOLD_MS)
            }}
            onPointerUp={release}
            onPointerCancel={release}
            onPointerLeave={release}
            onClick={() => !held.current && onPick(withSkin(entry, tone))}
          >
            {withSkin(entry, tone)}
            <Tick />
          </button>
        ))}
    </div>
  )
}

/** Goes on while you hold it. */
function EraseButton({ onErase }: { onErase: () => void }) {
  const timer = useRef<ReturnType<typeof setInterval>>(undefined)
  const erase = useRef(onErase)
  useEffect(() => {
    erase.current = onErase
  })
  const stop = (): void => clearInterval(timer.current)
  useEffect(() => stop, [])
  return (
    <button
      type="button"
      aria-label="Delete"
      onPointerDown={() => {
        erase.current()
        stop()
        timer.current = setInterval(() => erase.current(), 130)
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
    >
      <DeleteIcon />
      <Tick />
    </button>
  )
}
