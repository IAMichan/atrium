import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as AudioSession from './audioSession'

class Player {
  paused = false
  muted = false
}

const session = { type: 'auto' }
let players: Player[] = []
let listeners: Record<string, (e: { target: unknown }) => void> = {}
let lib: typeof AudioSession

beforeEach(async () => {
  session.type = 'auto'
  players = []
  listeners = {}
  vi.stubGlobal('navigator', { audioSession: session })
  vi.stubGlobal('HTMLMediaElement', Player)
  vi.stubGlobal('document', {
    querySelectorAll: () => players,
    addEventListener: (name: string, run: (typeof listeners)[string]) => (listeners[name] = run),
  })
  vi.resetModules()
  lib = await import('./audioSession')
})
afterEach(() => vi.unstubAllGlobals())

it('lets music go on under a sound', () => {
  lib.playAlong()
  expect(session.type).toBe('ambient')
})

it('gives a voice message the sound for itself, but not a GIF', () => {
  lib.playAlong()
  const player = new Player()
  player.muted = true
  listeners.play?.({ target: player })
  expect(session.type).toBe('ambient')
  player.muted = false
  listeners.volumechange?.({ target: player })
  expect(session.type).toBe('auto')
  players = [player]
  lib.playAlong()
  expect(session.type).toBe('auto')
  player.paused = true
  lib.playAlong()
  expect(session.type).toBe('ambient')
})

it('leaves a phone that rings alone', () => {
  lib.playAlong()
  const release = lib.holdSound()
  lib.playAlong()
  expect(session.type).toBe('auto')
  release()
  release()
  lib.playAlong()
  expect(session.type).toBe('ambient')
})

it('leaves a microphone alone, from before it opens until it stops', async () => {
  lib.playAlong()
  const track = { readyState: 'live' }
  await lib.withMic(() => {
    lib.playAlong()
    expect(session.type).toBe('auto')
    return Promise.resolve({ getTracks: () => [track] } as unknown as MediaStream)
  })
  lib.playAlong()
  expect(session.type).toBe('auto')
  track.readyState = 'ended'
  lib.playAlong()
  expect(session.type).toBe('ambient')
})

it('does not keep the sound for a microphone that was refused', async () => {
  await expect(lib.withMic(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
  lib.playAlong()
  expect(session.type).toBe('ambient')
})

it('does nothing in a browser without it', () => {
  vi.stubGlobal('navigator', {})
  expect(() => lib.playAlong()).not.toThrow()
})
