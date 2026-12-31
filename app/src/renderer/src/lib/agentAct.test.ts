import { expect, it } from 'vitest'
import { actCopy } from './agentAct'

it('says when a chat also goes away for the other person', () => {
  const one = actCopy({ kind: 'delete_chat', chat: 'Sanne' })
  const both = actCopy({ kind: 'delete_chat_both', chat: 'Sanne' })
  expect(both.title).toBe('Delete the chat Sanne, also for the other person?')
  expect(both.title).not.toBe(one.title)
  expect(both.danger).toBe(true)
})
