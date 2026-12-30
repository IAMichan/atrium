import { Laptop } from 'lucide-react'
import { useHome, type Desk } from '@/lib/home'
import { useStore } from '@/store'

function say({ name, state, boxes }: Desk, ask: string | null): string | null {
  switch (state) {
    case 'with':
      return boxes ? `Together with the mail of ${name}` : null
    case 'away':
      if (!boxes) return null // nothing is missing, as far as this browser knows
      return boxes === 1
        ? `${name} is off: 1 mailbox is only there`
        : `${name} is off: ${boxes} mailboxes are only there`
    case 'off':
      return ask === 'waiting'
        ? `Allow it on ${name} to see its mail here`
        : `The mail of ${name} can show here too`
    case 'apart':
      return `The mail of ${name} is not here yet`
    case 'old':
      return `Update Atrium on ${name} to see its mail here`
    case 'hidden':
      return null
  }
}

/** In a browser that shows the mail of the Cloud: whether that of the computer is there too. Opens the map. */
export function DeskRow() {
  const desk = useHome((s) => s.desk)
  const ask = useHome((s) => s.ask)
  const text = desk?.name ? say(desk, ask) : null
  if (!desk || !text) return null
  const wants = desk.state === 'off' || desk.state === 'apart' || desk.state === 'old'
  return (
    <button
      type="button"
      className={`box-row desk-row ${wants ? 'ask' : desk.state}`}
      onClick={() => useStore.getState().openSettings('accounts', 'map')}
    >
      <Laptop size={16} aria-hidden="true" />
      <span>{text}</span>
    </button>
  )
}
