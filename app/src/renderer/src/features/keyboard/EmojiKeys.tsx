import {
  Apple,
  Car,
  Clock,
  Dog,
  Flag,
  Heart,
  Lightbulb,
  Search,
  Smile,
  Volleyball,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { favouritesIn } from '@/lib/prefs'
import { useStore } from '@/store'
import { emojiData, emojiSections, readEmoji, RECENT, type EmojiKey } from './emoji'
import { DeleteIcon } from './icons'

const ROWS = 4
/** Drawn together. All of them at once would stop the phone for seconds. */
const COLUMNS = 8
const BLOCK = ROWS * COLUMNS
const HOLD_MS = 420
const TONES = [0, 1, 2, 3, 4, 5]
const ICONS: Record<string, LucideIcon> = {
  'smileys-emotion': Smile,
  'animals-nature': Dog,
  'food-drink': Apple,
  activities: Volleyball,
  'travel-places': Car,
  objects: Lightbulb,
  symbols: Heart,
  flags: Flag,
}

/** Before you used any, those you react with. */
const lastUsed = (): string[] => {
  const recent = recentEmoji()
  if (recent.length > 0) return recent
  return favouritesIn(useStore.getState().prefs.quickReactions, undefined)
}

interface Props {
  /** What is searched for, or null for all of them. */
  query: string | null
  /** The search gets the keys below it, or loses them. */
  onSearch: () => void
  onPick: (emoji: string) => void
  onErase: () => void
}

/** All emoji in the place of the keys, from left to right, as on the keyboard of a phone. */
export function EmojiKeys({ query, onSearch, onPick, onErase }: Props) {
  const [data, setData] = useState<EmojiData | null>(emojiData)
  const [failed, setFailed] = useState(false)
  const [tone, setTone] = useState(skinTone)
  const [held, setHeld] = useState<EmojiEntry | null>(null)
  const [here, setHere] = useState(RECENT)
  const [recent, setRecent] = useState(lastUsed)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (data) return
    readEmoji().then(setData, () => setFailed(true))
  }, [data])

  // Searching, and coming back from it, starts with the ones you used last.
  const searching = query !== null
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = 0
  }, [searching])

  const sections = useMemo(() => (data ? emojiSections(data, recent) : []), [data, recent])
  const found = useMemo<EmojiKey[] | null>(
    () => (data && query ? searchEmoji(data, query, 60).map((entry) => ({ entry })) : null),
    [data, query],
  )

  const pick = (emoji: string): void => {
    rememberEmoji(emoji)
    // Otherwise only the next time: an emoji may not move while you tap it again.
    if (searching) setRecent(lastUsed())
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
    const first = box?.querySelector<HTMLElement>('[data-section]')
    if (box && section) box.scrollLeft = section.offsetLeft - (first?.offsetLeft ?? 0)
  }

  return (
    <div className="keys-emoji" data-searching={searching || undefined}>
      <button type="button" className="keys-search" onClick={onSearch}>
        <Search size={20} aria-hidden="true" />
        {query ? <span>{query}</span> : <span className="hint">Search emoji</span>}
        {searching && <i aria-hidden="true" />}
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
                <Block keys={found} tone={tone} rows={1} onPick={pick} onHold={setHeld} />
              )
            : sections.map((s) => (
                <section key={s.id} data-section={s.id} aria-label={s.name}>
                  {Array.from({ length: Math.ceil(s.keys.length / BLOCK) }, (_, i) => (
                    <Block
                      key={i}
                      keys={s.keys.slice(i * BLOCK, (i + 1) * BLOCK)}
                      tone={tone}
                      rows={searching ? 1 : ROWS}
                      onPick={pick}
                      onHold={setHeld}
                    />
                  ))}
                </section>
              ))}
        </div>
      )}
      {!searching && (
        <div className="keys-groups">
          {sections.map((s) => {
            const Icon = ICONS[s.id] ?? Clock
            return (
              <button
                type="button"
                key={s.id}
                aria-label={s.name}
                aria-current={here === s.id || undefined}
                onClick={() => jump(s.id)}
              >
                <Icon size={20} aria-hidden="true" />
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
  keys: EmojiKey[]
  tone: number
  rows: number
  onPick: (emoji: string) => void
  onHold: (entry: EmojiEntry) => void
}) {
  const { keys, tone, rows, onPick, onHold } = props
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
        width: `calc(var(--emoji-cell) * ${Math.ceil(keys.length / rows)})`,
      }}
    >
      {near &&
        keys.map(({ entry, emoji = withSkin(entry, tone) }) => (
          <button
            type="button"
            key={emoji}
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
            onClick={() => !held.current && onPick(emoji)}
          >
            {emoji}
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
