import {
  AlarmClock,
  Bookmark,
  Copy,
  Forward,
  ListChecks,
  MessagesSquare,
  Pencil,
  Reply,
  SmilePlus,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import type { Attachment, ChatCapabilities, Message } from '@/api/types'
import { getClient } from '@/api/session'
import { T3Icon } from '@/components/T3Icon'
import { NARROW_QUERY } from '@/hooks/useNarrow'
import { bridgeError } from '@/lib/ai'
import type { HotkeyId } from '@/lib/hotkeys'
import type { MessageAction } from '@/lib/quick'
import { useStore } from '@/store'
import { conversationByKey } from '@/store/selectors'
import { quickT3 } from './t3Actions'
import { isLottie } from './thread-parts/fileType'
import { copySecretOf, isSecret } from './secrets'
import { isViewOnce } from './thread-parts/ViewOnce'

export const isSettled = (m: Message): boolean => m.status !== 'pending' && m.status !== 'failed'

/** How an action looks and which key does it; the same on the buttons, in the menu and in Settings. */
export const MESSAGE_META: Record<
  MessageAction,
  { label: string; icon: LucideIcon; hotkey?: HotkeyId }
> = {
  react: { label: 'React', icon: SmilePlus, hotkey: 'msgReact' },
  reply: { label: 'Reply', icon: Reply, hotkey: 'reply' },
  thread: { label: 'Reply in thread', icon: MessagesSquare, hotkey: 'msgThread' },
  forward: { label: 'Forward', icon: Forward, hotkey: 'msgForward' },
  copy: { label: 'Copy text', icon: Copy, hotkey: 'msgCopy' },
  bookmark: { label: 'Bookmark', icon: Bookmark, hotkey: 'msgBookmark' },
  remind: { label: 'Remind me', icon: AlarmClock, hotkey: 'msgRemind' },
  edit: { label: 'Edit', icon: Pencil, hotkey: 'msgEdit' },
  select: { label: 'Select', icon: ListChecks, hotkey: 'msgSelect' },
  delete: { label: 'Delete', icon: Trash2, hotkey: 'msgDelete' },
  t3: { label: 'Send to T3 Code', icon: T3Icon },
}

/** Whether the network no longer takes a change to a message of this age. */
const tooLate = (m: Message, seconds: number | undefined): boolean =>
  !!seconds && Date.now() - m.timestamp > seconds * 1000

/** Whether the network and the state of the message allow it. */
export function allows(
  m: Message,
  action: MessageAction,
  caps: ChatCapabilities | undefined,
  where: { panel?: boolean; t3?: boolean } = {},
): boolean {
  if (m.deleted || !isSettled(m)) return false
  // A call is no message on the network, so there is nothing to answer or take back.
  if (m.call && !['bookmark', 'remind'].includes(action)) return false
  const me = m.sender.is_me
  const secret = isSecret(m)
  const once = isViewOnce(m) || secret
  const hasText = m.text !== '' && !once
  switch (action) {
    case 'react':
      return !!caps?.react
    case 'reply':
      return !!caps?.reply
    case 'thread':
      return !!caps?.threads && !where.panel
    case 'forward':
      return !m.poll && !m.event && !once
    case 'copy':
      return hasText || m.secret?.kind === 'secret'
    case 'bookmark':
    case 'remind':
      return true
    case 'edit':
      return me && !!caps?.edit && hasText && !m.poll && !m.event && !tooLate(m, caps.edit_seconds)
    case 'select':
      return !where.panel && !once
    case 'delete':
      return me && !!caps?.delete && !tooLate(m, caps.delete_seconds)
    case 't3':
      return !!where.t3 && !once
  }
}

/** Whether it can be pinned for everyone in the chat, or a pin taken away. */
export const canPin = (m: Message, caps: ChatCapabilities | undefined): boolean =>
  !!caps?.pin && !m.deleted && isSettled(m) && !m.call && m.kind !== 'notice' && !isSecret(m)

const DAY = 86_400
/** How long a pin can stay, as WhatsApp has it. */
export const PIN_TIMES: { seconds: number; label: string }[] = [
  { seconds: DAY, label: 'For 24 hours' },
  { seconds: 7 * DAY, label: 'For 7 days' },
  { seconds: 30 * DAY, label: 'For 30 days' },
]

/** Pins a message for everyone in its chat; without a time the pin goes away. */
export async function pinMessage(m: Message, seconds?: number): Promise<void> {
  const { showToast } = useStore.getState()
  try {
    if (seconds) await getClient().pinMessage(m.id, seconds)
    else await getClient().unpinMessage(m.id)
    showToast(seconds ? 'Pinned for everyone in this chat' : 'No longer pinned', { tone: 'done' })
  } catch (e) {
    showToast(bridgeError(e, seconds ? 'Could not pin this message' : 'Could not unpin it'), {
      tone: 'error',
    })
  }
}

export function copyText(text: string): void {
  const { showToast } = useStore.getState()
  navigator.clipboard.writeText(text).then(
    () => showToast('Copied', { tone: 'done' }),
    () => showToast('Could not copy', { tone: 'error' }),
  )
}

/** Copies what a message says, or the part of it that is selected. A secret is opened for it. */
export function copyMessage(message: Message, selection = ''): void {
  if (isSecret(message)) copySecretOf(message, selection)
  else copyText(selection || message.text)
}

export function confirmDeleteMessage(message: Message): void {
  const s = useStore.getState()
  const onlyMe = !!s.chats[message.chat_id]?.capabilities.delete_for_me
  s.openDialog({
    type: 'confirm',
    title: 'Delete this message?',
    text: onlyMe
      ? 'It is removed on your phone and in Atrium. The others keep it: this network cannot take a message back.'
      : 'It is removed for everyone in this chat. You can still read it yourself.',
    action: 'Delete',
    danger: true,
    run: () => useStore.getState().deleteMessage(message),
  })
}

/** Everything but the picker and selecting, which belong to the row on the screen. */
export function runAction(
  message: Message,
  action: Exclude<MessageAction, 'react' | 'select'>,
  options: { onReply?: (message: Message) => void; selection?: string } = {},
): void {
  const s = useStore.getState()
  switch (action) {
    case 'reply':
      return options.onReply ? options.onReply(message) : s.setReplyTo(message)
    case 'thread':
      return s.setSide({ type: 'thread', root: message })
    case 'forward':
      return s.openDialog({ type: 'forward', message })
    case 'copy':
      return copyMessage(message, options.selection)
    case 'bookmark':
      return void s.toggleBookmark(message)
    case 'remind':
      return s.openDialog({ type: 'remind', message })
    case 'edit':
      return s.setEditing(message)
    case 'delete':
      return confirmDeleteMessage(message)
    case 't3':
      return void quickT3(message, options.selection)
  }
}

/** Answers a message from outside its chat, such as from the viewer: the chat opens when needed. */
export function replyInChat(message: Message): void {
  const s = useStore.getState()
  const open = s.view === 'inbox' && s.activeKey
  const chats = open ? conversationByKey(s, open, Date.now())?.chatIds : undefined
  if (!chats?.includes(message.chat_id)) s.openChat(message.chat_id)
  // In a narrow window a panel lies over the message field.
  if (window.matchMedia(NARROW_QUERY).matches) useStore.setState({ panelOpen: false, side: null })
  s.setReplyTo(message)
}

/** What a key does with the photos and files of a message. */
export type FileAction = 'copyImage' | 'save' | 'open'

export const isFileAction = (action: RowRequest['action']): action is FileAction =>
  action === 'copyImage' || action === 'save' || action === 'open'

/** The files of a message that are on this computer. */
export const filesOf = (m: Message): Attachment[] =>
  m.deleted || isViewOnce(m)
    ? []
    : m.attachments.filter((a) => !a.state && !a.url.startsWith('blob:') && !isLottie(a))

/** The only one, or else the one the mouse is on: a key cannot mean all of them. */
export function pickFile<T extends { attachment: Attachment }>(
  list: readonly T[],
  pointed: string | undefined,
): T | undefined {
  return list.length === 1
    ? list[0]
    : list.find((x) => !!x.attachment.id && x.attachment.id === pointed)
}

/** What a key asks of a row: an action, or the reaction with this number. */
export interface RowRequest {
  action: MessageAction | 'like' | FileAction | 'translate' | 'info'
  emoji?: number
}
export const ROW_EVENT = 'atrium:act'

/** The message a key is about: its menu is open, it has the focus, or the mouse is on it. */
export function pointedRow(): HTMLElement | null {
  const focused = document.activeElement?.closest<HTMLElement>('.msg[data-message]')
  return (
    document.querySelector<HTMLElement>('.msg.menu-open[data-message]') ??
    focused ??
    document.querySelector<HTMLElement>('.msg[data-message]:hover')
  )
}

/** Answers whether the row did something with it, for a key that otherwise has a meaning of its own. */
export function askRow(request: RowRequest): boolean {
  const row = pointedRow()
  if (!row) return false
  return !row.dispatchEvent(
    new CustomEvent<RowRequest>(ROW_EVENT, { detail: request, cancelable: true }),
  )
}
