import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AgentRequest } from '@/api/types'
import type { MailDraft } from '@/lib/mailDrafts'
import type { WebDraft } from '@/lib/webDrafts'

const state = vi.hoisted(() => ({
  webDrafts: {} as Record<string, WebDraft>,
  mail: {
    drafts: [] as Partial<MailDraft>[],
    boxes: [
      { id: 'desk', provider: 'microsoft', name: 'Desktop account' },
      { id: 'owner', provider: 'microsoft', name: 'Cloud account', in_cloud: true },
      { id: 'team', provider: 'microsoft', name: 'Team', in_cloud: true, session_of: 'owner' },
    ],
  },
}))
vi.mock('@/store', () => ({ useStore: (pick: (s: unknown) => unknown) => pick(state) }))
vi.mock('@/lib/webDrafts', () => ({
  useWebDrafts: (pick: (s: unknown) => unknown) => pick(state.webDrafts),
}))
vi.mock('@/components/Tick', () => ({ Tick: () => null }))
vi.mock('@/lib/web', () => ({ isWebVersion: true }))
vi.mock('./toCloud', () => ({
  usePlaces: () => ({
    sealed: true,
    places: {
      can: true,
      destination: 'cloud',
      here: [
        { id: 'a', name: 'Work', email: 'a@example.com', outlook: 'a' },
        { id: 'b', name: 'Shared', email: 'b@example.com', outlook: 'a' },
      ],
    },
  }),
}))
vi.stubGlobal('location', { search: '' })
vi.stubGlobal('window', globalThis)
vi.stubGlobal('localStorage', { getItem: () => null })
const { AddMailbox } = await import('./AddMailbox')
const { MoveToCloud, MoveOutcome } = await import('./MoveToCloud')

describe('Microsoft mail in the Cloud', () => {
  it('only offers accounts in the Cloud that have their own sign-in in the browser', () => {
    const ask = {
      mailboxes: [{ provider: 'microsoft', email: 'team@example.com' }],
    } as AgentRequest
    const html = renderToStaticMarkup(createElement(AddMailbox, { ask }))
    expect(html).toContain('Shared Microsoft mailbox')
    expect(html).toContain('Cloud account')
    expect(html).not.toContain('Desktop account')
    expect(html).not.toContain('opens with Team')
    expect(html).not.toContain('Its own sign-in')
    expect(html).toMatch(/type="submit"[^>]*disabled/)
  })
  it('shows the owner and shared address before the desktop move', () => {
    const html = renderToStaticMarkup(createElement(MoveToCloud, { id: 'b' }))
    expect(html).toContain('Sign in at Microsoft as a@example.com')
    expect(html).toContain('b@example.com')
    expect(html).toContain('Sign in and move')
    expect(html).toContain('the server can read your mail')
  })
  it('only confirms a pending move after all the addresses appear in the cloud', () => {
    const render = (pending: string[]) =>
      renderToStaticMarkup(createElement(MoveOutcome, { result: { pending } }))
    const waiting = render(['owner', 'desk'])
    expect(waiting).toContain('Keep Atrium open')
    expect(waiting).not.toContain('in the Cloud now')
    const confirmed = render(['owner', 'team'])
    expect(confirmed).toContain('The mailboxes are in the Cloud now')
    expect(confirmed).not.toContain('Keep Atrium open')
  })
  it('offers the group once in settings, without moving it automatically', () => {
    const html = renderToStaticMarkup(createElement(MoveToCloud))
    expect(html).toContain('Move a@example.com…')
    expect(html).not.toContain('Move b@example.com…')
    expect(html).not.toContain('type="submit"')
  })
  it('waits for a draft being sent directly from a shared Outlook folder', () => {
    const render = () => renderToStaticMarkup(createElement(MoveToCloud, { id: 'a' }))
    try {
      for (const status of ['held', 'sending'] as const) {
        state.webDrafts = { 'web:b:draft': { state: status } }
        expect(render()).toMatch(/type="submit"[^>]*disabled/)
      }
      state.webDrafts = { 'web:b:draft': { state: 'failed' }, 'web:desk:mail': { state: 'held' } }
      expect(render()).toContain('Sign in at Microsoft as a@example.com')
    } finally {
      state.webDrafts = {}
    }
  })
  it('waits for shared mailbox replies, forwards and outgoing mail, but allows new drafts', () => {
    const render = () => renderToStaticMarkup(createElement(MoveToCloud, { id: 'a' }))
    try {
      for (const draft of [
        { mailboxId: 'desk', replyTo: 'web:b:old' },
        { mailboxId: 'a', forward: 'web:a:item' },
        { mailboxId: 'b', state: 'held' },
        { mailboxId: 'a', state: 'sending' },
      ] as const) {
        state.mail.drafts = [{ state: 'writing', ...draft }]
        const html = render()
        expect(html).toContain('Finish replies')
        expect(html).toMatch(/type="submit"[^>]*disabled/)
      }
      state.mail.drafts = [
        { mailboxId: 'b', state: 'writing', text: 'New mail' },
        { mailboxId: 'desk', state: 'writing', replyTo: 'web:desk:old' },
      ]
      expect(render()).toContain('Sign in at Microsoft as a@example.com')
    } finally {
      state.mail.drafts = []
    }
  })
})
