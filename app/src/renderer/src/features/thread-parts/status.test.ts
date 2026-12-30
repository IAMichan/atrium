import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { message } from '@/testing/fixtures'
import { MetaLine } from './Status'

vi.mock('@/store', () => ({ useStore: vi.fn() }))

it('shows playback at its own time and never infers it from a read receipt', () => {
  const today = new Date()
  const readAt = today.setHours(7, 40, 0, 0)
  const playedAt = today.setHours(8, 15, 0, 0)
  const show = (status: 'read' | 'delivered', playedAt?: number) =>
    renderToStaticMarkup(
      createElement(MetaLine, {
        message: message('voice', { sender: { id: 'me', name: 'You', is_me: true }, status }),
        withState: true,
        showTime: false,
        readAt,
        playedAt,
      }),
    )

  expect(show('read')).toContain('Read 07:40')
  expect(show('read', playedAt)).toContain('Played 08:15')
  expect(show('delivered', playedAt)).toContain('Played 08:15')
})
