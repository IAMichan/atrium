import { expect, it } from 'vitest'
import type { Chat, Message } from '@/api/types'
import { allConversations, conversationByKey } from '@/store/selectors'
import { chat, message } from '@/testing/fixtures'
import { chatWithReaction, listedChats } from './listed'

const me = { id: 'me', name: 'You', is_me: true }
const theirs = { sender_name: 'Sanne', is_me: false, text: 'Hi', timestamp: 100, message_id: 'm1' }
const a = chat('c1', { last_message: theirs, last_activity_at: 100 })
const b = chat('c2', { last_activity_at: 150 })
const chats = { c1: a, c2: b }
const own = (patch: Partial<Message> = {}): Message =>
  message('pending:t', { sender: me, status: 'pending', text: 'Yes', timestamp: 200, ...patch })
const row = (m: Message, c: Chat = a): Chat => listedChats({ c1: c }, { c1: [m] }).c1 as Chat

it('shows a message in its row and moves it up before the core says so', () => {
  const state = { chats, contacts: {}, messages: { c1: [own()] } }
  const [first] = allConversations(state, 1)
  expect(first).toMatchObject({ key: 'chat:c1', lastMessage: { text: 'Yes', status: 'pending' } })
  expect(conversationByKey(state, 'chat:c1', 1)).toBe(first)
  // Taken back: as it was.
  expect(allConversations({ ...state, messages: { c1: [] } }, 1)[0]?.key).toBe('chat:c2')
})

it('stays the same in every order in which the news of the core comes in', () => {
  const real = own({ id: 'm2', status: 'sent', timestamp: 210 })
  const last = { ...theirs, is_me: true, text: 'Yes', timestamp: 210, message_id: 'm2' }
  const told = { ...a, last_message: { ...last, status: 'pending' as const } }
  expect(row(real).last_message).toMatchObject({ text: 'Yes', status: 'sent', message_id: 'm2' })
  expect(row(real, told).last_message).toMatchObject({ text: 'Yes', status: 'sent' })
  const read = { ...a, last_message: { ...last, status: 'read' as const } }
  expect(row(real, read)).toBe(read)
})

it('leaves the row alone for an older, failed or threaded message, or one of somebody else', () => {
  for (const patch of [
    { timestamp: 50 },
    { status: 'failed' as const },
    { thread_root: 'm1' },
    { kind: 'system' as const },
    { sender: { id: 'u', name: 'Sanne', is_me: false } },
  ])
    expect(row(own(patch))).toBe(a)
  expect(row(own({ timestamp: 100 })).last_message?.text).toBe('Yes') // the clock here is behind
})

it('says what a file, poll or place is, as the core does', () => {
  const file = { id: 'f', kind: 'image' as const, mime: 'image/png', name: 'a.png', size: 1 }
  const photo = own({ text: '', kind: 'media', attachments: [{ ...file, url: 'blob:x' }] })
  expect(row(photo).last_message).toMatchObject({ text: 'Photo', photo_url: 'blob:x' })
  expect(row(own({ text: '', location: { lat: 1, lng: 2 } })).last_message?.text).toBe('Location')
})

it('gives the same list as long as it shows the same', () => {
  const messages = { c1: [own()] }
  const first = listedChats(chats, messages)
  expect(listedChats(chats, { ...messages, c2: [] })).toBe(first)
  expect(first.c2).toBe(b)
  expect(listedChats(chats, {})).toBe(chats)
})

it('shows your reaction, and what was there before when you take it back', () => {
  const m = message('m1', { text: 'Hi' })
  const on = chatWithReaction(a, m, '👍', true)
  expect(on.last_reaction).toMatchObject({ is_me: true, key: '👍', text: 'Hi', message_id: 'm1' })
  expect(chatWithReaction(on, m, '❤️', false)).toBe(on)
  expect(chatWithReaction(on, m, '👍', false).last_reaction).toBeUndefined()
})
