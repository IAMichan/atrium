import { useState } from 'react'
import { getClient } from '@/api/session'
import type { MessagePreview, ReactionPreview } from '@/api/types'
import { useStore } from '@/store'
import { isVisual } from './viewer/kind'

/** The photo that was sent or reacted to last, small in the row of its chat. The row handles the press. */
export function RowPhoto({ url }: { url: string }) {
  const [broken, setBroken] = useState(false)
  if (broken) return null
  return (
    <span className="row-photo" title="View photo">
      <img
        src={getClient().mediaUrl(url, 40)}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setBroken(true)}
      />
    </span>
  )
}

/** Opens that photo in the viewer, with the others of its message beside it. */
export async function openRowPhoto(last: MessagePreview | ReactionPreview): Promise<void> {
  if (!last.message_id) return
  try {
    const message = await getClient().message(last.message_id)
    const items = message.attachments
      .filter(isVisual)
      .map((attachment) => ({ attachment, message }))
    if (items.length === 0) throw new Error('The photo is gone')
    const index = items.findIndex((item) => item.attachment.url === last.photo_url)
    useStore.getState().setLightbox({ items, index: Math.max(0, index) })
  } catch {
    useStore.getState().showToast('Could not open this file', { tone: 'error' })
  }
}
