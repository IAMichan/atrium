import { CircleAlert, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { getClient } from '@/api/session'
import type { SyncStatus, SyncWarning } from '@/api/types'
import { useNow } from '@/hooks/useNow'
import { td } from '@/lib/i18n'
import { Group, Row, Switch } from '../settings-parts/kit'
import {
  ChangePasswordDialog,
  DeleteAccountDialog,
  NewKeyDialog,
  SignOutDialog,
} from './AccountDialogs'
import { ago } from './ago'
import { attempt } from './attempt'
import { EmailFlow } from './EmailFlow'
import { Passkeys } from './Passkeys'
import { MailPasswords } from './MailSync'
import { useSignIn } from './SecondStep'
import { currentServer, serverName } from './server'
import { TwoStep } from './TwoStep'
import { refreshSyncStatus } from './syncState'

function statusLine(s: SyncStatus, now: number): { text: string; hint: string; tone?: 'warn' } {
  const again = s.method === 'infaris' ? 'Sign in again' : 'Enter your password once'
  const last = s.last_sync ? `Last synced ${ago(s.last_sync, now)}.` : 'Not synced yet.'
  switch (s.state) {
    case 'syncing':
      return { text: 'Syncing…', hint: last }
    case 'up_to_date':
      return { text: 'Up to date', hint: last }
    case 'offline':
      return {
        text: 'Offline',
        hint: `Your changes are safe on this computer and go out when the sync server is reachable.${
          s.pending > 0 ? ` ${s.pending} waiting.` : ''
        }`,
        tone: 'warn',
      }
    case 'needs_login':
      return {
        text: again,
        hint: 'This computer was signed out of your Atrium account. Nothing is lost.',
        tone: 'warn',
      }
    case 'needs_key':
      return {
        text: again,
        hint: 'The key of your account changed. Until you do, nothing is changed or sent from this computer.',
        tone: 'warn',
      }
    case 'error':
      // A warning below says what is wrong and what to do: do not say it twice.
      if (s.warning)
        return { text: 'Syncing is paused', hint: 'Read the notice below.', tone: 'warn' }
      return {
        text: 'Something went wrong',
        hint: s.error ? td(s.error) : 'Try again in a moment.',
        tone: 'warn',
      }
    default:
      return { text: 'Not signed in', hint: '' }
  }
}

interface Props {
  status: SyncStatus
  onRecoveryKey: (key: string, intro: string) => void
}

export function SignedIn({ status, onRecoveryKey }: Props) {
  const [dialog, setDialog] = useState<'password' | 'out' | 'delete' | 'newkey' | null>(null)
  const now = useNow()
  const passwordless = status.method === 'infaris'
  const line = statusLine(status, now)
  const server = currentServer(status.server ?? '')
  const [busy, setBusy] = useState(false)

  const syncNow = (): void => {
    setBusy(true)
    void attempt(getClient().syncNow()).finally(() => setBusy(false))
  }

  return (
    <>
      <Group title="Account">
        <Row
          title={status.user ?? 'Signed in'}
          hint={
            <>
              This is your Atrium account for sync, on <code>{server}</code>. It is separate from
              your network accounts.
            </>
          }
        />
        <Row title={line.text} hint={<span className={line.tone}>{line.hint}</span>}>
          <button
            className="btn"
            type="button"
            disabled={busy || status.state === 'syncing'}
            onClick={syncNow}
          >
            <RefreshCw size={14} aria-hidden="true" /> Sync now
          </button>
        </Row>
        {(status.state === 'needs_login' || status.state === 'needs_key') &&
          (passwordless ? (
            <div className="srow stacked">
              <EmailFlow server={status.server ?? ''} address={status.user} />
            </div>
          ) : (
            <ReloginRow onDone={() => void refreshSyncStatus()} />
          ))}
        {status.warning && <WarningRow warning={status.warning} />}
        {status.rekey_advised && (
          <Row
            title="A computer you signed out still has your old key"
            hint="Replace the key so that it can read nothing new."
          >
            <button className="btn primary" type="button" onClick={() => setDialog('newkey')}>
              Replace the key
            </button>
          </Row>
        )}
        {status.server_restored_at ? (
          <Row
            title="The server went back to an older copy"
            hint="Your computers sent it what it was missing. Nothing was lost."
          />
        ) : null}
        {status.reset_cancelled_at ? (
          <Row
            title="A start over was cancelled"
            hint={`Someone asked to clear this account's server data, and signing in here cancelled it. If that was not you, ${
              passwordless ? 'check who can read your email' : 'change your password'
            }.`}
          />
        ) : null}
      </Group>

      {!status.recovery_confirmed && (
        <Group title="Recovery key">
          <Row
            title="You have not saved a recovery key yet"
            hint="It is the way back in when no other computer is signed in. Making a new key keeps all your data and networks."
          >
            <button className="btn primary" type="button" onClick={() => setDialog('newkey')}>
              Save a recovery key
            </button>
          </Row>
        </Group>
      )}

      <Passkeys
        load={() => getClient().syncPasskeys()}
        remove={(id) => getClient().syncRemovePasskey(id)}
        add={
          status.web_state !== 'unsupported' && (
            <a className="btn" href={server} target="_blank" rel="noreferrer">
              Open {serverName(server)}
            </a>
          )
        }
      />
      <TwoStep load={() => getClient().syncTwoStep()} />

      <Group title="Security">
        {!passwordless && (
          <Row title="Password" hint="Changing it never touches your network accounts.">
            <button className="btn" type="button" onClick={() => setDialog('password')}>
              Change password
            </button>
          </Row>
        )}
        <Row
          title="Recovery key"
          hint={
            status.recovery_confirmed
              ? 'Saved. Make a new one at any time: it also replaces the key that protects your data, so the old recovery key and any older copy stop working.'
              : 'Make one and save it.'
          }
        >
          <button className="btn" type="button" onClick={() => setDialog('newkey')}>
            Make a new key
          </button>
        </Row>
        <Row
          title="If everything is lost"
          hint={`If you lose ${
            passwordless ? '' : 'your password, '
          }your recovery key and every signed-in computer, nobody can recover your synced data.`}
        />
      </Group>

      <Group title="What syncs" summary="Settings, labels and more" fold>
        <Row
          title="Synced"
          brief
          hint="Settings, labels, merged contacts, your own chat names, pins, mutes, snoozes, archive, low priority, reminders, scheduled messages, snippets, your own chat backgrounds, bookmarks, drafts (text only), your mailboxes with their names, colours, logos and order, and the list of networks you use."
        />
        <Row
          title="Not synced"
          brief
          hint="Network sign-ins and their keys, message history, mail and attachments. Each computer connects its networks itself, and history comes from the networks, so it can differ per computer. You can move accounts to the Cloud, but only when you ask for it."
        />
        <Row
          title="Mailboxes in their own web page"
          brief
          hint="Outlook and other web mailboxes show up on every computer, but you sign in on each one yourself: the organisation behind the mailbox decides that per computer."
        />
        <MailPasswords status={status} />
        <Switch
          title="Sync computer-specific settings"
          hint="Text size, compact view, panel layout, hotkeys and quiet hours. Off by default, because screens and keyboards differ."
          checked={status.device_settings}
          onChange={(v) => void attempt(getClient().syncOptions({ device_settings: v }))}
        />
      </Group>

      <Group title="Leave" summary="Sign out or delete your account" fold>
        <Row
          title="Sign out"
          hint="Stops syncing on this computer. You choose what happens to your networks."
        >
          <button className="btn" type="button" onClick={() => setDialog('out')}>
            Sign out…
          </button>
        </Row>
        <Row
          title="Delete account"
          hint="Removes your Atrium account and its synced data from the server. Network accounts are never touched."
        >
          <button className="btn danger" type="button" onClick={() => setDialog('delete')}>
            Delete account…
          </button>
        </Row>
      </Group>

      {dialog === 'password' && (
        <ChangePasswordDialog onClose={() => setDialog(null)} onRecoveryKey={onRecoveryKey} />
      )}
      {dialog === 'newkey' && (
        <NewKeyDialog
          advised={status.rekey_advised}
          passwordless={passwordless}
          onClose={() => setDialog(null)}
          onRecoveryKey={onRecoveryKey}
        />
      )}
      {dialog === 'out' && <SignOutDialog onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <DeleteAccountDialog user={status.user ?? ''} onClose={() => setDialog(null)} />
      )}
    </>
  )
}

function ReloginRow({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const { busy, error, signIn, step } = useSignIn()
  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!password) return
    void signIn(async (code) => {
      await getClient().syncRelogin(password, code)
      onDone()
    })
  }
  if (step) return <div className="srow stacked">{step}</div>
  return (
    <form className="srow stacked" onSubmit={submit}>
      <label className="sync-field">
        <span>Password</span>
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </label>
      {error && (
        <p className="sproblem" role="alert">
          <CircleAlert size={14} aria-hidden="true" /> {error}
        </p>
      )}
      <button className="btn primary" type="submit" disabled={busy || !password}>
        Continue
      </button>
    </form>
  )
}

/** The server showed older data than this computer saw: syncing waits for the person. */
const WARNINGS: Record<string, string> = {
  rollback: 'The server shows older data than before',
  stale_records: 'The server sent older versions of some items',
  unreadable_left: 'Some items were left out of the new key',
  too_large: 'Something does not sync',
  key_replaced: 'Your key was replaced',
}

function WarningRow({ warning }: { warning: SyncWarning }) {
  const [busy, setBusy] = useState(false)
  return (
    <Row
      title={WARNINGS[warning.kind] ?? 'The sync server has a message for you'}
      hint={<span className="warn">{warning.message}</span>}
    >
      <button
        className="btn"
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void attempt(getClient().syncAcceptWarning()).finally(() => setBusy(false))
        }}
      >
        {warning.kind === 'rollback' ? 'Keep syncing anyway' : 'OK'}
      </button>
    </Row>
  )
}
