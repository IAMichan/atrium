import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { message } from '@/testing/fixtures'
import { MetaLine, SentTicks } from './Status'

vi.mock('@/store', () => ({ useStore: vi.fn() }))

it('shows playback at its own time and never infers it from a read receipt', () => {
  const today = new Date()
  const readAt = today.setHours(7, 40, 0, 0)
  const playedAt = today.setHours(8, 15, 0, 0)
  const show = (status: 'read' | 'delivered', playedAt?: number, ticks = false) =>
    renderToStaticMarkup(
      createElement(MetaLine, {
        message: message('voice', { sender: { id: 'me', name: 'You', is_me: true }, status }),
        ticks,
        withState: true,
        showTime: false,
        readAt,
        playedAt,
      }),
    )

  expect(show('read')).toContain('Read 07:40')
  expect(show('read', playedAt)).toContain('Played 08:15')
  expect(show('delivered', playedAt)).toContain('Played 08:15')
  expect(show('delivered', playedAt, true)).toContain('Played 08:15')
  // Words under the message, or ticks that only say it to who points at them.
  expect(show('read')).toContain('</svg>Read 07:40')
  expect(show('read', undefined, true)).not.toContain('</svg>Read')
  expect(show('read', undefined, true)).toContain('title="Read 07:40"')
})

it('shows how far your own message got as ticks, without words', () => {
  const me = { id: 'me', name: 'You', is_me: true }
  const tick = (patch: Parameters<typeof message>[1]) =>
    renderToStaticMarkup(
      createElement(SentTicks, { message: message('m', { sender: me, ...patch }) }),
    )

  expect(tick({ status: 'sent' })).toContain('aria-label="Sent"')
  expect(tick({ status: 'delivered' })).toContain('aria-label="Delivered"')
  expect(tick({ status: 'read' })).toContain('aria-label="Read"')
  expect(tick({ status: 'read' })).not.toMatch(/>[^<]+</)
  expect(tick({ status: 'failed' })).toBe('')
  expect(tick({ status: 'read', sender: { ...me, is_me: false } })).toBe('')
})
