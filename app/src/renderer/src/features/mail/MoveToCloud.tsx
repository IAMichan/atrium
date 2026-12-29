import { useState } from 'react'
import type { MailMove, MailPlaces } from '@/api/mail'
import { getClient } from '@/api/session'
import { td } from '@/lib/i18n'
import { useStore } from '@/store'
import { Buttons, closeDialog, errorMessage, Loading, Modal, useAction } from '../dialogs/kit'
import { BoxMark } from './BoxMark'
import { usePlaces } from './toCloud'

type Here = MailPlaces['here'][number]

/** What a move of this mailbox takes along, or of all of them. */
export function splitMove(here: readonly Here[], id?: string): { go: Here[]; stay: Here[] } {
  const asked = here.find((b) => b.id === id)
  const about = id ? here.filter((b) => b.id === id || asked?.with?.includes(b.id)) : here
  return { go: about.filter((b) => !b.error), stay: about.filter((b) => b.error) }
}

/** Moves one mailbox, or every one that can, to the Atrium in the cloud. */
export function MoveToCloud({ id }: { id?: string }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<MailMove | null>(null)
  const { busy, error, run } = useAction()
  const { places, sealed } = usePlaces((e) => setProblem(errorMessage(e)))
  const { go, stay } = splitMove(places?.here ?? [], id)
  const ready = !!places?.can && go.length > 0
  const together = !!id && go.length > 1

  const move = (): void =>
    void run(async () => {
      const now = await getClient().mail.moveToCloud(id ? [id] : go.map((b) => b.id))
      await useStore.getState().loadMail()
      if (now.left.length > 0) return setDone(now)
      closeDialog()
      useStore
        .getState()
        .showToast(
          now.moved === 1
            ? 'The mailbox is in the Cloud now'
            : 'The mailboxes are in the Cloud now',
          { tone: 'done' },
        )
    })

  if (done)
    return (
      <Modal
        label="Move to the Cloud"
        title="Not every mailbox moved"
        sub="These are still on this computer and work as before."
        onClose={closeDialog}
        onSubmit={closeDialog}
        foot={
          <button type="submit" className="btn primary" data-autofocus>
            Close
          </button>
        }
      >
        {done.left.map((b) => (
          <BoxLine key={b.id} box={b} why={b.error} />
        ))}
      </Modal>
    )
  return (
    <Modal
      label="Move to the Cloud"
      title={
        go.length === 1 && id
          ? `Move ${go[0]!.name} to the Cloud?`
          : 'Move your mailboxes to the Cloud?'
      }
      onClose={closeDialog}
      onSubmit={() => ready && move()}
      busy={busy}
      error={error ?? problem}
      foot={
        <Buttons
          onClose={closeDialog}
          label="Move"
          busyLabel="Moving…"
          busy={busy}
          disabled={!ready}
        />
      }
    >
      {!places && !problem && <Loading />}
      {places && !places.can && (
        <p>
          The Atrium that this app shows cannot have mailboxes right now. It has to be the one in
          the cloud, it has to be on, and it may need an update first.
        </p>
      )}
      {places?.can && go.length === 0 && <p>There is no mailbox here that can move.</p>}
      {places?.can && (
        <>
          {go.map((b) => (
            <BoxLine key={b.id} box={b} />
          ))}
          {together && (
            <p className="dlg-note">They use the same sign-in, so they move together.</p>
          )}
          {stay.length > 0 && go.length > 0 && <b>These stay on this computer</b>}
          {stay.map((b) => (
            <BoxLine key={b.id} box={b} why={b.error} />
          ))}
        </>
      )}
      {ready && (
        <ul className="cloud-terms">
          <li>
            Your mail then works on all your computers and in the browser, also when this computer
            is off. Planned and snoozed mail, rules and signatures go along.
          </li>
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

function BoxLine({ box, why }: { box: { id: string; name: string }; why?: string }) {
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
          known && known.email !== box.name && <small>{known.email}</small>
        )}
      </span>
    </div>
  )
}
