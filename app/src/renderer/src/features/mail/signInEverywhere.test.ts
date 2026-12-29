import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mailbox } from '@/api/mail'
import type { MailWebSignedIn, MailWebState } from '../../../../shared/ipc'

const showToast = vi.hoisted(() => vi.fn())
const mail = vi.hoisted(() => ({ boxes: [] as unknown[], web: {} }))
vi.mock('@/store', () => ({ useStore: { getState: () => ({ mail, showToast }) } }))
const mailWebSignInAll = vi.fn<() => Promise<MailWebSignedIn[]>>()
vi.stubGlobal('window', { atrium: { mailWebSignInAll } })

const { signInAll, signInsNeeded, signedInText, useSigningIn } = await import('./signInEverywhere')

const box = (id: string, more: Partial<Mailbox> = {}): Mailbox =>
  ({ id, name: `Box ${id}`, kind: 'web', ...more }) as Mailbox
const out = (...ids: string[]): Record<string, MailWebState> =>
  Object.fromEntries(ids.map((id) => [id, { id, status: 'signed_out', unread: null }]))

it('counts sign-ins, not mailboxes that share one or that sign in another way', () => {
  const boxes = [box('a'), box('b'), box('s', { session_of: 'a' }), box('i', { kind: 'imap' })]
  expect(signInsNeeded(boxes, out('a', 'b', 's', 'i'))).toBe(2)
  expect(signInsNeeded(boxes, {})).toBe(0)
})

it('names the mailboxes that need a person', () => {
  const told: MailWebSignedIn[] = [
    { id: 'a', result: 'done' },
    { id: 'b', result: 'partly' },
    { id: 'c', result: 'missing' },
  ]
  expect(signedInText(told, [box('a'), box('b'), box('c')])).toBe(
    'Signed in to 1 of 3 mailboxes. Open these to go on: Box b. ' +
      '1Password has no login with this address, or more than one: Box c.',
  )
})

describe('signInAll', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(mail, { boxes: [box('a'), box('b')], web: out('a', 'b') })
  })

  it('asks once, also when it is pressed twice', async () => {
    mailWebSignInAll.mockResolvedValue([
      { id: 'a', result: 'done' },
      { id: 'b', result: 'done' },
    ])
    const first = signInAll()
    expect(useSigningIn.getState().busy).toBe(2)
    await Promise.all([first, signInAll()])
    expect(mailWebSignInAll).toHaveBeenCalledOnce()
    expect(showToast).toHaveBeenCalledWith('Signed in to all 2 mailboxes', { tone: 'done' })
    expect(useSigningIn.getState().busy).toBe(0)
  })

  it('says why it did not work, and can be tried again', async () => {
    mailWebSignInAll.mockRejectedValue(new Error('Allow Atrium in the 1Password app.'))
    await signInAll()
    expect(showToast).toHaveBeenCalledWith('Allow Atrium in the 1Password app.', { tone: 'error' })
    expect(useSigningIn.getState().busy).toBe(0)
  })
})
