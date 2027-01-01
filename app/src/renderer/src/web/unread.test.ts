import { expect, it, vi } from 'vitest'
import { unreadBadgeTotal } from '@/lib/chats'
import { defaultPrefs } from '@/lib/prefs'
import { chat } from '@/testing/fixtures'

vi.mock('@/store', () => ({ useStore: {} }))
const { unreadOf } = await import('./unread')

it('leaves the same number for the service worker as the page has on the icon', () => {
  const list = [
    chat('a', { unread_count: 2 }),
    chat('b', { unread_count: 3 }),
    chat('read', { unread_count: 0 }),
    chat('old', { unread_count: 4, archived: true }),
    chat('low', { unread_count: 5, low_priority: true }),
  ]
  const chats = Object.fromEntries(list.map((c) => [c.id, c]))
  const { by, quiet } = unreadOf({ chats, labels: {}, prefs: defaultPrefs }, 1000)
  expect(by).toEqual({ a: 2, b: 3 })
  expect(quiet.sort()).toEqual(['low', 'old'])
  const total = Object.values(by).reduce((sum, n) => sum + n, 0)
  expect(total).toBe(unreadBadgeTotal(list, {}, 1000))
})
