import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Message } from '@/api/types'
import { canReplace, completesNear } from '@/lib/ai'
import { canComplete, completeDraft, goesOn, useOutcome, warmCompleter } from '@/lib/complete'
import { toAnswer } from '@/lib/chatAi'
import { useCanComplete } from '@/lib/helper'
import { useStore } from '@/store'
import { errorMessage } from '../dialogs/kit'
import { insertText } from './typing'

/** Somebody who types on needs nothing yet. */
const PAUSE_MS = 600
/** An empty field can wait longer: often a chat is only opened to read it. */
const EMPTY_PAUSE_MS = 1200
/** A model of the person costs nothing, and stops with a question that no longer counts. */
const NEAR_PAUSE_MS = 150
const NEAR_EMPTY_PAUSE_MS = 250
/** A program such as Ollama lets a model go after five minutes. */
const WARM_MS = 4 * 60_000
/** A service that failed is left alone for a while, and says so once. */
const REST_MS = 60_000
const KEEP = 50

/** Earlier answers, also "nothing fits", so that the same question is not asked twice. */
const known = new Map<string, string | null>()
let restUntil = 0
let told = false
/** Only one field on the page has the cursor, so these count for all of them. */
let newest = 0
let open = 0
let warm = { at: '', time: 0 }

/** Another model gets another chance, also at a text that the one before had nothing for. */
let chosen = ''
function forgetOthers(): void {
  const p = useStore.getState().prefs
  const now = [
    ...[p.completeUrl, p.completeModel, p.aiProvider, p.aiUrl, p.aiModel],
    ...[p.aiLocalUrl, p.aiLocalModel, p.claudeFolder],
  ].join('\n')
  if (now === chosen) return
  chosen = now
  known.clear()
  restUntil = 0
  told = false
}

interface Found {
  /** The place that it was for: the chat and its last message. */
  at: string
  /** The whole message, and how much of it was typed when it was asked for. */
  whole: string
  from: number
}

interface Props {
  chatId: string
  text: string
  messages: Message[]
  /** The cursor is at the end of the text in the field, and nothing else is going on there. */
  writing: boolean
  /** The message that is quoted, when there is one. */
  replyTo?: string
  input: RefObject<HTMLTextAreaElement | null>
}

export interface Completion {
  /** What Tab would add, or empty. */
  rest: string
  accept: () => void
  /** Not for this text any more. */
  dismiss: () => void
}

/** Proposes the rest of the message in the field, or a whole answer in an empty one. */
export function useCompletion({
  chatId,
  text,
  messages,
  writing,
  replyTo,
  input,
}: Props): Completion {
  const on = useStore((s) => s.prefs.completeMessages)
  const ready = useCanComplete()
  const [found, setFound] = useState<Found | null>(null)
  /** The place and text for which nothing should come: it was hidden, or just taken. */
  const [quiet, setQuiet] = useState('')

  const at = `${chatId}\n${messages.at(-1)?.id ?? ''}\n${replyTo ?? ''}`
  const here = `${at}\n${text}`
  const answer = toAnswer(messages)
  const answering = answer !== null && (!replyTo || replyTo === answer.id)
  const near = completesNear()
  const active = on && ready && writing && quiet !== here
  const wanted = active && canComplete(text, answering, near)
  // Also for a text that is too short to ask about.
  const fits =
    found !== null &&
    found.at === at &&
    (text !== '' || found.from === 0) &&
    goesOn(found.whole, text)
  const rest = active && fits ? found.whole.slice(text.length) : ''

  const latest = useRef({ here, at, text, messages, wanted })
  useLayoutEffect(() => {
    latest.current = { here, at, text, messages, wanted }
  })
  /**
   * One question at a time. What came up meanwhile is asked after it, if it still counts, or takes
   * its place at a model on this computer.
   */
  const work = useRef({ live: true, busy: 0, next: '' })
  useEffect(() => {
    const mine = work.current
    mine.live = true
    return () => {
      mine.live = false
    }
  }, [])

  const asks = wanted && !fits
  useEffect(() => {
    if (!asks) return
    const ask = async (): Promise<void> => {
      const { current: job } = work
      const now = latest.current
      if (!job.live || !now.wanted || document.visibilityState !== 'visible') return
      const show = (more: string | null): void => {
        const whole = now.text + (more ?? '')
        const { at: place, text: typed } = latest.current
        // Somebody typed on, and it says something else by now.
        if (!more || !job.live || place !== now.at || !goesOn(whole, typed)) return
        setFound({ at: now.at, whole, from: now.text.length })
      }
      forgetOthers()
      if (known.has(now.here)) return show(known.get(now.here) ?? null)
      if (Date.now() < restUntil) return
      if (job.busy > 0 && !canReplace()) {
        job.next = now.here
        return
      }
      job.busy += 1
      newest += 1
      open += 1
      const mine = newest
      try {
        const more = await completeDraft(now.text, now.messages)
        told = false
        warm = { at: now.at, time: Date.now() }
        known.set(now.here, more)
        if (known.size > KEEP) known.delete(known.keys().next().value ?? '')
        show(more)
      } catch (error) {
        // A newer question took its place, and that one says it when something is wrong.
        if (mine !== newest) return
        useOutcome.setState({ last: { how: 'failed', why: errorMessage(error) } })
        restUntil = Date.now() + REST_MS
        if (!told && job.live) useStore.getState().showToast(errorMessage(error), { tone: 'error' })
        told = true
      } finally {
        open -= 1
        job.busy -= 1
      }
      const waiting = job.next
      job.next = ''
      if (waiting && waiting === latest.current.here) await ask()
    }
    const typing = near ? NEAR_PAUSE_MS : PAUSE_MS
    const empty = near ? NEAR_EMPTY_PAUSE_MS : EMPTY_PAUSE_MS
    const timer = setTimeout(() => void ask(), text ? typing : empty)
    return () => clearTimeout(timer)
  }, [asks, here, text, near])

  // The cursor is in the field but there is nothing to ask yet: the model can already load and read.
  const warms = active && near && !asks && !fits
  useEffect(() => {
    if (!warms) return
    const timer = setTimeout(() => {
      if (open > 0 || document.visibilityState !== 'visible' || Date.now() < restUntil) return
      if (warm.at === at && Date.now() - warm.time < WARM_MS) return
      warm = { at, time: Date.now() }
      // Nobody asked for this. The first question says what is wrong.
      warmCompleter(latest.current.messages).catch(() => undefined)
    }, NEAR_EMPTY_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [warms, at])

  return {
    rest,
    accept: () => {
      const el = input.current
      if (!el || !rest) return
      setQuiet(here + rest)
      setFound(null)
      insertText(el, rest, text.length, text.length)
      // The browser does not follow the cursor for a text that a script puts in.
      const box = el.parentElement
      if (box) box.scrollTop = box.scrollHeight
    },
    dismiss: () => {
      setQuiet(here)
      setFound(null)
    },
  }
}
