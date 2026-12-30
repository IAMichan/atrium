import { CalendarDays, CalendarPlus, MapPin, Video } from 'lucide-react'
import type { Message } from '@/api/types'
import { bridgeError } from '@/lib/ai'
import { canOpenEvent, openEvent } from '@/lib/calendar'
import { displayName } from '@/lib/files'
import { plainText } from '@/lib/richtext'
import { useStore } from '@/store'
import { spanText } from '../calendar/text'

/** An event that somebody sent in a chat, with a way to your own calendar. */
export function EventCard({ message }: { message: Message }) {
  const event = message.event
  if (!event || message.deleted) return null
  const { name, notes, place, link, start, end, canceled } = event
  const add = (): void =>
    void openEvent(
      { title: name, notes: [notes, link].filter(Boolean).join('\n\n'), start, end, place },
      { type: 'chat', id: message.id, chat_id: message.chat_id },
    ).catch((e: unknown) =>
      useStore
        .getState()
        .showToast(bridgeError(e, 'Could not open your calendar'), { tone: 'error' }),
    )
  return (
    <div
      className="event-card"
      role="group"
      aria-label={`Event: ${displayName(name)}`}
      data-canceled={canceled || undefined}
    >
      <div className="event-head">
        <span className="event-icon">
          <CalendarDays size={18} aria-hidden="true" />
        </span>
        <span className="event-text">
          <b dir="auto">{displayName(name)}</b>
          <span>{canceled ? 'Canceled' : spanText(start, end)}</span>
        </span>
      </div>
      {place && (
        <span className="event-line">
          <MapPin size={14} aria-hidden="true" /> <bdi>{displayName(place)}</bdi>
        </span>
      )}
      {notes && (
        <p className="event-notes" dir="auto">
          {plainText(notes)}
        </p>
      )}
      {!canceled && (link || canOpenEvent()) && (
        <div className="event-actions">
          {link && (
            <a className="btn" href={link} target="_blank" rel="noreferrer noopener" title={link}>
              <Video size={15} aria-hidden="true" /> Join the call
            </a>
          )}
          {canOpenEvent() && (
            <button type="button" className="btn" onClick={add}>
              <CalendarPlus size={15} aria-hidden="true" /> Put in your calendar
            </button>
          )}
        </div>
      )}
    </div>
  )
}
