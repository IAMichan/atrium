import type { Language } from './languages'

/**
 * What you can go to straight from the icon of Atrium: hold your finger on it on Android, or
 * right-click it on a computer. The menus of Linux and the manifest of the browser are made before
 * anybody chose a language, so the names are here in all of them, the same as in the dictionaries.
 * Android shows the first three.
 */
export const SHORTCUTS = {
  'new-chat': {
    en: 'New chat',
    nl: 'Nieuwe chat',
    de: 'Neuer Chat',
    fr: 'Nouvelle discussion',
    es: 'Nuevo chat',
  },
  'new-mail': {
    en: 'New mail',
    nl: 'Nieuwe mail',
    de: 'Neue E-Mail',
    fr: 'Nouvel e-mail',
    es: 'Nuevo correo',
  },
  calendar: {
    en: 'Calendar',
    nl: 'Agenda',
    de: 'Kalender',
    fr: 'Agenda',
    es: 'Calendario',
  },
  mail: { en: 'Mail', nl: 'Mail', de: 'Mail', fr: 'E-mail', es: 'Correo' },
} as const satisfies Record<string, Record<Language, string>>

export type Shortcut = keyof typeof SHORTCUTS
export const shortcuts = Object.keys(SHORTCUTS) as Shortcut[]

const isShortcut = (value: string): value is Shortcut => Object.hasOwn(SHORTCUTS, value)

/** In the arguments of the app. */
export const START = '--start='
/** In the address of the browser version. */
export const START_HASH = '#start='

const after = (text: string | undefined, start: string): Shortcut | null => {
  const what = text?.startsWith(start) ? text.slice(start.length) : ''
  return isShortcut(what) ? what : null
}

export const shortcutIn = (argv: readonly string[]): Shortcut | null =>
  after(
    argv.find((arg) => arg.startsWith(START)),
    START,
  )

export const shortcutOf = (hash: string): Shortcut | null => after(hash, START_HASH)
