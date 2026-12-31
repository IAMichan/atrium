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
export const PasteIcon = () => (
  <Icon size={18}>
    <path d="M9 4.5H7A1.5 1.5 0 0 0 5.5 6v13.5A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 17 4.5h-2M9 3h6v3.5H9z" />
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
  <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
    <circle cx="14" cy="14" r="13.5" fill="currentColor" stroke="none" />
    <g fill="var(--keys-bg)" stroke="none">
      <ellipse cx="9.96" cy="10.93" rx="1.6" ry="1.87" />
      <ellipse cx="18.04" cy="10.93" rx="1.6" ry="1.87" />
      <path d="M5.9 14.8C5.3 14.7 5 15.1 5.05 15.7C5.5 20.2 9.2 23.4 14 23.4S22.5 20.2 22.95 15.7C23 15.1 22.7 14.7 22.1 14.8C19.6 15.7 16.9 16.1 14 16.1S8.4 15.7 5.9 14.8Z" />
    </g>
    <path
      fill="currentColor"
      stroke="none"
      d="M6.4 16.3C8.7 17 11.2 17.35 14 17.35S19.3 17 21.6 16.3C21.5 17 21.2 17.6 20.9 18.2C18.8 18.85 16.5 19.15 14 19.15S9.2 18.85 7.1 18.2C6.8 17.6 6.5 17 6.4 16.3Z"
    />
  </svg>
)
