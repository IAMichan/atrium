import { Copy, Eye, EyeOff, KeyRound, LockKeyhole, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ApiError } from '@/api/client'
import { getClient } from '@/api/session'
import type { Message, OpenedSecret } from '@/api/types'
import { displayName } from '@/lib/files'
import { td } from '@/lib/i18n'
import { useStore } from '@/store'
import { copySecret, copySecretOf, isSecret, secretProblem } from '../secrets'

/** So long a secret stays on the screen after Show. */
const SHOWN_MS = 60_000

/** A message that only Atrium can read, or somebody who gives or asks for the key for that. */
export function SecretCard({ message }: { message: Message }) {
  if (!isSecret(message) || message.deleted) return null
  const kind = message.secret?.kind ?? 'secret'
  return kind === 'secret' ? (
    <Sealed message={message} />
  ) : (
    <KeyCard message={message} ask={kind === 'ask'} />
  )
}

function Sealed({ message }: { message: Message }) {
  const [opened, setOpened] = useState<OpenedSecret | null>(null)
  const [problem, setProblem] = useState<{ text: string; mine: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const me = message.sender.is_me

  useEffect(() => {
    if (!opened) return
    const hide = (): void => setOpened(null)
    const away = (): void => {
      if (document.hidden) hide()
    }
    const timer = setTimeout(hide, SHOWN_MS)
    document.addEventListener('visibilitychange', away)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', away)
    }
  }, [opened])

  const show = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      setOpened(await getClient().openSecret(message.id))
    } catch (error) {
      const other = error instanceof ApiError && error.code === 'not_for_you'
      setProblem({ text: secretProblem(error), mine: other && !me })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="contact-card secret-card">
      <div className="contact-head">
        <span className="contact-icon" aria-hidden="true">
          <LockKeyhole size={18} />
        </span>
        <span className="contact-name">
          <b>Secret message</b>
          <span>Only Atrium can read it</span>
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label={opened ? 'Hide the secret' : 'Show the secret'}
          title={opened ? 'Hide' : 'Show'}
          aria-expanded={!!opened}
          disabled={busy}
          onClick={() => (opened ? setOpened(null) : void show())}
        >
          {opened ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Copy the secret"
          title="Copy without showing it"
          onClick={() =>
            opened ? void copySecret(Promise.resolve(opened.text)) : copySecretOf(message)
          }
        >
          <Copy size={16} />
        </button>
      </div>
      {opened && (
        <pre className="secret-text scroll" tabIndex={0} aria-label="The secret">
          {opened.text}
        </pre>
      )}
      {opened && <Maker from={opened.from} message={message} />}
      {problem && (
        <p className="secret-note warn" role="alert">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>{problem.text}</span>
        </p>
      )}
      {problem?.mine && (
        <GiveKey chatId={message.chat_id} label="Send my key, so they can send it again" />
      )}
    </div>
  )
}

/** Says so when it is not sure that the sender made the secret. */
function Maker({ from, message }: { from: OpenedSecret['from']; message: Message }) {
  const name = displayName(message.sender.name)
  if (from === 'new')
    return <p className="secret-note">This is the first time that Atrium sees the key of {name}.</p>
  if (from !== 'other') return null
  return (
    <p className="secret-note warn">
      <TriangleAlert size={14} aria-hidden="true" />
      <span>
        This was made with another key than the one you have of {name}. Ask them whether it is
        really from them.
      </span>
    </p>
  )
}

function GiveKey({ chatId, label }: { chatId: string; label: string }) {
  const [busy, setBusy] = useState(false)
  const give = (): void => {
    setBusy(true)
    const { sendSecretKey, showToast } = useStore.getState()
    sendSecretKey(chatId, false)
      .catch((error: unknown) => showToast(secretProblem(error), { tone: 'error' }))
      .finally(() => setBusy(false))
  }
  return (
    <button type="button" className="btn" disabled={busy} onClick={give}>
      {label}
    </button>
  )
}

function KeyCard({ message, ask }: { message: Message; ask: boolean }) {
  const me = message.sender.is_me
  const waiting = (me && ask && message.secret?.waiting) || 0
  const closed = useStore((s) => !!s.chats[message.chat_id]?.read_only)
  /** A key of yours that went after the question is the answer to it. */
  const allowed = useStore(
    (s) =>
      !me &&
      ask &&
      !!s.messages[message.chat_id]?.some(
        (m) =>
          m.sender.is_me &&
          !m.deleted &&
          m.status !== 'failed' &&
          !!m.secret &&
          m.secret.kind !== 'secret' &&
          m.timestamp >= message.timestamp,
      ),
  )
  const name = displayName(message.sender.name)
  if (waiting > 0) return <Waiting message={message} count={waiting} />
  return (
    <div className="contact-card secret-card">
      <div className="contact-head">
        <span className="contact-icon" aria-hidden="true">
          <KeyRound size={18} />
        </span>
        <span className="contact-name">
          {me ? (
            <>
              <b>{ask ? 'You asked to share secrets' : 'You can get secrets here'}</b>
              <span>
                {ask ? 'They can allow it in Atrium' : 'The others in this chat have your key'}
              </span>
            </>
          ) : (
            <>
              <b>{ask ? `${name} wants to share secrets` : `${name} can get secrets now`}</b>
              <span>
                {ask
                  ? 'Allow it, and only your Atrium can read what they send'
                  : 'Only their Atrium can read what you send'}
              </span>
            </>
          )}
        </span>
      </div>
      {!me && !closed && ask && !allowed && <GiveKey chatId={message.chat_id} label="Allow" />}
      {!me && !closed && (!ask || allowed) && (
        <button
          type="button"
          className="btn"
          onClick={() =>
            useStore.getState().openDialog({ type: 'secret', chatId: message.chat_id })
          }
        >
          Write a secret
        </button>
      )}
    </div>
  )
}

/** Your question for a key, with what goes when it is answered. */
function Waiting({ message, count }: { message: Message; count: number }) {
  const [busy, setBusy] = useState(false)
  const title = useStore((s) => s.chats[message.chat_id]?.title)
  const name = displayName(title ?? '')
  const problem = message.secret?.problem
  const act = (action: () => Promise<Message>, done?: string): void => {
    setBusy(true)
    const { showToast } = useStore.getState()
    action()
      .then(() => done && showToast(done, { tone: 'done' }))
      .catch((error: unknown) => showToast(secretProblem(error), { tone: 'error' }))
      .finally(() => setBusy(false))
  }
  return (
    <div className="contact-card secret-card">
      <div className="contact-head">
        <span className="contact-icon" aria-hidden="true">
          <LockKeyhole size={18} />
        </span>
        <span className="contact-name">
          <b>{problem ? 'Your secret was not sent' : `Waiting for ${name}`}</b>
          {!problem && (
            <span>
              {count === 1
                ? 'Your secret goes as soon as it is allowed in Atrium'
                : `${count} secrets go as soon as it is allowed in Atrium`}
            </span>
          )}
        </span>
      </div>
      {problem && (
        <p className="secret-note warn" role="alert">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>{td(problem)}</span>
        </p>
      )}
      <div className="secret-buttons">
        {problem && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => act(() => getClient().retryWaitingSecrets(message.id))}
          >
            Try again
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            act(
              () => getClient().cancelWaitingSecrets(message.id),
              count === 1 ? 'The secret will not be sent' : 'The secrets will not be sent',
            )
          }
        >
          {count === 1 ? 'Cancel the secret' : 'Cancel the secrets'}
        </button>
      </div>
    </div>
  )
}
