import { useStore } from '@/store'
import { visibleConversations } from '@/store/selectors'

/**
 * Fetches the messages of the chats at the top of the list (and neighbors around the cursor)
 * before somebody opens one, on both desktop and web. They stay only in memory, and nobody is
 * told that they were read.
 */

/** About two screens of a phone. */
const CHATS = 20
/** Few, so that what a person asks for meanwhile does not wait behind them. */
const AT_ONCE = 3
/** Many changes of the list become one look at it. */
const WAIT = 500
/** Short debounce after scrolling the inbox so visible rows preload before the user clicks. */
const SCROLL_WAIT = 35

let viewportKeys: string[] = []
let notifyViewport: (() => void) | null = null

/** Tells the preloader which chat rows are currently visible in the scrolled inbox viewport. */
export function setAheadViewport(keys: string[]): void {
  viewportKeys = keys
  notifyViewport?.()
}

export function followAhead(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let stopped = false

  // Snapshot candidates once per look (or when chats/tab/cursor change) instead of recomputing
  // visibleConversations on every single worker step.
  let cachedChats: unknown
  let cachedTab: unknown
  let cachedCursor: unknown
  let candidates: string[] = []

  const refreshCandidates = (): string[] => {
    const s = useStore.getState()
    if (s.chats === cachedChats && s.tab === cachedTab && s.cursorKey === cachedCursor) {
      return candidates
    }
    cachedChats = s.chats
    cachedTab = s.tab
    cachedCursor = s.cursorKey
    const all = visibleConversations(s, Date.now())
    const keys = all.slice(0, CHATS).map((c) => c.key)
    if (s.cursorKey) {
      const idx = all.findIndex((c) => c.key === s.cursorKey)
      if (idx >= CHATS) {
        for (const offset of [0, 1, -1, 2, -2]) {
          const neighbor = all[idx + offset]?.key
          if (neighbor && !keys.includes(neighbor)) keys.push(neighbor)
        }
      }
    }
    candidates = keys
    return candidates
  }

  const next = (): string | undefined => {
    const s = useStore.getState()
    if (stopped || !s.loaded || s.copied || !s.streamOpen) return undefined
    if (document.visibilityState !== 'visible') return undefined
    // Yield to an active user chat open so background preloads never delay a click.
    if (s.activeKey && s.timelines[s.activeKey]?.status === 'loading') return undefined
    // Prioritize chats currently visible in the scrolled viewport before background top-20.
    const inView = viewportKeys.find((key) => !s.timelines[key])
    if (inView) return inView
    return refreshCandidates().find((key) => !s.timelines[key])
  }
  const work = async (): Promise<void> => {
    for (let key = next(); key; key = next()) await useStore.getState().loadTimeline(key)
  }
  const look = async (): Promise<void> => {
    timer = undefined
    scrollTimer = undefined
    if (busy) return plan()
    busy = true
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, work))
    } finally {
      busy = false
    }
  }
  const plan = (): void => {
    if (!stopped) timer ??= setTimeout(() => void look(), WAIT)
  }
  notifyViewport = () => {
    if (stopped) return
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(() => void look(), SCROLL_WAIT)
  }

  const unsubscribe = useStore.subscribe((s, before) => {
    if (
      s.chats !== before.chats ||
      s.copied !== before.copied ||
      s.streamOpen !== before.streamOpen ||
      s.loaded !== before.loaded ||
      s.cursorKey !== before.cursorKey ||
      (before.activeKey &&
        before.timelines[before.activeKey]?.status === 'loading' &&
        s.timelines[before.activeKey]?.status !== 'loading')
    )
      plan()
  })
  document.addEventListener('visibilitychange', plan)
  plan()
  return () => {
    stopped = true
    notifyViewport = null
    clearTimeout(timer)
    clearTimeout(scrollTimer)
    unsubscribe()
    document.removeEventListener('visibilitychange', plan)
  }
}
