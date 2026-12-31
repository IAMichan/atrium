import { beforeEach, expect, it, vi } from 'vitest'
import { hidePlaying, showPlaying } from './nowPlaying'

type Run = ((details: object) => void) | null
const buttons = new Map<string, Run>()
const session = {
  metadata: null as null | { title: string; artist: string },
  setPositionState: vi.fn(),
  setActionHandler: (action: string, run: Run) => {
    if (action === 'seekto') throw new TypeError('not here')
    buttons.set(action, run)
  },
}
const player = (): HTMLMediaElement =>
  ({ currentTime: 5, duration: 30, playbackRate: 1, play: vi.fn(), pause: vi.fn() }) as never

beforeEach(() => {
  buttons.clear()
  session.metadata = null
  session.setPositionState.mockClear()
  vi.stubGlobal('navigator', { mediaSession: session })
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(what: object) {
        Object.assign(this, what)
      }
    },
  )
})

it('says who it is from, with buttons that work', () => {
  const el = player()
  showPlaying(el, { title: 'Sanne', artist: 'Voice message' })
  expect(session.metadata).toMatchObject({ title: 'Sanne', artist: 'Voice message' })
  buttons.get('seekbackward')!({})
  expect(el.currentTime).toBe(0)
  buttons.get('seekforward')!({ seekOffset: 60 })
  expect(el.currentTime).toBe(30)
  expect(session.setPositionState).toHaveBeenLastCalledWith({
    duration: 30,
    playbackRate: 1,
    position: 30,
  })
  buttons.get('pause')!({})
  expect(el.pause).toHaveBeenCalled()
  expect(buttons.get('nexttrack')).toBeNull()
})

it('takes only its own name away', () => {
  const [first, second] = [player(), player()]
  showPlaying(first, { title: 'Sanne', artist: '' })
  showPlaying(second, { title: 'Tom', artist: '' })
  hidePlaying(first)
  expect(session.metadata).toMatchObject({ title: 'Tom' })
  hidePlaying(second)
  expect(session.metadata).toBeNull()
  expect(buttons.get('play')).toBeNull()
})
