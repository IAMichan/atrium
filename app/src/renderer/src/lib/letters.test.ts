import { afterEach, expect, it, vi } from 'vitest'
import { showsLetters } from './letters'

afterEach(() => vi.unstubAllGlobals())

it('shows logos unless somebody chose letters', () => {
  expect(showsLetters({ logoTone: 'color' })).toBe(false)
  expect(showsLetters({ logoTone: 'letters' })).toBe(true)
})

it('never shows a logo in the app for iPhone and iPad', () => {
  vi.stubGlobal('window', {
    atriumPhone: { permission: 'default' },
    webkit: { messageHandlers: { atrium: { postMessage: vi.fn() } } },
  })
  expect(showsLetters({ logoTone: 'color' })).toBe(true)
})
