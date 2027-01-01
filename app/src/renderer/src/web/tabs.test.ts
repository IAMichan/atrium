import { beforeEach, describe, expect, it, vi } from 'vitest'

/** One browser: what is stored, and the locks and the line that its tabs share. */
let shared: Storage
let held: { name: string }[]
let lines: Set<{ onmessage?: (e: { data: unknown }) => void }>

function storage(): Storage {
  const target = {} as Record<string, string>
  const methods: Record<string, unknown> = {
    getItem: (k: string) => target[k] ?? null,
    setItem: (k: string, v: string) => void (target[k] = String(v)),
    removeItem: (k: string) => void delete target[k],
    clear: () => Object.keys(target).forEach((k) => delete target[k]),
  }
  return new Proxy(target, {
    get: (t, k: string) => methods[k] ?? t[k],
  }) as unknown as Storage
}

const nothing = async (): Promise<void> => undefined
vi.mock('@/lib/chatPictures', () => ({ clearChatPictures: nothing }))
vi.mock('@/lib/gifPreviews', () => ({ clearGifPreviews: nothing }))
let mailKey: () => string | null
vi.mock('@/lib/mailFiles', () => ({
  clearMailStore: nothing,
  sealMailWith: (key: typeof mailKey) => void (mailKey = key),
}))
vi.mock('@/lib/ownSounds', () => ({ clearOwnSounds: nothing }))
vi.mock('@/lib/page', () => ({ isPane: false, isExtra: false }))

const settle = (): Promise<unknown> => new Promise((done) => setTimeout(done, 5))

/** A tab with its own modules. The globals are those of the tab that acts, see `act`. */
async function openTab(tab: Storage = storage()) {
  const mine: { name: string }[] = []
  const listeners: Record<string, (e: { persisted: boolean }) => void> = {}
  const reload = vi.fn()
  const act = (): void => {
    vi.stubGlobal('sessionStorage', tab)
    vi.stubGlobal('localStorage', shared)
    vi.stubGlobal('location', { search: '', hash: '', reload })
    vi.stubGlobal('window', {
      addEventListener: (name: string, fn: () => void) => (listeners[name] = fn),
    })
    vi.stubGlobal('document', { addEventListener: () => undefined })
    vi.stubGlobal('navigator', {
      locks: {
        query: async () => ({ held: [...held] }),
        request: async (name: string, work: () => Promise<unknown>) => {
          const lock = { name }
          held.push(lock)
          mine.push(lock)
          await work()
        },
      },
    })
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        onmessage?: (e: { data: unknown }) => void
        constructor() {
          lines.add(this)
        }
        postMessage(data: unknown): void {
          for (const line of lines) if (line !== this) line.onmessage?.({ data })
        }
      },
    )
  }
  act()
  vi.resetModules()
  const session = await import('./session')
  const { lookBeside } = await import('./tabs')
  session.keepStorageWithTheTab()
  await settle()
  return {
    ...session,
    lookBeside,
    act,
    tab,
    reload,
    signIn: async (deviceId: string): Promise<void> => {
      act()
      const dataKey = new Uint8Array(32)
      session.saveSession({ token: 't', deviceId, userId: 'u', name: 'n', dataKey }, false)
      await settle()
    },
    close: async (): Promise<void> => {
      act()
      listeners.pagehide?.({ persisted: false })
      held = held.filter((l) => !mine.includes(l))
      await settle()
    },
  }
}

beforeEach(() => {
  shared = storage()
  held = []
  lines = new Set()
})

// First: the tabs of the tests below still look around for a moment after they are done.
it('clears what a tab that crashed left, and starts without it', async () => {
  shared.setItem('atrium.drafts', 'of somebody else')
  const tab = await openTab()
  expect(shared.getItem('atrium.drafts')).toBeNull()
  expect(tab.reload).toHaveBeenCalledTimes(1)
})

describe('two tabs with a sign-in of their own', () => {
  it('a second tab leaves the passcode and the drafts of the first alone', async () => {
    const first = await openTab()
    await first.signIn('one')
    shared.setItem('atrium.lock', 'passcode')
    shared.setItem('atrium.drafts', 'half a mail')
    const second = await openTab()
    expect(shared.getItem('atrium.lock')).toBe('passcode')
    expect(shared.getItem('atrium.drafts')).toBe('half a mail')
    await second.close()
    expect(shared.getItem('atrium.drafts')).toBe('half a mail')
  })

  it('signing out in one leaves the other signed in, with its settings', async () => {
    const first = await openTab()
    await first.signIn('one')
    shared.setItem('atrium.lock', 'passcode')
    const second = await openTab()
    await second.signIn('two')
    await second.lookBeside()
    await second.forgetEverything('Signed out')
    expect(second.loadSession()).toBeNull()
    expect(shared.getItem('atrium.lock')).toBe('passcode')
    first.act()
    expect(first.loadSession()?.deviceId).toBe('one')
  })

  it('both can open the files of a mail, and the key goes with the last one', async () => {
    const first = await openTab()
    await first.signIn('one')
    const key = mailKey()
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    const second = await openTab()
    await second.signIn('two')
    expect(mailKey()).toBe(key)
    await first.close()
    expect(mailKey()).toBe(key)
    second.act()
    await second.lookBeside()
    await second.close()
    expect(Object.values({ ...shared })).not.toContain(key)
    await openTab(second.tab)
    expect(mailKey()).toBe(key)
  })

  it('the last one that goes leaves nothing behind', async () => {
    const first = await openTab()
    await first.signIn('one')
    const second = await openTab()
    await second.signIn('two')
    shared.setItem('atrium.drafts', 'half a mail')
    await first.close()
    expect(shared.getItem('atrium.drafts')).toBe('half a mail')
    second.act()
    await second.lookBeside()
    await second.close()
    expect(shared.getItem('atrium.drafts')).toBeNull()
    // A reload of that tab has it again.
    await openTab(second.tab)
    expect(shared.getItem('atrium.drafts')).toBe('half a mail')
  })
})
