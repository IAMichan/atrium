import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  allowHaptics,
  haptic,
  hapticError,
  hapticOnRelease,
  hapticsBy,
  hapticSwitch,
} from './haptics'

const device = (navigator: object, coarse: boolean): void => {
  vi.stubGlobal('navigator', navigator)
  vi.stubGlobal('matchMedia', () => ({ matches: coarse }))
}

afterEach(() => {
  allowHaptics(true)
  vi.unstubAllGlobals()
})

describe('haptics', () => {
  it('ticks once on Android, and not again when the finger lets go', () => {
    const vibrate = vi.fn()
    device({ vibrate, userAgent: 'Android' }, true)
    haptic()
    hapticOnRelease()
    expect(vibrate).toHaveBeenCalledTimes(1)
  })
  it('feels different when something did not work', () => {
    const vibrate = vi.fn()
    device({ vibrate, userAgent: 'Android' }, true)
    haptic()
    hapticError()
    expect(vibrate.mock.calls[1]).not.toEqual(vibrate.mock.calls[0])
  })
  it('stays still when the setting is off', () => {
    const vibrate = vi.fn()
    device({ vibrate, userAgent: 'Android' }, true)
    allowHaptics(false)
    haptic()
    expect(vibrate).not.toHaveBeenCalled()
  })
  it('knows which devices can tick', () => {
    device({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)' }, true)
    expect(hapticsBy()).toBe('switch')
    device({ userAgent: 'Mozilla/5.0 (Macintosh)' }, true)
    expect(hapticsBy()).toBe(null)
    device({ userAgent: 'Windows', vibrate: vi.fn() }, false)
    expect(hapticsBy()).toBe(null)
  })
  it('keeps the click of its switch from the page, so an open panel stays open', () => {
    const made: object[] = []
    vi.stubGlobal('document', {
      getElementById: () => null,
      createElement: () => {
        const el = { setAttribute: vi.fn(), addEventListener: vi.fn() }
        made.push(el)
        return el
      },
      body: { append: vi.fn() },
    })
    const listen = vi.fn()
    vi.stubGlobal('window', { addEventListener: listen })
    hapticSwitch()
    // On the way down, before the listeners on the document.
    const [type, onClick, capture] = listen.mock.calls[0]!
    expect([type, capture]).toEqual(['click', true])
    const stopped = (target: object): boolean => {
      const stopPropagation = vi.fn()
      onClick({ target, stopPropagation })
      return stopPropagation.mock.calls.length > 0
    }
    expect(made.map(stopped)).toEqual([true, true])
    expect(stopped({})).toBe(false)
  })
})

it('lets the app for iPhone tick', () => {
  const postMessage = vi.fn(() => Promise.resolve(null))
  device({ userAgent: 'iPhone' }, true)
  vi.stubGlobal('window', {
    atriumPhone: { permission: 'default' },
    webkit: { messageHandlers: { atrium: { postMessage } } },
  })
  haptic()
  hapticError()
  hapticOnRelease()
  expect(postMessage.mock.calls).toEqual([
    [{ ask: 'haptic', error: false }],
    [{ ask: 'haptic', error: true }],
  ])
})
