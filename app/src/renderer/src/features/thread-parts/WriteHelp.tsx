import { Check, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Message } from '@/api/types'
import { Popover } from '@/components/Popover'
import { rewriteMessage, suggestReplies, toAnswer, type ChatRewrite } from '@/lib/chatAi'
import { hideReplies, prepareReplies, replyKey, useReplies, wantsReplies } from '@/lib/repliesAhead'
import { useStore } from '@/store'
import { useAiReady } from '../chatActions'
import { errorMessage } from '../dialogs/kit'

/** Who only passes through the chat needs nothing. */
const PAUSE_MS = 500
/** A service that keeps failing says so once. */
let told = false

interface Props {
  text: string
  messages: Message[]
  editing: boolean
  /** Answers may be there before somebody asks, when the person turned that on. */
  canAhead: boolean
  /** Puts text in the field in place of what is there, so that Undo brings it back. */
  onText: (text: string) => void
}

/**
 * Answers to choose from, and changes to what you typed. Both only fill the message field: sending
 * stays with the person. Nothing shows without an AI service.
 */
export function useWriteHelp({ text, messages, editing, canAhead, onText }: Props): {
  button: ReactNode
  replies: ReactNode
} {
  const ready = useAiReady()
  const language = useStore((s) => s.prefs.language)
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<{ to: string; list: string[] } | null>(null)
  const latest = useRef({ text, onText, live: true })
  useEffect(() => {
    latest.current = { text, onText, live: true }
    const now = latest.current
    return () => {
      now.live = false
    }
  })

  const answering = editing ? null : toAnswer(messages)
  const typed = text.trim()

  const on = useStore((s) => s.prefs.repliesAhead)
  const ahead = on && canAhead
  const key = answering ? replyKey(answering) : ''
  const prepared = useReplies((s) => (ahead ? s.ready[key] : undefined))
  const last = useRef(messages)
  useEffect(() => {
    last.current = messages
  })
  const asks = ahead && ready && !!key && !typed && !prepared
  useEffect(() => {
    if (!asks) return
    let live = true
    const ask = (): void => {
      if (document.visibilityState !== 'visible' || !wantsReplies(last.current)) return
      prepareReplies(last.current).then(
        () => (told = false),
        (error: unknown) => {
          if (told || !live) return
          told = true
          useStore.getState().showToast(errorMessage(error), { tone: 'error' })
        },
      )
    }
    const timer = setTimeout(ask, PAUSE_MS)
    // A message can come in while nobody looks.
    document.addEventListener('visibilitychange', ask)
    return () => {
      live = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [asks, key])

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await work()
    } catch (error) {
      useStore.getState().showToast(errorMessage(error), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const suggest = (to: Message): void =>
    void run(async () => {
      setFound(null)
      const list = await suggestReplies(messages)
      if (list.length === 0) throw new Error('The AI service gave no answers. Try again.')
      setFound({ to: to.id, list })
    })
  const change = (how: ChatRewrite): void => {
    const before = text
    void run(async () => {
      const next = (await rewriteMessage(typed, how, messages)).trim()
      const now = latest.current
      if (!now.live || !next) return
      const { showToast } = useStore.getState()
      // Somebody who went on typing meant what they typed.
      if (now.text !== before)
        return showToast('You changed the text in the meantime, so it stays as it is')
      if (next === typed) return showToast('Nothing to change')
      now.onText(next)
    })
  }

  if (!ready) return { button: null, replies: null }

  const button = (
    <Popover
      label="Help with writing"
      side="top"
      trigger={(p) => (
        <button
          type="button"
          className="tool-btn"
          aria-label="Help with writing"
          title="Help with writing, from your own AI service"
          disabled={busy}
          {...p}
        >
          {busy ? (
            <span className="spinner" role="status" aria-label="Writing…" />
          ) : (
            <Sparkles size={17} />
          )}
        </button>
      )}
    >
      {(close) => {
        const item = (label: string, act: () => void, off = false) => (
          <button
            type="button"
            className="menu-item"
            disabled={off}
            onClick={() => {
              close()
              act()
            }}
          >
            {label}
          </button>
        )
        return (
          <>
            {item('Suggest answers', () => answering && suggest(answering), !answering)}
            {canAhead && (
              <button
                type="button"
                className="menu-item"
                aria-pressed={on}
                onClick={() => {
                  close()
                  useStore.getState().setPref('repliesAhead', !on)
                }}
              >
                <span>Have answers ready when I open a chat</span>
                {on && <Check size={15} className="hint" aria-hidden="true" />}
              </button>
            )}
            <div className="menu-sep" role="separator" />
            {item('Correct spelling', () => change('spelling'), !typed)}
            {item('Make it shorter', () => change('shorter'), !typed)}
            {item('Make it friendlier', () => change('friendlier'), !typed)}
            {item('Make it more formal', () => change('formal'), !typed)}
            {item('Translate to the language of this chat', () => change('chat-language'), !typed)}
            {item(`Translate to ${language}`, () => change('my-language'), !typed)}
            <span className="menu-note">
              The text goes to your AI service. For answers and the language of the chat, the last
              messages go along. With answers ready, that happens without a click.
            </span>
          </>
        )
      }}
    </Popover>
  )

  // Something new was said: these were answers to something else.
  const asked = found && found.to === answering?.id ? found.list : null
  const list = typed || !answering ? [] : (asked ?? prepared ?? [])
  const replies =
    list.length > 0 ? (
      <div className="reply-ideas" role="group" aria-label="Suggested answers">
        {list.map((idea) => (
          <button
            key={idea}
            type="button"
            dir="auto"
            onClick={() => {
              setFound(null)
              onText(idea)
            }}
          >
            {idea}
          </button>
        ))}
        <button
          type="button"
          className="mini-btn"
          aria-label="Hide the suggestions"
          onClick={() => {
            setFound(null)
            hideReplies(key)
          }}
        >
          <X size={14} />
        </button>
      </div>
    ) : null
  return { button, replies }
}
