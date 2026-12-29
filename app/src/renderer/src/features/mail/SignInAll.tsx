import { KeyRound } from 'lucide-react'
import { useStore } from '@/store'
import { signInAll, signInsNeeded, useSigningIn } from './signInEverywhere'

/**
 * Signs in to all web mailboxes at once. Only there when more than one waits for it: a single one has
 * its own button on its page. A browser has no pages of mailboxes, so it has no bridge for this.
 */
export function SignInAll({ row = false }: { row?: boolean }) {
  const needed = useStore((s) => signInsNeeded(s.mail.boxes, s.mail.web))
  const busy = useSigningIn((s) => s.busy)
  if (!window.atrium?.mailWebSignInAll || (needed < 2 && !busy)) return null
  const label = busy
    ? `Signing in to ${busy} mailboxes…`
    : `Sign in to all ${needed} with 1Password`
  return (
    <button
      className={row ? 'box-row' : 'btn primary'}
      title={label}
      aria-busy={busy > 0}
      disabled={busy > 0}
      onClick={() => void signInAll()}
    >
      <span className={row ? 'box-icon' : 'signin-icon'}>
        {busy ? (
          <span className="spinner" aria-hidden="true" />
        ) : (
          <KeyRound size={row ? 16 : 15} aria-hidden="true" />
        )}
      </span>
      <span className="truncate" role="status">
        {label}
      </span>
    </button>
  )
}
