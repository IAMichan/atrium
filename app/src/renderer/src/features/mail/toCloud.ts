import { useEffect, useState } from 'react'
import type { Mailbox, MailPlaces } from '@/api/mail'
import { getClient } from '@/api/session'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { useSyncStatus } from '../sync/syncState'

/** Whether this mailbox is one that could go. The core knows the rest, such as a server at home. */
export const canGoToCloud = (box: Pick<Mailbox, 'kind' | 'in_cloud' | 'provider'>): boolean =>
  !box.in_cloud &&
  (box.kind === 'imap' || box.provider === 'outlook' || box.provider === 'outlook-live')

/** A web mailbox cannot move directly. Outlook can switch through the sign-in dialog. */
export function canMoveFromMap(
  box: Pick<Mailbox, 'kind' | 'in_cloud' | 'provider'>,
  place: MailPlaces['here'][number] | undefined,
  destination?: string,
): boolean {
  if (!canGoToCloud(box)) return false
  return box.kind === 'web' ? !!place?.outlook && !!destination : !place?.error
}

/** The app shows the chats of another Atrium, so its mailboxes can go there. Only the app moves them. */
export function useFollows(): boolean {
  const follow = useSyncStatus()?.follow
  const sample = useStore((s) => s.sample)
  return !isWebVersion && !sample && !!follow
}

/** What can move, and whether the Atrium that the app shows seals what it keeps. */
export function usePlaces(onError?: (error: unknown) => void): {
  places: MailPlaces | null
  sealed: boolean
} {
  const [places, setPlaces] = useState<MailPlaces | null>(null)
  const [cloud, setCloud] = useState<string>()
  const follow = useSyncStatus()?.follow?.id
  useEffect(() => {
    if (isWebVersion) return
    let gone = false
    getClient()
      .mail.places()
      .then((p) => !gone && setPlaces(p))
      .catch((e: unknown) => !gone && onError?.(e))
    getClient()
      .syncCloud()
      .then((c) => !gone && setCloud(c.device_id))
      .catch(() => undefined) // then it says the least good of the two
    return () => {
      gone = true
    }
    // Once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Only the one that the owner of the sync server runs seals what it keeps.
  return { places, sealed: !!cloud && cloud === follow }
}
