import type { ReactNode } from 'react'

/** A row of tabs, of which one is on. The arrow keys work by themselves, see lib/arrowKeys.ts. */
export function Tabs({
  label,
  className = 'side-tabs',
  children,
}: {
  label: string
  className?: 'side-tabs' | 'dlg-tabs' | 'gif-switch' | 'picker-tabs' | 'who-tabs'
  children: ReactNode
}) {
  return (
    <div className={className} role="tablist" aria-label={label}>
      {children}
    </div>
  )
}

export function Tab({
  on,
  title,
  onPick,
  children,
}: {
  on: boolean
  /** For a tab that only shows a picture. */
  title?: string
  onPick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" role="tab" aria-selected={on} aria-label={title} onClick={onPick}>
      {children}
    </button>
  )
}
