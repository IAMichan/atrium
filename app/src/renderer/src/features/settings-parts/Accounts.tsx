import { Plus } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type { Account, SyncStatus } from '@/api/types'
import { getClient } from '@/api/session'
import { Avatar } from '@/components/Avatar'
import { LoadFailed } from '@/components/LoadFailed'
import { useNetwork } from '@/components/NetworkBadge'
import { useNow } from '@/hooks/useNow'
import { accountLabel } from '@/lib/accounts'
import { td } from '@/lib/i18n'
import { accountLevel, accountStatusText } from '@/lib/health'
import { later } from '@/lib/later'
import { movedTo } from '@/lib/moved'
import { withPlaces } from '@/lib/places'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { errorMessage } from '../dialogs/kit'
import { hasSpaces } from '../dialogs/SpacesDialog'
import { hasWorkStatus } from '../dialogs/WorkStatusDialog'
import { CalendarLines } from '../calendar/CalendarSettings'
import { MailLines, MailOptions } from '../mail/MailSettings'
import { joinRows, listRows, noticesOf, type ListRow } from '../sync/accountList'
import { ComputerMap, useComputerView } from '../sync/ComputerMap'
import { ConnectHere } from '../sync/ConnectHere'
import { showPlace, useElsewhere } from '../sync/elsewhere'
import { useSyncStatus } from '../sync/syncState'
import { OLD_MESSAGES_FLOW } from './connect/Steps'
import { AccountKind, AccountLine, NOWHERE, type Where } from './AccountLine'
import { Group, Problem, Row, Segmented, Switch } from './kit'

const WebAccounts =
  import.meta.env.VITE_ATRIUM_WEB === true
    ? later(() => import('@/web/WebAccounts').then((m) => m.default), LoadFailed)
    : null

/** Settings page "Accounts": everything that is connected, where it works and where it shows. */
export function AccountsSettings() {
  return WebAccounts ? <WebAccounts /> : <ComputerAccounts />
}

function ComputerAccounts() {
  const status = useSyncStatus()
  const sample = useStore((s) => s.sample)
  if (status?.signed_in && !sample) return <SignedInAccounts status={status} />
  return (
    <AccountsPage where={NOWHERE}>
      {status && !sample && (
        <Group>
          <Row
            title="Also on your phone or another computer?"
            hint="Sign in with an Atrium account. Then you choose here for every account where you see it."
          >
            <button
              className="btn"
              type="button"
              onClick={() => useStore.getState().openSettings('sync')}
            >
              Sign in
            </button>
          </Row>
        </Group>
      )}
    </AccountsPage>
  )
}

function SignedInAccounts({ status }: { status: SyncStatus }) {
  const view = useComputerView(status)
  const where = useMemo((): Where => {
    const screens = view ? [view.here, view.phone] : []
    return {
      screens: ['This computer', 'Phone and browsers'],
      rows: listRows(screens),
      // The same place says it on both screens; what is about the phone is also of use here.
      notices: (kind) => noticesOf(screens, kind),
      offersCloud: view?.here.some((p) => p.cloud && p.away) ?? false,
    }
  }, [view])
  return (
    <>
      <AccountsPage where={where} map={view && <ComputerMap status={status} view={view} />}>
        {!status.follow && <ConnectHere status={status} />}
      </AccountsPage>
      {view?.dialogs}
    </>
  )
}

/** Who chose the map gets it the next time too. */
const AS_MAP = 'atrium.accounts-map'

/** The list, or the map instead of it for who asks for that. */
export function AccountsPage({
  where,
  map,
  children,
}: {
  where: Where
  map?: ReactNode
  children?: ReactNode
}) {
  const [asMap, setAsMap] = useState(() => localStorage.getItem(AS_MAP) !== null)
  const mirror = useStore((s) => s.prefs.mirror)
  // The search can point at the map, or at something in the list.
  const target = useStore((s) => s.settingsTarget)
  useEffect(() => {
    if (target) setAsMap(target === 'map')
  }, [target])
  return (
    <>
      {where.screens.length > 0 && (
        <div className="acct-views">
          <Segmented
            label="How to show your accounts"
            value={asMap ? 'map' : 'list'}
            onChange={(v) => {
              setAsMap(v === 'map')
              if (v === 'map') localStorage.setItem(AS_MAP, '1')
              else localStorage.removeItem(AS_MAP)
            }}
            options={[
              { value: 'list', label: 'List' },
              { value: 'map', label: 'Map' },
            ]}
          />
        </div>
      )}
      {asMap && map ? map : <AccountList where={where} />}
      {children}
      <MailOptions />
      <Group title="On the network itself" summary="Pin, mute and unread" fold>
        <Switch
          id="mirror"
          title="Repeat pin, mute and unread on the network"
          hint="What you pin, mute or mark as unread here also changes in the network’s own app, where it can. Archiving stays in Atrium."
          checked={mirror}
          onChange={(v) => useStore.getState().setPref('mirror', v)}
        />
      </Group>
    </>
  )
}

const asItem = (a: Account) => ({
  id: a.id,
  name: accountLabel(a),
  network: a.network,
  handle: a.handle,
})

function AccountList({ where }: { where: Where }) {
  const accounts = useStore((s) => s.accounts)
  const hosted = useStore((s) => s.health?.always_on)
  const list = useMemo(
    () =>
      joinRows(
        where.rows,
        'chats',
        Object.values(accounts).sort((a, b) => a.network.localeCompare(b.network)),
        asItem,
      ),
    [accounts, where.rows],
  )
  return (
    <div className="acct-list" data-screens={where.screens.length}>
      {where.screens.length > 0 && (
        <div className="acct-screens" aria-hidden="true">
          {where.screens.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
      )}
      <AccountKind
        title="Chats"
        kind="chats"
        where={where}
        add={
          <button
            className="btn"
            type="button"
            id="s-add-account"
            onClick={() => useStore.getState().setView('add-account')}
          >
            <Plus size={15} aria-hidden="true" /> Add account
          </button>
        }
      >
        {list.length === 0 && (
          <p className="acct-none">
            {hosted
              ? 'Connect WhatsApp, Telegram and more. Your chats are kept in the Cloud.'
              : 'Connect WhatsApp, Telegram and more. Your chats stay on this computer.'}
          </p>
        )}
        {list.map(({ key, row, own }) => (
          <ChatLine key={key} row={row} own={own} where={where} />
        ))}
        {!isWebVersion && (
          <button
            className="btn quiet acct-bring"
            type="button"
            id="s-move-accounts"
            onClick={() => useStore.getState().setView('move-accounts')}
          >
            Bring accounts over from another app
          </button>
        )}
      </AccountKind>
      <MailLines where={where} />
      <CalendarLines where={where} />
    </div>
  )
}

/** One account on a network. It can be connected in more places, and is one line then too. */
function ChatLine({ row, own, where }: { row?: ListRow; own: Account[]; where: Where }) {
  // One that moved away says less than the one that works.
  const live = own.filter((a) => !movedTo(a))
  const list = live.length > 0 || (row && own.length > 0) ? live : own
  const account = list[0] ?? row?.item.account ?? own[0]
  const network = account?.network ?? row?.item.network ?? ''
  const { name } = useNetwork(network)
  const title =
    account?.custom_name || account?.display_name || account?.handle || row?.item.name || name
  const troubled = list.filter((a) => accountLevel(a) !== 'ok')
  return (
    <AccountLine
      mark={
        <Avatar
          name={title}
          seed={account?.id ?? title}
          url={list[0]?.avatar_url}
          size={36}
          networks={[network]}
        />
      }
      title={title}
      about={name}
      row={row}
      where={where}
      problem={troubled.length > 0 && troubled.map((a) => <ChatProblem key={a.id} account={a} />)}
    >
      {list.length > 0
        ? list.map((a) => (
            <ChatActions
              key={a.id}
              account={a}
              place={list.length > 1 ? row?.at[a.id] : undefined}
            />
          ))
        : undefined}
    </AccountLine>
  )
}

function ChatProblem({ account }: { account: Account }) {
  const elsewhere = useElsewhere(account)
  const { name } = useNetwork(account.network)
  const now = useNow()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const level = accountLevel(account)
  const place = movedTo(account)
  const signedOut = account.state === 'bad_credentials' || account.state === 'logged_out'

  const reconnect = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await useStore.getState().reconnectAccount(account.id)
    } catch (e) {
      setError(errorMessage(e, 'Could not reconnect. Try again.'))
    }
    setBusy(false)
  }
  return (
    <>
      <span>
        <span className={`status-dot ${level}`} /> {accountStatusText(account, name, now)}
        {level === 'warn' && account.state_message && (
          <>. {td(withPlaces(account.state_message))}</>
        )}
      </span>
      {place && (
        <button type="button" className="btn" onClick={() => void showPlace(place)}>
          Show these chats
        </button>
      )}
      {/* Also after a move: the other Atrium may be gone. Not from elsewhere, where it cannot be done. */}
      {level === 'warn' &&
        !(elsewhere && (place || account.aside || account.from)) &&
        (signedOut ? (
          <button
            type="button"
            className="btn"
            onClick={() => useStore.getState().signIn(account.network, account)}
          >
            Sign in again
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void reconnect()}>
            {busy ? 'Connecting…' : 'Reconnect'}
          </button>
        ))}
      {error && <Problem text={error} />}
    </>
  )
}

/** What you can do with an account. `place` says where it is, when it is connected in more places. */
function ChatActions({ account, place }: { account: Account; place?: string }) {
  const elsewhere = useElsewhere(account)
  const { name } = useNetwork(account.network)
  const now = useNow()
  const hosted = useStore((s) => s.health?.always_on) && !account.aside && !account.from
  const chatCount = useStore((s) => {
    let n = 0
    for (const c of Object.values(s.chats)) if (c.account_id === account.id) n += 1
    return n
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const level = accountLevel(account)
  const title = account.custom_name || account.display_name || account.handle || name
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')

  const saveName = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const next = await getClient().renameAccount(account.id, draft.trim())
      useStore.setState((s) => ({ accounts: { ...s.accounts, [next.id]: next } }))
      setRenaming(false)
    } catch (e) {
      setError(errorMessage(e, 'Could not save the name. Try again.'))
    }
    setBusy(false)
  }

  const oldMessages = (): void => {
    const state = useStore.getState()
    state.setView('add-account')
    void state.startLogin(account.network, OLD_MESSAGES_FLOW, account.id)
  }

  return (
    <div className="acct-actions">
      <p className="fine">
        {[
          place,
          accountStatusText(account, name, now),
          account.custom_name && account.display_name,
          account.handle !== title && account.handle,
          chatCount > 0 && `${chatCount} ${chatCount === 1 ? 'chat' : 'chats'}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {renaming ? (
        <form className="account-rename" onSubmit={(e) => void saveName(e)}>
          <input
            className="input"
            autoFocus
            value={draft}
            maxLength={40}
            placeholder={account.display_name || name}
            aria-label="Account name"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)}
          />
          <button type="submit" className="btn primary" disabled={busy}>
            Save
          </button>
          <button type="button" className="btn" onClick={() => setRenaming(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setDraft(account.custom_name ?? '')
              setRenaming(true)
            }}
          >
            Rename
          </button>
          {hasSpaces(account.network) && level === 'ok' && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                useStore.getState().openDialog({ type: 'spaces', accountId: account.id })
              }
            >
              Servers
            </button>
          )}
          {hasWorkStatus(account.network) && level === 'ok' && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                useStore.getState().openDialog({ type: 'work-status', accountId: account.id })
              }
            >
              Status
            </button>
          )}
          {account.network === 'messenger' && level === 'ok' && !elsewhere && (
            <button type="button" className="btn" onClick={oldMessages}>
              Old encrypted messages
            </button>
          )}
          {!elsewhere && (
            <button
              type="button"
              className="btn quiet"
              onClick={() =>
                useStore.getState().openDialog({
                  type: 'confirm',
                  title: `Remove this ${name} account?`,
                  text: hosted
                    ? `The Cloud signs out and deletes this account’s chats, so they are gone on all your computers and in the browser. Your messages stay on ${name} itself.`
                    : `Atrium signs out and deletes this account’s chats from this computer. Your messages stay on ${name} itself.`,
                  action: 'Remove account',
                  danger: true,
                  run: async () => {
                    await useStore.getState().removeAccount(account.id)
                    useStore.getState().showToast(`Removed ${title}`, { tone: 'done' })
                  },
                })
              }
            >
              Remove
            </button>
          )}
        </>
      )}
      {error && <Problem text={error} />}
    </div>
  )
}
