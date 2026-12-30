import { useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Account, PrivacySettings, SeenBy } from '@/api/types'
import { viaName } from '@/lib/accounts'
import { displayName } from '@/lib/files'
import { useStore } from '@/store'
import { errorMessage } from '../dialogs/kit'
import { Group, Problem, Row, Switch } from './kit'

const NAMES: Record<SeenBy, string> = {
  all: 'Everyone',
  contacts: 'My contacts',
  contacts_except: 'Some contacts',
  nobody: 'Nobody',
  last_seen: 'Same as last seen',
}
const WHO: SeenBy[] = ['all', 'contacts', 'contacts_except', 'nobody']

type SeenField = 'last_seen' | 'online' | 'photo' | 'about' | 'groups' | 'calls'

const FIELDS: { field: SeenField; title: string; choices: SeenBy[]; hint?: string }[] = [
  {
    field: 'last_seen',
    title: 'Who sees when you were last seen',
    choices: WHO,
    hint: 'If you hide it, you do not see it of others.',
  },
  { field: 'online', title: 'Who sees that you are online', choices: ['all', 'last_seen'] },
  { field: 'photo', title: 'Who sees your profile photo', choices: WHO },
  { field: 'about', title: 'Who sees your about text', choices: WHO },
  {
    field: 'groups',
    title: 'Who can add you to groups',
    choices: ['all', 'contacts', 'contacts_except'],
    hint: 'Others have to send you an invitation first.',
  },
  {
    field: 'calls',
    title: 'Who can call you',
    choices: ['all', 'contacts'],
    hint: 'Calls from others are silent. You still see them in your list of calls.',
  },
]

const DAY = 86_400
const TIMERS: { seconds: number; label: string }[] = [
  { seconds: 0, label: 'Off' },
  { seconds: DAY, label: '24 hours' },
  { seconds: 7 * DAY, label: '7 days' },
  { seconds: 90 * DAY, label: '90 days' },
]

/** What WhatsApp itself keeps about who sees what, for each account. */
export function NetworkPrivacy() {
  const accounts = useStore((s) => s.accounts)
  const list = Object.values(accounts).filter(
    (a) => a.network === 'whatsapp' && a.state === 'connected',
  )
  return list.map((a, i) => (
    <AccountPrivacy key={a.id} account={a} first={i === 0} many={list.length > 1} />
  ))
}

function AccountPrivacy({
  account,
  first,
  many,
}: {
  account: Account
  first: boolean
  many: boolean
}) {
  const [value, setValue] = useState<PrivacySettings | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    getClient()
      .privacy(account.id)
      .then(
        (v) => live && setValue(v),
        () => live && setMissing(true),
      )
    return () => {
      live = false
    }
  }, [account.id])

  const change = async (part: Partial<PrivacySettings>): Promise<void> => {
    const before = value
    setValue((v) => v && { ...v, ...part })
    setBusy(true)
    setError(null)
    try {
      setValue(await getClient().setPrivacy(account.id, part))
    } catch (e) {
      setValue(before)
      setError(errorMessage(e, 'Could not change this on WhatsApp. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  const accounts = useStore((s) => s.accounts)
  const title = many ? displayName(viaName(accounts, account.id, 'WhatsApp')) : 'WhatsApp'
  const summary = 'Last seen, profile photo, groups and calls'
  return (
    <Group
      id={first ? 'wa-privacy' : undefined}
      title={title}
      summary={summary}
      hint="These are the settings of WhatsApp itself, so they also change on your phone."
      fold
    >
      {!value && (
        <div className="srow">
          <span className="fine">
            {missing
              ? 'Atrium cannot read these settings now. You find them in WhatsApp on your phone.'
              : 'Loading…'}
          </span>
        </div>
      )}
      {value && (
        <>
          {FIELDS.map(({ field, title, choices, hint }) => (
            <Row key={field} id={`wa-${field}`} title={title} hint={hint}>
              <select
                className="input select"
                aria-label={title}
                value={value[field]}
                disabled={busy}
                onChange={(e) => void change({ [field]: e.target.value as SeenBy })}
              >
                {choices
                  // Whom to leave out is chosen on the phone, so here it only shows.
                  .filter((c) => c !== 'contacts_except' || value[field] === c)
                  .map((c) => (
                    <option key={c} value={c} disabled={c === 'contacts_except'}>
                      {NAMES[c]}
                    </option>
                  ))}
              </select>
            </Row>
          ))}
          <Switch
            id="wa-receipts"
            title="Read receipts on WhatsApp"
            hint="Turned off, you do not see it of others either. Groups always show who read a message."
            checked={value.read_receipts}
            disabled={busy}
            onChange={(read_receipts) => void change({ read_receipts })}
          />
          <Row
            id="wa-timer"
            title="Disappearing messages in new chats"
            hint="Chats you already have stay as they are."
          >
            <select
              className="input select"
              aria-label="Disappearing messages in new chats"
              value={value.timer ?? ''}
              disabled={busy}
              onChange={(e) => void change({ timer: Number(e.target.value) })}
            >
              {value.timer === undefined && (
                <option value="" disabled>
                  Not known
                </option>
              )}
              {TIMERS.map((t) => (
                <option key={t.seconds} value={t.seconds}>
                  {t.label}
                </option>
              ))}
            </select>
          </Row>
        </>
      )}
      {error && (
        <div className="srow">
          <Problem text={error} />
        </div>
      )}
    </Group>
  )
}
