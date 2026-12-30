/** The part of WebContents that this needs. */
export interface Page {
  isDestroyed(): boolean
  isCrashed(): boolean
  isLoadingMainFrame(): boolean
  send(channel: string): void
  once(event: 'destroyed' | 'render-process-gone', listener: () => void): unknown
  removeListener(event: 'destroyed' | 'render-process-gone', listener: () => void): unknown
}

/**
 * Asks pages to finish what they are doing and resolves when all of them said that they did. A page
 * that cannot answer does not count, and `within` ms is the most that it takes.
 * `hear` passes on every page that answers, until the function that it gives is called.
 */
export function lastWord<P extends Page>(
  pages: readonly P[],
  channel: string,
  hear: (listener: (page: unknown) => void) => () => void,
  within: number,
): Promise<void> {
  const waiting = new Map<unknown, () => void>()
  return new Promise((resolve) => {
    const stop = hear((page) => answered(page))
    const timer = setTimeout(() => done(), within)
    const done = (): void => {
      clearTimeout(timer)
      stop()
      for (const forget of [...waiting.values()]) forget()
      waiting.clear()
      resolve()
    }
    const answered = (page: unknown): void => {
      waiting.get(page)?.()
      if (waiting.delete(page) && waiting.size === 0) done()
    }
    for (const page of pages) {
      if (page.isDestroyed() || page.isCrashed() || page.isLoadingMainFrame()) continue
      const gone = (): void => answered(page)
      page.once('destroyed', gone)
      page.once('render-process-gone', gone)
      waiting.set(page, () => {
        if (page.isDestroyed()) return
        page.removeListener('destroyed', gone)
        page.removeListener('render-process-gone', gone)
      })
    }
    if (waiting.size === 0) return done()
    for (const page of [...waiting.keys()] as P[]) {
      try {
        page.send(channel)
      } catch {
        answered(page) // it went away just now
      }
    }
  })
}
