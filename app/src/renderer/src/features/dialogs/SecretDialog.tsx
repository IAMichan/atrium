import { ShieldCheck, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ApiError } from '@/api/client'
import { getClient } from '@/api/session'
import type { ChatSecrets, Outgoing, SecretPerson } from '@/api/types'
import { Avatar } from '@/components/Avatar'
import { useNetwork } from '@/components/NetworkBadge'
import { displayName } from '@/lib/files'
import { isComposing } from '@/lib/keys'
import { useStore } from '@/store'
import { secretProblem } from '../secrets'
import { Buttons, closeDialog, Empty, Loading, Modal, useAction } from './kit'

interface Props {
  chatId: string
  out?: Partial<Outgoing>
  text?: string
  onSent?: () => void
}

/** Writes a message that only the Atrium of the people you choose can read. */
export function SecretDialog({ chatId, out, text: start = '', onSent }: Props) {
  const chat = useStore((s) => s.chats[chatId])
  const network = useNetwork(chat?.network ?? '')
  const [text, setText] = useState(start)
  const [state, setState] = useState<ChatSecrets | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  /** The rest of a group was asked from this window. */
  const [askedNow, setAskedNow] = useState(false)
  const { busy, error, run } = useAction()
  /** Changes when somebody sends their key while this is open. */
  const news = useStore(
    (s) => s.messages[chatId]?.findLast((m) => m.secret?.kind !== 'secret' && !!m.secret)?.id,
  )
  const asked = useStore(
    (s) =>
      !!s.messages[chatId]?.some(
        (m) => m.sender.is_me && m.secret?.kind === 'ask' && m.status !== 'failed',
      ),
  )

  const load = useCallback(async (): Promise<void> => {
    try {
      setState(await getClient().chatSecrets(chatId))
      setFailed(null)
    } catch (e) {
      setFailed(secretProblem(e))
    }
  }, [chatId])
  useEffect(() => {
    void load()
  }, [load, news])

  const people = state?.people ?? []
  const group = chat?.kind !== 'dm'
  const ready = people.filter((p) => p.state === 'ready')
  const changed = people.filter((p) => p.state === 'changed')
  const none = people.filter((p) => p.state === 'none')
  const to = group ? ready.filter((p) => picked.includes(p.id)) : ready
  const over = state ? new TextEncoder().encode(text).length - state.room : 0
  const who = group ? '' : displayName(people[0]?.name ?? chat?.title ?? '')
  /** Nobody can get a secret yet, so all there is to do is ask. */
  const asking = !!state && ready.length + changed.length === 0
  /** The secret can be written already, and goes when they allow it. */
  const waits = asking && !group && !!state?.can_wait && people.length > 0
  const writing = ready.length > 0 || waits

  const send = (): void => {
    if (!text.trim() || (to.length === 0 && !waits) || over > 0) return
    void run(async () => {
      try {
        if (waits) await useStore.getState().waitSecret(chatId, text, !asked, out)
        else {
          const keys = to.map((p) => ({ id: p.id, key: p.key ?? '' }))
          await useStore.getState().sendSecret(chatId, text, keys, out)
        }
      } catch (e) {
        if (e instanceof ApiError && e.code === 'key_changed') void load()
        throw e
      }
      onSent?.()
      closeDialog()
    }, 'The secret was not sent. Try again.')
  }
  const ask = (): void =>
    void run(async () => {
      await useStore.getState().sendSecretKey(chatId, true)
      setAskedNow(true)
    }, 'The question was not sent. Try again.')
  const trust = (p: SecretPerson, verified: boolean): void =>
    void run(async () => {
      setState(await getClient().trustSecretKey(chatId, p.id, p.key ?? '', verified))
    })

  return (
    <Modal
      label="Send a secret"
      title="Send a secret"
      sub={`Only Atrium can read it. ${network.name} gets a code.`}
      width={480}
      onClose={closeDialog}
      onSubmit={asking && !waits ? ask : send}
      busy={busy}
      error={
        error ??
        (over > 0 ? `This is ${over} characters too long for one message on this network.` : null)
      }
      foot={
        failed || !state || (asking && !waits && (asked || people.length === 0)) ? (
          <button type="button" className="btn" onClick={closeDialog}>
            Close
          </button>
        ) : asking && !waits ? (
          <Buttons
            onClose={closeDialog}
            label={group ? 'Ask this chat' : `Ask ${who}`}
            busyLabel="Asking…"
            busy={busy}
          />
        ) : (
          <Buttons
            onClose={closeDialog}
            label="Send"
            busyLabel="Sending…"
            busy={busy}
            disabled={!text.trim() || (to.length === 0 && !waits) || over > 0}
            extra={
              waits &&
              !asked && (
                <button type="button" className="link-btn" disabled={busy} onClick={ask}>
                  Only ask
                </button>
              )
            }
          />
        )
      }
    >
      {failed ? (
        <Empty>{failed}</Empty>
      ) : !state ? (
        <Loading />
      ) : asking && !waits ? (
        <p className="dlg-note">
          {people.length === 0
            ? 'There is nobody else in this chat who can get a secret.'
            : asked
              ? 'You asked for it. As soon as it is allowed in Atrium, you can write your secret here.'
              : group
                ? 'Nobody here can get secrets yet. Ask once: everybody with Atrium can allow it with one click.'
                : `${who} has to allow this once, with one click in Atrium. After that you can send secrets here.`}
        </p>
      ) : (
        <>
          {writing && (
            <textarea
              className="input dlg-textarea secret-input"
              data-autofocus
              rows={5}
              value={text}
              aria-label="Secret"
              placeholder="Type or paste a password, key or code"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || isComposing(e.nativeEvent))
                  return
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }}
            />
          )}
          {waits && (
            <p className="dlg-note">
              <span>
                {asked
                  ? `You asked ${who} already. Your secret goes by itself as soon as it is allowed in Atrium.`
                  : `${who} has to allow this once, with one click in Atrium. Your secret goes by itself after that.`}
              </span>{' '}
              <span>Until then it stays encrypted in your own Atrium.</span>
            </p>
          )}
          {group && ready.length > 0 && <span className="dlg-label">Who can read it</span>}
          {[...changed, ...ready].map((p) => (
            <Person
              key={p.id}
              person={p}
              busy={busy}
              picked={group && p.state === 'ready' ? picked.includes(p.id) : undefined}
              onPick={(on) =>
                setPicked((list) => (on ? [...list, p.id] : list.filter((id) => id !== p.id)))
              }
              onTrust={(verified) => trust(p, verified)}
            />
          ))}
          {group && none.length > 0 && (
            <div className="dlg-row secret-others">
              <span className="dlg-meta">
                {none.length === 1
                  ? '1 person cannot get secrets yet'
                  : `${none.length} people cannot get secrets yet`}
              </span>
              <button type="button" className="btn" disabled={busy || askedNow} onClick={ask}>
                {askedNow ? 'Asked' : 'Ask them'}
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

function Person(props: {
  person: SecretPerson
  busy: boolean
  /** In a group: whether they may read this one. */
  picked?: boolean
  onPick: (on: boolean) => void
  onTrust: (verified: boolean) => void
}) {
  const { person: p, busy, picked, onPick, onTrust } = props
  const [comparing, setComparing] = useState(false)
  const name = displayName(p.name)
  const face = (
    <>
      <Avatar name={name} seed={p.id} url={p.avatar_url} size={28} />
      <span className="truncate">
        <bdi>{name}</bdi>
      </span>
    </>
  )
  return (
    <div className="secret-person">
      <div className="dlg-row">
        {picked === undefined ? (
          <span className="secret-who">{face}</span>
        ) : (
          <label className="dlg-check secret-who">
            <input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} />
            {face}
          </label>
        )}
        {p.verified && (
          <span className="secret-verified">
            <ShieldCheck size={14} aria-hidden="true" /> Checked
          </span>
        )}
        <button
          type="button"
          className="link-btn"
          aria-expanded={comparing}
          onClick={() => setComparing(!comparing)}
        >
          {comparing ? 'Hide the code' : 'Check the code'}
        </button>
      </div>
      {p.state === 'changed' && (
        <div className="secret-note warn">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>
            {name} has a new key. That is normal with a new Atrium, but it can also be somebody else
            in their account. Call them when you are not sure.
          </span>
          <button type="button" className="btn" disabled={busy} onClick={() => onTrust(false)}>
            Use the new key
          </button>
        </div>
      )}
      {comparing && p.code && (
        <div className="secret-compare">
          <p className="dlg-meta">
            {name} sees the same numbers in this window. Compare them on the phone or next to each
            other, not in this chat.
          </p>
          <div className="secret-code" aria-label="The code">
            {p.code.match(/\d{5}/g)?.map((part, i) => (
              <span key={i}>{part}</span>
            ))}
          </div>
          <label className="dlg-check">
            <input
              type="checkbox"
              checked={p.verified}
              disabled={busy}
              onChange={(e) => onTrust(e.target.checked)}
            />
            The numbers are the same
          </label>
        </div>
      )}
    </div>
  )
}
