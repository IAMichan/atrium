import type { ReactNode } from 'react'
import { dateLocale } from '@/lib/i18n'

export const whole = new Intl.NumberFormat(dateLocale)
const oneDigit = new Intl.NumberFormat(dateLocale, { maximumFractionDigits: 1 })
export const plain = (n: number): string => oneDigit.format(n)

interface Props {
  label: string
  title?: string
  children: ReactNode
}

/** One line of the details of a photo, or nothing when it is not known. */
export function Fact({ label, title, children }: Props) {
  if (!children) return null
  return (
    <div title={title}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}
