import {
  Archive,
  AudioLines,
  Bell,
  Bot,
  CalendarDays,
  CircleUserRound,
  Info,
  Keyboard,
  ListFilter,
  Lock,
  Mail,
  MessagesSquare,
  MonitorSmartphone,
  MousePointerClick,
  Palette,
  PenLine,
  SlidersHorizontal,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { isWebVersion } from '@/lib/web'
import type { SettingsSection } from '@/store/types'

/**
 * The pages of Settings. A setting stands with the thing it is about: what is only about mail under
 * Mail, also when it is about how mail looks. The ids stay as they are, also when a page gets another
 * name: a Cloud of the day before names them when somebody asks for a page by voice.
 */
export const SECTION_TITLES: Record<SettingsSection, string> = {
  accounts: 'Accounts',
  sync: 'Your Atrium account',
  devices: 'Devices and Cloud',
  system: 'General',
  notifications: 'Notifications',
  appearance: 'Appearance',
  privacy: 'Privacy and security',
  gestures: 'Mouse and touch',
  shortcuts: 'Keyboard shortcuts',
  chats: 'Chats',
  writing: 'Writing',
  rules: 'Labels and rules',
  mail: 'Mail',
  calendar: 'Calendar',
  extras: 'AI help',
  agents: 'AI agents',
  handsfree: 'Voice and hands-free',
  data: 'Storage and backup',
  about: 'About and updates',
}

export const SECTION_ICONS: Record<SettingsSection, LucideIcon> = {
  accounts: Users,
  sync: CircleUserRound,
  devices: MonitorSmartphone,
  system: SlidersHorizontal,
  notifications: Bell,
  appearance: Palette,
  privacy: Lock,
  gestures: MousePointerClick,
  shortcuts: Keyboard,
  chats: MessagesSquare,
  writing: PenLine,
  rules: ListFilter,
  mail: Mail,
  calendar: CalendarDays,
  extras: Sparkles,
  agents: Bot,
  handsfree: AudioLines,
  data: Archive,
  about: Info,
}

/** One line under the title of a page: what you find there. */
export const SECTION_HINTS: Partial<Record<SettingsSection, string>> = {
  accounts: 'Everything you connected, and where you see it.',
  sync: 'Optional: you sign in with it on all your devices, and they get the same settings and labels.',
  devices: 'Where Atrium runs, and where you open it.',
  system: isWebVersion
    ? 'Language, clock and sharing.'
    : 'Language, clock, startup and connection.',
  notifications: 'When Atrium asks for your attention, and how.',
  appearance: 'Colours, sizes and layout. You see every change at once.',
  privacy: 'What others can see about you, and who can open Atrium.',
  gestures: 'What a click, a double click or a swipe does to a message or a chat.',
  shortcuts: 'Click a shortcut to change it. Single letters only work when you are not typing.',
  chats: 'What is in your list of chats, and what happens to messages.',
  writing: 'The message field, text you use often and GIFs.',
  rules: 'Sort your chats, by hand or automatically.',
  mail: 'How mail shows, and how you find it.',
  calendar: 'How your days look, and what a new event starts with.',
  extras:
    'Summarise a chat, translate a message and get help with writing. You choose what does it, and until then it stays off.',
  agents: 'What an agent such as Claude Code may do in Atrium. Off by default.',
  handsfree: isWebVersion
    ? 'Hear your messages and answer them by voice.'
    : 'Voice messages as text, and everything by voice: at your computer, on your phone, and with Siri on AirPods and Apple Watch.',
  data: isWebVersion
    ? 'The room that photos and files take, and your chats as a file.'
    : 'The room that photos and files take, a copy of everything, and your chats as a file.',
}

/** Agents work on a computer, so only the app there decides what they may do. */
const here = (id: SettingsSection): boolean => id !== 'agents' || !isWebVersion

/** The menu. The accounts come first and need no name above them. */
export const SETTINGS_MENU: { title: string; plain?: boolean; sections: SettingsSection[] }[] = [
  { title: 'Accounts', plain: true, sections: ['accounts', 'sync', 'devices'] },
  {
    title: 'Atrium',
    sections: ['system', 'notifications', 'appearance', 'privacy', 'gestures', 'shortcuts'],
  },
  {
    title: 'Chats, mail and calendar',
    sections: ['chats', 'writing', 'rules', 'mail', 'calendar'],
  },
  { title: 'AI and voice', sections: (['extras', 'agents', 'handsfree'] as const).filter(here) },
  { title: 'More', plain: true, sections: ['data', 'about'] },
]
