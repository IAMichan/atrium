/**
 * Which tabs of this browser have a sign-in that ends with the tab. They share one localStorage, so a
 * tab may only empty that when no other one uses it. Each holds a lock with its own name for as long
 * as it is there: the browser lets go of it, also after a crash.
 */
const PREFIX = 'atrium.web.tab:'
/** A tab says that it goes a moment before the browser takes its lock away. */
const GONE_MS = 500
const page = Math.random().toString(36).slice(2)

/** Undefined where the browser has no locks. A tab then counts as the only one, as it did before. */
const locks = (): LockManager | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator.locks

let device: string | null = null
let line: BroadcastChannel | null = null
/** The sign-ins of the other tabs; null until the browser said it. */
let beside: string[] | null = null

/** Asks the browser again. Gives whether another tab is signed in. */
export async function lookBeside(): Promise<boolean> {
  try {
    const held = (await locks()?.query())?.held ?? []
    beside = held.flatMap(({ name }) => {
      const [id, other] = name?.startsWith(PREFIX) ? name.slice(PREFIX.length).split(' ') : []
      return id && other !== page ? [id] : []
    })
  } catch {
    beside = []
  }
  return beside.length > 0
}

/** This tab has a sign-in of its own from now on. */
export function holdTab(deviceId: string): void {
  if (device === deviceId) return
  device = deviceId
  // Until the page goes away.
  void locks()
    ?.request(`${PREFIX}${deviceId} ${page}`, () => {
      line?.postMessage('here')
      return new Promise(() => undefined)
    })
    .catch(() => undefined)
}

/** Whether another tab uses what is stored. While that is not known yet, it may. */
export const isShared = (): boolean => !!locks() && (beside === null || beside.length > 0)

/** Whether another tab has a sign-in apart from this one. A window that this tab opened does not. */
export const hasOtherSignIn = (): boolean => !!beside?.some((id) => id !== device)

/** Keeps the answers above up to date, and tells when one of them changed. */
export function watchTabs(changed: () => void): void {
  if (!locks()) return
  const look = (): void => void lookBeside().then(changed)
  if (typeof BroadcastChannel === 'function') {
    line = new BroadcastChannel('atrium-tabs')
    line.onmessage = ({ data }) => {
      if (data === 'gone') setTimeout(look, GONE_MS)
      else look()
    }
  }
  look()
  // After a reload the lock of the page before this one can still be there for a moment.
  setTimeout(look, GONE_MS)
}

export const tellGone = (): void => line?.postMessage('gone')
