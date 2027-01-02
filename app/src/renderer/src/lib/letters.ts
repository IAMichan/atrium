import { isPhoneApp } from '@/web/phone'
import type { LogoTone } from './prefs'

/**
 * Whether networks have a letter instead of their logo. The app for iPhone and iPad always has: most
 * networks want to be asked before an app shows their logo, and the App Store follows that (docs/ios.md).
 */
export const showsLetters = (prefs: { logoTone?: LogoTone }): boolean =>
  isPhoneApp() || prefs.logoTone === 'letters'
