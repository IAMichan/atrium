import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('location', { search: '' })
vi.stubGlobal('window', globalThis)
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
const { splitMove, outlookGroup } = await import('./MoveToCloud')
const { canMoveFromMap } = await import('./toCloud')

const box = (id: string, more: { with?: string[]; error?: string } = {}) => ({
  id,
  name: id,
  email: `${id}@example.com`,
  ...more,
})
const here = [
  box('main', { with: ['shared'] }),
  box('shared', { with: ['main'] }),
  box('home', { error: 'no' }),
  box('own'),
]
const ids = (list: { id: string }[]): string[] => list.map((b) => b.id)

describe('what goes to the Cloud', () => {
  it('takes all that can go, and says what stays', () => {
    const { go, stay } = splitMove(here)
    expect(ids(go)).toEqual(['main', 'shared', 'own'])
    expect(ids(stay)).toEqual(['home'])
  })
  it('takes one, with those that use the same sign-in', () => {
    expect(ids(splitMove(here, 'own').go)).toEqual(['own'])
    expect(ids(splitMove(here, 'shared').go)).toEqual(['main', 'shared'])
    expect(splitMove(here, 'home')).toEqual({ go: [], stay: [here[2]] })
    expect(splitMove(here, 'gone')).toEqual({ go: [], stay: [] })
  })
})

describe('Outlook to the Cloud', () => {
  const mailboxes = [
    { ...box('team'), outlook: 'work' },
    box('imap'),
    { ...box('private'), outlook: 'private' },
    { ...box('work'), outlook: 'work' },
  ]
  it('starts with the owner even when choosing a shared mailbox', () => {
    expect(ids(outlookGroup(mailboxes, 'team'))).toEqual(['work', 'team'])
    expect(ids(outlookGroup(mailboxes, 'private'))).toEqual(['private'])
  })
  it('requires an explicit selection and a known owner', () => {
    expect(outlookGroup(mailboxes)).toEqual([])
    expect(outlookGroup(mailboxes, 'imap')).toEqual([])
    expect(outlookGroup(mailboxes.slice(0, 1), 'team')).toEqual([])
  })
  it('offers the separate sign-in on the map only for an eligible Outlook group', () => {
    const shared = { kind: 'web', provider: 'outlook' } as const
    const place = { ...box('team'), outlook: 'work', error: 'Cannot move directly' }
    expect(canMoveFromMap(shared, place, 'cloud')).toBe(true)
    expect(canMoveFromMap(shared, place)).toBe(false)
    expect(canMoveFromMap(shared, box('team'), 'cloud')).toBe(false)
    expect(canMoveFromMap({ ...shared, provider: 'gmail-web' }, place, 'cloud')).toBe(false)
    expect(canMoveFromMap({ ...shared, in_cloud: true }, place, 'cloud')).toBe(false)
    expect(canMoveFromMap({ kind: 'imap', provider: 'imap' }, place, 'cloud')).toBe(false)
  })
})
