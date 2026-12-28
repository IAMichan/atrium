import { describe, expect, it, vi } from 'vitest'

vi.mock('@/store', () => ({ useStore: { getState: () => ({ loadMail: () => undefined }) } }))
vi.mock('./account', () => ({ computers: vi.fn() }))
vi.mock('./runtime', () => ({ sessionEnded: vi.fn() }))
const desk = vi.hoisted(() => ({
  fetch: (_: string): Promise<Response> => Promise.reject(new Error('off')),
}))
vi.mock('./tunnel', () => ({
  Tunnel: class {
    host = 'desk'
    fetch = (path: string) => desk.fetch(path)
    listen = () => new Promise(() => undefined)
    close = () => undefined
  },
}))
const { best, isForHome, Home } = await import('./home')
const { useHome } = await import('@/lib/home')

describe('where mail comes from', () => {
  it('only takes mail and the window to the computer', () => {
    for (const path of [
      '/v1/mail/mailboxes',
      '/v1/mail/messages?q=a',
      '/v1/web',
      '/v1/web/window/ai',
    ])
      expect(isForHome(path), path).toBe(true)
    for (const path of ['/v1/chats', '/v1/media/a', '/v1/webhost/poll', '/v1/search?q=/v1/mail/'])
      expect(isForHome(path), path).toBe(false)
  })
  it('takes the computer that shows mail', () => {
    const at = (id: string, mail: 'here' | 'off' | 'old' | 'away') => ({ id, mail })
    expect(best([at('a', 'away'), at('b', 'off'), at('c', 'here'), at('d', 'here')])?.id).toBe('c')
    expect(best([at('a', 'away'), at('b', 'old'), at('c', 'off')])?.id).toBe('c')
    expect(best([])).toBeNull()
  })
})

describe('the chats of the computer beside those of the Cloud', () => {
  it('has them only when the person wants that', async () => {
    const { computers } = await import('./account')
    vi.mocked(computers).mockResolvedValue([{ id: 'desk', name: 'Desk' } as never])
    const events = { visibilityState: 'visible', addEventListener: () => undefined }
    vi.stubGlobal('document', events)
    const cloud = {
      host: 'cloud',
      fetch: async (path: string) =>
        Response.json(path === '/v1/health' ? { always_on: true } : [{ id: 'wa' }]),
    }
    desk.fetch = async (path) =>
      Response.json(path === '/v1/web' ? { window: false } : [{ id: 'sc' }])
    for (const [stored, want] of [
      [null, ['wa']],
      ['1', ['wa', 'sc']],
    ] as const) {
      vi.stubGlobal('localStorage', { getItem: () => stored })
      const home = new Home({} as never, cloud as never)
      await home.look()
      const res = await home.transport.fetch('/v1/accounts', { method: 'GET', headers: {} })
      expect(((await res.json()) as { id: string }[]).map((a) => a.id)).toEqual(want)
      expect(home.beside() !== null).toBe(stored === '1')
    }
    vi.unstubAllGlobals()
  })
})

describe('asking the computer for mail', () => {
  const flush = () => vi.advanceTimersByTimeAsync(0)
  it('looks often while it waits, and keeps an older computer apart', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    let info: Record<string, unknown> = { window: true, mail: false }
    const looks = vi.fn()
    const tunnel = {
      host: 'desk',
      fetch: async (path: string) => {
        if (path === '/v1/health') return new Response('{"always_on":false}')
        looks()
        return new Response(JSON.stringify(info))
      },
    }
    const home = new Home({} as never, tunnel as never)
    await home.look()
    expect(useHome.getState()).toMatchObject({ mail: 'off', ask: null })

    info = { ...info, mail_ask: 'none' }
    await home.look()
    expect(useHome.getState().ask).toBe('none')

    info = { ...info, mail_ask: 'waiting' }
    useHome.setState({ ask: 'waiting' }) // what the button does
    await flush()
    looks.mockClear()
    await vi.advanceTimersByTimeAsync(3000)
    expect(looks).toHaveBeenCalledTimes(1)

    info = { ...info, mail_ask: 'denied' }
    await vi.advanceTimersByTimeAsync(3000)
    expect(useHome.getState()).toMatchObject({ mail: 'off', ask: 'denied' })
    looks.mockClear()
    await vi.advanceTimersByTimeAsync(3000)
    expect(looks).not.toHaveBeenCalled()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})
