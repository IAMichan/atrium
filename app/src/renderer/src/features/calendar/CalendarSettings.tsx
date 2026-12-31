import { Problem } from '@/components/Problem'
import { Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Calendar, CalendarAccount, CalendarPlace } from '@/api/calendar'
import { getClient } from '@/api/session'
import { useNow } from '@/hooks/useNow'
import { logoOf, serviceOf, sourcesOf, type CalendarSource } from '@/lib/calendarSources'
import { td } from '@/lib/i18n'
import { formatMoment } from '@/lib/time'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { canSignInHere, useCalendar, useCanConnect } from '@/store/calendar'
import { errorMessage } from '../dialogs/kit'
import { AccountDetails, AccountKind, AccountLine, type Where } from '../settings-parts/AccountLine'
import { Row } from '../settings-parts/kit'
import { joinRows, type ListRow } from '../sync/accountList'
import { CalendarMark } from './CalendarMark'

const REMOVE_HERE =
  'Atrium forgets the sign-in and deletes its copy of these calendars on this computer. Your calendars themselves stay as they are.'
const REMOVE_THERE =
  'The Cloud forgets the sign-in and deletes its copy of these calendars, so they are gone on all your computers and in the browser. Your calendars themselves stay as they are.'

const STATES: Record<CalendarAccount['state'], string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  offline: 'Offline',
  needs_sign_in: 'Sign in again',
}

const countOf = (calendars: Calendar[]): string =>
  calendars.length === 1 ? '1 calendar' : `${calendars.length} calendars`

const hasProblem = (a: CalendarAccount): boolean =>
  a.state === 'needs_sign_in' || a.state === 'offline'

/** Chooses the logo of the account that a calendar comes from. */
function LogoButton({ calendar, name }: { calendar?: Calendar; name: string }) {
  const can = useCalendar((s) => !!s.overview?.logos)
  if (!can || !calendar) return null
  return (
    <button
      type="button"
      className="btn quiet"
      aria-label={`Logo of ${name}`}
      onClick={() =>
        useStore.getState().openDialog({ type: 'calendar-logo', calendarId: calendar.id, name })
      }
    >
      Logo
    </button>
  )
}

/** Asks first. `here` is one of this computer, also while those of the Cloud show. */
function confirmRemove(a: { id: string; name: string }, here: boolean): void {
  const { openDialog, showToast } = useStore.getState()
  openDialog({
    type: 'confirm',
    title: `Remove ${a.name}?`,
    text: here ? REMOVE_HERE : REMOVE_THERE,
    action: 'Remove',
    danger: true,
    run: async () => {
      await getClient().calendar.removeAccount(a.id)
      await useCalendar.getState().load()
      showToast(`Removed ${a.name}`, { tone: 'done' })
    },
  })
}

/** The calendars in the list of accounts. */
export function CalendarLines({ where }: { where: Where }) {
  const accounts = useCalendar((s) => s.overview?.accounts)
  const canConnect = useCanConnect()
  const list = joinRows(where.rows, 'calendars', accounts ?? [], (a) => ({
    id: a.id,
    name: a.name,
  }))
  return (
    <AccountKind
      title="Calendars"
      kind="calendars"
      where={where}
      add={
        canConnect && (
          <button
            className="btn"
            type="button"
            id="s-add-calendar"
            onClick={() => useStore.getState().openDialog({ type: 'calendar-add' })}
          >
            <Plus size={15} aria-hidden="true" /> Connect a calendar
          </button>
        )
      }
    >
      {canConnect && list.length === 0 && (
        <p className="acct-none">
          Your appointments next to your chats and mail: Calendar by Infaris, Google, iCloud,
          Outlook or any other.
        </p>
      )}
      {list.map(({ key, row, own }) => (
        <CalendarLine key={key} row={row} account={own[0]} where={where} />
      ))}
      {!canConnect && (
        <Row
          id="add-calendar"
          title="Calendars are on your computer"
          hint="You connect and remove them in Atrium on your computer."
        />
      )}
    </AccountKind>
  )
}

function CalendarLine({
  row,
  account: a,
  where,
}: {
  row?: ListRow
  account?: CalendarAccount
  where: Where
}) {
  const calendars = useCalendar((s) => s.overview?.calendars)
  const logos = useCalendar((s) => s.overview?.logos)
  const own = useMemo(() => (a ? sourcesOf(a, calendars ?? []).own : []), [a, calendars])
  const here = row?.places.some((p) => p.id === 'here')
  const name = a?.name ?? row?.item.name ?? ''
  return (
    <AccountLine
      mark={
        <CalendarMark
          calendar={own[0]}
          logo={a && logoOf(logos, a.id)}
          service={a && serviceOf(a)}
        />
      }
      title={name}
      about={a && a.email !== a.name && a.email}
      row={row}
      where={where}
      problem={a && hasProblem(a) && <CalendarProblem account={a} />}
    >
      {a ? (
        <CalendarActions account={a} />
      ) : here && row && !isWebVersion ? (
        <AccountDetails>
          <div className="acct-actions">
            <button
              type="button"
              className="btn quiet"
              onClick={() => confirmRemove({ id: row.item.id, name }, true)}
            >
              Remove
            </button>
          </div>
        </AccountDetails>
      ) : undefined}
    </AccountLine>
  )
}

function CalendarProblem({ account: a }: { account: CalendarAccount }) {
  const canConnect = useCanConnect()
  const canSignIn = canConnect && canSignInHere(a.provider)
  const now = useNow()
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <span>
        <span className="status-dot warn" /> {STATES[a.state]}
        {a.state === 'offline' && a.synced_at
          ? ` · last seen ${formatMoment(a.synced_at, now)}`
          : ''}
        {a.error && <>. {td(a.error)}</>}
      </span>
      {a.state === 'needs_sign_in' && canConnect && !canSignIn && (
        <span>Sign in again in the app on your computer.</span>
      )}
      {a.state === 'needs_sign_in' && canSignIn && (
        <button
          type="button"
          className="btn"
          onClick={() => useStore.getState().openDialog({ type: 'calendar-add', account: a })}
        >
          Sign in
        </button>
      )}
      {a.state === 'offline' && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            setError(null)
            getClient()
              .calendar.reconnect(a.id)
              .catch((e: unknown) => setError(errorMessage(e)))
          }}
        >
          Reconnect
        </button>
      )}
      {error && <Problem text={error} />}
    </>
  )
}

function CalendarActions({ account: a }: { account: CalendarAccount }) {
  const calendars = useCalendar((s) => s.overview?.calendars)
  const { own, sources } = useMemo(() => sourcesOf(a, calendars ?? []), [a, calendars])
  const server = useCalendar((s) => !!s.overview?.server)
  const canConnect = useCanConnect()
  return (
    <>
      <AccountDetails
        status={!hasProblem(a) && STATES[a.state]}
        level={a.state === 'connecting' ? 'syncing' : 'ok'}
        // What comes along with it has rows of its own, with their calendars.
        facts={[(own.length > 0 || sources.length === 0) && countOf(own)]}
        note={
          a.secret_in === 'file' &&
          'No keychain on this computer: the password is in a file only you can read.'
        }
      >
        <div className="acct-actions">
          {a.provider === 'infaris' && a.state === 'connected' && !isWebVersion && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                useStore.getState().openDialog({ type: 'calendar-mail', accountId: a.id })
              }
            >
              Mailboxes
            </button>
          )}
          <LogoButton calendar={own[0]} name={a.name} />
          {canConnect && (
            <button type="button" className="btn quiet" onClick={() => confirmRemove(a, !server)}>
              Remove
            </button>
          )}
        </div>
      </AccountDetails>
      {sources.map((s) => (
        <SourceRow key={s.group} source={s} through={a} />
      ))}
    </>
  )
}

/** Takes the calendars of this computer to the Cloud. What stays behind says why. */
export function MoveCalendars() {
  const overview = useCalendar((s) => s.overview)
  const [place, setPlace] = useState<CalendarPlace | null>(null)
  const [left, setLeft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { showToast } = useStore.getState()
  useEffect(() => {
    let gone = false
    getClient()
      .calendar.place()
      .then((p) => !gone && setPlace(p))
      .catch(() => undefined) // without an answer there is nothing to offer
    return () => {
      gone = true
    }
  }, [overview])
  if (!place?.here.length || !place.name) return null

  const move = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const done = await getClient().calendar.move()
      setLeft(Object.fromEntries(done.left.map((l) => [l.id, l.error])))
      await useCalendar.getState().load()
      if (!done.left.length) showToast('Your calendars are in the Cloud now', { tone: 'done' })
    } catch (e) {
      setError(errorMessage(e))
    }
    setBusy(false)
  }
  return (
    <>
      <Row
        id="move-calendars"
        title="Move the calendars of this computer to the Cloud"
        hint="They then work on all your computers and in the browser, also when this computer is off. Their sign-ins go along. The server can read them while it runs."
      >
        <button className="btn" type="button" disabled={busy} onClick={() => void move()}>
          {busy ? 'Moving…' : 'Move'}
        </button>
      </Row>
      {error && <Problem text={error} />}
      {place.here
        .filter((a) => left[a.id])
        .map((a) => (
          <Row key={a.id} title={a.name} hint="Still on this computer.">
            <Problem text={td(left[a.id]!)} />
          </Row>
        ))}
    </>
  )
}

/** An account that you connected in Calendar by Infaris. You change and remove it there. */
function SourceRow({ source, through: a }: { source: CalendarSource; through: CalendarAccount }) {
  const logos = useCalendar((s) => s.overview?.logos)
  const name = source.email ?? source.provider
  const about = [
    STATES[a.state],
    source.email && source.provider,
    countOf(source.calendars),
    `through ${a.name}`,
  ]
  return (
    <div className="srow account">
      <CalendarMark
        calendar={source.calendars[0]}
        logo={logoOf(logos, a.id, source.group)}
        service={serviceOf(a, source.group)}
      />
      <div className="srow-text">
        <b className="truncate">
          <bdi>{name}</bdi>
        </b>
        <span className="truncate">
          <span className={`status-dot${hasProblem(a) ? ' warn' : ' ok'}`} />{' '}
          {about.filter(Boolean).join(' · ')}
        </span>
      </div>
      <div className="srow-actions">
        <LogoButton calendar={source.calendars[0]} name={name} />
      </div>
    </div>
  )
}
