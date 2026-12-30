import { ApiError } from '@/api/client'
import { getClient } from '@/api/session'
import type { Message } from '@/api/types'
import { useStore } from '@/store'
import { errorMessage } from './dialogs/kit'

/** A message that only Atrium can read, or the key for that. */
export const isSecret = (message: Message): boolean => message.kind === 'secret'

/** Why something with a secret did not work, for a person. */
export function secretProblem(error: unknown, fallback?: string): string {
  // The Atrium with the chats can be older than this page, and then does not know about secrets.
  if (error instanceof ApiError && (error.status === 404 || error.status === 403))
    return 'The Atrium that has your chats is too old for secrets. Update it first.'
  return errorMessage(error, fallback)
}

async function toClipboard(text: Promise<string>): Promise<void> {
  try {
    // Safari only copies within a click, so it gets the promise and not what comes out of it.
    const blob = text.then((x) => new Blob([x], { type: 'text/plain' }))
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
  } catch {
    await navigator.clipboard.writeText(await text)
  }
}

/** Copies a secret. The desktop app takes it off the clipboard again; a browser cannot do that. */
export async function copySecret(text: Promise<string>): Promise<void> {
  const { showToast } = useStore.getState()
  const desktop = window.atrium
  try {
    if (desktop?.copySecret) await desktop.copySecret(await text)
    else await toClipboard(text)
    showToast(
      desktop?.copySecret ? 'Copied. In a minute it is off the clipboard again.' : 'Copied',
      { tone: 'done' },
    )
  } catch {
    const why = await text.then(
      () => null,
      (error: unknown) => error,
    )
    showToast(why ? secretProblem(why) : 'Could not copy', { tone: 'error' })
  }
}

/** Copies what a secret says without showing it, or the part of it that is selected. */
export function copySecretOf(message: Message, selection = ''): void {
  void copySecret(
    selection
      ? Promise.resolve(selection)
      : getClient()
          .openSecret(message.id)
          .then((s) => s.text),
  )
}
