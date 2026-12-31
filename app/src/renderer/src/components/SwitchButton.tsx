import { Tick } from './Tick'

/** A switch on its own, for a row that has more than a label. */
export function SwitchButton({
  label,
  on,
  disabled,
  onClick,
}: {
  label: string
  on: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className="switch"
      disabled={disabled}
      onClick={onClick}
    >
      <Tick />
    </button>
  )
}
