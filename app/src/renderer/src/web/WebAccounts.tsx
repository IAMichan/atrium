import { useMemo } from 'react'
import { usePhone } from '@/hooks/useNarrow'
import { AccountsPage } from '@/features/settings-parts/Accounts'
import type { Where } from '@/features/settings-parts/AccountLine'
import { listRows, noticesOf } from '@/features/sync/accountList'
import { isPhoneApp } from './phone'
import { useWebView, WebMap } from './WebMap'

/** The settings page "Accounts" in the browser: with a switch for this browser, and none for the others. */
export default function WebAccounts() {
  const view = useWebView()
  const phone = usePhone()
  const { places } = view
  const where = useMemo(
    (): Where => ({
      screens: [phone ? 'This phone' : isPhoneApp() ? 'This device' : 'This browser'],
      rows: listRows([places]),
      notices: (kind) => noticesOf([places], kind),
    }),
    [places, phone],
  )
  return <AccountsPage where={where} map={<WebMap view={view} />} />
}
