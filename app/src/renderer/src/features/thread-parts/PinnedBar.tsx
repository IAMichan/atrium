import { ChevronDown, Pin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { getClient } from '@/api/session'
import type { Chat, Message } from '@/api/types'
import { Popover } from '@/components/Popover'
import { displayName } from '@/lib/files'
import { gist } from '@/lib/moments'
import { useStore } from '@/store'

/** What is pinned in these chats, the last pinned first. Asks again when a pin comes or goes. */
function usePins(chats: Chat[]): Message[] {
  const ids = chats
    .filter((c) => c.capabilities.pin)
    .map((c) => c.id)
    .join(' ')
  const here = useStore(
    useShallow((s) =>
      (ids ? ids.split(' ') : []).map((id) =>
        (s.messages[id] ?? [])
          .filter((m) => m.pinned_at)
          .map((m) => `${m.id}:${m.pinned_at}:${m.edited_at ?? ''}:${m.deleted ? 1 : 0}`)
          .join(' '),
      ),
    ),
  ).join('|')
  const [found, setFound] = useState<{ ids: string; list: Message[] }>({ ids: '', list: [] })
  useEffect(() => {
    if (!ids) return
    let live = true
    Promise.all(ids.split(' ').map((id) => getClient().pins(id)))
      .then((lists) => {
        const list = lists.flat().sort((a, b) => (b.pinned_at ?? 0) - (a.pinned_at ?? 0))
        if (live) setFound({ ids, list })
      })
      // An older core has no pins; then there is no bar.
      .catch(() => live && setFound({ ids, list: [] }))
    return () => {
      live = false
    }
  }, [ids, here])
  return found.ids === ids ? found.list : []
}

/** The messages that are pinned for everyone, under the name of the chat. */
export function PinnedBar({ chats }: { chats: Chat[] }) {
  const pins = usePins(chats)
  const [last] = pins
  if (!last) return null
  const show = (m: Message): void => void useStore.getState().openMessage(m)
  return (
    <div className="pinned-bar" role="region" aria-label="Pinned messages">
      <button type="button" className="pinned-last" onClick={() => show(last)}>
        <Pin size={14} aria-hidden="true" />
        <b>Pinned</b>
        <span className="truncate" dir="auto">
          {displayName(gist(last))}
        </span>
      </button>
      {pins.length > 1 && (
        <Popover
          label="Pinned messages"
          align="end"
          trigger={(p) => (
            <button type="button" className="link-btn" {...p}>
              {`All ${pins.length}`} <ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
        >
          {(close) =>
            pins.map((m) => (
              <button
                key={m.id}
                type="button"
                className="menu-item pinned-item"
                onClick={() => {
                  close()
                  show(m)
                }}
              >
                <span>
                  <b className="truncate">
                    {m.sender.is_me ? 'You' : <bdi>{displayName(m.sender.name)}</bdi>}
                  </b>
                  <span className="truncate" dir="auto">
                    {displayName(gist(m))}
                  </span>
                </span>
              </button>
            ))
          }
        </Popover>
      )}
    </div>
  )
}
