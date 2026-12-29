import { create } from 'zustand'
import type { Message } from '@/api/types'
import { T3CODE } from '@/features/coder/useCoder'
import { useStore } from '@/store'
import { mergeTimeline, visibleConversations } from '@/store/selectors'
import { suggestReplies, toAnswer } from './chatAi'
import { codeIn } from './facts'
import { hasAi } from './helper'
import { useHome } from './home'
import type { Conversation } from './merge'

/**
 * Answers to choose from that are there when somebody opens a chat. Off until the person turns it
 * on: it asks without a click. They are only in the memory of the window, and nothing is sent.
 */

interface Replies {
  /** For each message, by `replyKey`. An empty list: nothing fits, or the person hid them. */
  ready: Readonly<Record<string, readonly string[]>>
}
export const useReplies = create<Replies>(() => ({ ready: {} }))

const KEEP = 100
/** A service that failed is left alone for a while. */
const REST_MS = 60_000
let restUntil = 0
const asking = new Map<string, Promise<void>>()

/** A message that was edited is another question. */
export const replyKey = (m: Message): string => `${m.id}\n${m.text}`

function keep(key: string, list: readonly string[]): void {
  useReplies.setState(({ ready }) => {
    const { [key]: _, ...others } = ready
    return { ready: Object.fromEntries([...Object.entries(others), [key, list]].slice(-KEEP)) }
  })
}

export const hideReplies = (key: string): void => keep(key, [])

/** Whether these messages end with something to write answers to that are not there yet. */
export function wantsReplies(messages: readonly Message[]): boolean {
  const to = toAnswer(messages)
  // Nobody answers a sign-in code, and it is better not sent anywhere.
  return !!to && !to.agent && !codeIn(to.text) && !useReplies.getState().ready[replyKey(to)]
}

/** Gets the answers to the last message, once. Rejects when the AI service failed. */
export function prepareReplies(messages: readonly Message[]): Promise<void> {
  const to = toAnswer(messages)
  if (!to || !wantsReplies(messages)) return Promise.resolve()
  const key = replyKey(to)
  const busy = asking.get(key)
  if (busy) return busy
  if (Date.now() < restUntil) return Promise.resolve()
  const work = suggestReplies(messages, true)
    .then(
      (list) => keep(key, list),
      (error: unknown) => {
        restUntil = Date.now() + REST_MS
        throw error
      },
    )
    .finally(() => asking.delete(key))
  asking.set(key, work)
  return work
}

/** What somebody most likely opens next: unread chats with one person, at the top of the list. */
const TOP = 20
const CHATS = 5
/** Each costs money at an AI service, so there is an end to it. An open chat always gets them. */
const MAX_A_DAY = 40
const DAY = 86_400_000
/** People often send a few messages in a row. */
const WAIT = 2000

export const worthReplies = (c: Conversation): boolean =>
  c.kind === 'dm' &&
  c.unread > 0 &&
  !c.muted &&
  !c.archived &&
  !c.lowPriority &&
  !c.request &&
  !c.blocked &&
  !c.networks.includes(T3CODE) &&
  !!c.lastMessage &&
  !c.lastMessage.is_me &&
  !c.lastMessage.agent

/** Prepares answers for the chats at the top of the list, one at a time, while somebody looks. */
export function followReplies(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let stopped = false
  let spent: number[] = []
  /** Chats that had their turn, with the message that it was for. */
  const had = new Map<string, number>()

  const next = (): Conversation | undefined => {
    const s = useStore.getState()
    if (stopped || !s.prefs.repliesAhead || !s.loaded || s.copied || !s.streamOpen) return undefined
    const now = Date.now()
    spent = spent.filter((t) => now - t < DAY)
    if (document.visibilityState !== 'visible' || now < restUntil || spent.length >= MAX_A_DAY)
      return undefined
    return visibleConversations(s, now)
      .slice(0, TOP)
      .filter(worthReplies)
      .slice(0, CHATS)
      .find((c) => c.key !== s.activeKey && had.get(c.key) !== c.lastMessage?.timestamp)
  }
  const prepare = async (c: Conversation): Promise<void> => {
    had.set(c.key, c.lastMessage?.timestamp ?? 0)
    if (useStore.getState().timelines[c.key]?.status !== 'ready')
      await useStore.getState().loadTimeline(c.key)
    const { messages, timelines } = useStore.getState()
    // It is still loading for somebody else, or that failed: it gets another turn.
    if (timelines[c.key]?.status !== 'ready') return void had.delete(c.key)
    const list = mergeTimeline(c.chatIds.map((id) => messages[id]))
    if (!wantsReplies(list)) return
    spent.push(Date.now())
    await prepareReplies(list)
  }
  const look = async (): Promise<void> => {
    timer = undefined
    if (busy || !next()) return
    busy = true
    try {
      if (!(await hasAi())) return
      for (let c = next(); c; c = next()) {
        await prepare(c)
        // Nothing was loaded, so do not ask for the same one again and again.
        if (!had.has(c.key)) return
      }
    } catch {
      // Nobody asked for these. An open chat says what is wrong.
    } finally {
      busy = false
    }
  }
  const plan = (): void => {
    if (!stopped) timer ??= setTimeout(() => void look(), WAIT)
  }

  const unsubscribe = useStore.subscribe((s, before) => {
    if (!s.prefs.repliesAhead) return
    if (
      s.chats !== before.chats ||
      s.copied !== before.copied ||
      s.streamOpen !== before.streamOpen ||
      s.loaded !== before.loaded ||
      s.prefs !== before.prefs
    )
      plan()
  })
  // A browser finds the computer with the AI after the chats are there.
  const unhome = useHome.subscribe(plan)
  document.addEventListener('visibilitychange', plan)
  plan()
  return () => {
    stopped = true
    clearTimeout(timer)
    unsubscribe()
    unhome()
    document.removeEventListener('visibilitychange', plan)
  }
}
