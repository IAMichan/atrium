import { useEffect } from 'react'
import { openShared } from '@/lib/sharedIn'
import { followShortcuts } from '@/lib/shortcutOpen'

/**
 * Takes what a person shares from other programs of this computer, and what they chose on the icon
 * of Atrium. Only in the main window.
 */
export function SharedIn(): null {
  useEffect(followShortcuts, [])
  useEffect(
    () =>
      window.atrium?.onShared?.(({ files, problem }) =>
        openShared({
          files: files.map((f) => new File([f.data], f.name, { type: f.type })),
          problem,
        }),
      ),
    [],
  )
  return null
}
