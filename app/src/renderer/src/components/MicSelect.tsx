import { useState } from 'react'
import { chooseMic, chosenMic, type Microphone } from '@/lib/micChoice'

/** Chooses the microphone for voice messages, calls and hands-free. */
export function MicSelect({
  list,
  className = '',
  note,
  onChange,
}: {
  list: Microphone[]
  className?: string
  /** Stands above the choices, for what choosing one does. */
  note?: string
  onChange?: () => void
}) {
  const [chosen, setChosen] = useState(chosenMic)
  const options = (
    <>
      <option value="">The same as my computer</option>
      {list.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </>
  )
  return (
    <select
      className={`input ${className}`}
      aria-label="Microphone"
      // One that is not connected now: the one of the system is used until it is back.
      value={list.some((m) => m.id === chosen) ? chosen : ''}
      onChange={(e) => {
        chooseMic(e.target.value)
        setChosen(e.target.value)
        onChange?.()
      }}
    >
      {note ? <optgroup label={note}>{options}</optgroup> : options}
    </select>
  )
}
