import { expect, it, vi } from 'vitest'
import type { Conversation } from '@/lib/merge'

vi.mock('@/store', () => ({ useStore: {} }))
vi.mock('@/store/selectors', () => ({ allConversations: () => [] }))
vi.mock('@/lib/appLock', () => ({ useLock: {} }))
const { forgetRecents, recentChats } = await import('./phoneRecents')

const chat = (id: string, more: Partial<Conversation> = {}): Conversation =>
  ({
    title: id,
    kind: 'dm',
    chats: [{ id }],
    accountIds: ['a'],
    unread: 0,
    snoozedUntil: null,
    ...more,
  }) as Conversation

it('gives the first chats, without what the person put aside', () => {
  const list = [
    chat('one', { unread: 2 }),
    chat('old', { archived: true }),
    chat('stranger', { request: true }),
    chat('blocked', { blocked: true }),
    chat('secret', { locked: true }),
    chat('low', { lowPriority: true }),
    chat('later', { snoozedUntil: 5 }),
    chat('news', { kind: 'channel' }),
    chat('hidden', { accountIds: ['h'] }),
    ...['2', '3', '4', '5', '6', '7'].map((id) => chat(id)),
  ]
  const got = recentChats(list, ['h'])
  expect(got.map((c) => c.id)).toEqual(['one', '2', '3', '4', '5', '6'])
  expect(got[0]).toEqual({ id: 'one', title: 'one', unread: 2 })
})

it('leaves no name and no number behind when nobody is signed in', () => {
  const postMessage = vi.fn(() => Promise.resolve(null))
  const clearAppBadge = vi.fn(() => Promise.resolve())
  vi.stubGlobal('navigator', { clearAppBadge })
  vi.stubGlobal('window', {
    atriumPhone: { permission: 'granted' },
    webkit: { messageHandlers: { atrium: { postMessage } } },
  })
  forgetRecents()
  expect(postMessage.mock.calls).toEqual([
    [{ ask: 'badge', count: 0 }],
    [{ ask: 'recents', chats: [] }],
  ])
  expect(clearAppBadge).toHaveBeenCalledOnce()
  vi.unstubAllGlobals()
})
