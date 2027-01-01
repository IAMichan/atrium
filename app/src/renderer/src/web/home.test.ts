import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prefs = vi.hoisted(() => ({ completeMessages: false }))
vi.mock('@/store', () => ({
  useStore: { getState: () => ({ loadMail: () => undefined, mail: { boxes: [] }, prefs }) },
}))
const load = vi.fn()
vi.mock('@/store/calendar', () => ({ useCalendar: { getState: () => ({ load, changed: load }) } }))
vi.mock('./account', () => ({ computers: vi.fn() }))
vi.mock('@/api/stream', () => ({
  openReconnectingStream: () => ({ close: () => undefined }),
}))
vi.mock('./runtime', () => ({ sessionEnded: vi.fn() }))
/** What each computer says about itself; without an answer it is off. */
const says: Record<string, Record<string, unknown> | undefined> = {}
/** Answers for the computer instead, with something else for each path. */
const desk: { fetch?: (path: string) => Promise<Response> } = {}
vi.mock('./tunnel', () => ({
  Tunnel: class {
    constructor(
      _session: unknown,
      public host: string,
    ) {}
    async fetch(path: string): Promise<Response> {
      if (this.host === 'desk' && desk.fetch) return desk.fetch(path)
      if (!says[this.host]) throw new Error('off')
      if (/^\/v1\/(accounts|mail\/mailboxes)$/.test(path)) return new Response('[]')
      return new Response(JSON.stringify(says[this.host]))
    }
    listen(): Promise<never> {
      return new Promise(() => undefined)
    }
    close(): void {}
  },
}))
const { best, calendarsInCloud, canAddToCloud, deskState, isForHome, mailInCloud, Home } =
  await import('./home')
const { computers } = await import('./account')
const { Tunnel } = await import('./tunnel')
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
    const at = (id: string, mail: 'here' | 'off' | 'old' | 'away', more = {}) => ({
      id,
      mail,
      ...more,
    })
    expect(best([at('a', 'away'), at('b', 'off'), at('c', 'here'), at('d', 'here')])?.id).toBe('c')
    expect(best([at('a', 'away'), at('b', 'old'), at('c', 'off')])?.id).toBe('c')
    expect(best([])).toBeNull()
    // One that has the mail of the Cloud as well goes first, also before the choice of the person.
    const both = at('b', 'here', { mailWith: 'cloud', mailboxes: true })
    expect(best([at('a', 'here', { mailboxes: true }), both], 'cloud', 'a')?.id).toBe('b')
    expect(best([both, { ...both, id: 'c' }], 'cloud', 'c')?.id).toBe('c')
    expect(best([at('a', 'here', { mailWith: 'cloud' }), both], 'cloud')?.id).toBe('b')
    // Without permission there is no mail, whatever the person chose.
    expect(best([both, at('a', 'off')], 'cloud', 'a')?.id).toBe('b')
  })
})

describe('where calendars come from', () => {
  const cloud = { hasCalendar: true, calendars: false }
  it('takes the cloud when it has some, or when no computer has them', () => {
    expect(calendarsInCloud({ ...cloud, calendars: true }, { mail: 'here', calendars: true })).toBe(
      true,
    )
    expect(calendarsInCloud(cloud, { mail: 'off', calendars: true })).toBe(false)
    expect(calendarsInCloud(cloud, { mail: 'off', calendars: false })).toBe(true)
    expect(calendarsInCloud(cloud, { mail: 'away' })).toBe(true)
    expect(calendarsInCloud(cloud, null)).toBe(true)
    // It does not say it yet, so it may have some.
    expect(calendarsInCloud(cloud, { mail: 'off' })).toBe(false)
    // A cloud from before calendars.
    expect(calendarsInCloud({}, null)).toBe(false)
    expect(calendarsInCloud(null, null)).toBe(false)
  })

  it('goes along when they move to the cloud', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.mocked(computers).mockResolvedValue([{ id: 'desk', alwaysOn: false }] as never)
    says.cloud = { always_on: true, window: false, mail: false, has_calendar: true }
    says.cloud.calendars = false
    says.desk = { window: true, mail: false, has_calendar: true, calendars: true }
    const home = new Home({} as never, new Tunnel({} as never, 'cloud'))
    const at = (path: string): string => home.tunnelFor(path).host
    await home.look()
    expect(at('/v1/calendar/events?from=1')).toBe('desk')
    expect(at('/v1/chats')).toBe('cloud')

    load.mockClear()
    says.cloud.calendars = true
    says.desk.calendars = false
    await home.look()
    expect(at('/v1/calendar')).toBe('cloud')
    expect(at('/v1/mail/mailboxes')).toBe('desk')
    expect(load).toHaveBeenCalledTimes(1)

    // The computer goes off: nothing changes for the calendars.
    says.desk = undefined
    await home.look()
    expect(at('/v1/calendar')).toBe('cloud')
    expect(load).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

describe('mailboxes in the cloud', () => {
  it('takes them from the cloud, unless the computer has them together with its own', () => {
    const cloud = { mailboxes: true }
    expect(mailInCloud(cloud, null, 'cloud')).toBe(true)
    expect(mailInCloud(cloud, { mail: 'here' }, 'cloud')).toBe(true)
    expect(mailInCloud(cloud, { mail: 'here', mailWith: 'other' }, 'cloud')).toBe(true)
    expect(mailInCloud(cloud, { mail: 'here', mailWith: 'cloud' }, 'cloud')).toBe(false)
    // The person did not allow the mail of that computer in the browser.
    expect(mailInCloud(cloud, { mail: 'off', mailWith: 'cloud' }, 'cloud')).toBe(true)
    // None there, or an older Atrium.
    expect(mailInCloud({ mailboxes: false }, null, 'cloud')).toBe(false)
    expect(mailInCloud({}, null, 'cloud')).toBe(false)
    expect(mailInCloud(null, null, 'cloud')).toBe(false)
  })

  it('stays there when the computer goes off', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.mocked(computers).mockResolvedValue([{ id: 'desk', alwaysOn: false }] as never)
    delete desk.fetch
    says.cloud = { always_on: true, window: false, mail: true, mailboxes: true }
    says.desk = { window: true, mail: true, mailboxes: true, mail_with: 'cloud' }
    const home = new Home({} as never, new Tunnel({} as never, 'cloud'))
    const at = (path: string): string => home.tunnelFor(path).host
    await home.look()
    expect(at('/v1/mail/messages')).toBe('desk')
    expect(useHome.getState()).toMatchObject({ mail: 'here', cloudMail: false })
    expect(useHome.getState().mailWithChats).toBe(false)

    says.desk = undefined
    await home.look()
    expect(at('/v1/mail/messages')).toBe('cloud')
    expect(useHome.getState()).toMatchObject({ mail: 'here', cloudMail: true })
    expect(useHome.getState().mailWithChats).toBe(true)
    vi.useRealTimers()
  })
})

describe('the mail of a computer beside that of the cloud', () => {
  const stored = new Map<string, string>()
  beforeEach(() => {
    vi.useFakeTimers()
    stored.clear()
    delete desk.fetch
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    })
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.mocked(computers).mockResolvedValue([
      { id: 'laptop', name: 'Laptop', alwaysOn: false },
      { id: 'desk', name: 'Desk', alwaysOn: false },
    ])
    says.cloud = { always_on: true, window: false, mail: true, mailboxes: true }
    says.laptop = { window: true, mail: true, mailboxes: true }
    says.desk = { window: true, mail: true, mailboxes: true, mail_with: 'cloud' }
  })
  afterEach(() => {
    delete says.laptop
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const start = async () => {
    const home = new Home({} as never, new Tunnel({} as never, 'cloud'))
    await home.look()
    return { home, at: () => home.tunnelFor('/v1/mail/messages').host }
  }

  it('says what is missing', () => {
    const cloud = { mailboxes: true }
    const here = { mail: 'here', mailWith: 'cloud' } as const
    expect(deskState(cloud, here, 'cloud', null)).toBe('with')
    expect(deskState(cloud, { mail: 'here' }, 'cloud', null)).toBe('apart')
    expect(deskState({ mailboxes: false }, { mail: 'here' }, 'cloud', null)).toBe('with')
    expect(deskState(cloud, { mail: 'off' }, 'cloud', null)).toBe('off')
    expect(deskState(cloud, here, 'cloud', 'none')).toBe('hidden')
  })

  it('takes the computer that has both, not the first one with mail', async () => {
    const { at } = await start()
    expect(at()).toBe('desk')
    expect(useHome.getState().desk).toMatchObject({ id: 'desk', name: 'Desk', state: 'with' })
  })

  it('leaves a computer with half of the mail as soon as a better one is on', async () => {
    const better = says.desk
    says.desk = undefined
    const { at } = await start()
    expect(at()).toBe('cloud')
    expect(useHome.getState().desk).toMatchObject({ id: 'laptop', state: 'apart' })
    says.desk = better
    await vi.advanceTimersByTimeAsync(20_000)
    expect(at()).toBe('desk')
  })

  it('goes on with the cloud when the computer goes off, and says which one is missing', async () => {
    says.laptop = undefined
    const { home, at } = await start()
    const back = says.desk
    says.desk = undefined
    const res = await home.transport.fetch('/v1/mail/messages', { method: 'GET', headers: {} })
    expect(res.ok).toBe(true)
    expect(at()).toBe('cloud')
    expect(useHome.getState()).toMatchObject({ mail: 'here', desk: { id: 'desk', state: 'away' } })
    says.desk = back
    await vi.advanceTimersByTimeAsync(3000)
    expect(at()).toBe('desk')
  })

  it('never sends something to the cloud that was for the computer', async () => {
    const { home } = await start()
    says.desk = undefined
    const sent = home.transport.fetch('/v1/mail/outbox', { method: 'POST', headers: {} })
    await expect(sent).rejects.toThrow('off')
  })

  it('can be turned off in this browser, and on again', async () => {
    const { home, at } = await start()
    await home.takeMailFrom('none')
    expect(at()).toBe('cloud')
    expect(useHome.getState().desk?.state).toBe('hidden')
    await home.takeMailFrom(null)
    expect(at()).toBe('desk')
  })

  it('goes to another computer and back, also during a look', async () => {
    says.laptop = { ...says.desk }
    const { home, at } = await start()
    const first = at()
    const other = first === 'desk' ? 'laptop' : 'desk'
    void home.look()
    await home.takeMailFrom(other)
    expect(at()).toBe(other)
    expect(useHome.getState().desk).toMatchObject({ id: other, state: 'with' })
    void home.look()
    await home.takeMailFrom('none')
    expect(at()).toBe('cloud')
    await home.takeMailFrom(first)
    expect(at()).toBe(first)
  })

  it('shows what is on every computer', async () => {
    const { home } = await start()
    says.desk = undefined
    const found = await home.survey()
    expect(found.map((c) => [c.id, c.mail])).toEqual([
      ['laptop', 'here'],
      ['desk', 'away'],
    ])
  })
})

describe('adding a mailbox from a browser', () => {
  it('is possible unless that would hide the mail of the computer', () => {
    const none = { hasMail: true, mailboxes: false }
    const own = { mail: 'here', mailboxes: true } as const
    expect(canAddToCloud(none, null, 'cloud')).toBe(true)
    expect(canAddToCloud(none, { mail: 'off', mailboxes: true }, 'cloud')).toBe(true)
    expect(canAddToCloud(none, { mail: 'here', mailboxes: false }, 'cloud')).toBe(true)
    expect(canAddToCloud(none, { ...own, mailWith: 'cloud' }, 'cloud')).toBe(true)
    expect(canAddToCloud(none, own, 'cloud')).toBe(false)
    expect(canAddToCloud({ ...none, mailboxes: true }, own, 'cloud')).toBe(true)
    // The chats come from a computer, or from an Atrium without mail.
    expect(canAddToCloud(null, own, 'cloud')).toBe(false)
    expect(canAddToCloud({}, null, 'cloud')).toBe(false)
  })

  it('goes to the Cloud, and the mail comes from there at once', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.mocked(computers).mockResolvedValue([])
    says.cloud = { always_on: true, window: false, mail: true, has_mail: true, mailboxes: false }
    const home = new Home({} as never, new Tunnel({} as never, 'cloud'))
    await home.look()
    expect(useHome.getState()).toMatchObject({ mail: 'away', cloudMail: false, canAddMail: true })
    await home.transport.fetch('/v1/mail/mailboxes', { method: 'POST', headers: {} })
    expect(useHome.getState()).toMatchObject({ mail: 'here', cloudMail: true })
    vi.unstubAllGlobals()
  })
})

describe('the chats of the computer beside those of the Cloud', () => {
  it('has them only when the person wants that', async () => {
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
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => (key === 'atrium.web.both' ? stored : null),
        setItem: () => undefined,
      })
      const home = new Home({} as never, cloud as never)
      await home.look()
      const res = await home.transport.fetch('/v1/accounts', { method: 'GET', headers: {} })
      expect(((await res.json()) as { id: string }[]).map((a) => a.id)).toEqual(want)
      expect(home.beside() !== null).toBe(stored === '1')
    }
    vi.unstubAllGlobals()
  })
})

describe('the chats of more computers', () => {
  it('has those of each one that was chosen, which hears first what to leave out', async () => {
    vi.mocked(computers).mockResolvedValue([{ id: 'desk', name: 'Desk' } as never])
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    const kept: Record<string, string> = {
      'atrium.web.beside': JSON.stringify([{ id: 'desk', name: 'Asus' }, { id: 'cloud' }, 3]),
      'atrium.web.hidden': '["x"]',
    }
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept[key] ?? null,
      setItem: () => undefined,
    })
    const cloud = {
      host: 'cloud',
      fetch: async (path: string) =>
        Response.json(path === '/v1/health' ? { always_on: true } : [{ id: 'wa' }]),
    }
    const asked: string[] = []
    desk.fetch = async (path) => {
      asked.push(path)
      return Response.json(
        path === '/v1/web' ? { window: false, hidden: { can: true, ids: [] } } : [{ id: 'sc' }],
      )
    }
    const home = new Home({} as never, cloud as never)
    const accounts = async (): Promise<unknown> =>
      (await home.transport.fetch('/v1/accounts', { method: 'GET', headers: {} })).json()
    expect(await accounts()).toEqual([{ id: 'wa' }, { id: 'sc', from: 'Asus' }])
    expect(asked).toEqual(['/v1/web', '/v1/web/hidden', '/v1/accounts'])
    expect(home.besides().map((t) => t.host)).toEqual(['desk'])

    // The same computer as the one with the mail: its chats still come in once.
    kept['atrium.web.both'] = '1'
    await home.look()
    expect(await accounts()).toEqual([{ id: 'wa' }, { id: 'sc', aside: true }])
    expect(home.besides()).toHaveLength(1)
    vi.unstubAllGlobals()
  })
})

describe('the computer that does the AI help', () => {
  const AI = '/v1/web/window/ai'
  const computer = (host: string, ai: boolean) => ({
    host,
    fetch: async (path: string) =>
      Response.json(
        path === '/v1/health'
          ? { always_on: false }
          : path === '/v1/web'
            ? { window: true, mail: true }
            : { ai, ai_url: `https://${host}` },
      ),
  })
  beforeEach(() => {
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
    vi.mocked(computers).mockClear()
    vi.mocked(computers).mockResolvedValue([{ id: 'desk', alwaysOn: false }] as never)
    desk.fetch = computer('desk', true).fetch
  })
  afterEach(() => vi.unstubAllGlobals())

  it('is another one when the one in use has no AI, only for that', async () => {
    const home = new Home({} as never, computer('laptop', false) as never)
    await home.look()
    expect(useHome.getState().helper).toEqual({ host: 'desk', ai_url: 'https://desk' })
    expect(home.tunnelFor(AI).host).toBe('desk')
    for (const path of ['/v1/web/window/can', '/v1/web/window/transcribe', '/v1/mail/mailboxes'])
      expect(home.tunnelFor(path).host, path).toBe('laptop')
  })

  it('is the one in use when that has an AI', async () => {
    const home = new Home({} as never, computer('laptop', true) as never)
    await home.look()
    expect(home.tunnelFor(AI).host).toBe('laptop')
    expect(computers).not.toHaveBeenCalled()
  })

  describe('with a model only for the rest of a message', () => {
    const COMPLETE = '/v1/web/window/complete'
    const says = (host: string, can: object, always_on = false) => ({
      host,
      fetch: vi.fn(async (path: string) =>
        Response.json(
          path === '/v1/health'
            ? { always_on }
            : path === '/v1/web'
              ? { window: true, mail: true }
              : can,
        ),
      ),
    })
    const wants = (completeMessages: boolean): void =>
      void (prefs.completeMessages = completeMessages)
    afterEach(() => wants(false))

    it('asks the computer that has it, and leaves the other help where it was', async () => {
      wants(true)
      desk.fetch = says('desk', { ai: true, ai_url: 'https://desk', complete: true }).fetch
      const home = new Home({} as never, says('laptop', { ai: true, ai_url: 'x' }) as never)
      await home.look()
      expect(useHome.getState()).toMatchObject({ helper: { host: 'laptop' }, completer: 'desk' })
      expect(home.tunnelFor(COMPLETE).host).toBe('desk')
      expect(home.tunnelFor(AI).host).toBe('laptop')
    })

    it('looks for no other computer while this browser suggests nothing', async () => {
      const home = new Home({} as never, says('laptop', { ai: true, ai_url: 'x' }) as never)
      await home.look()
      expect(computers).not.toHaveBeenCalled()
      expect(useHome.getState().completer).toBeNull()
    })
  })

  it('is nobody when no computer has one', async () => {
    desk.fetch = computer('desk', false).fetch
    const home = new Home({} as never, computer('laptop', false) as never)
    await home.look()
    expect(useHome.getState().helper).toBeNull()
    expect(home.tunnelFor(AI).host).toBe('laptop')
  })
})

describe('asking the computer for mail', () => {
  const flush = () => vi.advanceTimersByTimeAsync(0)
  it('looks often while it waits, and keeps an older computer apart', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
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

describe('leaving something out of this browser', () => {
  let kept: Record<string, string>
  const sent: { host: string; ids: string[] }[] = []
  /** What the Atriums keep, and answer from. */
  const ids: Record<string, string[]> = {}
  const info = (host: string) => ({
    window: false,
    mail: true,
    mailboxes: true,
    mail_with: host === 'desk' ? 'cloud' : undefined,
    always_on: host === 'cloud',
    hidden: {
      can: true,
      ids: ids[host] ?? [],
      accounts: (ids[host] ?? []).includes('wa') ? [{ id: 'wa', created_at: 1 }] : [],
      mailboxes: [],
      calendars: [],
      kept: { chats: 0, mail: host === 'desk' ? 2 : 0, calendars: 0 },
    },
  })
  const off = new Set<string>()
  const tunnel = (host: string) => {
    const t = new Tunnel({} as never, host)
    return t
  }
  beforeEach(() => {
    vi.useFakeTimers()
    kept = {}
    sent.length = 0
    off.clear()
    for (const host of Object.keys(ids)) delete ids[host]
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept[k] ?? null,
      setItem: (k: string, v: string) => (kept[k] = v),
      removeItem: (k: string) => delete kept[k],
    })
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => undefined })
    vi.mocked(computers).mockResolvedValue([
      { id: 'cloud', alwaysOn: true },
      { id: 'desk', alwaysOn: false },
    ] as never)
    vi.spyOn(Tunnel.prototype, 'fetch').mockImplementation(async function (
      this: { host: string },
      path: string,
      init: { method?: string; body?: unknown },
    ) {
      if (off.has(this.host)) throw new Error('off')
      if (path === '/v1/web/hidden' && init.method === 'PUT') {
        ids[this.host] = (JSON.parse(init.body as string) as { ids: string[] }).ids
        sent.push({ host: this.host, ids: ids[this.host]! })
        return new Response(null, { status: 204 })
      }
      if (path === '/v1/accounts')
        return Response.json(
          [
            { id: 'wa', created_at: 1 },
            { id: 'tg', created_at: 2 },
          ].filter((a) => !ids[this.host]?.includes(a.id)),
        )
      if (path === '/v1/mail/mailboxes') return Response.json([])
      return Response.json(info(this.host))
    } as never)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('tells every Atrium, and keeps it on the map in its own place', async () => {
    const home = new Home({} as never, tunnel('cloud'))
    await home.leaveOut('wa', true, 'cloud')
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toEqual([
      { host: 'cloud', ids: ['wa'] },
      { host: 'desk', ids: ['wa'] },
    ])
    const [cloud, desk] = await home.survey()
    expect(cloud).toMatchObject({ canHide: true, accounts: [{ id: 'wa' }, { id: 'tg' }] })
    expect(desk?.kept?.mail).toBe(2)
  })

  it('keeps quick choices together', async () => {
    const home = new Home({} as never, tunnel('cloud'))
    await Promise.all([home.leaveOut('wa', true, 'cloud'), home.leaveOut('tg', true, 'cloud')])
    expect(ids.cloud).toEqual(['wa', 'tg'])
  })

  it('takes the choice back when it did not arrive', async () => {
    const home = new Home({} as never, tunnel('cloud'))
    off.add('cloud')
    await expect(home.leaveOut('wa', true, 'cloud')).rejects.toThrow('off')
    expect(kept['atrium.web.hidden']).toBe('[]')
  })

  it('tells a computer that was off as soon as it is on', async () => {
    const home = new Home({} as never, tunnel('cloud'))
    off.add('desk')
    await home.leaveOut('wa', true, 'cloud')
    await vi.advanceTimersByTimeAsync(0)
    expect(ids.desk).toBeUndefined()
    off.clear()
    await home.survey()
    expect(ids.desk).toEqual(['wa'])
  })

  it('takes over what the Atriums know when this browser forgot it', async () => {
    ids.cloud = ['wa']
    const home = new Home({} as never, tunnel('cloud'))
    await home.survey()
    expect(kept['atrium.web.hidden']).toBe('["wa"]')
  })
})
