import { Problem } from '@/components/Problem'
import { useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Account, PrivacySettings, SeenBy } from '@/api/types'
import { viaName } from '@/lib/accounts'
import { displayName } from '@/lib/files'
import { joinNames, networkInfo } from '@/lib/networks'
import { useStore } from '@/store'
import { errorMessage } from '../dialogs/kit'
import { Group, Row, Switch } from './kit'

const NAMES: Record<SeenBy, string> = {
  all: 'Everyone',
  contacts: 'My contacts',
  contacts_except: 'Some contacts',
  nobody: 'Nobody',
  last_seen: 'Same as last seen',
}
const WHO: SeenBy[] = ['all', 'contacts', 'nobody']

type SeenField =
  'last_seen' | 'online' | 'photo' | 'about' | 'phone' | 'forwards' | 'groups' | 'calls'

interface Field {
  field: SeenField
  title: string
  choices: SeenBy[]
  hint?: string
}

const LAST_SEEN: Field = {
  field: 'last_seen',
  title: 'Who sees when you were last seen',
  choices: WHO,
  hint: 'If you hide it, you do not see it of others.',
}
const PHOTO: Field = { field: 'photo', title: 'Who sees your profile photo', choices: WHO }

const DAY = 86_400

interface Keeper {
  name: string
  /** For the ids of the rows, which the search opens. */
  prefix: string
  hint: string
  fields: Field[]
  /** How long messages can stay in new chats, in days; 0 is forever. */
  timers: number[]
}

/** The networks whose own privacy settings Atrium can change. The core has the same choices. */
const KEEPERS: Record<string, Keeper> = {
  whatsapp: {
    name: 'WhatsApp',
    prefix: 'wa',
    hint: 'These are the settings of WhatsApp itself, so they also change on your phone.',
    fields: [
      LAST_SEEN,
      { field: 'online', title: 'Who sees that you are online', choices: ['all', 'last_seen'] },
      PHOTO,
      { field: 'about', title: 'Who sees your about text', choices: WHO },
      {
        field: 'groups',
        title: 'Who can add you to groups',
        choices: ['all', 'contacts'],
        hint: 'Others have to send you an invitation first.',
      },
      {
        field: 'calls',
        title: 'Who can call you',
        choices: ['all', 'contacts'],
        hint: 'Calls from others are silent. You still see them in your list of calls.',
      },
    ],
    timers: [0, 1, 7, 90],
  },
  telegram: {
    name: 'Telegram',
    prefix: 'tg',
    hint: 'These are the settings of Telegram itself, so they also change on your phone. Exceptions that you made there stay, as long as they still make a difference.',
    fields: [
      LAST_SEEN,
      PHOTO,
      { field: 'about', title: 'Who sees your bio', choices: WHO },
      {
        field: 'phone',
        title: 'Who sees your phone number',
        choices: WHO,
        hint: 'People who have your number in their contacts always see it.',
      },
      {
        field: 'forwards',
        title: 'Who can link a forwarded message to you',
        choices: WHO,
        hint: 'For others, a forwarded message of yours only shows your name, without a link to your account.',
      },
      { field: 'groups', title: 'Who can add you to groups', choices: WHO },
      { field: 'calls', title: 'Who can call you', choices: WHO },
    ],
    timers: [0, 1, 7, 31],
  },
}

/** Networks that have no such settings, so there is nothing to miss. */
const WITHOUT = ['t3code', 'gmessages']

const timerName = (days: number): string =>
  days === 0 ? 'Off' : days === 1 ? '24 hours' : `${days} days`

/** What the networks themselves keep about who sees what, for each account. */
export function NetworkPrivacy() {
  const accounts = useStore((s) => s.accounts)
  const networks = useStore((s) => s.networks)
  const connected = Object.values(accounts).filter((a) => a.state === 'connected')
  const lists = Object.entries(KEEPERS).map(([network, keeper]) => ({
    keeper,
    list: connected.filter((a) => a.network === network),
  }))
  const others = [...new Set(connected.map((a) => a.network))]
    .filter((id) => !(id in KEEPERS) && !WITHOUT.includes(id))
    .map((id) => networkInfo(networks, id).name)
  if (lists.every(({ list }) => list.length === 0)) return null
  return (
    <>
      {lists.flatMap(({ keeper, list }) =>
        list.map((a, i) => (
          <AccountPrivacy
            key={a.id}
            account={a}
            keeper={keeper}
            first={i === 0}
            many={list.length > 1}
          />
        )),
      )}
      {others.length > 0 && (
        <p className="fine sgroup-note">
          Atrium cannot change settings like these on {joinNames(others)}. Look for them in the app
          of the network.
        </p>
      )}
    </>
  )
}

function AccountPrivacy({
  account,
  keeper,
  first,
  many,
}: {
  account: Account
  keeper: Keeper
  first: boolean
  many: boolean
}) {
  const { name, prefix } = keeper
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
      setError(errorMessage(e, `Could not change this on ${name}. Try again.`))
    } finally {
      setBusy(false)
    }
  }

  const accounts = useStore((s) => s.accounts)
  const title = many ? displayName(viaName(accounts, account.id, name)) : name
  const summary = 'Last seen, profile photo, groups and calls'
  return (
    <Group
      id={first ? `${prefix}-privacy` : undefined}
      title={title}
      summary={summary}
      hint={keeper.hint}
      fold
    >
      {!value && (
        <div className="srow">
          <span className="fine">
            {missing
              ? `Atrium cannot read these settings now. You find them in ${name} on your phone.`
              : 'Loading…'}
          </span>
        </div>
      )}
      {value && (
        <>
          {keeper.fields.map(({ field, title, choices, hint }) => {
            const now = value[field]
            if (!now) return null
            return (
              <Row key={field} id={`${prefix}-${field}`} title={title} hint={hint}>
                <select
                  className="input select"
                  aria-label={title}
                  value={now}
                  disabled={busy}
                  onChange={(e) => void change({ [field]: e.target.value as SeenBy })}
                >
                  {choices.map((c) => (
                    <option key={c} value={c}>
                      {NAMES[c]}
                    </option>
                  ))}
                  {/* Chosen on the phone, such as whom to leave out, so here it only shows. */}
                  {!choices.includes(now) && (
                    <option value={now} disabled>
                      {NAMES[now]}
                    </option>
                  )}
                </select>
              </Row>
            )
          })}
          {value.read_receipts !== undefined && (
            <Switch
              id={`${prefix}-receipts`}
              title="Read receipts on WhatsApp"
              hint="Turned off, you do not see it of others either. Groups always show who read a message."
              checked={value.read_receipts}
              disabled={busy}
              onChange={(read_receipts) => void change({ read_receipts })}
            />
          )}
          <Row
            id={`${prefix}-timer`}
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
              {keeper.timers.map((days) => (
                <option key={days} value={days * DAY}>
                  {timerName(days)}
                </option>
              ))}
              {value.timer !== undefined && !keeper.timers.includes(value.timer / DAY) && (
                <option value={value.timer} disabled>
                  {timerName(Math.round(value.timer / DAY))}
                </option>
              )}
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
