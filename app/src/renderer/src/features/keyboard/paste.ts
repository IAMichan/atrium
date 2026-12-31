import { useEffect, useState, useSyncExternalStore } from 'react'
import { useStore } from '@/store'
import { forgetCopied, hasCopied, watchCopied } from '@/web/copied'
import { readClipboard } from '@/web/shared'

/** So often it looks whether something was copied, while the button could show. */
const LOOK_MS = 1000

/**
 * Is there something that a tap pastes at once? The desktop app knows. A browser does not tell, so
 * there it is only what Atrium copied itself (web/copied.ts).
 */
export function useCanPaste(wanted: boolean): boolean {
  const desktop = window.atrium
  const [there, setThere] = useState(false)
  const copied = useSyncExternalStore(watchCopied, hasCopied)
  useEffect(() => {
    if (!wanted || !desktop?.canPaste) return
    let gone = false
    const look = (): void =>
      void desktop.canPaste?.().then(
        (can) => !gone && setThere(can),
        () => undefined,
      )
    look()
    const timer = setInterval(look, LOOK_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [wanted, desktop])
  if (!wanted) return false
  return desktop ? there : copied
}

/** Pastes as the phone itself does: the page hears of it first, and takes the photos and files. */
export async function pasteInto(
  field: HTMLTextAreaElement | HTMLInputElement,
  insert: (text: string) => void,
): Promise<void> {
  if (window.atrium) return window.atrium.paste?.()
  const { showToast } = useStore.getState()
  const chat = field.dataset.composer
  let found: Awaited<ReturnType<typeof readClipboard>>
  try {
    found = await readClipboard()
  } catch {
    forgetCopied()
    showToast('Could not paste. Allow it when your phone asks.', { tone: 'error' })
    return
  }
  // The phone asked first, and meanwhile another chat can have opened in the same field.
  if (!field.isConnected || field.dataset.composer !== chat) return
  const { files, text } = found
  const clipboardData = new DataTransfer()
  if (text) clipboardData.setData('text/plain', text)
  for (const file of files) clipboardData.items.add(file)
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
  if (!field.dispatchEvent(event)) return
  if (text) insert(text)
  else {
    forgetCopied()
    showToast('There is nothing to paste')
  }
}
