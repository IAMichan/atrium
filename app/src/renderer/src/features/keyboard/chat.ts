import { useStore } from '@/store'
import type { ChatText } from './words'

/** So far back it reads along. More would not make it better, only slower. */
const MESSAGES = 150
const NEW_MS = 12 * 60 * 60 * 1000

export interface OpenChat extends ChatText {
  /** The last message, when it is a new one of somebody else. */
  asked: string | null
}

const chatOf = (field: Element): string | null => field.getAttribute('data-composer')

/** What was said in the chat of this field. It is only read, and nothing of it is kept. */
function read(id: string): OpenChat {
  const { messages, chats } = useStore.getState()
  const list = (messages[id] ?? []).filter((m) => !m.deleted && !m.agent).slice(-MESSAGES)
  const said = list.filter((m) => m.kind === 'text' || m.kind === 'media')
  const last = list.at(-1)
  const asks = last?.kind === 'text' && !last.sender.is_me && Date.now() - last.timestamp < NEW_MS
  return {
    texts: said.map((m) => m.text),
    mine: said.filter((m) => m.sender.is_me).map((m) => m.text),
    names: [...new Set([chats[id]?.title ?? '', ...list.map((m) => m.sender.name)])],
    asked: asks ? last.text : null,
  }
}

/** Tells what was said in the chat of the field, now and at every new message. */
export function followChat(field: Element, tell: (chat: OpenChat | null) => void): () => void {
  let known = ''
  const look = (): void => {
    const id = chatOf(field)
    const now = id ? `${id} ${useStore.getState().messages[id]?.at(-1)?.id ?? ''}` : ''
    if (now === known) return
    known = now
    tell(id ? read(id) : null)
  }
  tell(null)
  look()
  const leave = useStore.subscribe(look)
  // The field can stay while another chat opens.
  const observer = new MutationObserver(look)
  observer.observe(field, { attributeFilter: ['data-composer'] })
  return () => {
    leave()
    observer.disconnect()
  }
}
