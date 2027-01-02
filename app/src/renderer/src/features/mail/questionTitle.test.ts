import { expect, it } from 'vitest'
import type { AgentRequest } from '@/api/types'
import { mailQuestionTitle } from './questionTitle'

const ask = (count: number, send_at?: number): AgentRequest => ({
  id: 'r',
  action: 'mail_send_many',
  network: '' as AgentRequest['network'],
  status: 'waiting',
  created_at: 0,
  send_at,
  mails: Array.from({ length: count }, () => ({ to: [], subject: '', text: '' })),
})

it('says how many mails an agent wants to send', () => {
  expect(mailQuestionTitle(ask(100))).toBe('Send 100 mails?')
  expect(mailQuestionTitle(ask(100, 5))).toBe('Send 100 mails later?')
  expect(mailQuestionTitle(ask(1))).toBe('Send this mail?')
})
