import { create } from 'zustand'
import type { Mailbox } from '@/api/mail'
import type { MailWebSignedIn, MailWebState } from '../../../../shared/ipc'
import { bridgeError } from '@/lib/ai'
import { useStore } from '@/store'

/** For how many mailboxes Atrium is signing in now. 0 when it is not. */
export const useSigningIn = create<{ busy: number }>(() => ({ busy: 0 }))

/** How many sign-ins the web mailboxes wait for. Mailboxes that share one count once. */
export const signInsNeeded = (
  boxes: readonly Mailbox[],
  web: Readonly<Record<string, MailWebState>>,
): number =>
  new Set(
    boxes
      .filter((b) => b.kind === 'web' && web[b.id]?.status === 'signed_out')
      .map((b) => b.session_of || b.id),
  ).size

/** What to say when some of the mailboxes still need a person. */
export function signedInText(told: readonly MailWebSignedIn[], boxes: readonly Mailbox[]): string {
  const names = (which: (result: MailWebSignedIn['result']) => boolean): string =>
    told
      .filter(({ result }) => which(result))
      .map(({ id }) => boxes.find((b) => b.id === id)?.name ?? '')
      .filter(Boolean)
      .join(', ')
  const done = told.filter(({ result }) => result === 'done').length
  const open = names((result) => result !== 'done' && result !== 'missing')
  const missing = names((result) => result === 'missing')
  const text = [`Signed in to ${done} of ${told.length} mailboxes.`]
  if (open) text.push(`Open these to go on: ${open}.`)
  if (missing) text.push(`1Password has no login with this address, or more than one: ${missing}.`)
  return text.join(' ')
}

/** Signs in to all web mailboxes that are signed out, with their logins in 1Password. */
export async function signInAll(): Promise<void> {
  const bridge = window.atrium
  if (!bridge?.mailWebSignInAll || useSigningIn.getState().busy > 0) return
  const { mail, showToast } = useStore.getState()
  const count = signInsNeeded(mail.boxes, mail.web)
  if (count === 0) return
  useSigningIn.setState({ busy: count })
  try {
    const told = await bridge.mailWebSignInAll()
    if (told.length === 0) return
    if (told.every(({ result }) => result === 'done'))
      showToast(`Signed in to all ${told.length} mailboxes`, { tone: 'done' })
    else
      showToast(signedInText(told, useStore.getState().mail.boxes), {
        tone: told.some(({ result }) => result === 'done') ? 'info' : 'error',
      })
  } catch (e) {
    showToast(bridgeError(e, 'That did not work. Try again.'), { tone: 'error' })
  } finally {
    useSigningIn.setState({ busy: 0 })
  }
}
