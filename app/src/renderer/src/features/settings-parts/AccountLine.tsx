import { Problem } from '@/components/Problem'
import { ChevronDown, CloudUpload } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { td } from '@/lib/i18n'
import { useStore } from '@/store'
import type { ListRow, Notice, Toggle } from '../sync/accountList'
import type { FlowKind } from '../sync/flow'
import { syncError } from '../sync/forms'

/** Where the accounts work and show. */
export interface Where {
  /** The names above the switches. */
  screens: string[]
  rows: ListRow[]
  notices: (kind: FlowKind) => Notice[]
  /** Why switches cannot be changed from here. */
  fixed?: Notice[]
  /** The Cloud can be turned on, so that an account always works. */
  offersCloud?: boolean
}

/** Without an account of Atrium there is only this computer, so there is nothing to choose. */
export const NOWHERE: Where = { screens: [], rows: [], notices: () => [] }

/** When an account works. */
export function worksWhen(places: ListRow['places']): string {
  if (places.some((p) => p.cloud)) return 'Always works'
  const [first, ...more] = places.map((p) => (p.id === 'here' ? td('this computer') : p.name))
  return more.length > 0
    ? `Works while ${[first, ...more.slice(0, -1)].join(', ')} or ${more.at(-1)} is on`
    : `Works while ${first} is on`
}

/** The accounts of one kind, with the button to add one. */
export function AccountKind({
  title,
  kind,
  where,
  add,
  children,
}: {
  title: string
  kind: FlowKind
  where: Where
  add?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="acct-kind" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {add}
      </header>
      {children}
      {where.notices(kind).map((n) => (
        <NoticeLine key={n.key} notice={n} />
      ))}
    </section>
  )
}

export function NoticeLine({ notice: { place, why, act } }: { notice: Notice }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await act?.run()
    } catch (e) {
      setError(syncError(e))
    }
    setBusy(false)
  }
  return (
    <div className="acct-notice">
      <p>
        <b>
          <bdi>{place}</bdi>:
        </b>{' '}
        {why}
      </p>
      {act && (
        <button className="btn" type="button" disabled={busy} onClick={() => void run()}>
          {act.label}
        </button>
      )}
      {error && <Problem text={error} />}
    </div>
  )
}

/** What there is to know about an account, with what you can do with it at the end of the line. */
export function AccountDetails({
  status,
  level = 'ok',
  facts = [],
  note,
  children,
}: {
  /** Leave it out when the line already says what is wrong. */
  status?: string | false
  /** The colour of the dot before the status. */
  level?: 'ok' | 'syncing' | 'warn'
  facts?: (string | false | null | undefined)[]
  note?: ReactNode
  children?: ReactNode
}) {
  const known = [status, ...facts].filter(Boolean).join(' · ')
  return (
    <div className="acct-details">
      <div className="acct-facts">
        {known && (
          <p>
            {status && <span className={`status-dot ${level}`} />} {known}
          </p>
        )}
        {note && <p>{note}</p>}
      </div>
      {children}
    </div>
  )
}

/** One account: when it works, a switch for every screen, and the rest after a click. */
export function AccountLine({
  mark,
  title,
  about,
  row,
  where,
  problem,
  children,
}: {
  mark: ReactNode
  title: string
  /** Under the title, before when it works. */
  about?: ReactNode
  row?: ListRow
  where: Where
  /** What is wrong and the button that solves it. It always shows. */
  problem?: ReactNode
  /** What you can do with it. */
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = (toggle: Toggle, on: boolean): void => {
    const run = (): Promise<void> => {
      setError(null)
      return toggle.set(on).catch((e: unknown) => setError(syncError(e)))
    }
    if (on && toggle.brings)
      useStore.getState().openDialog({
        type: 'confirm',
        title: `Show everything of ${toggle.brings}?`,
        text: 'Atrium does not know everything that is there yet. It all shows first, and after that you turn off what you do not want to see.',
        action: 'Show it',
        run,
      })
    else void run()
  }
  const item = row?.item
  const always = row?.places.some((p) => p.cloud)
  return (
    <div className={`acct${open ? ' open' : ''}`} role="group" aria-label={title}>
      <div className="acct-row">
        <button
          type="button"
          className="acct-main"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {mark}
          <span className="acct-text">
            <b className="truncate">
              <bdi>{title}</bdi>
            </b>
            <span className="acct-about">
              {about}
              {about && row ? ' · ' : ''}
              {row && worksWhen(row.places)}
            </span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {where.screens.map((screen, i) => {
          const toggle = row?.toggles[i]
          if (!toggle) return <span key={screen} className="acct-on" />
          return (
            <label
              key={screen}
              className="toggle acct-on"
              title={
                toggle.fixed ? (toggle.why ?? 'This cannot be changed from here now.') : undefined
              }
            >
              <input
                type="checkbox"
                role="switch"
                aria-label={[title, screen].join(', ')}
                checked={toggle.on}
                disabled={toggle.fixed}
                onChange={(e) => change(toggle, e.target.checked)}
              />
            </label>
          )
        })}
      </div>
      {problem && <div className="acct-problem">{problem}</div>}
      {error && <Problem text={error} />}
      {open && (
        <div className="acct-more">
          {item?.move && !always ? (
            <div className="acct-cloud">
              <p>Move it to the Cloud and it also works while your computers are off.</p>
              <button type="button" className="btn primary" onClick={item.move}>
                <CloudUpload size={15} aria-hidden="true" /> Always keep it working…
              </button>
            </div>
          ) : item?.stays && !always ? (
            <p className="fine">{item.stays}</p>
          ) : (
            row &&
            !always &&
            where.offersCloud && (
              <div className="acct-cloud">
                <p>With the Cloud your accounts also work while your computers are off.</p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => useStore.getState().openSettings('devices', 'cloud')}
                >
                  Look at the Cloud
                </button>
              </div>
            )
          )}
          {children ?? (
            <p className="fine">Turn it on here first, to see more of it and to change it.</p>
          )}
        </div>
      )}
    </div>
  )
}
