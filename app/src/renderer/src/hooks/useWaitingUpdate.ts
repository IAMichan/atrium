import { useState } from 'react'
import { REPO_URL } from '@/lib/app'
import { formatBuild } from '@/lib/time'
import { noticeVersion, releaseUrl } from '@/lib/update'
import { isWebVersion } from '@/lib/web'
import { reloadPage, useWebUpdate } from '@/lib/webUpdate'
import { useUpdate } from './useUpdate'

export interface WaitingUpdate {
  id: string
  title: string
  detail: string
  /** The page with what changed. */
  news: string
  action: string
  /** This copy cannot update itself, so the action only gets the new version. */
  download: boolean
  busy: boolean
  run: () => void
}

/** The new version that waits for the user, and what to do about it; null when there is none. */
export const useWaitingUpdate: () => WaitingUpdate | null = isWebVersion
  ? useWaitingPage
  : useWaitingApp

function useWaitingApp(): WaitingUpdate | null {
  const state = useUpdate()
  const version = noticeVersion(state)
  if (version === null) return null
  const ready = state?.status === 'ready'
  return {
    id: version,
    title: ready ? 'A new version is ready' : 'There is a new version of Atrium',
    detail: `Version ${version}`,
    news: releaseUrl(version),
    action: ready ? 'Restart to update' : 'Download',
    download: !ready,
    busy: false,
    run: () =>
      void (ready ? window.atrium?.installUpdate() : window.atrium?.openUpdateDownload())?.catch(
        () => undefined,
      ),
  }
}

/** The same for the browser version, which only has to start again. */
function useWaitingPage(): WaitingUpdate | null {
  const next = useWebUpdate((s) => (s.quiet ? null : s.next))
  const [busy, setBusy] = useState(false)
  if (!next) return null
  return {
    id: next.id,
    title: 'There is a new version of Atrium',
    detail: `Version of ${formatBuild(next.at)}`,
    news: `${REPO_URL}/releases`,
    action: 'Update now',
    download: false,
    busy,
    run: () => {
      setBusy(true)
      void reloadPage()
    },
  }
}
