import type { MouseEvent } from 'react'
import { realHost } from '@/lib/linkHost'
import { openLink } from '@/lib/openLink'
import { useStore } from '@/store'

/** Asks first when a link is clicked in something that Atrium warns about. For a capturing handler. */
export function askBeforeLink(event: MouseEvent): void {
  if (event.button > 1 || !(event.target instanceof Element)) return
  const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"]')
  const host = link && realHost(link.href)
  if (!host) return
  event.preventDefault()
  event.stopPropagation()
  const { href } = link
  useStore.getState().openDialog({
    type: 'confirm',
    title: `Open ${host}?`,
    text: 'Atrium warns about the message with this link. Only open it when you are sure who sent it, and do not sign in or pay there.',
    action: 'Open anyway',
    danger: true,
    run: () => openLink(href),
  })
}

/** For the element around plain text with links. */
export const asksFirst = { onClickCapture: askBeforeLink, onAuxClickCapture: askBeforeLink }
