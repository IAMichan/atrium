import { afterEach, expect, it, vi } from 'vitest'
import { fit, Pace, read } from './picture'

it('makes a screen as small as the codec needs, in the same shape', () => {
  expect(fit(1280, 720)).toEqual({ width: 1280, height: 720 })
  expect(fit(801, 601)).toEqual({ width: 800, height: 600 })
  for (const [w, h] of [
    [1920, 1080],
    [3440, 1440],
    [1080, 1920],
    [1366, 768],
  ] as const) {
    const { width, height } = fit(w, h)
    expect(Math.ceil(width / 16) * Math.ceil(height / 16)).toBeLessThanOrEqual(3600)
    expect(width * height).toBeGreaterThan(800_000)
    expect([width % 2, height % 2]).toEqual([0, 0])
    expect(Math.abs(width / height - w / h)).toBeLessThan(0.01)
  }
})

it('sends less when the line does not take it, and slowly more again', () => {
  const pace = new Pace(1000, 400)
  pace.slow(0)
  pace.slow(200) // the same hiccup
  expect(pace.rate).toBe(700)
  pace.slow(1500)
  pace.slow(3000)
  expect(pace.rate).toBe(400)
  pace.sent(4000)
  expect(pace.rate).toBe(400)
  pace.sent(8000)
  expect(pace.rate).toBe(480)
  // Asking for a whole picture is normal once, and means loss when it goes on.
  const other = new Pace(1000, 400)
  for (const t of [0, 100, 2000]) other.missed(t)
  expect(other.rate).toBe(1000)
  other.missed(4000)
  expect(other.rate).toBe(700)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A canvas and pictures that remember what was drawn. */
function fakeCanvas() {
  const drawImage = vi.fn()
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => ({ drawImage })
  }
  class Picture {
    displayWidth: number
    displayHeight: number
    constructor(
      public from: unknown,
      public init: { timestamp: number },
    ) {
      this.displayWidth = (from as Canvas).width
      this.displayHeight = (from as Canvas).height
    }
  }
  vi.stubGlobal('OffscreenCanvas', Canvas)
  vi.stubGlobal('VideoFrame', Picture)
  return { drawImage, Canvas }
}

it('turns a picture of a phone upright before it is sent, and leaves others alone', async () => {
  const { drawImage } = fakeCanvas()
  const picture = (rotation?: number) => ({
    rotation,
    displayWidth: 480,
    displayHeight: 640,
    timestamp: 7,
    close: vi.fn(),
  })
  const all = [picture(90), picture(0), picture()]
  const readable = new ReadableStream({
    start(c) {
      all.forEach((one) => c.enqueue(one))
      c.close()
    },
  })
  vi.stubGlobal(
    'MediaStreamTrackProcessor',
    class {
      readable = readable
    },
  )
  const got: unknown[] = []
  read({} as MediaStreamTrack, (frame) => got.push(frame))
  await vi.waitFor(() => expect(got).toHaveLength(3))
  expect(drawImage.mock.calls).toEqual([[all[0], 0, 0, 480, 640]])
  expect(got[0]).toMatchObject({ displayWidth: 480, displayHeight: 640, init: { timestamp: 7 } })
  expect(all[0]?.close).toHaveBeenCalled()
  expect(got.slice(1)).toEqual(all.slice(1))
})

it('takes the picture of the camera as Safari shows it', () => {
  vi.useFakeTimers()
  const { drawImage, Canvas } = fakeCanvas()
  vi.stubGlobal('MediaStream', class {})
  const video = { readyState: 4, videoWidth: 480, videoHeight: 640, play: () => Promise.resolve() }
  vi.stubGlobal('document', { createElement: () => video })
  const take = vi.fn()
  const stop = read({} as MediaStreamTrack, take)
  vi.advanceTimersByTime(60)
  stop()
  expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 480, 640)
  const [frame] = take.mock.calls[0] as [{ from: unknown; displayWidth: number }]
  expect(frame.from).toBeInstanceOf(Canvas)
  expect(frame.displayWidth).toBe(480)
})
