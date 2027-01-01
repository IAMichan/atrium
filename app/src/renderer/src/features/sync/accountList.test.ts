import { describe, expect, it, vi } from 'vitest'
import { fixedBy, joinRows, listRows, noticesOf } from './accountList'
import type { FlowItem, FlowPlace, FlowStream } from './flow'

type Choose = (on: boolean) => Promise<void>
const wa = (id: string, on?: boolean, set: Choose = vi.fn(async () => {})): FlowItem => ({
  id,
  name: id,
  network: 'whatsapp',
  handle: '+31 6',
  ...(on !== undefined && { pick: { on, set } }),
})
const other = (id: string, on: boolean, set: Choose = vi.fn(async () => {})): FlowItem => ({
  ...wa(id, on, set),
  handle: id,
})
const place = (id: string, cloud: boolean, ...streams: FlowStream[]): FlowPlace => ({
  id,
  name: id,
  cloud,
  note: '',
  streams,
})
const chats = (state: FlowStream['state'], ...items: FlowItem[]): FlowStream => ({
  kind: 'chats',
  state,
  items,
})

describe('the list of accounts', () => {
  it('has an account that is in more places once, with every place', () => {
    const rows = listRows([
      [
        place('cloud', true, chats('on', wa('a', true))),
        place('here', false, chats('on', wa('b', true))),
      ],
      [place('cloud', true, chats('on', wa('a', false)))],
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.ids).toEqual(['a', 'b'])
    expect(rows[0]!.places.map((p) => p.id)).toEqual(['cloud', 'here'])
    expect(rows[0]!.toggles.map((t) => t?.on)).toEqual([true, false])
  })

  it('turns it off in every place, without the question of the map', async () => {
    const asks = vi.fn(async () => {})
    const only = vi.fn(async () => {})
    const b = vi.fn(async () => {})
    const first = { ...wa('a'), pick: { on: true, set: asks, only } }
    const [row] = listRows([
      [
        place('cloud', true, chats('on', first)),
        place('here', false, chats('on', wa('b', true, b))),
      ],
    ])
    await row!.toggles[0]!.set(false)
    expect(only).toHaveBeenCalledWith(false)
    expect(b).toHaveBeenCalledWith(false)
    expect(asks).not.toHaveBeenCalled()
  })

  it('leaves the rest of a computer out when it opens it for one account', async () => {
    const done: string[] = []
    const note = (id: string) => vi.fn(async (on: boolean) => void done.push(`${id} ${on}`))
    const stream = {
      ...chats('off', other('a', true, note('a')), other('b', true, note('b'))),
      onChange: () => void done.push('open'),
    }
    const mail: FlowStream = {
      kind: 'mail',
      state: 'off',
      items: [{ id: 'm', name: 'm', pick: { on: true, set: note('m') } }],
    }
    const rows = listRows([[place('here', false, stream, mail)]])
    await rows[0]!.toggles[0]!.set(true)
    expect(done).toEqual(['a true', 'b false', 'm false', 'open'])
    expect(rows[0]!.toggles[0]!.brings).toBeUndefined()
  })

  it('says it when everything of a place comes along', () => {
    const stream = { ...chats('off', wa('a')), onChange: () => undefined }
    const [row] = listRows([[place('Laptop', false, stream)]])
    expect(row!.toggles[0]).toMatchObject({ on: false, fixed: false, brings: 'Laptop' })
  })

  it('has no switch that works for what an older Atrium cannot leave out', () => {
    const [row] = listRows([[place('Laptop', false, chats('on', wa('a')))], []])
    expect(row!.toggles).toEqual([expect.objectContaining({ on: true, fixed: true }), undefined])
  })

  it('says once which place keeps the switches stuck', () => {
    const cloud = { ...place('cloud', true, chats('on', wa('a'), wa('b'))), fixed: 'Update it.' }
    const here = place('here', false, chats('on', wa('c', true)))
    expect(listRows([[here, cloud]])[0]!.toggles[0]).toMatchObject({
      fixed: true,
      why: 'Update it.',
    })
    expect(fixedBy([[here], [here, cloud]]).map((n) => [n.place, n.why])).toEqual([
      ['cloud', 'Update it.'],
    ])
    const newer = { ...cloud, streams: [chats('on', wa('a', true))] }
    expect(fixedBy([[newer]])).toEqual([])
  })

  it('puts what the app knows with its row, also what moved away', () => {
    const rows = listRows([[place('cloud', true, chats('on', wa('a', true)))]])
    const own = [
      { id: 'a', handle: '+31 6' },
      { id: 'old', handle: '+31 6' },
      { id: 'new', handle: 'x' },
    ]
    const list = joinRows(rows, 'chats', own, (o) => ({ ...wa(o.id), handle: o.handle }))
    expect(list.map((l) => [!!l.row, l.own.map((o) => o.id)])).toEqual([
      [true, ['a', 'old']],
      [false, ['new']],
    ])
  })
})

it('tells what a place still needs, once', () => {
  const ask: FlowStream = { kind: 'mail', state: 'ask', items: [], why: 'Allow it there.' }
  const screen = [place('Laptop', false, ask, { ...chats('on', wa('a')), why: 'Shows once.' })]
  // One that waits for another computer still says so below the list, with its button.
  const act = { label: 'Show this one', run: () => undefined }
  const box = { id: 'm', name: 'Work' }
  const off: FlowStream = { kind: 'mail', state: 'off', items: [box], why: 'One at a time.' }
  const other = { ...off, onChange: () => undefined }
  expect(noticesOf([[place('Mac', false, { ...other, act })]], 'mail')).toMatchObject([{ act }])
  expect(noticesOf([[place('Mac', false, other)]], 'mail')).toEqual([])
  expect(noticesOf([screen, screen], 'mail').map((n) => n.why)).toEqual(['Allow it there.'])
  expect(noticesOf([screen], 'chats')).toEqual([])
})
