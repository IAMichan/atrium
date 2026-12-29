import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('location', { search: '' })
vi.stubGlobal('window', globalThis)
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
const { splitMove } = await import('./MoveToCloud')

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
