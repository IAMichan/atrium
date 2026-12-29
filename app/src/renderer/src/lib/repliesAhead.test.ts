import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '@/api/types'
import type { AppState } from '@/store/types'
import type { Conversation } from './merge'
import type * as Lib from './repliesAhead'

type Listener = (s: AppState, before: AppState) => void
let state: AppState
let listeners: Listener[] = []
let list: Conversation[] = []
const change = (patch: object): void => {
  const before = state
  state = { ...state, ...patch }
  for (const l of listeners) l(state, before)
}
vi.mock('@/store', () => ({
  useStore: {
    getState: () => state,
    subscribe: (l: Listener) => {
      listeners.push(l)
      return () => (listeners = listeners.filter((x) => x !== l))
    },
  },
}))
vi.mock('@/store/selectors', () => ({
  visibleConversations: () => list,
  mergeTimeline: (lists: Message[][]) => lists.flat(),
}))
vi.mock('@/features/coder/useCoder', () => ({ T3CODE: 't3code' }))
const hasAi = vi.fn(async () => true)
vi.mock('./helper', () => ({ hasAi }))
const askAi = vi.fn(async (_i: string, _t: string, _soon?: boolean) => 'Yes\nNo\nWhen?')
vi.mock('./ai', () => ({ askAi }))

const say = (id: string, text: string, me = false): Message =>
  ({
    id,
    kind: 'text',
    text,
    sender: { id: 'x', name: 'Sanne', is_me: me },
    attachments: [],
  }) as unknown as Message
const convo = (id: string, patch: object = {}): Conversation =>
  ({
    key: id,
    kind: 'dm',
    unread: 1,
    chatIds: [id],
    networks: ['whatsapp'],
    lastMessage: { is_me: false, text: 'Hi', timestamp: 1, sender_name: 'Sanne' },
    ...patch,
  }) as unknown as Conversation

let lib: typeof Lib
let page: EventTarget & { visibilityState: string }
let stop = (): void => undefined
const loadTimeline = vi.fn(async (key: string) =>
  change({ timelines: { ...state.timelines, [key]: { status: 'ready' } } }),
)

beforeEach(async () => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.resetModules()
  listeners = []
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  vi.stubGlobal('document', page)
  list = ['a', 'b'].map((id) => convo(id))
  state = {
    prefs: { repliesAhead: true },
    loaded: true,
    copied: null,
    streamOpen: true,
    activeKey: null,
    timelines: {},
    messages: Object.fromEntries('abcdefgh'.split('').map((id) => [id, [say(id, `Hi ${id}`)]])),
    loadTimeline,
  } as unknown as AppState
  lib = await import('./repliesAhead')
})
afterEach(() => {
  stop()
  stop = () => undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('answers to a message', () => {
  it('asks once, also when two ask at the same time', async () => {
    const chat = [say('m', 'Coming?')]
    await Promise.all([lib.prepareReplies(chat), lib.prepareReplies(chat)])
    await lib.prepareReplies(chat)
    expect(askAi).toHaveBeenCalledTimes(1)
    expect(askAi.mock.calls[0]?.[2]).toBe(true)
    expect(lib.useReplies.getState().ready[lib.replyKey(say('m', 'Coming?'))]).toEqual([
      'Yes',
      'No',
      'When?',
    ])
    // It was edited: another question.
    await lib.prepareReplies([say('m', 'Coming at 8?')])
    expect(askAi).toHaveBeenCalledTimes(2)
  })

  it('has none for your own last word, a sign-in code or what was hidden', async () => {
    await lib.prepareReplies([say('m', 'Coming?'), say('n', 'Yes', true)])
    await lib.prepareReplies([say('c', 'Your verification code is 482913')])
    lib.hideReplies(lib.replyKey(say('h', 'Hello')))
    await lib.prepareReplies([say('h', 'Hello')])
    expect(askAi).not.toHaveBeenCalled()
  })

  it('leaves a service that failed alone for a while', async () => {
    askAi.mockRejectedValueOnce(new Error('down'))
    await expect(lib.prepareReplies([say('m', 'Coming?')])).rejects.toThrow('down')
    await lib.prepareReplies([say('m', 'Coming?')])
    expect(askAi).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(61_000)
    await lib.prepareReplies([say('m', 'Coming?')])
    expect(askAi).toHaveBeenCalledTimes(2)
  })
})

describe('before a chat opens', () => {
  it('does nothing until it is turned on', async () => {
    change({ prefs: { repliesAhead: false } })
    stop = lib.followReplies()
    await vi.advanceTimersByTimeAsync(5000)
    expect(hasAi).not.toHaveBeenCalled()
    change({ prefs: { repliesAhead: true } })
    await vi.advanceTimersByTimeAsync(5000)
    expect(askAi).toHaveBeenCalledTimes(2)
  })

  it('takes a few unread chats with one person, each once', async () => {
    list = [
      convo('a', { kind: 'group' }),
      convo('b', { muted: true }),
      convo('c', { unread: 0 }),
      ...'defgh'.split('').map((id) => convo(id)),
      convo('i'),
    ]
    stop = lib.followReplies()
    await vi.advanceTimersByTimeAsync(5000)
    expect(loadTimeline.mock.calls.map(([k]) => k)).toEqual(['d', 'e', 'f', 'g', 'h'])
    change({ chats: {} })
    await vi.advanceTimersByTimeAsync(5000)
    expect(askAi).toHaveBeenCalledTimes(5)
  })

  it('waits while nobody looks, and for the computer with the AI', async () => {
    page.visibilityState = 'hidden'
    stop = lib.followReplies()
    await vi.advanceTimersByTimeAsync(5000)
    expect(hasAi).not.toHaveBeenCalled()
    hasAi.mockResolvedValueOnce(false)
    page.visibilityState = 'visible'
    page.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(askAi).not.toHaveBeenCalled()
    const { useHome } = await import('./home')
    useHome.setState({ helper: { host: 'desk', ai_url: '' } })
    await vi.advanceTimersByTimeAsync(5000)
    expect(askAi).toHaveBeenCalledTimes(2)
  })

  it('does not go on with a chat that cannot be loaded', async () => {
    loadTimeline.mockImplementation(async () => undefined)
    stop = lib.followReplies()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(loadTimeline).toHaveBeenCalledTimes(1)
    expect(askAi).not.toHaveBeenCalled()
  })
})
