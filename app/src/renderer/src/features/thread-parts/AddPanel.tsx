import {
  CalendarClock,
  CalendarDays,
  Camera,
  ChartBarBig,
  CircleUserRound,
  FileText,
  Images,
  KeyRound,
  MapPin,
  Phone,
  type LucideIcon,
  Video,
} from 'lucide-react'
import type { ChatCapabilities } from '@/api/types'
import { KeyboardPanel } from './KeyboardPanel'

export interface AddActions {
  onMedia: () => void
  onCamera: () => void
  onFile: () => void
  onPoll: () => void
  onLocation: () => void
  onContact: () => void
  /** Not in a chat with a program. */
  onSecret?: () => void
  onSchedule: () => void
  /** `video` counts where the link is to a call. */
  onMeeting: (video?: boolean) => void
  onEvent: () => void
}

export function AddPanel(
  props: AddActions & { caps: ChatCapabilities; canSchedule: boolean; onClose: () => void },
) {
  const { caps, canSchedule, onClose } = props
  return (
    <KeyboardPanel label="Add" onClose={onClose}>
      <div className="add-grid scroll">
        {caps.attachments && (
          <>
            <Tile icon={Images} tone="blue" label="Photos" onClick={props.onMedia} />
            <Tile icon={Camera} tone="plain" label="Camera" onClick={props.onCamera} />
          </>
        )}
        {/* A network without polls, locations or contacts gets them as text. */}
        <Tile
          icon={MapPin}
          tone="green"
          label="Location"
          hint={caps.location ? undefined : 'As a link'}
          onClick={props.onLocation}
        />
        <Tile
          icon={CircleUserRound}
          tone="plain"
          label="Contact"
          hint={caps.contacts ? undefined : 'As text'}
          onClick={props.onContact}
        />
        {caps.attachments && (
          <Tile icon={FileText} tone="blue" label="Document" onClick={props.onFile} />
        )}
        <Tile
          icon={ChartBarBig}
          tone="amber"
          label="Poll"
          hint={caps.polls ? undefined : 'As text'}
          onClick={props.onPoll}
        />
        {props.onSecret && (
          <Tile
            icon={KeyRound}
            tone="green"
            label="Secret"
            hint="Only in Atrium"
            onClick={props.onSecret}
          />
        )}
        {caps.events && (
          <Tile icon={CalendarDays} tone="red" label="Event" onClick={props.onEvent} />
        )}
        {caps.meeting && !caps.call_link && (
          <Tile icon={Video} tone="plain" label="Meeting" onClick={() => props.onMeeting()} />
        )}
        {caps.call_link && (
          <>
            <Tile
              icon={Phone}
              tone="green"
              label="Call link"
              hint="Voice"
              onClick={() => props.onMeeting(false)}
            />
            <Tile
              icon={Video}
              tone="green"
              label="Call link"
              hint="Video"
              onClick={() => props.onMeeting(true)}
            />
          </>
        )}
        <Tile
          icon={CalendarClock}
          tone="red"
          label="Send later"
          hint={canSchedule ? undefined : 'Write first'}
          disabled={!canSchedule}
          onClick={props.onSchedule}
        />
      </div>
    </KeyboardPanel>
  )
}

function Tile(props: {
  icon: LucideIcon
  tone: 'blue' | 'green' | 'amber' | 'red' | 'plain'
  label: string
  hint?: string
  disabled?: boolean
  onClick: () => void
}) {
  const { icon: Icon, tone, label, hint, disabled, onClick } = props
  return (
    <button type="button" className="add-tile" disabled={disabled} onClick={onClick}>
      <span className="add-icon" data-tone={tone}>
        <Icon size={26} strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="add-label">{label}</span>
      {hint && <span className="add-hint">{hint}</span>}
    </button>
  )
}
