import { beforeEach, describe, expect, it, vi } from 'vitest'

const stores = vi.hoisted(() => new Map<string, Map<string, unknown>>())
vi.mock('./localDb', () => ({
  localDb: (name: string) => {
    const kept = new Map<string, unknown>()
    stores.set(name, kept)
    const store = {
      put: (value: unknown, id: string) => void kept.set(id, structuredClone(value)),
      get: (id: string) => kept.get(id),
      delete: (id: string) => void kept.delete(id),
      getAllKeys: () => [...kept.keys()],
      count: () => kept.size,
      clear: () => kept.clear(),
    }
    return (_mode: string, act: (s: typeof store) => unknown) => Promise.resolve(act(store))
  },
}))

const {
  clearMailStore,
  keptMail,
  loadMailFiles,
  loadMailPages,
  putMailPages,
  saveMailFiles,
  sealMailWith,
} = await import('./mailFiles')

const KEY = 'ab'.repeat(32)
const file = (): File =>
  new File(['the secret plan'], 'plan.txt', { type: 'text/plain', lastModified: 5 })
/** Everything in the databases, as somebody who opens them sees it. */
async function onDisk(): Promise<string> {
  let out = ''
  const walk = (value: unknown): void => {
    if (value instanceof ArrayBuffer) out += Buffer.from(value).toString('latin1')
    else if (value && typeof value === 'object') for (const v of Object.values(value)) walk(v)
    else out += String(value)
  }
  for (const kept of stores.values()) for (const value of kept.values()) walk(value)
  return Promise.resolve(out)
}

describe('mail that is being written', () => {
  beforeEach(async () => {
    sealMailWith(() => null)
    await clearMailStore()
  })

  it('is sealed when the sign-in ends with the tab, and comes back in that tab', async () => {
    sealMailWith(() => KEY)
    await saveMailFiles('d1', [file()])
    await putMailPages({ d1: '<p>the secret page</p>' })
    expect(await onDisk()).not.toMatch(/secret|plan\.txt/)
    const [back] = (await loadMailFiles(['d1'])).get('d1')!
    expect([back!.name, back!.type, back!.lastModified, await back!.text()]).toEqual([
      'plan.txt',
      'text/plain',
      5,
      'the secret plan',
    ])
    expect((await loadMailPages(['d1'])).get('d1')).toBe('<p>the secret page</p>')
    expect((await keptMail()).pages).toEqual({ d1: '<p>the secret page</p>' })
  })
  it('says nothing to another tab', async () => {
    sealMailWith(() => KEY)
    await saveMailFiles('d1', [file()])
    await putMailPages({ d1: 'page' })
    for (const other of ['cd'.repeat(32), null]) {
      sealMailWith(() => other)
      expect((await loadMailFiles(['d1'], false)).size).toBe(0)
      expect((await loadMailPages(['d1'], false)).size).toBe(0)
    }
  })
  it('stays removed when it was removed right after it was saved', async () => {
    sealMailWith(() => KEY)
    void saveMailFiles('d1', [file()])
    await saveMailFiles('d1', [])
    expect((await loadMailFiles(['d1'])).size).toBe(0)
  })
  it('is stored as it is without a key', async () => {
    await putMailPages({ d1: 'page' })
    expect((await loadMailPages(['d1'])).get('d1')).toBe('page')
  })
})
