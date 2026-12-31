import { Children, Fragment, type KeyboardEvent, type ReactNode } from 'react'
import { PHONE_PAGES } from '@/hooks/usePhoneTabs'
import type { PhoneTab } from '@/lib/phoneTabs'
import { tileColumns, tileTo } from '@/lib/tiles'

interface TilesProps<T extends PhoneTab> {
  pages: readonly T[]
  current: PhoneTab | null
  onPage: (page: T) => void
  /** The keys that open a page, for its tooltip. */
  keysFor?: (page: T) => string
}

/** The pages that are not in the bar, as tiles on top of the More menu. */
export function PageTiles<T extends PhoneTab>({ pages, current, onPage, keysFor }: TilesProps<T>) {
  const columns = tileColumns(pages.length)

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    // The tiles come first in the menu, so their numbers are also those of its buttons.
    const all = [
      ...(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('button') ?? []),
    ]
    const to = tileTo(event.key, all.indexOf(event.target as HTMLElement), pages.length, columns)
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    all.at(to % all.length)?.focus()
  }

  return (
    <div
      className="menu-tiles"
      role="group"
      aria-label="Pages"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      onKeyDown={onKeyDown}
    >
      {pages.map((id) => {
        const { icon: Icon, label } = PHONE_PAGES[id]
        return (
          <button
            key={id}
            type="button"
            className="menu-tile"
            title={`${label}  ${keysFor?.(id) ?? ''}`.trim()}
            aria-current={id === current ? 'page' : undefined}
            onClick={() => onPage(id)}
          >
            <Icon size={18} aria-hidden="true" />
            <span className="truncate">{label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Some items of a menu that belong together. */
export function menuGroup(...items: ReactNode[]): ReactNode[] {
  return Children.toArray(items)
}

/** Groups of a menu with a line between them. A group with nothing in it leaves no line. */
export function MenuGroups({ groups }: { groups: readonly ReactNode[][] }) {
  return groups
    .filter((group) => group.length > 0)
    .map((group, i) => (
      <Fragment key={i}>
        {i > 0 && <div className="menu-sep" role="separator" />}
        {group}
      </Fragment>
    ))
}
