import { useRef } from 'react'
import { useFrameHeight } from '@/hooks/useFrameHeight'
import { linksLeave } from '@/lib/openLink'

/** What a frame with HTML of somebody else may do. Without links nothing that is clicked opens. */
export const frameSandbox = (links: boolean): string =>
  links ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox' : 'allow-scripts'

/**
 * HTML of somebody else in the browser version: a mail or a document. The sync server gives an empty
 * page that runs nothing of what is put in it and cannot reach Atrium (syncserver/webframe.go).
 */
export function HtmlFrame({
  html,
  title,
  className,
  images = false,
  dark = false,
  links = true,
  height,
  onHeight,
}: {
  html: string
  title: string
  className: string
  /** Pictures from the internet too. */
  images?: boolean
  /** The HTML has a dark page. */
  dark?: boolean
  /** Links open. It counts when the frame is made. */
  links?: boolean
  height?: number
  /** Hears how high the HTML is. */
  onHeight?: (height: number) => void
}) {
  const query = [images && 'images=1', dark && 'dark=1'].filter(Boolean).join('&')
  const given = useRef(false)
  const frame = useFrameHeight(onHeight, links)
  return (
    <iframe
      ref={frame}
      style={{ height }}
      className={className}
      title={title}
      src={`/frame${query && `?${query}`}`}
      sandbox={frameSandbox(links)}
      referrerPolicy="no-referrer"
      onLoad={(e) => {
        // Once: whatever the frame may show after this does not get the mail.
        if (given.current) return
        given.current = true
        // With links, the frame tells which one was clicked and does not open it.
        e.currentTarget.contentWindow?.postMessage({ html, links: linksLeave() }, '*')
      }}
    />
  )
}
