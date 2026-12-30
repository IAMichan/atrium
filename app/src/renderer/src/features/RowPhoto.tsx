import { Play } from 'lucide-react'
import { useState } from 'react'
import { getClient } from '@/api/session'
import type { MessagePreview, ReactionPreview } from '@/api/types'
import { useStore } from '@/store'
import { VideoPoster } from './thread-parts/VideoPoster'
import { isVisual } from './viewer/kind'

const WIDTH = 40

interface Props {
  url: string
  video: boolean
}

/** The photo or video that was sent or reacted to last, small in the row of its chat. The row handles the press. */
export function RowPhoto({ url, video }: Props) {
  const [broken, setBroken] = useState(false)
  if (broken) return null
  if (video)
    return (
      <span className="row-photo" title="View video">
        <VideoPoster
          attachment={{ id: url.slice(url.lastIndexOf('/') + 1), url }}
          width={WIDTH}
          onError={() => setBroken(true)}
        />
        <Play aria-hidden="true" />
      </span>
    )
  return (
    <span className="row-photo" title="View photo">
      <img
        src={getClient().mediaUrl(url, WIDTH)}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setBroken(true)}
      />
    </span>
  )
}

/** Opens that photo or video in the viewer, with the others of its message beside it. */
export async function openRowPhoto(last: MessagePreview | ReactionPreview): Promise<void> {
  if (!last.message_id) return
  try {
    const message = await getClient().message(last.message_id)
    const items = message.attachments
      .filter(isVisual)
      .map((attachment) => ({ attachment, message }))
    if (items.length === 0) throw new Error('It is gone')
    const url = last.photo_url ?? last.video_url
    const index = items.findIndex((item) => item.attachment.url === url)
    useStore.getState().setLightbox({ items, index: Math.max(0, index) })
  } catch {
    useStore.getState().showToast('Could not open this file', { tone: 'error' })
  }
}
