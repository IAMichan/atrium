import { Check, CircleAlert, Clock, createLucideIcon } from 'lucide-react'

/** Two ticks of the same length. In the one of Lucide the second is shorter and starts lower. */
export const Ticks = createLucideIcon('Ticks', [
  ['path', { d: 'M1.5 12.5 6 17.5l10-11', key: 'first' }],
  ['path', { d: 'm11 16.4 1 1.1 10-11', key: 'second' }],
])

/** How far your own message got, as the inbox and the messages show it. */
export const SENT = {
  pending: { icon: Clock, label: 'Sending' },
  sent: { icon: Check, label: 'Sent' },
  delivered: { icon: Ticks, label: 'Delivered' },
  read: { icon: Ticks, label: 'Read' },
  failed: { icon: CircleAlert, label: 'Not sent' },
}
