import { Check, CircleAlert, Cloud, Laptop, Smartphone } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { getClient } from '@/api/session'
import type { SyncDevice, SyncSource, SyncStatus } from '@/api/types'
import { LoadFailed } from '@/components/LoadFailed'
import { useNow } from '@/hooks/useNow'
import { td } from '@/lib/i18n'
import { later } from '@/lib/later'
import { isCloudName, placeTitle } from '@/lib/places'
import { useStore } from '@/store'
import { MoveCalendars } from '../calendar/CalendarSettings'
import { MoveMail } from '../mail/MailSettings'
import { Group, Row, Switch } from '../settings-parts/kit'
import { RenameBrowserDialog, RenameComputerDialog, RevokeDialog } from './AccountDialogs'
import { ago } from './ago'
import { useApprovals } from './approvals'
import { OWN_LABEL } from './both'
import { CloudSettings } from './Cloud'
import { syncError } from './forms'
import { MoveAccounts } from './Move'
import { RecoveryKeyDialog } from './RecoveryKey'
import { currentServer, serverName } from './server'
import { SyncNotReady } from './SyncNotReady'
import { refreshSyncStatus, useSyncStatus } from './syncState'

const LOOK_AGAIN = 10_000

const WebDevices =
  import.meta.env.VITE_ATRIUM_WEB === true
    ? later(() => import('@/web/WebAccount').then((m) => m.WebDevices), LoadFailed)
    : null

/** Settings page "Devices": the Cloud, your computers, and the phones and browsers. */
export function DevicesPage() {
  return WebDevices ? <WebDevices /> : <ComputerDevices />
}

function ComputerDevices() {
  const status = useSyncStatus()
  if (!status) return <SyncNotReady />
  if (!status.signed_in)
    return (
      <Group>
        <Row
          title="Sign in first"
          hint="The Cloud, the browser and your other computers work with your Atrium account."
        >
          <button
            className="btn primary"
            type="button"
            onClick={() => useStore.getState().openSettings('sync')}
          >
            Sign in
          </button>
        </Row>
      </Group>
    )
  return <Signed status={status} />
}

function Signed({ status }: { status: SyncStatus }) {
  const [found, setFound] = useState<SyncSource[]>([])
  const [key, setKey] = useState<{ key: string; intro: string } | null>(null)
  useEffect(() => {
    let alive = true
    const load = (): void => {
      getClient()
        .syncSources()
        .then((list) => alive && setFound(list))
        .catch(() => undefined)
    }
    load()
    const t = setInterval(load, LOOK_AGAIN)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  return (
    <>
      <Approvals />
      <CloudSettings
        load={() => getClient().syncCloud()}
        change={(on) => getClient().syncSetCloud(on)}
        lock={(locked) => getClient().syncLockCloud(locked)}
      />
      <MoveAccounts>
        <MoveMail />
        <MoveCalendars />
      </MoveAccounts>
      <Devices
        status={status}
        found={found}
        onRecoveryKey={(key, intro) => setKey({ key, intro })}
      />
      <MainPlace status={status} found={found} />
      {key && (
        <RecoveryKeyDialog recoveryKey={key.key} intro={key.intro} onClose={() => setKey(null)} />
      )}
    </>
  )
}

/** Computers asking to be let in, for who closed the question. Shown only while there is one. */
function Approvals() {
  const list = useApprovals((s) => s.list)
  if (list.length === 0) return null
  return (
    <Group title="A computer wants to sign in">
      {list.map((a) => (
        <Row
          key={a.id}
          title={td(a.label) || 'A computer'}
          hint="Asks to join your account. Approve only if you started this yourself."
        >
          <button
            className="btn primary"
            type="button"
            onClick={() => useApprovals.getState().reopen(a.id)}
          >
            Review
          </button>
        </Row>
      ))}
    </Group>
  )
}

/**
 * Chooses the main place: this computer, another one that is on, or the Cloud. What else shows is
 * chosen under Accounts. With the same main place every computer shows the same accounts.
 */
function MainPlace({ status, found }: { status: SyncStatus; found: SyncSource[] }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const follow = status.follow
  const list: SyncSource[] =
    follow && !found.some((s) => s.id === follow.id) ? [follow, ...found] : found
  const use = (id: string, here = true): void => {
    setBusy(true)
    setError(null)
    useStore.getState().flushHeld() // a message that waits for Undo belongs to the chats of now
    getClient()
      .syncSetSource(id, here)
      .catch((e: unknown) => {
        setError(syncError(e))
        setBusy(false)
      })
  }
  const choice = (id: string): React.ReactNode =>
    (follow?.id ?? '') === id ? (
      <span className="srow-actions sync-in-use">
        <Check size={14} aria-hidden="true" /> Main place
      </span>
    ) : (
      <div className="srow-actions">
        <button className="btn" type="button" disabled={busy} onClick={() => use(id)}>
          Make this the main place
        </button>
      </div>
    )
  return (
    <Group
      id="main-place"
      title="Main place for your chats"
      hint="Rules and AI agents work with the chats of the main place. The others stand beside it, as you chose under Accounts. When you move an account to the Cloud, the Cloud becomes the main place by itself."
      fold
      summary={follow ? placeTitle(follow.name) : 'This computer'}
    >
      <div className="srow account">
        <Laptop size={20} aria-hidden="true" />
        <div className="srow-text">
          <b>This computer</b>
          <span>The networks that are connected here. Messages stay on this computer.</span>
        </div>
        {choice('')}
      </div>
      {list.map((s) => (
        <div className="srow account" key={s.id}>
          {s.always_on ? (
            <Cloud size={20} aria-hidden="true" />
          ) : (
            <Laptop size={20} aria-hidden="true" />
          )}
          <div className="srow-text">
            <b>{placeTitle(s.name)}</b>
            <span>
              {!found.some((f) => f.id === s.id)
                ? 'It cannot be reached right now.'
                : isCloudName(s.name)
                  ? 'The same accounts and chats on all your computers and in the browser, also while your computers are off. What is stored there is encrypted.'
                  : s.always_on
                    ? 'The same accounts and chats on all your computers and in the browser. Networks are connected and messages are kept on that server; whoever manages it can read them.'
                    : 'The same accounts and chats as on that computer, while it is on with Atrium running. End-to-end encrypted: the server only passes them on and cannot read them.'}
            </span>
          </div>
          {choice(s.id)}
        </div>
      ))}
      {follow && (
        <Switch
          id="show-both"
          title={OWN_LABEL}
          hint="Puts the networks that are only connected here, such as Snapchat, in one list with the other chats. They work while this computer is on."
          checked={follow.here ?? false}
          disabled={busy}
          onChange={(on) => use(follow.id, on)}
        />
      )}
      {list.length === 0 && (
        <Row
          title="Show the chats of another computer"
          hint="On that computer, turn on “Open this computer elsewhere” in Settings, Devices and Cloud. It then shows up here while it is on."
        />
      )}
      {error && (
        <p className="sproblem" role="alert">
          <CircleAlert size={14} aria-hidden="true" /> {error}
        </p>
      )}
    </Group>
  )
}

/** What the core calls a device without a name, such as a phone or browser that nobody named. */
const NAMELESS = 'Another computer'

const SYSTEMS: Record<string, string> = { windows: 'Windows', darwin: 'macOS', linux: 'Linux' }

function Devices({
  status,
  found,
  onRecoveryKey,
}: {
  status: SyncStatus
  found: SyncSource[]
  onRecoveryKey: (key: string, intro: string) => void
}) {
  const [list, setList] = useState<SyncDevice[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<SyncDevice | null>(null)
  const [renaming, setRenaming] = useState<SyncDevice | null>(null)
  const [naming, setNaming] = useState<SyncDevice | null>(null)
  const now = useNow()
  const load = useCallback((): void => {
    getClient()
      .syncDevices()
      .then((now) => {
        setList(now)
        setError(null)
      })
      .catch((e: unknown) => setError(syncError(e)))
  }, [])
  useEffect(() => {
    load()
    // A computer that was just approved should show up without leaving the page.
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [load])
  const signOut = (d: SyncDevice): ReactNode => (
    <div className="srow-actions">
      <button className="btn" type="button" onClick={() => setAsking(d)}>
        Sign out
      </button>
    </div>
  )
  const seen = (d: SyncDevice): string =>
    d.current
      ? td('This computer')
      : found.some((s) => s.id === d.id)
        ? td('On now')
        : `Last seen ${ago(d.last_seen, now)}`
  const named = list?.map((d) => {
    const source = found.find((s) => s.id === d.id)
    return source && d.name === NAMELESS ? { ...d, name: source.name } : d
  })
  const isBrowser = (d: SyncDevice): boolean =>
    d.os === 'browser' || (!d.os && !d.current && d.name === NAMELESS)
  const browsers = named?.filter(isBrowser) ?? []
  return (
    <>
      <Group title="Computers">
        {named
          ?.filter((d) => !isBrowser(d) && !isCloudName(d.name)) // that one has its own part
          .sort((a, b) => Number(b.current) - Number(a.current))
          .map((d) => (
            <div className="srow account" key={d.id}>
              {found.some((s) => s.id === d.id && s.always_on) ? (
                <Cloud size={20} aria-hidden="true" />
              ) : (
                <Laptop size={20} aria-hidden="true" />
              )}
              <div className="srow-text">
                <b>{d.name === NAMELESS ? td(NAMELESS) : placeTitle(d.name) || 'Computer'}</b>
                <span>{[seen(d), SYSTEMS[d.os ?? ''] ?? d.os].filter(Boolean).join(' · ')}</span>
              </div>
              {d.current ? (
                <div className="srow-actions">
                  <button className="btn" type="button" onClick={() => setRenaming(d)}>
                    Rename
                  </button>
                </div>
              ) : (
                signOut(d)
              )}
            </div>
          ))}
        {list === null && !error && <Row title="Loading…" />}
        <WebAccess status={status} />
        {error && (
          <p className="sproblem" role="alert">
            <CircleAlert size={14} aria-hidden="true" /> {error}
          </p>
        )}
      </Group>
      <Group title="Phones and browsers">
        {browsers.map((d) => (
          <div className="srow account" key={d.id}>
            <Smartphone size={20} aria-hidden="true" />
            <div className="srow-text">
              <b>{d.name === NAMELESS ? td('Phone or browser') : d.name}</b>
              <span>{`Signed in ${ago(d.created, now)} · last seen ${ago(d.last_seen, now)}`}</span>
            </div>
            <div className="srow-actions">
              <button className="btn" type="button" onClick={() => setNaming(d)}>
                Rename
              </button>
              <button className="btn" type="button" onClick={() => setAsking(d)}>
                Sign out
              </button>
            </div>
          </div>
        ))}
        <OpenElsewhere status={status} />
      </Group>
      {renaming && (
        <RenameComputerDialog
          name={renaming.name}
          onClose={() => setRenaming(null)}
          onDone={load}
        />
      )}
      {naming && (
        <RenameBrowserDialog
          name={naming.name === NAMELESS ? '' : naming.name}
          save={(name) => getClient().syncRenameBrowser(naming.id, name)}
          onClose={() => setNaming(null)}
          onDone={load}
        />
      )}
      {asking && (
        <RevokeDialog
          device={asking}
          passwordless={status.method === 'infaris'}
          onClose={() => setAsking(null)}
          onDone={load}
          onRecoveryKey={onRecoveryKey}
        />
      )}
    </>
  )
}

const choose = (
  options: { web_access?: boolean; web_mail?: boolean },
  failed: (error: string | null) => void,
): void => {
  failed(null)
  getClient()
    .syncOptions(options)
    .then(() => refreshSyncStatus())
    .catch((e: unknown) => failed(syncError(e)))
}

/** Lets browsers and other computers that are signed in to the account use this computer. Off until asked for. */
function WebAccess({ status }: { status: SyncStatus }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <Switch
        id="web-access"
        title="Open this computer elsewhere"
        brief
        hint="Read and answer the chats of this computer in any browser and in Atrium on your other computers, after signing in to this account. This computer has to be on, with Atrium running. The sync server passes everything on encrypted."
        checked={status.web_access ?? false}
        onChange={(v) => choose({ web_access: v }, setError)}
      />
      {error && (
        <p className="sproblem" role="alert">
          <CircleAlert size={14} aria-hidden="true" /> {error}
        </p>
      )}
    </>
  )
}

function OpenElsewhere({ status }: { status: SyncStatus }) {
  const [error, setError] = useState<string | null>(null)
  const clients = status.web_clients ?? 0
  const state = !status.web_access
    ? 'Open Atrium in a browser and sign in to the same account.'
    : status.web_state === 'unsupported'
      ? 'This sync server does not have Atrium in the browser yet.'
      : status.web_state !== 'online'
        ? 'Connecting…'
        : clients === 0
          ? 'Ready. Nothing is connected right now.'
          : clients === 1
            ? '1 browser or computer is connected right now.'
            : `${clients} browsers or computers are connected right now.`
  return (
    <>
      <Row title="Use Atrium on your phone or in a browser" hint={state}>
        {status.web_state !== 'unsupported' && status.server && (
          <a className="btn" href={currentServer(status.server)} target="_blank" rel="noreferrer">
            Open {serverName(status.server)}
          </a>
        )}
      </Row>
      {status.web_access && status.web_mail !== undefined && (
        <Switch
          id="web-mail"
          title="Mail in the browser too"
          hint="Read and send the mail of this computer in every browser that is signed in to this account. Whoever gets into such a browser can then read your mail as well, with the codes and links that reset passwords."
          checked={status.web_mail}
          onChange={(v) => choose({ web_mail: v }, setError)}
        />
      )}
      {error && (
        <p className="sproblem" role="alert">
          <CircleAlert size={14} aria-hidden="true" /> {error}
        </p>
      )}
    </>
  )
}
