import { expect, it, vi } from 'vitest'

const state = { mail: { boxes: [{ id: 'cloud', in_cloud: true }, { id: 'here' }] } }
vi.mock('@/store', () => ({ useStore: { getState: () => state } }))
const { sendsFrom } = await import('./later')

it('asks for an open Atrium only when the mailbox is not in the Cloud', () => {
  expect(sendsFrom('cloud')).toContain('with your computers off')
  expect(sendsFrom('here')).toContain('Atrium has to be open')
})
