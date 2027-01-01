import { expect, it } from 'vitest'
import { chat } from '@/testing/fixtures'
import { hasArchived } from './chatList'

it('knows whether the archive has something to show', () => {
  const away = { archived: true, account_id: 'wa' }
  expect(hasArchived({ a: chat('a') })).toBe(false)
  expect(hasArchived({ a: chat('a'), b: chat('b', away) })).toBe(true)
  // The other account of the same person is still in the inbox.
  const person = { contact_id: 'p' }
  expect(hasArchived({ a: chat('a', person), b: chat('b', { ...away, ...person }) })).toBe(false)
  expect(hasArchived({ b: chat('b', { ...away, locked: true }) })).toBe(false)
  expect(hasArchived({ b: chat('b', { ...away, kind: 'status' }) })).toBe(false)
  expect(hasArchived({ b: chat('b', away) }, ['wa'])).toBe(false)
})
