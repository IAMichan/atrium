import type { ReactNode } from 'react'

const Icon = ({ children, size = 24 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
)
const ARROW = 'M12 4 3 12.8h4.5V19c0 .7.5 1.2 1.2 1.2h6.6c.7 0 1.2-.5 1.2-1.2v-6.2H21z'

export const ShiftIcon = ({ on }: { on: boolean }) => (
  <Icon>
    <path d={ARROW} fill={on ? 'currentColor' : undefined} />
  </Icon>
)
export const CapsIcon = () => (
  <Icon>
    <path
      fill="currentColor"
      d="M12 2.5 3 11.3h4.5V16c0 .7.5 1.2 1.2 1.2h6.6c.7 0 1.2-.5 1.2-1.2v-4.7H21zM8 21h8"
    />
  </Icon>
)
export const DeleteIcon = () => (
  <Icon>
    <path d="M8.5 5H20a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 20 19H8.5l-6-7zM11.5 9.5l5 5M16.5 9.5l-5 5" />
  </Icon>
)
export const ReturnIcon = () => (
  <Icon>
    <path d="M20 5v7H5M9.5 7.5 5 12l4.5 4.5" />
  </Icon>
)
export const KeysIcon = () => (
  <Icon size={28}>
    <rect x="2.5" y="5.5" width="19" height="13" rx="3" />
    <path d="M6.5 9.5h.01M10 9.5h.01M14 9.5h.01M17.5 9.5h.01M8 14.5h8" />
  </Icon>
)
export const WideIcon = () => (
  <svg width="24" height="34" viewBox="0 0 12 20" aria-hidden="true">
    <path d="m3 3 7 7-7 7" />
  </svg>
)
export const MicIcon = () => (
  <svg width="30" height="32" viewBox="0 0 30 32" aria-hidden="true">
    <rect x="10.5" y="2" width="9" height="17.5" rx="4.5" fill="currentColor" stroke="none" />
    <path d="M6 13v3.5a9 9 0 0 0 18 0V13M15 25.5v4M9.5 29.5h11" />
  </svg>
)
export const SmileIcon = () => (
  <svg width="29" height="29" viewBox="0 0 28 28" aria-hidden="true">
    <circle cx="14" cy="14" r="13.5" fill="currentColor" stroke="none" />
    <g fill="var(--keys-bg)" stroke="none">
      <ellipse cx="9.7" cy="10.2" rx="1.5" ry="2.1" />
      <ellipse cx="18.3" cy="10.2" rx="1.5" ry="2.1" />
      <path d="M5.4 14.4c-.5 0-.8.4-.7.9.8 4.4 4.5 7.3 9.3 7.3s8.5-2.9 9.3-7.3c.1-.5-.2-.9-.7-.9-2.5.6-5.5.9-8.6.9s-6.1-.3-8.6-.9z" />
    </g>
    <path
      fill="currentColor"
      stroke="none"
      d="M6.6 16.3c4.7.9 10.1.9 14.8 0-.2.7-.5 1.3-.9 1.9-4.1.7-8.9.7-13 0-.4-.6-.7-1.2-.9-1.9z"
    />
  </svg>
)
