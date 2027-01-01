import { useEffect, useRef, type RefObject } from 'react'
import { linksLeave, openLink } from '@/lib/openLink'

/** More than any mail that somebody reads; what is longer scrolls in its frame. */
const HIGHEST = 100_000

/** What a message of a frame says; anything else in it does not count. */
export function readFrame(data: unknown): { height?: number; escape?: true; link?: string } {
  const { height, escape, link } = (data ?? {}) as Record<string, unknown>
  if (escape === true) return { escape }
  if (typeof link === 'string') return /^https:\/\//i.test(link) ? { link } : {}
  return typeof height === 'number' && height > 0 ? { height: Math.min(height, HIGHEST) } : {}
}

/**
 * Hears from a frame how high its HTML is, and that Escape was pressed in it (core/internal/fitframe).
 * After a click in a mail the keys go to its frame, so Escape is pressed again on the frame itself.
 * What is in there is of somebody else, so only a number, that one key and a link that was clicked count.
 */
export function useFrameHeight(
  onHeight?: (height: number) => void,
  /** Whether a link that was clicked in it may open. */
  links = true,
): RefObject<HTMLIFrameElement | null> {
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const hear = (e: MessageEvent<unknown>): void => {
      if (!e.source || e.source !== frame.current?.contentWindow) return
      const { height, escape, link } = readFrame(e.data)
      if (height) onHeight?.(height)
      // Only right after a click of the person, whatever the frame says.
      if (link && links && linksLeave() && navigator.userActivation?.isActive) openLink(link)
      // Not when the focus went elsewhere in the meantime.
      if (escape && document.activeElement === frame.current)
        frame.current.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
    }
    window.addEventListener('message', hear)
    return () => window.removeEventListener('message', hear)
  }, [onHeight, links])
  return frame
}
