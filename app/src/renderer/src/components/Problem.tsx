import { td } from '@/lib/i18n'
import { CircleAlert } from 'lucide-react'

/** What went wrong, below the setting or the form it is about. */
export function Problem({ text }: { text: string }) {
  return (
    <p className="sproblem" role="alert">
      <CircleAlert size={14} aria-hidden="true" /> {td(text)}
    </p>
  )
}
