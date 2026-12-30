import { useEffect, useState } from 'react'
import type { MailMove, MailPlaces } from '@/api/mail'
import { getClient } from '@/api/session'
import { td } from '@/lib/i18n'
import { webMailOf } from '@/lib/mail'
import { useWebDrafts } from '@/lib/webDrafts'
import { useStore } from '@/store'
import { Buttons, closeDialog, errorMessage, Loading, Modal, useAction } from '../dialogs/kit'
import { BoxMark } from './BoxMark'
import { useMicrosoftSignIn } from './microsoft'
import { usePlaces } from './toCloud'

type Here = MailPlaces['here'][number]
type MoveResult = MailMove | { pending: string[] }

const movedText = (count: number): string =>
  count === 1 ? 'The mailbox is in the Cloud now' : 'The mailboxes are in the Cloud now'

/** What a move of this mailbox takes along, or of all of them. */
export function splitMove(here: readonly Here[], id?: string): { go: Here[]; stay: Here[] } {
  const asked = here.find((b) => b.id === id)
  const about = id ? here.filter((b) => b.id === id || asked?.with?.includes(b.id)) : here
  return { go: about.filter((b) => !b.error), stay: about.filter((b) => b.error) }
}

/** Outlook needs fresh consent for exactly one sign-in group. Never include it in a bulk move. */
export function outlookGroup(here: readonly Here[], id?: string): Here[] {
  const owner = here.find((b) => b.id === id)?.outlook
  const first = here.find((b) => b.id === owner)
  if (!first || first.outlook !== first.id) return []
  return [first, ...here.filter((b) => b.outlook === owner && b.id !== owner)]
}

/** Moves one mailbox, or every one that can, to the Atrium in the cloud. */
export function MoveToCloud({ id }: { id?: string }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<MoveResult | null>(null)
  const { busy, error, run } = useAction()
  const { places, sealed } = usePlaces((e) => setProblem(errorMessage(e)))
  const [picked, setPicked] = useState(id)
  const { waiting, signIn, stop } = useMicrosoftSignIn()
  const here = places?.here ?? []
  const outlook = outlookGroup(here, picked)
  // Web conversation ids no longer open after IMAP has read the mailbox again.
  const sendingDraft = useWebDrafts((drafts) =>
    outlook.some((box) =>
      Object.entries(drafts).some(
        ([id, draft]) => draft.state !== 'failed' && webMailOf(id)?.mailbox === box.id,
      ),
    ),
  )
  const unfinishedComposer = useStore(
    (s) =>
      outlook.length > 0 &&
      s.mail.drafts.some(
        (d) =>
          (d.state !== 'writing' && outlook.some((b) => b.id === d.mailboxId)) ||
          [d.replyTo, d.forward, d.replaces].some(
            (ref) => ref && outlook.some((b) => b.id === webMailOf(ref)?.mailbox),
          ),
      ),
  )
  const unfinished = sendingDraft || unfinishedComposer
  useEffect(() => {
    if (unfinished && waiting) stop()
  }, [unfinished, waiting, stop])
  const choices = !picked ? here.filter((b) => b.outlook === b.id) : []
  const { go, stay } = outlook.length
    ? { go: outlook, stay: [] }
    : splitMove(
        here.filter((b) => !b.outlook),
        picked,
      )
  const close = (): void => {
    stop()
    closeDialog()
  }
  const ready =
    !!places?.can && go.length > 0 && !unfinished && (!outlook.length || !!places.destination)
  const together = !!picked && go.length > 1

  const move = (): void =>
    void run(async () => {
      let moved = outlook.length
      if (outlook.length) {
        const box = await signIn({
          outlook: outlook.map((b) => b.id),
          destination: places?.destination,
        })
        if (!box) return
        await useStore.getState().loadMail()
        if (box.move_pending) return setDone({ pending: outlook.map((b) => b.id) })
      } else {
        const now = await getClient().mail.moveToCloud(picked ? [picked] : go.map((b) => b.id))
        await useStore.getState().loadMail()
        if (now.left.length > 0) return setDone(now)
        moved = now.moved
      }
      closeDialog()
      useStore.getState().showToast(movedText(moved), { tone: 'done' })
    })

  if (done) return <MoveOutcome result={done} />
  return (
    <Modal
      label="Move to the Cloud"
      title={
        go.length === 1 && picked
          ? `Move ${go[0]!.name} to the Cloud?`
          : 'Move your mailboxes to the Cloud?'
      }
      onClose={close}
      onSubmit={() => ready && move()}
      busy={busy}
      error={error ?? problem}
      foot={
        choices.length > 0 && !go.length ? (
          <button type="button" className="btn" onClick={close}>
            Close
          </button>
        ) : (
          <Buttons
            onClose={close}
            label={outlook.length ? 'Sign in and move' : 'Move'}
            busyLabel={waiting ? 'Waiting for your browser…' : 'Moving…'}
            busy={busy}
            disabled={!ready}
          />
        )
      }
    >
      {!places && !problem && <Loading />}
      {places && !places.can && (
        <p>
          The Atrium that this app shows cannot have mailboxes right now. It has to be the one in
          the cloud, it has to be on, and it may need an update first.
        </p>
      )}
      {places?.can && !go.length && !choices.length && (
        <p>There is no mailbox here that can move.</p>
      )}
      {places?.can && (
        <>
          {choices.length > 0 && (
            <>
              <b>Move Outlook mailboxes separately</b>
              {choices.map((b) => (
                <button
                  key={b.id}
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() => setPicked(b.id)}
                >{`Move ${b.email}…`}</button>
              ))}
            </>
          )}
          {go.map((b) => (
            <BoxLine key={b.id} box={b} />
          ))}
          {together && (
            <p className="dlg-note">They use the same sign-in, so they move together.</p>
          )}
          {unfinished && (
            <p role="alert">
              Finish replies and forwards in these mailboxes and wait for outgoing mail before
              moving.
            </p>
          )}
          {stay.length > 0 && go.length > 0 && <b>These stay on this computer</b>}
          {stay.map((b) => (
            <BoxLine key={b.id} box={b} why={b.error} />
          ))}
        </>
      )}
      {ready && (
        <ul className="cloud-terms">
          {outlook.length ? (
            <li>
              {waiting
                ? 'Finish signing in on the page in your browser. Atrium goes on by itself.'
                : `Sign in at Microsoft as ${outlook[0]!.email}. The Cloud checks each mailbox before replacing its web page. Your settings and saved signatures go along. You can then use mail with this computer off.`}
            </li>
          ) : (
            <li>
              Your mail then works on all your computers and in the browser, also when this computer
              is off. Planned and snoozed mail, rules and signatures go along.
            </li>
          )}
          <li>
            <b>
              {sealed
                ? 'The password or sign-in goes along and leaves this computer. It is stored encrypted, but the server can read your mail while it runs.'
                : 'The password or sign-in goes along and leaves this computer. On a server of your own it is not encrypted: whoever manages that server can read your mail.'}
            </b>
          </li>
          <li>
            You need the internet and the Cloud to see this mail. A computer that does not show the
            chats of the Cloud no longer has these mailboxes.
          </li>
        </ul>
      )}
    </Modal>
  )
}

/** A lost acknowledgement can be resolved while this dialog is still open. */
export function MoveOutcome({ result }: { result: MoveResult }) {
  const pending = 'pending' in result ? result.pending : null
  const arrived = useStore((s) =>
    pending?.every((id) => s.mail.boxes.some((b) => b.id === id && b.in_cloud)),
  )
  return (
    <Modal
      label="Move to the Cloud"
      title={
        pending
          ? arrived
            ? movedText(pending.length)
            : 'Waiting for the Cloud to confirm'
          : 'Not every mailbox moved'
      }
      sub={
        pending
          ? !arrived &&
            'The Cloud received your mailboxes. Keep Atrium open on this computer until they appear. Atrium will try again automatically.'
          : 'These are still on this computer and work as before.'
      }
      onClose={closeDialog}
      onSubmit={closeDialog}
      foot={
        <button type="submit" className="btn primary" data-autofocus>
          Close
        </button>
      }
    >
      {'left' in result && result.left.map((b) => <BoxLine key={b.id} box={b} why={b.error} />)}
    </Modal>
  )
}

function BoxLine({
  box,
  why,
}: {
  box: { id: string; name: string; email?: string }
  why?: string
}) {
  const known = useStore((s) => s.mail.boxes.find((b) => b.id === box.id))
  return (
    <div className="move-box">
      {known && <BoxMark box={known} size={28} />}
      <span>
        <b>
          <bdi>{box.name}</bdi>
        </b>
        {why ? (
          <small>{td(why)}</small>
        ) : (
          box.email && box.email !== box.name && <small>{box.email}</small>
        )}
      </span>
    </div>
  )
}
