import { Problem } from '@/components/Problem'
import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Mailbox, MailIndex } from '@/api/mail'
import { getClient } from '@/api/session'
import { td } from '@/lib/i18n'
import { waitsFor } from '@/lib/mail'
import { CHECK_MINUTES } from '@/lib/mailPrefs'
import { useCanAddMailbox, useHome } from '@/lib/home'
import { askForMailLinks, canTakeMailLinks } from '@/lib/mailLinks'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { errorMessage } from '../dialogs/kit'
import { AccountDetails, AccountKind, AccountLine, type Where } from '../settings-parts/AccountLine'
import { Group, Row, Segmented, Switch } from '../settings-parts/kit'
import { joinRows, type ListRow } from '../sync/accountList'
import { AskForMail } from './AskForMail'
import { BoxMark, boxProblem, boxStatus } from './BoxMark'
import { confirmRemoveMailbox } from './EditMailbox'
import { canGoToCloud, useFollows } from './toCloud'
import { signInAtBox } from './signIn'

const AWAKE = [0, 1, 2, 3, 5, 10].map((v) => ({
  value: v,
  label: v === 0 ? 'Automatic' : String(v),
}))
const CHECK = CHECK_MINUTES.map((v) => ({ value: v, label: v === 0 ? 'Never' : `${v} min` }))

const boxItem = (b: Mailbox) => ({ id: b.id, name: b.name, box: b })

/** The mailboxes in the list of accounts. */
export function MailLines({ where }: { where: Where }) {
  const boxes = useStore((s) => s.mail.boxes)
  const { openDialog } = useStore.getState()
  const at = useHome((s) => s.mail)
  const ask = useHome((s) => s.ask)
  const canAdd = useCanAddMailbox()
  const list = joinRows(where.rows, 'mail', at === 'here' ? boxes : [], boxItem)
  return (
    <AccountKind
      title="Mail"
      kind="mail"
      where={where}
      add={
        canAdd && (
          <button
            className="btn"
            type="button"
            id="s-add-mailbox"
            onClick={() => openDialog({ type: 'mail-add' })}
          >
            <Plus size={15} aria-hidden="true" /> Add mailbox
          </button>
        )
      }
    >
      {list.length === 0 && canAdd && at === 'here' && (
        <p className="acct-none">
          Read and write your mail next to your chats: Outlook, Gmail or any other.
        </p>
      )}
      {list.map(({ key, row, own }) => (
        <MailLine key={key} row={row} own={own} where={where} />
      ))}
      {/* A browser adds and removes them in the Cloud; the rest belongs to the computer. */}
      {isWebVersion && (!canAdd || at === 'off') && (
        <Row
          id={canAdd ? 'mail-off' : 'add-mailbox'}
          title={at === 'off' ? 'Mail in the browser is off' : 'Mailboxes are on your computer'}
          hint={
            at === 'off'
              ? ask === 'waiting'
                ? 'Atrium on your computer now asks whether mail may be in the browser.'
                : 'Turn it on in Atrium on your computer: Settings, Devices and Cloud.'
              : 'You add and remove them in Atrium on your computer.'
          }
        >
          {at === 'off' && ask === 'none' && <AskForMail />}
        </Row>
      )}
    </AccountKind>
  )
}

/** Gives every mailbox that can to the Cloud, while the app shows the chats of there. */
export function MoveMail() {
  const some = useStore((s) => s.mail.boxes.some((b) => canGoToCloud(b)))
  if (!useFollows() || !some) return null
  return (
    <Row
      id="move-mail"
      title="Move your mailboxes to the Cloud"
      hint="They then work on all your computers and in the browser, also when this computer is off."
    >
      <button
        className="btn"
        type="button"
        onClick={() => useStore.getState().openDialog({ type: 'mail-cloud' })}
      >
        Move…
      </button>
    </Row>
  )
}

/** Settings page "Mail": how mail shows and is found, for all mailboxes together. */
export function MailSettings() {
  const boxes = useStore((s) => s.mail.boxes)
  const settings = useStore((s) => s.mail.webSettings)
  const here = useHome((s) => s.mail) === 'here' || !isWebVersion
  const web = !isWebVersion && boxes.some((b) => b.kind === 'web')
  const imap = boxes.some((b) => b.kind === 'imap')
  const { setMailWeb, openMailPage, openSettings } = useStore.getState()
  if (!here || boxes.length === 0)
    return (
      <Group>
        <Row
          title="No mail here yet"
          hint="These settings show once there is a mailbox. Under Accounts you add one, or see where your mail is."
        >
          <button
            type="button"
            className="btn"
            onClick={() => openSettings('accounts', 'add-mailbox')}
          >
            Open Accounts
          </button>
        </Row>
      </Group>
    )
  return (
    <>
      <Group title="Reading">
        <AmongChats />
        <Pictures />
        <Logos />
      </Group>
      {imap && !isWebVersion && (
        <Group title="Search and links">
          <SearchAll />
          <MailLinks />
        </Group>
      )}
      {imap && isWebVersion && canTakeMailLinks() && (
        <Group title="Links">
          <WebMailLinks />
        </Group>
      )}
      {web && (
        <Group title="Web mailboxes">
          <Row
            id="mail-awake"
            title="Web mailboxes that stay awake"
            brief
            hint="These open at once. Every page takes a few hundred MB of memory; the others load again when you open them. Automatic looks at how much memory this computer has, and how much of it is free."
          >
            <Segmented
              label="Web mailboxes that stay awake"
              value={settings.awake}
              options={
                AWAKE.some((o) => o.value === settings.awake)
                  ? AWAKE
                  : [...AWAKE, { value: settings.awake, label: String(settings.awake) }]
              }
              onChange={(awake) => setMailWeb({ awake })}
            />
          </Row>
          <Row
            id="mail-check"
            title="Look for new mail in the others"
            hint="Atrium opens a sleeping page for a moment to see how much is unread."
          >
            <Segmented
              label="Look for new mail in the others"
              value={settings.checkMinutes}
              options={CHECK}
              onChange={(checkMinutes) => setMailWeb({ checkMinutes })}
            />
          </Row>
        </Group>
      )}
      <Group title="In Mail itself">
        <Row
          id="mail-rules"
          title="Rules for mail"
          hint="Sort new mail by itself. The rules for chats are under Labels and rules."
        >
          <button type="button" className="btn" onClick={() => openMailPage('rules')}>
            Open
          </button>
        </Row>
        <Row
          id="mail-texts"
          title="Signatures and templates"
          hint="What stands below your mail, and text you use often."
        >
          <button type="button" className="btn" onClick={() => openMailPage('texts')}>
            Open
          </button>
        </Row>
      </Group>
    </>
  )
}

function AmongChats() {
  const on = useStore((s) => s.prefs.mailInInbox)
  return (
    <Switch
      id="mail-in-inbox"
      title="Mail among your chats"
      brief
      hint="Shows the mail of all inboxes in All chats and Unread, in one list by date. The mail screen stays as it is."
      checked={on}
      onChange={(v) => useStore.getState().setPref('mailInInbox', v)}
    />
  )
}

function Pictures() {
  const on = useStore((s) => s.prefs.mailImages)
  return (
    <Switch
      id="mail-images"
      title="Load pictures in mail"
      hint="Pictures from the internet show when you open a mail. They tell the sender that you opened it. In junk they always wait for a click."
      checked={on}
      onChange={(v) => useStore.getState().setPref('mailImages', v)}
    />
  )
}

function Logos() {
  const on = useStore((s) => s.prefs.mailLogos)
  return (
    <Switch
      id="mail-logos"
      title="Logos of senders"
      hint="Atrium gets the icon of an organisation from its own website and keeps it here. That site sees your IP address, but not your address or that you got mail. Not for junk."
      checked={on}
      onChange={(v) => useStore.getState().setPref('mailLogos', v)}
    />
  )
}

const INDEX_LOOK_MS = 3000

/** Whether the text of all mail comes to this computer, and how far that is. */
function SearchAll() {
  const [index, setIndex] = useState<MailIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    const look = (): void => {
      getClient()
        .mail.index()
        .then((now) => {
          if (!gone) setIndex(now)
        })
        .catch(() => undefined)
    }
    look()
    const timer = setInterval(look, INDEX_LOOK_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [])
  if (!index) return null
  const busy = index.enabled ? index.mailboxes.filter((m) => !m.done) : []
  const ready = busy.reduce((n, m) => n + m.ready, 0)
  const total = busy.reduce((n, m) => n + m.total, 0)
  return (
    <>
      <Switch
        id="mail-index"
        title="Search all mail on this computer"
        brief
        hint="Atrium keeps the text of all your mail here, also of the archive and other folders, so that a search is instant and works offline. Files stay on the server. Of Outlook and Gmail on the web it keeps the sender, subject and first words."
        checked={index.enabled}
        onChange={(enabled) => {
          setError(null)
          getClient()
            .mail.setIndex(enabled)
            .then(setIndex)
            .catch((e: unknown) => setError(errorMessage(e, 'This could not be changed')))
        }}
      />
      {busy.length > 0 && (
        <div className="srow">
          <div className="srow-text">
            <span role="status">
              {ready < total
                ? `Getting your mail ready to search: ${ready} of ${total}`
                : `Getting your mail ready to search: ${ready} so far`}
            </span>
          </div>
        </div>
      )}
      {error && <Problem text={error} />}
    </>
  )
}

/** Whether a click on an address in another program opens a mail here. The system decides. */
function MailLinks() {
  const [on, setOn] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.atrium
      ?.mailtoDefault?.(false)
      .then(setOn)
      .catch(() => undefined)
  }, [])
  if (on === null) return null
  const choose = async (): Promise<void> => {
    const accepted = (await window.atrium?.mailtoDefault?.(true).catch(() => false)) ?? false
    setOn(accepted)
    setError(
      accepted
        ? null
        : 'Your computer did not accept this. Choose Atrium in its settings for default apps.',
    )
  }
  return (
    <Row
      id="mail-links"
      title="Open mail links in Atrium"
      hint="When you click an email address in another program, a new mail opens here."
    >
      {on ? (
        <span className="mail-links-on">Atrium opens them</span>
      ) : (
        <button type="button" className="btn" onClick={() => void choose()}>
          Use Atrium
        </button>
      )}
      {error && <Problem text={error} />}
    </Row>
  )
}

/** The same in a browser, which asks the person itself. */
function WebMailLinks() {
  const [asked, setAsked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = (): void => {
    try {
      askForMailLinks()
      setAsked(true)
      setError(null)
    } catch {
      setError('Your browser did not accept this.')
    }
  }
  return (
    <Row
      id="mail-links"
      title="Open mail links in Atrium"
      hint={
        asked
          ? 'Your browser asks whether Atrium may do this. No question? Then you answered it before: look in the settings of your browser.'
          : 'When you click an email address on a web page, a new mail opens here.'
      }
    >
      <button type="button" className="btn" onClick={ask}>
        Use Atrium
      </button>
      {error && <Problem text={error} />}
    </Row>
  )
}

function MailLine({ row, own, where }: { row?: ListRow; own: Mailbox[]; where: Where }) {
  const box = own[0] ?? row?.item.box
  if (!box) return null
  return (
    <AccountLine
      mark={<BoxMark box={box} size={36} />}
      title={box.name}
      about={box.email !== box.name && box.email}
      row={row}
      where={where}
      problem={own.map((b) => (
        <MailProblem key={b.id} box={b} />
      ))}
    >
      {own.length > 0 ? own.map((b) => <MailActions key={b.id} box={b} />) : undefined}
    </AccountLine>
  )
}

function MailProblem({ box }: { box: Mailbox }) {
  const web = useStore((s) => s.mail.web[box.id])
  const cloudMail = useHome((s) => s.cloudMail)
  const [error, setError] = useState<string | null>(null)
  const first = useStore((s) => waitsFor(box.id, s.mail.boxes))
  const { openMailboxPage } = useStore.getState()
  if (!boxProblem(box, web)) return null
  return (
    <>
      <span>
        <span className="status-dot warn" />{' '}
        {first ? `Opens with the sign-in of ${first.name}` : boxStatus(box, web)}
        {!first && box.error && <>. {td(box.error)}</>}
      </span>
      {box.state === 'needs_password' ? (
        (!isWebVersion || (box.in_cloud && cloudMail && box.provider !== 'microsoft')) &&
        !first && (
          <button type="button" className="btn" onClick={() => signInAtBox(box)}>
            {box.provider === 'microsoft' ? 'Sign in' : 'New password'}
          </button>
        )
      ) : box.state === 'offline' ? (
        <button
          type="button"
          className="btn"
          onClick={() => {
            setError(null)
            getClient()
              .mail.reconnect(box.id)
              .catch((e: unknown) => setError(errorMessage(e)))
          }}
        >
          Reconnect
        </button>
      ) : (
        <button type="button" className="btn" onClick={() => openMailboxPage(box.id)}>
          Open
        </button>
      )}
      {error && <Problem text={error} />}
    </>
  )
}

function MailActions({ box }: { box: Mailbox }) {
  const web = useStore((s) => s.mail.web[box.id])
  const cloudMail = useHome((s) => s.cloudMail)
  return (
    <AccountDetails
      status={!boxProblem(box, web) && boxStatus(box, web)}
      level={box.state === 'connecting' || web?.status === 'loading' ? 'syncing' : 'ok'}
      facts={[box.in_cloud && 'In the Cloud']}
      note={
        box.secret_in === 'file' &&
        !box.in_cloud &&
        'No keychain on this computer: the password is in a file only you can read.'
      }
    >
      <div className="acct-actions">
        <button
          type="button"
          className="btn"
          aria-label={`Edit ${box.name}`}
          onClick={() => useStore.getState().openDialog({ type: 'mail-edit', id: box.id })}
        >
          Name, colour and logo
        </button>
        {(!isWebVersion || (box.in_cloud && cloudMail)) && (
          <button type="button" className="btn quiet" onClick={() => confirmRemoveMailbox(box)}>
            Remove
          </button>
        )}
      </div>
    </AccountDetails>
  )
}
