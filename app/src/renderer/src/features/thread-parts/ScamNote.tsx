import { TriangleAlert } from 'lucide-react'
import type { Message } from '@/api/types'
import { td } from '@/lib/i18n'
import { useStore } from '@/store'
import { conversationByKey, conversationKeyOfChat } from '@/store/selectors'
import { confirmBlock } from '../chatActions'

/** Why a message may be a trick, right under it. */
export function ScamNote({ message: m }: { message: Message }) {
  // Only in a chat with one person is blocking about who wrote this.
  const can = useStore((s) => {
    const chat = s.chats[m.chat_id]
    if (chat?.kind !== 'dm' || chat.blocked) return null
    return chat.capabilities.report ? 'report' : chat.capabilities.block ? 'block' : null
  })
  if (!m.warnings?.length || m.deleted) return null
  const block = (): void => {
    const s = useStore.getState()
    const key = conversationKeyOfChat(s, m.chat_id)
    const c = key && conversationByKey(s, key, Date.now())
    if (c) confirmBlock(c, can === 'report')
  }
  return (
    <div className="scam-note" role="note">
      <TriangleAlert size={15} aria-hidden="true" />
      <div>
        <b>Look twice at this message</b>
        {m.warnings.map((w) => (
          <p key={w.kind + w.text}>{td(w.text)}</p>
        ))}
        <div className="scam-actions">
          {can && (
            <button type="button" className="link-btn" onClick={block}>
              {can === 'report' ? 'Report and block' : 'Block'}
            </button>
          )}
          <button
            type="button"
            className="link-btn"
            onClick={() => void useStore.getState().setFine(m, true)}
          >
            This is fine
          </button>
        </div>
      </div>
    </div>
  )
}
