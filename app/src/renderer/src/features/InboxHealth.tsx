import { withPlaces } from '@/lib/places'
import { useNow } from '@/hooks/useNow'
import { useLasting } from '@/hooks/useLasting'
import { useOnline } from '@/hooks/useOnline'
import { td } from '@/lib/i18n'
import { healthLines } from '@/lib/health'
import { useStore } from '@/store'
import { showPlace, useOtherComputer } from './sync/elsewhere'

/** Connecting mostly takes less. A line that comes and goes only moves the list. */
const AWAY_MS = 2500
/** By then it is not just slow: the computer is off, or the phone has no connection that works. */
const GONE_MS = 15_000

export function Health() {
  const elsewhere = useOtherComputer()
  const accounts = useStore((s) => s.accounts)
  const networks = useStore((s) => s.networks)
  const streamOpen = useStore((s) => s.streamOpen)
  const hosted = useStore((s) => s.health?.always_on)
  const loaded = useStore((s) => s.loaded)
  const copied = useStore((s) => s.copied !== null)
  const online = useOnline()
  const away = useLasting(!streamOpen, AWAY_MS)
  const gone = useLasting(!streamOpen, GONE_MS)
  const now = useNow()
  if (!loaded) return null
  const lines = healthLines(Object.values(accounts), networks, now)
  const { reconnectAccount, showToast, signIn: signInTo } = useStore.getState()

  return (
    <div className="inbox-health" role="status">
      {!online && (
        <span>
          <span className="status-dot warn" /> You are offline. Messages wait until you are back.
        </span>
      )}
      {online && away && (
        <span>
          <span className="status-dot syncing" />{' '}
          {copied
            ? gone
              ? 'No connection right now. Trying again…'
              : 'Connecting…'
            : hosted
              ? 'The Cloud cannot be reached. Trying again…'
              : elsewhere
                ? 'Your computer cannot be reached. Trying again…'
                : 'Reconnecting…'}
        </span>
      )}
      {lines.map((line) => {
        const account = accounts[line.accountId]
        const state = account?.state
        const signIn = state === 'bad_credentials' || state === 'logged_out'
        return (
          <span key={line.accountId} title={td(withPlaces(account?.state_message ?? ''))}>
            <span className={`status-dot ${line.level}`} />
            <span className={line.reason ? undefined : 'truncate'}>{line.text}</span>
            {line.place && (
              <button className="link-btn" onClick={() => void showPlace(line.place!)}>
                Show these chats
              </button>
            )}
            {line.reconnect && (
              <button
                className="link-btn"
                onClick={() =>
                  signIn
                    ? account && signInTo(account.network, account)
                    : void reconnectAccount(line.accountId).catch(() =>
                        showToast('Could not reconnect', { tone: 'error' }),
                      )
                }
              >
                {signIn ? 'Sign in' : 'Reconnect'}
              </button>
            )}
          </span>
        )
      })}
    </div>
  )
}
