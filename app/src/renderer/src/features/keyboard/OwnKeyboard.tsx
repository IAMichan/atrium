import '@/styles/rest-css.css'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { Tick } from '@/components/Tick'
import { haptic, hapticsAllowed, hapticsBy, hapticSwitch, watchAllowed } from '@/lib/haptics'
import { dateLocale, voiceLanguage } from '@/lib/i18n'
import { rememberEmoji } from '@/lib/emoji'
import { coverWithKeys } from '@/lib/ownKeys'
import { useStore } from '@/store'
import { followChat, type OpenChat } from './chat'
import { useDictation } from './dictation'
import { emojiFor, readEmoji } from './emoji'
import { phrases, readHistory } from './history'
import { EmojiKeys } from './EmojiKeys'
import { OwnField, PageField } from './field'
import {
  CapsIcon,
  DeleteIcon,
  MicIcon,
  PasteIcon,
  ReturnIcon,
  ShiftIcon,
  SmileIcon,
  WideIcon,
} from './icons'
import { KEYS, ROWS, type Key } from './layout'
import { setKeyboardOptions, useKeyboardOptions, type KeyboardOptions } from './options'
import { pasteInto, useCanPaste } from './paste'
import { repliesTo } from './replies'
import { playKey } from './sound'
import { capitalOf, Touches, type Bubble } from './touches'
import { keepLearned, loadWords, words } from './wordStore'
import { Writer, type Suggestion } from './writer'

const HOLD_MS = 420
/** How much of a swipe stays in sight behind the finger. */
const TRAIL = 40

/** As a letter: Safari would make an emoji of the arrow alone. */
const BACK = '↩\uFE0E '

type Panel = 'keys' | 'emoji' | 'search'

/**
 * A keyboard of Atrium itself, as on an iPhone. An iPhone puts a bar with arrows above its own
 * keyboard in a web app, and there is no way to take that away; this one comes without. The field
 * stays the one of the page and keeps the focus. See docs/web.md for what it cannot do.
 */
export function OwnKeyboard({ field }: { field: HTMLTextAreaElement | HTMLInputElement }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const [panel, setPanel] = useState<Panel>('keys')
  const [menu, setMenu] = useState(false)
  const options = useKeyboardOptions()
  const root = useRef<HTMLDivElement>(null)
  const trail = useRef<SVGPolylineElement>(null)

  const page = useMemo(() => new PageField(field), [field])
  const chat = useRef<OpenChat | null>(null)
  const search = useMemo(() => new OwnField(false, true, redraw), [])
  const writer = useMemo(
    () =>
      new Writer(page, {
        words,
        options: useKeyboardOptions.getState,
        emojiFor,
        replies: () => {
          const asked = chat.current?.asked
          return asked ? repliesTo(asked, words.isDutch ? 'nl' : 'en') : []
        },
        phraseFor: (before, typed) => phrases.after(before, typed),
        locale: dateLocale,
        changed: redraw,
        learned: keepLearned,
      }),
    // Another field is given to the same writer, below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const finish = useRef<() => void>(() => undefined)
  const touches = useMemo(
    () =>
      new Touches({
        writer,
        options: useKeyboardOptions.getState,
        onReturn: () => finish.current(),
        ticksOnLift: () => hapticsAllowed() && hapticsBy() === 'switch',
        onPress: () => {
          if (useKeyboardOptions.getState().sound) playKey()
          // An iPhone ticks by the label over the keys, below.
          if (hapticsBy() === 'vibrate') haptic()
        },
        changed: redraw,
        onSwipe: (way) =>
          trail.current?.setAttribute(
            'points',
            way
              .slice(-TRAIL)
              .map((p) => p.map(Math.round).join())
              .join(' '),
          ),
      }),
    [writer],
  )
  useEffect(() => () => touches.cancel(), [touches])

  useEffect(() => {
    let leave: (() => void) | undefined
    let gone = false
    void loadWords().then(() => {
      if (gone) return
      void readHistory().then(() => !gone && writer.refresh())
      leave = followChat(field, (open) => {
        chat.current = open
        words.useChat(open)
        writer.refresh()
      })
    })
    void readEmoji().then(
      () => writer.refresh(),
      () => undefined,
    )
    return () => {
      gone = true
      leave?.()
    }
  }, [writer, field])
  useEffect(() => {
    words.languages = options.languages
    writer.refresh()
  }, [writer, options])

  const show = useCallback(
    (next: Panel): void => {
      touches.cancel()
      setPanel(next)
      setMenu(false)
      if (next === 'search') search.text = ''
      search.select(0)
      writer.use(next === 'search' ? search : page)
    },
    [touches, writer, search, page],
  )
  useEffect(() => show('keys'), [show])

  // The cursor can be put somewhere else, and Send empties the field.
  useEffect(() => {
    const look = (): void => writer.look()
    document.addEventListener('selectionchange', look)
    field.addEventListener('select', look)
    field.addEventListener('input', look)
    return () => {
      document.removeEventListener('selectionchange', look)
      field.removeEventListener('select', look)
      field.removeEventListener('input', look)
    }
  }, [writer, field])

  useLayoutEffect(() => {
    const box = root.current
    if (!box) return
    const measure = (): void => coverWithKeys(box.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => {
      observer.disconnect()
      coverWithKeys(0)
    }
  }, [])

  useEffect(() => {
    finish.current = () => {
      if (panel === 'search') return show('emoji')
      writer.finishWord()
      if (!page.press('Enter')) return
      if (page.lines) return writer.newLine()
      if (field.form) field.form.requestSubmit()
      field.blur()
    }
  })

  const dictation = useDictation({
    field,
    // With both on, the one that this chat is in.
    language: () => {
      if (options.languages !== 'both') return options.languages
      return words.ready ? (words.isDutch ? 'nl' : 'en') : voiceLanguage
    },
    onText: (text) => writer.insertSaid(text),
    // Not by React: it changes twenty times a second.
    onLevel: (level) => root.current?.style.setProperty('--level', level.toFixed(2)),
  })

  const version = useAfterPaint(writer.version)
  const suggestions = useMemo(
    () => (panel === 'keys' ? writer.suggestions() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [panel, writer, version],
  )
  // Known before the next finger comes down: at the start of a word every word counts.
  useEffect(() => {
    if (panel === 'keys' && writer.layer === 'letters') writer.keyCosts()
  }, [panel, writer, version])
  const emoji = panel !== 'keys'
  const canPaste = useCanPaste(panel === 'keys' && options.suggest && writer.isEmpty)
  return createPortal(
    <div
      ref={root}
      className="own-keys"
      role="group"
      aria-label="Keyboard"
      data-hand={options.hand ?? undefined}
      // The field keeps the focus.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="keys-main">
        {emoji && (
          <EmojiKeys
            query={panel === 'search' ? search.text : null}
            onSearch={() => show('search')}
            onErase={() => writer.erase()}
            onPick={(picked) => {
              if (panel === 'search') show('emoji')
              writer.insert(picked)
            }}
          />
        )}
        {panel === 'keys' && dictation.on && (
          <div className="keys-suggest keys-heard" role="status">
            <i aria-hidden="true" />
            {dictation.sofar ? (
              <span dir="auto">
                <bdi>{dictation.sofar}</bdi>
              </span>
            ) : (
              <span>{dictation.working ? 'Writing down what you said…' : 'Say something…'}</span>
            )}
          </div>
        )}
        {panel === 'keys' && !dictation.on && options.suggest && (
          <Suggestions
            items={suggestions}
            onPaste={
              canPaste
                ? () => {
                    if (options.sound) playKey()
                    void pasteInto(field, (text) => writer.insert(text))
                  }
                : null
            }
            onPick={(s) => {
              if (options.sound) playKey()
              if (s.kind === 'emoji') rememberEmoji(s.text)
              writer.choose(s)
            }}
          />
        )}
        {panel !== 'emoji' && (
          <Keys writer={writer} touches={touches} options={options} back={panel === 'search'}>
            <svg className="keys-trail" aria-hidden="true">
              <polyline ref={trail} />
            </svg>
          </Keys>
        )}
      </div>
      {options.hand && (
        <button
          type="button"
          className="keys-wide"
          aria-label="Full width"
          onClick={() => setKeyboardOptions({ hand: null })}
        >
          <WideIcon />
        </button>
      )}
      <div className="keys-foot">
        <FaceButton
          emoji={emoji}
          onTap={() => show(emoji ? 'keys' : 'emoji')}
          onHold={() => setMenu(true)}
        />
        <button
          type="button"
          className={dictation.on ? 'on' : ''}
          aria-label="Dictate"
          aria-pressed={dictation.on}
          onClick={() => {
            if (emoji) show('keys')
            dictation.toggle()
          }}
        >
          <MicIcon />
          <Tick />
        </button>
      </div>
      {menu && <KeyboardMenu options={options} onClose={() => setMenu(false)} />}
    </div>,
    document.body,
  )
}

/** Follows a number once the screen shows what changed with it, for work that can wait for that. */
function useAfterPaint(now: number): number {
  const [painted, setPainted] = useState(now)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setPainted(now))
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [now])
  return painted
}

/** Whole sentences take the room there is. Words always have three places, so they do not jump. */
const SENTENCES = new Set<Suggestion['kind']>(['answer', 'back', 'reply'])
const COLUMNS = [0, 1, 2]

function Suggestions(props: {
  items: Suggestion[]
  onPick: (s: Suggestion) => void
  /** Takes the first place while there is something to paste. */
  onPaste: (() => void) | null
}) {
  const { items, onPick, onPaste } = props
  const fill = items.length > 0 && !items.some((s) => SENTENCES.has(s.kind))
  return (
    <div className="keys-suggest">
      {onPaste && (
        // Without a tick: an iPhone only lets a page read the clipboard right in the tap itself.
        <button type="button" className="paste" onClick={onPaste}>
          <PasteIcon />
          Paste
        </button>
      )}
      {COLUMNS.slice(0, onPaste ? 2 : 3).map((i) => {
        const s = items[i]
        if (!s) return fill && <span key={i} />
        // By place: only the text changes at a letter, not the button.
        return (
          <button
            type="button"
            key={i}
            className={s.first ? 'first' : s.kind === 'phrase' ? 'phrase' : ''}
            onClick={() => onPick(s)}
          >
            {(s.kind === 'undo' || s.kind === 'back') && BACK}
            {s.typed ? `“${s.text}”` : (s.label ?? s.text)}
            <Tick />
          </button>
        )
      })}
    </div>
  )
}

function Keys(props: {
  writer: Writer
  touches: Touches
  options: KeyboardOptions
  /** Return goes back to all emoji. */
  back: boolean
  children: React.ReactNode
}) {
  const { writer, touches, options, back } = props
  const { layer, shift } = writer
  const pressed = touches.pressed
  const ticks = useSyncExternalStore(watchAllowed, hapticsAllowed) && hapticsBy() === 'switch'
  const place = (e: { clientX: number; clientY: number }, box: DOMRect): [number, number] => [
    e.clientX - box.left,
    e.clientY - box.top,
  ]
  const area = useRef<HTMLLabelElement>(null)
  /** Of the keys: what takes the touches is a little larger. */
  const boxOf = (el: HTMLElement): DOMRect => (el.parentElement ?? el).getBoundingClientRect()

  // Not on an iPhone: without the click after a tap nothing would tick.
  useEffect(() => {
    const el = area.current
    if (!el || ticks) return
    const hold = (event: TouchEvent): void => event.preventDefault()
    el.addEventListener('touchstart', hold, { passive: false })
    return () => el.removeEventListener('touchstart', hold)
  }, [ticks])

  const down = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button) return
    event.preventDefault()
    const el = event.currentTarget
    if (el.hasPointerCapture(event.pointerId) === false) el.setPointerCapture(event.pointerId)
    const box = boxOf(el)
    touches.down(event.pointerId, ...place(event, box), box)
  }
  const move = (event: ReactPointerEvent<HTMLElement>): void => {
    const box = boxOf(event.currentTarget)
    const between = event.nativeEvent.getCoalescedEvents?.() ?? []
    const points = between.length > 0 ? between : [event]
    touches.move(
      event.pointerId,
      points.map((p) => place(p, box)),
    )
  }
  const last = back ? 'return' : writer.lines ? 'line' : 'done'
  return (
    <div className="keys-rows" data-cursor={touches.movesCursor || undefined}>
      {KEYS[layer].map((key) => (
        <KeyCap
          key={`${layer} ${key.id}`}
          item={key}
          pressed={pressed.includes(key.id)}
          shift={shift}
          layer={layer}
          both={options.languages === 'both'}
          last={last}
          dim={key.action === 'return' && writer.isEmpty}
        />
      ))}
      {props.children}
      <label
        ref={area}
        className="keys-touch"
        htmlFor={ticks ? hapticSwitch() : undefined}
        onPointerDown={down}
        onPointerMove={move}
        // Not at the click, which is what ticks: that comes 35 ms later, and in fast typing not at all.
        onPointerUp={(e) => touches.up(e.pointerId)}
        onPointerCancel={(e) => touches.cancel(e.pointerId)}
      />
      {touches.bubbles.map(({ bubble, on }, place) => (
        <KeyBubble key={place} bubble={bubble} on={on} />
      ))}
    </div>
  )
}

const NAMES: Record<Exclude<Key['action'], 'char'>, string> = {
  shift: 'Shift',
  more: 'More characters',
  delete: 'Delete',
  layer: 'Numbers and characters',
  space: 'Space',
  return: 'Return',
}

const KeyCap = memo(function KeyCap(props: {
  item: Key
  pressed: boolean
  shift: Writer['shift']
  layer: Writer['layer']
  both: boolean
  last: 'line' | 'done' | 'return'
  dim: boolean
}) {
  const { item, pressed, shift, layer, both, last, dim } = props
  const { action } = item
  const letters = layer === 'letters'
  const face = (): React.ReactNode => {
    if (action === 'char') return letters && shift ? capitalOf(item.id) : item.id
    if (action === 'shift') return shift === 2 ? <CapsIcon /> : <ShiftIcon on={shift === 1} />
    if (action === 'more') return layer === 'numbers' ? '#+=' : '123'
    if (action === 'delete') return <DeleteIcon />
    if (action === 'layer') return letters ? '123' : 'ABC'
    if (action === 'space') return both ? 'NL EN' : null
    return last === 'line' ? <ReturnIcon /> : last === 'done' ? 'Done' : 'Back'
  }
  return (
    <div
      className={`key ${action}${dim ? ' dim' : ''}${pressed ? ' pressed' : ''}`}
      role="button"
      aria-label={action === 'char' ? item.id : NAMES[action]}
      aria-pressed={action === 'shift' ? shift > 0 : undefined}
      style={{
        left: `${item.left}%`,
        width: `${item.width}%`,
        top: `${(item.row / ROWS) * 100}%`,
      }}
    >
      <span>{face()}</span>
    </div>
  )
})

/** It stays on the page, so a letter comes and goes without anything around it drawn again. */
const KeyBubble = memo(function KeyBubble(props: { bubble: Bubble | null; on: boolean }) {
  if (!props.bubble) return null
  const { key, variants, picked, left, cell, capital } = props.bubble
  return (
    <div
      className={`key-bubble${variants ? ' many' : ''}${props.on ? ' on' : ''}`}
      style={{ left, bottom: `${((ROWS - key.row) / ROWS) * 100}%` }}
      aria-hidden="true"
    >
      {(variants ?? [key.id]).map((c, i) => (
        <b key={c} className={variants && i === picked ? 'picked' : ''} style={{ width: cell }}>
          {capital ? capitalOf(c) : c}
        </b>
      ))}
    </div>
  )
})

/** Emoji, on the spot where a phone switches between languages: this one knows both at once. */
function FaceButton(props: { emoji: boolean; onTap: () => void; onHold: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const held = useRef(false)
  const release = (): void => clearTimeout(timer.current)
  useEffect(() => release, [])
  return (
    <button
      type="button"
      aria-label={props.emoji ? 'Letters' : 'Emoji'}
      onPointerDown={() => {
        held.current = false
        timer.current = setTimeout(() => {
          held.current = true
          haptic()
          props.onHold()
        }, HOLD_MS)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onClick={() => !held.current && props.onTap()}
    >
      {props.emoji ? 'ABC' : <SmileIcon />}
      <Tick />
    </button>
  )
}

function KeyboardMenu({ options, onClose }: { options: KeyboardOptions; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const away = (event: Event): void => {
      if (!box.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [onClose])
  const item = (label: string, change: Partial<KeyboardOptions>, on: boolean) => (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      onClick={() => {
        onClose()
        setKeyboardOptions(change)
      }}
    >
      {label}
      <Tick />
    </button>
  )
  return (
    <div ref={box} className="keys-menu" role="menu">
      {item('Dutch and English', { languages: 'both' }, options.languages === 'both')}
      {item('Only Dutch', { languages: 'nl' }, options.languages === 'nl')}
      {item('Only English', { languages: 'en' }, options.languages === 'en')}
      <hr />
      {item('For your left hand', { hand: 'left' }, options.hand === 'left')}
      {item('Full width', { hand: null }, options.hand === null)}
      {item('For your right hand', { hand: 'right' }, options.hand === 'right')}
      <hr />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose()
          useStore.getState().setPref('ownKeyboard', false)
        }}
      >
        Use the keyboard of the phone
        <Tick />
      </button>
    </div>
  )
}
