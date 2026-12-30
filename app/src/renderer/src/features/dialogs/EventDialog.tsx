import { useState } from 'react'
import { getClient } from '@/api/session'
import { bridgeError } from '@/lib/ai'
import { canOpenEvent, openEvent } from '@/lib/calendar'
import { useStore } from '@/store'
import { Buttons, closeDialog, Modal, useAction } from './kit'
import { localInput } from './When'

const HOUR = 3_600_000
/** WhatsApp takes no event further away than this. */
const MOST_AHEAD = 366 * 24 * HOUR

const nextHour = (): number => Math.ceil((Date.now() + 1) / HOUR) * HOUR
const timeOf = (value: string): number => (value ? new Date(value).getTime() : NaN)

type CallKind = '' | 'voice' | 'video'

/** Sends an event with a time in a chat, and puts it in your own calendar when you want. */
export function EventDialog({ chatId }: { chatId: string }) {
  const chat = useStore((s) => s.chats[chatId])
  const [first] = useState(nextHour)
  const [name, setName] = useState('')
  const [start, setStart] = useState(() => localInput(first))
  const [end, setEnd] = useState('')
  const [place, setPlace] = useState('')
  const [notes, setNotes] = useState('')
  const [call, setCall] = useState<CallKind>('')
  /** A link that was made stays the same when sending has to be tried again. */
  const [made, setMade] = useState<{ kind: CallKind; link: string } | null>(null)
  const [own, setOwn] = useState(false)
  const { busy, error, run } = useAction()

  const from = timeOf(start)
  const until = end ? timeOf(end) : undefined
  const wrong = !Number.isFinite(from)
    ? 'Pick when it starts.'
    : from <= Date.now()
      ? 'Pick a time that is still to come.'
      : from > Date.now() + MOST_AHEAD
        ? 'Pick a time within a year.'
        : until !== undefined && !(until > from)
          ? 'It has to end after it starts.'
          : null

  const send = (): void => {
    if (!chat || wrong || !name.trim()) return
    void run(async () => {
      let link: string | undefined
      if (call) {
        link = made?.kind === call ? made.link : undefined
        if (!link) {
          link = (await getClient().makeMeeting(chat.account_id, name.trim(), call === 'video'))
            .link
          setMade({ kind: call, link })
        }
      }
      await getClient().sendEvent(chatId, {
        name: name.trim(),
        start: from,
        end: until,
        place: place.trim() || undefined,
        notes: notes.trim() || undefined,
        link,
      })
      closeDialog()
      if (!own) return
      await openEvent({
        title: name.trim(),
        notes: [notes.trim(), link].filter(Boolean).join('\n\n'),
        start: from,
        end: until,
        place: place.trim() || undefined,
      }).catch((e: unknown) =>
        useStore
          .getState()
          .showToast(bridgeError(e, 'Could not open your calendar'), { tone: 'error' }),
      )
    }, 'Could not send the event. Try again.')
  }

  return (
    <Modal
      label="Send an event"
      title="Send an event"
      sub="Everyone in the chat sees it and can put it in their calendar."
      width={440}
      onClose={closeDialog}
      onSubmit={send}
      busy={busy}
      error={error ?? wrong}
      foot={
        <Buttons
          onClose={closeDialog}
          label="Send event"
          busyLabel="Sending…"
          busy={busy}
          disabled={!!wrong || !name.trim()}
        />
      }
    >
      <label className="when-field">
        <span>Name</span>
        <input
          className="input"
          data-autofocus
          value={name}
          maxLength={100}
          placeholder="What is it?"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="event-times">
        <label className="when-field">
          <span>Starts</span>
          <input
            className="input"
            type="datetime-local"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <label className="when-field">
          <span>Ends (optional)</span>
          <input
            className="input"
            type="datetime-local"
            min={start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      <label className="when-field">
        <span>Place (optional)</span>
        <input
          className="input"
          value={place}
          maxLength={200}
          onChange={(e) => setPlace(e.target.value)}
        />
      </label>
      <label className="when-field">
        <span>Notes (optional)</span>
        <textarea
          className="input"
          rows={3}
          value={notes}
          maxLength={2048}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      {chat?.capabilities.call_link && (
        <label className="when-field">
          <span>Call</span>
          <select
            className="input select"
            value={call}
            onChange={(e) => setCall(e.target.value as CallKind)}
          >
            <option value="">No call</option>
            <option value="voice">With a link to a voice call</option>
            <option value="video">With a link to a video call</option>
          </select>
        </label>
      )}
      {canOpenEvent() && (
        <label className="dlg-check">
          <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} />
          <span>Put it in my calendar too</span>
        </label>
      )}
    </Modal>
  )
}
