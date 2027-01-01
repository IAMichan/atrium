import { ChevronDown, Pin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { getClient } from '@/api/session'
import type { Chat, Message } from '@/api/types'
import { Popover } from '@/components/Popover'
import { displayName } from '@/lib/files'
import { gist } from '@/lib/moments'
import { useStore } from '@/store'

const EMPTY_PINS: Message[] = []
const pinsCache = new Map<string, { epoch: number; here: string; list: Message[] }>()

/** What is pinned in these chats, the last pinned first. Asks again when a pin comes or goes. */
function usePins(chats: Chat[]): Message[] {
  const epoch = useStore((s) => s.epoch)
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
  const cached = ids ? pinsCache.get(ids) : undefined
  const hit = cached && cached.epoch === epoch && cached.here === here ? cached.list : undefined
  const [found, setFound] = useState<{ ids: string; list: Message[] }>(() => ({
    ids: hit ? ids : '',
    list: hit ?? EMPTY_PINS,
  }))
  useEffect(() => {
    if (!ids) return
    const existing = pinsCache.get(ids)
    if (existing && existing.epoch === epoch && existing.here === here) {
      setFound({ ids, list: existing.list })
      return
    }
    let live = true
    Promise.all(ids.split(' ').map((id) => getClient().pins(id)))
      .then((lists) => {
        const list = lists.flat().sort((a, b) => (b.pinned_at ?? 0) - (a.pinned_at ?? 0))
        const stored = list.length > 0 ? list : EMPTY_PINS
        pinsCache.set(ids, { epoch, here, list: stored })
        if (live) setFound({ ids, list: stored })
      })
      // An older core has no pins; then there is no bar.
      .catch(() => {
        pinsCache.set(ids, { epoch, here, list: EMPTY_PINS })
        if (live) setFound({ ids, list: EMPTY_PINS })
      })
    return () => {
      live = false
    }
  }, [ids, here, epoch])
  return hit ?? (found.ids === ids ? found.list : EMPTY_PINS)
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
