import {
  isIn,
  sameThing,
  type FlowItem,
  type FlowKind,
  type FlowPlace,
  type FlowStream,
} from './flow'

/** The list in Settings, Accounts: every account once, with where it works and where it shows. */

/** The same account in one of the places, as it is on one of the screens. */
interface Spot {
  place: FlowPlace
  stream: FlowStream
  item: FlowItem
}

export interface Toggle {
  on: boolean
  /** It cannot be changed from here. */
  fixed: boolean
  /** Why not, when that is known. */
  why?: string
  /**
   * Turning it on brings everything of this place along, because Atrium cannot ask that place what is
   * on it before it shows. The person hears that first.
   */
  brings?: string
  set: (on: boolean) => Promise<void>
}

export interface ListRow {
  key: string
  kind: FlowKind
  item: FlowItem
  /** Its ids, because it has another one in every place. */
  ids: string[]
  places: { id: string; name: string; cloud: boolean }[]
  /** The name of the place, by those ids. */
  at: Record<string, string>
  /** One for each screen; missing when it cannot show there. */
  toggles: (Toggle | undefined)[]
}

const KINDS: FlowKind[] = ['chats', 'mail', 'calendars']

const spotsOf = (places: readonly FlowPlace[]): Spot[] =>
  places.flatMap((place) =>
    place.streams.flatMap((stream) => stream.items.map((item) => ({ place, stream, item }))),
  )

const shows = (s: Spot): boolean => s.stream.state === 'on' && isIn(s.item)

/** Without the question of the map: the list means the account, wherever it is. */
const choose = ({ pick }: FlowItem, on: boolean): Promise<void> | undefined =>
  pick && (pick.only ?? pick.set)(on)

const opens = ({ state, open, act, onChange }: FlowStream): FlowStream['open'] => {
  if (open && state === 'off') return open
  const how =
    state === 'ask' ? act?.run : onChange ? () => onChange(true) : state === 'off' && act?.run
  return how
    ? async (first) => {
        await first()
        await how()
      }
    : undefined
}

export function toggleOf(spots: readonly Spot[]): Toggle | undefined {
  if (spots.length === 0) return undefined
  const shown = spots.filter(shows)
  if (shown.length > 0) {
    const stuck = shown.filter((s) => !s.item.pick)
    return {
      on: true,
      fixed: stuck.length > 0,
      why: stuck.find((s) => s.place.fixed)?.place.fixed,
      set: async () => {
        await Promise.all(shown.map((s) => choose(s.item, false)))
      },
    }
  }
  const out = spots.filter((s) => s.stream.state === 'on' && s.item.pick)
  if (out.length > 0)
    return {
      on: false,
      fixed: false,
      set: async () => {
        await Promise.all(out.map((s) => choose(s.item, true)))
      },
    }
  const closed = spots.find((s) => s.stream.state !== 'on' && opens(s.stream))
  if (!closed) return { on: false, fixed: true, set: () => Promise.resolve() }
  const { place, stream, item } = closed
  return {
    on: false,
    fixed: false,
    ...(!item.pick && stream.state === 'off' && { brings: place.name }),
    set: async () =>
      opens(stream)?.(async () => {
        // Only this one was asked for, so the rest of that place stays away.
        const rest = place.streams
          .filter((s) => s.state === 'off')
          .flatMap((s) => s.items)
          .filter((i) => i.id !== item.id && isIn(i))
        await Promise.all([choose(item, true), ...rest.map((i) => choose(i, false))])
      }),
  }
}

/** Every account once, for the screens whose places these are. */
export function listRows(screens: readonly (readonly FlowPlace[])[]): ListRow[] {
  const all = screens.map(spotsOf)
  const rows = new Map<string, { kind: FlowKind; spots: Spot[][] }>()
  all.forEach((spots, screen) => {
    for (const spot of spots) {
      const key = `${spot.stream.kind}:${sameThing(spot.item)}`
      let row = rows.get(key)
      if (!row) {
        row = { kind: spot.stream.kind, spots: screens.map(() => []) }
        rows.set(key, row)
      }
      row.spots[screen]!.push(spot)
    }
  })
  return [...rows]
    .map(([key, { kind, spots }]): ListRow => {
      const flat = spots.flat()
      const places = new Map(
        flat.map(({ place: { id, name, cloud } }) => [id, { id, name, cloud }] as const),
      )
      const moving = flat.find((s) => s.item.move ?? s.item.stays)?.item
      return {
        key,
        kind,
        item: { ...flat[0]!.item, move: moving?.move, stays: moving?.stays },
        ids: [...new Set(flat.map((s) => s.item.id))],
        places: [...places.values()],
        at: Object.fromEntries(flat.map((s) => [s.item.id, s.place.name])),
        toggles: spots.map(toggleOf),
      }
    })
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
}

export interface Notice {
  key: string
  place: string
  why: string
  act?: FlowStream['act']
}

/** What the switches do not say: what a place needs before it shows, or why it does not. */
export function noticesOf(screens: readonly (readonly FlowPlace[])[], kind: FlowKind): Notice[] {
  const found = new Map<string, Notice>()
  // What shows from another place does not miss anything here.
  const shown = new Set(
    screens
      .flatMap(spotsOf)
      .filter((s) => s.stream.kind === kind && shows(s))
      .map((s) => sameThing(s.item)),
  )
  for (const place of screens.flat())
    for (const s of place.streams) {
      if (s.kind !== kind || !s.why || s.state === 'none') continue
      const matters =
        s.state === 'ask' ||
        s.kept ||
        (s.state === 'off' &&
          (!s.onChange || s.act) &&
          !s.items.every((i) => shown.has(sameThing(i)))) ||
        (place.away && s.items.length === 0)
      const key = `${place.id}:${s.why}`
      if (matters) found.set(key, { key, place: place.name, why: s.why, act: s.act })
    }
  return [...found.values()]
}

/** Why switches are stuck, once for each place, because it is about all that comes from there. */
export function fixedBy(screens: readonly (readonly FlowPlace[])[]): Notice[] {
  const found = new Map<string, Notice>()
  for (const { place, item, stream } of screens.flatMap(spotsOf))
    if (place.fixed && stream.state === 'on' && !item.pick) {
      const key = `${place.id}:${place.fixed}`
      found.set(key, { key, place: place.name, why: place.fixed })
    }
  return [...found.values()]
}

/** Puts what the app knows of an account with its row. What has no row comes after them. */
export function joinRows<T extends { id: string }>(
  rows: readonly ListRow[],
  kind: FlowKind,
  own: readonly T[],
  asItem: (one: T) => FlowItem,
): { key: string; row?: ListRow; own: T[] }[] {
  const mine = rows.filter((r) => r.kind === kind)
  const at = new Map<ListRow, T[]>(mine.map((r) => [r, []]))
  const rest: { key: string; own: T[] }[] = []
  for (const one of own) {
    const row =
      mine.find((r) => r.ids.includes(one.id)) ??
      mine.find((r) => r.key === `${kind}:${sameThing(asItem(one))}`)
    if (row) at.get(row)!.push(one)
    else rest.push({ key: one.id, own: [one] })
  }
  return [...mine.map((row) => ({ key: row.key, row, own: at.get(row)! })), ...rest]
}
