/**
 * Something is on its way. With a label a screen reader says it; without one the text beside it
 * already does.
 */
export function Spinner({ label, className }: { label?: string; className?: string }) {
  const name = className ? `spinner ${className}` : 'spinner'
  if (label === undefined) return <span className={name} aria-hidden="true" />
  return <span className={name} role="status" aria-label={label} />
}
