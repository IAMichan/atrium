import { getClient } from '@/api/session'
import { useHome } from '@/lib/home'
import { startAgain } from '@/lib/page'
import { placeInText } from '@/lib/places'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { useSyncStatus } from './syncState'

/** Where a browser keeps the choice. The app keeps it with the choice of whose chats it shows. */
const KEY = 'atrium.web.both'

export const webShowsBoth = (): boolean => localStorage.getItem(KEY) === '1'

interface Named {
  id: string
  name: string
}

const BESIDE = 'atrium.web.beside'

/** The computers whose chats show beside the others, whether they are on or not. */
export function besideHere(): Named[] {
  try {
    const list = JSON.parse(localStorage.getItem(BESIDE) ?? '[]') as unknown
    return Array.isArray(list)
      ? (list as Partial<Named>[]).flatMap((c) =>
          typeof c?.id === 'string' && typeof c.name === 'string'
            ? [{ id: c.id, name: c.name }]
            : [],
        )
      : []
  } catch {
    return []
  }
}

/** The page has to load again after this. */
export function setBeside(computer: Named, on: boolean): void {
  const rest = besideHere().filter((c) => c.id !== computer.id)
  const next = on ? [...rest, { id: computer.id, name: computer.name }] : rest
  localStorage.setItem(BESIDE, JSON.stringify(next))
}

/** A computer can get another name there. */
export function renameBeside(all: readonly Named[]): void {
  const was = besideHere()
  const now = was.map((c) => ({ id: c.id, name: all.find((a) => a.id === c.id)?.name ?? c.name }))
  if (now.some((c, i) => c.name !== was[i]?.name)) localStorage.setItem(BESIDE, JSON.stringify(now))
}

/** The name of that switch in the app. */
export const OWN_LABEL = 'Also show the chats of this computer'

interface BothChoice {
  /** The chats come from somewhere else, so there is something to put beside them. */
  can: boolean
  on: boolean
  /** What the switch is called, in the menus and in the settings. */
  label: string
  /** The page loads again when it worked. */
  set: (on: boolean) => Promise<void>
}

/** Whether the chats of the computer show beside those of the Cloud, in one list (api/both.ts). */
export function useBoth(): BothChoice {
  const follow = useSyncStatus()?.follow
  const hosted = useStore((s) => s.health?.always_on ?? false)
  const sample = useStore((s) => s.sample)
  const desk = useHome((s) => s.desk)
  if (isWebVersion)
    return {
      can: hosted,
      label: desk?.name
        ? `Also show the chats of ${placeInText(desk.name)}`
        : 'Also show the chats of your computer',
      on: hosted && (webShowsBoth() || besideHere().some((c) => c.id === desk?.id)),
      set: async (on) => {
        if (on) localStorage.setItem(KEY, '1')
        else {
          localStorage.removeItem(KEY)
          if (desk) setBeside(desk, false)
        }
        useStore.getState().flushHeld()
        startAgain()
      },
    }
  return {
    can: !!follow && !sample,
    label: OWN_LABEL,
    on: !!follow?.here && !sample,
    set: async (on) => {
      if (!follow) return
      useStore.getState().flushHeld() // a message that waits for Undo belongs to the chats of now
      await getClient().syncSetSource(follow.id, on)
    },
  }
}

/** For a menu: a failure shows below the chats. */
export function toggleBoth({ on, set }: BothChoice): void {
  set(!on).catch(() =>
    useStore.getState().showToast('It cannot be reached right now.', { tone: 'error' }),
  )
}
