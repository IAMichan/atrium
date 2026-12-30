import { describe, expect, it } from 'vitest'
import type { Desk } from '@/lib/home'
import { webMailState, wires } from './flow'

describe('the mail of a computer in a browser', () => {
  const cloud = { id: 'cloud', hasMail: true }
  const pc = { id: 'pc', mail: 'here', mailWith: 'cloud', boxes: [1] } as const
  const desk = (state: Desk['state'], id = 'pc'): Desk => ({ id, name: 'PC', state })

  it('says what has to happen before it shows', () => {
    expect(webMailState(pc, cloud, desk('with'))).toBe('with')
    expect(webMailState(pc, cloud, desk('hidden'))).toBe('hidden')
    expect(webMailState(pc, cloud, desk('with', 'laptop'))).toBe('other')
    expect(webMailState({ ...pc, mailWith: undefined }, cloud, desk('apart'))).toBe('apart')
    expect(webMailState({ ...pc, boxes: [] }, cloud, null)).toBe('empty')
    expect(webMailState({ ...pc, mail: 'away' }, cloud, null)).toBe('away')
    expect(webMailState({ ...pc, mail: 'old' }, cloud, null)).toBe('old')
  })

  it('knows how it goes with asking', () => {
    const off = { ...pc, mail: 'off', boxes: [] } as const
    expect(webMailState({ ...off, ask: 'none' }, cloud, null)).toBe('ask')
    expect(webMailState({ ...off, ask: 'waiting' }, cloud, null)).toBe('waiting')
    expect(webMailState({ ...off, ask: 'denied' }, cloud, null)).toBe('denied')
    expect(webMailState(off, cloud, null)).toBe('switch')
  })

  it('needs no Cloud on that computer while the Cloud has no mail', () => {
    const alone = { ...pc, mailWith: undefined }
    expect(webMailState(alone, { ...cloud, hasMail: false }, desk('with'))).toBe('with')
  })
})

describe('the lines of the map', () => {
  const row = (key: string, top: number, state: 'on' | 'none' = 'on') => ({
    key,
    state,
    place: 0,
    at: { left: 30, right: 300, top, bottom: top + 40 },
  })
  it('end beside each other on a screen at the side', () => {
    const list = wires([row('a', 0), row('b', 50, 'none'), row('c', 100)], {
      left: 400,
      right: 500,
      top: 0,
      bottom: 90,
    })
    expect(list.map((w) => w.key)).toEqual(['a', 'c'])
    expect(list[0]?.path).toBe('M300 20C350 20 350 30 400 30')
    expect(list[1]?.path.endsWith('400 60')).toBe(true)
  })
  it('go up along the side to a screen above them', () => {
    const [one] = wires([row('a', 100)], { left: 0, right: 300, top: 0, bottom: 60 })
    expect(one?.path).toBe('M30 120H16Q8 120 8 112V60')
  })
})
