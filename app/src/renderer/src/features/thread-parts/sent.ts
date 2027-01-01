import { Check, CheckCheck, CircleAlert, Clock } from 'lucide-react'

/** How far your own message got, as the inbox and the messages show it. */
export const SENT = {
  pending: { icon: Clock, label: 'Sending' },
  sent: { icon: Check, label: 'Sent' },
  delivered: { icon: CheckCheck, label: 'Delivered' },
  read: { icon: CheckCheck, label: 'Read' },
  failed: { icon: CircleAlert, label: 'Not sent' },
}
