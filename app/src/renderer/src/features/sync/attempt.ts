import { td } from '@/lib/i18n'
import { useStore } from '@/store'
import { syncError } from './forms'
import { refreshSyncStatus } from './syncState'

/** Says it when a button or a switch here did not work, and reads how things are either way. */
export async function attempt(work: Promise<unknown>): Promise<void> {
  try {
    await work
  } catch (e) {
    useStore.getState().showToast(td(syncError(e)), { tone: 'error' })
  }
  await refreshSyncStatus()
}
