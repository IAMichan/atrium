import { describe, expect, it } from 'vitest'
import type { Mailbox } from '@/api/mail'
import type { Desk } from '@/lib/home'
import { alsoOn, flows, keptText, once, toggled, webMailState, wires, type FlowItem } from './flow'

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
  const row = (key: string, left: number, top: number, state: 'on' | 'off' | 'none' = 'on') => ({
    key,
    state,
    kind: 'mail' as const,
    place: 0,
    at: { left, right: left + 270, top, bottom: top + 40 },
  })
  const screen = { left: 400, right: 500, top: 0, bottom: 90 }
  const mail = { left: 410, right: 490, top: 20, bottom: 40 }

  it('bring the mail of both sides together on the screen', () => {
    const list = wires([row('a', 30, 0), row('b', 600, 100)], screen, { mail })
    expect(list.map((w) => w.path)).toEqual([
      'M300 20C350 20 350 30 410 30',
      'M600 120C550 120 550 30 490 30',
    ])
  })
  it('leave out what is not there, and draw what flows on top', () => {
    const list = wires(
      [row('a', 30, 0), row('b', 30, 50, 'none'), row('c', 30, 99, 'off')],
      screen,
      {},
    )
    expect(list.map((w) => w.key)).toEqual(['c', 'a'])
  })
  it('go up along the side to a screen above them', () => {
    const above = { left: 0, right: 300, top: 0, bottom: 60 }
    const [one] = wires([row('a', 30, 100)], above, { mail })
    expect(one?.path).toBe('M30 120H20Q10 120 10 110V60')
  })
})

describe('what is left out', () => {
  const item = (id: string, on?: boolean) => ({
    id,
    name: id,
    ...(on !== undefined && { pick: { on, set: () => Promise.resolve() } }),
  })
  it('lets nothing flow once all of it is left out', () => {
    expect(flows({ state: 'on', items: [item('a', false), item('b', true)] })).toBe('on')
    expect(flows({ state: 'on', items: [item('a', false)] })).toBe('off')
    expect(flows({ state: 'ask', items: [item('a', false)] })).toBe('ask')
    // An Atrium that cannot leave anything out, or that has nothing yet.
    expect(flows({ state: 'on', items: [item('a')] })).toBe('on')
    expect(flows({ state: 'on', items: [] })).toBe('on')
    expect(flows({ state: 'on', items: [], waits: true })).toBe('off')
    expect(flows({ state: 'on', items: [], empty: true })).toBe('none')
  })
  it('keeps each one once', () => {
    expect(toggled(['a', 'b'], 'a', true)).toEqual(['b', 'a'])
    expect(toggled(['a', 'b'], 'a', false)).toEqual(['b'])
  })
})

it('counts an account that comes from more places once', () => {
  const wa = { name: '+31 6 1234', network: 'whatsapp' }
  const items = [
    { id: '1', ...wa },
    { id: '2', ...wa },
    { id: '3', ...wa, network: 'signal' },
    { id: '4', name: 'Work' },
  ]
  expect(once(items).map((i) => i.id)).toEqual(['1', '3', '4'])
})

describe('what no browser gets', () => {
  it('says where that was chosen', () => {
    expect(keptText(0, true)).toBeUndefined()
    expect(keptText(undefined, false)).toBeUndefined()
    expect(keptText(1, false)).toBe('1 stays on that computer. You chose that there.')
    expect(keptText(2, true)).toContain('in Atrium on a computer')
  })
})

describe('the same thing in more places', () => {
  const box = (id: string, email: string): FlowItem => ({ id, name: id, box: { email } as Mailbox })
  const wa = (id: string, handle: string): FlowItem => ({
    id,
    name: id,
    network: 'whatsapp',
    handle,
  })
  const desk = {
    name: 'Desk',
    items: [box('d1', 'me@example.com'), wa('d2', '+31 6'), { id: 'cal', name: 'Work' }],
    off: ['d2'],
  }

  it('is found by its address or name on the network', () => {
    const found = alsoOn(box('l1', 'Me@Example.com'), [desk])
    expect(found.map((f) => [f.place.name, f.ids])).toEqual([['Desk', ['d1']]])
    expect(alsoOn({ id: 'cal', name: 'Other name' }, [desk])).toHaveLength(1)
    expect(alsoOn(box('l2', 'you@example.com'), [desk])).toEqual([])
  })
  it('does not count where it is kept off already', () => {
    expect(alsoOn(wa('l3', '+31 6'), [desk])).toEqual([])
    expect(alsoOn(wa('l3', '+31 6'), [{ ...desk, off: [] }])).toHaveLength(1)
  })
})
