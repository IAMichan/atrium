import type { Attachment, Chat, Message, MessagePreview, MessageStatus } from '@/api/types'
import { updateChats } from './chatList'

/**
 * What the list of chats says about your own newest message and reaction. The core tells it a moment
 * after the open chat has it, or only after the time to take a message back. Without this the row
 * would still change, and move up, when you are back in the list.
 */

type Chats = Record<string, Chat>
type Messages = Record<string, Message[]>

const isLeaving = (m: Message): boolean => m.id.startsWith('pending:')

const ownCache = new WeakMap<Message[], Message | undefined>()

/** Your message, when it is the newest of the chat and did not fail. */
export function ownNewest(list: Message[] | undefined): Message | undefined {
  if (!list) return undefined
  if (ownCache.has(list)) return ownCache.get(list)
  // An answer in a thread is not part of the timeline.
  const last = list.findLast((m) => !m.thread_root && !m.deleted && m.kind !== 'system')
  const out = last?.sender.is_me && last.status !== 'failed' ? last : undefined
  ownCache.set(list, out)
  return out
}

function fileWord(files: Attachment[]): string {
  const has = (kind: Attachment['kind']): boolean => files.some((a) => a.kind === kind)
  if (has('image')) return 'Photo'
  if (has('video')) return 'Video'
  if (has('audio')) return 'Voice message'
  if (has('sticker')) return 'Sticker'
  return files.length > 0 ? 'Attachment' : ''
}

/** The words and the picture of a message in a row, the same as core/internal/store/chats.go gives. */
function shownOf(m: Message): Pick<MessagePreview, 'text' | 'photo_url' | 'video_url'> {
  const text =
    m.text ||
    m.poll?.question ||
    (m.location && (m.location.name || 'Location')) ||
    (m.contacts && `Contact: ${m.contacts.map((c) => c.name).join(', ')}`) ||
    fileWord(m.attachments)
  const here = m.kind === 'view_once' ? [] : m.attachments.filter((a) => a.url && !a.state)
  const photo = here.find((a) => a.kind === 'image')?.url
  const video = photo ? undefined : here.find((a) => a.kind === 'video')?.url
  return { text, photo_url: photo, video_url: video }
}

const FAR: Record<MessageStatus, number> = { failed: 0, pending: 0, sent: 1, delivered: 2, read: 3 }

function withOwn(chat: Chat, own: Message): Chat {
  const last = chat.last_message
  if (last?.message_id === own.id) {
    // Only further: after a lost connection the messages can be older than the list.
    if (!last.status || FAR[own.status] <= FAR[last.status]) return chat
    return { ...chat, last_message: { ...last, status: own.status } }
  }
  const at = last?.timestamp ?? 0
  // What is leaving gets the time of the newest message when the clock here is behind.
  if (isLeaving(own) ? own.timestamp < at : own.timestamp <= at) return chat
  return {
    ...chat,
    last_activity_at: Math.max(chat.last_activity_at, own.timestamp),
    last_message: {
      ...shownOf(own),
      sender_name: own.sender.name,
      is_me: true,
      timestamp: own.timestamp,
      status: own.status,
      agent: own.agent,
      // The core does not know it yet by this one.
      message_id: isLeaving(own) ? undefined : own.id,
    },
  }
}

/** The same chat again as long as neither it nor the message changed, so its row does not render. */
const made = new WeakMap<Chat, { own: Message; chat: Chat }>()

function madeWith(chat: Chat, own: Message): Chat {
  const known = made.get(chat)
  if (known?.own === own) return known.chat
  const next = withOwn(chat, own)
  made.set(chat, { own, chat: next })
  return next
}

interface Listed {
  messages: Messages
  changes: Chats
  out: Chats
}
const listed = new WeakMap<Chats, Listed>()

/** The chats with what you just sent in them. The same object as long as the list stays the same. */
export function listedChats(chats: Chats, messages: Messages | undefined): Chats {
  if (!messages) return chats
  const known = listed.get(chats)
  if (known?.messages === messages) return known.out
  const changes: Chats = {}
  for (const id in messages) {
    const chat = chats[id]
    const own = chat && ownNewest(messages[id])
    if (!own) continue
    const next = madeWith(chat, own)
    if (next !== chat) changes[id] = next
  }
  const ids = Object.keys(changes)
  const same =
    known &&
    ids.length === Object.keys(known.changes).length &&
    ids.every((id) => known.changes[id] === changes[id])
  const out = same ? known.out : ids.length > 0 ? updateChats(chats, changes) : chats
  listed.set(chats, { messages, changes, out })
  return out
}

/** The chat as the list shows it after you reacted to a message in it, or took that back. */
export function chatWithReaction(chat: Chat, message: Message, key: string, on: boolean): Chat {
  const last = chat.last_reaction
  if (!on) {
    const mine = last?.is_me && last.key === key && last.message_id === message.id
    return mine ? { ...chat, last_reaction: undefined } : chat
  }
  const { text, ...picture } = shownOf(message)
  return {
    ...chat,
    last_reaction: {
      ...picture,
      sender_name: 'You',
      is_me: true,
      key,
      text: [...text].slice(0, 200).join(''),
      // Never before what it is about, also when the clock here is behind.
      timestamp: Math.max(Date.now(), chat.last_message?.timestamp ?? 0, last?.timestamp ?? 0),
      message_id: message.id,
    },
  }
}
