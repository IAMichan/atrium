import type { Message } from '@/api/types'
import { useStore } from '@/store'
import type { AppState } from '@/store/types'
import { flushMailDrafts } from './mailDrafts'
import { flushDrafts } from './prefs'
import { flushPanes, panesSending } from './split'

const LOOK_MS = 50
/** What waits longer than this does so for a network that is away; closing does not help it on. */
const RECENT_MS = 2 * 60_000

const underway = (m: Message): boolean => m.status === 'pending' && m.id.startsWith('pending:')

/** Whether something you sent has not reached the core yet. */
export const isSending = (s: Pick<AppState, 'held' | 'messages'>): boolean =>
  Object.keys(s.held).length > 0 || Object.values(s.messages).some((list) => list.some(underway))

/** The same, and also whether the core is still giving something to the network. */
const isOnItsWay = (s: Pick<AppState, 'held' | 'messages'>): boolean =>
  isSending(s) ||
  Object.values(s.messages).some((list) =>
    list.some(
      (m) => m.status === 'pending' && m.sender.is_me && m.timestamp > Date.now() - RECENT_MS,
    ),
  )

/**
 * The app is about to close and stops the core after this. Sends what was held back to be undone,
 * and resolves once it is gone. The app does not wait for ever.
 */
export async function finishSending(): Promise<void> {
  useStore.getState().flushHeld()
  flushDrafts()
  flushMailDrafts()
  flushPanes()
  // A held message goes on its way a moment after it is let go.
  await Promise.resolve()
  while (isOnItsWay(useStore.getState()) || panesSending())
    await new Promise((done) => setTimeout(done, LOOK_MS))
}
