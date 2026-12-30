import { Plus } from 'lucide-react'
import type { SyncNetwork, SyncStatus } from '@/api/types'
import { getClient } from '@/api/session'
import { NetworkBadge } from '@/components/NetworkBadge'
import { networkInfo } from '@/lib/networks'
import { placeInText } from '@/lib/places'
import { useStore } from '@/store'
import { Group, Row } from '../settings-parts/kit'
import { attempt } from './attempt'
import { MailSignInRow } from './MailSync'

function connect(n: SyncNetwork): void {
  const state = useStore.getState()
  state.setView('add-account')
  const info = state.networks[n.network]
  const only = info && info.login_flows.length === 1 ? info.login_flows[0] : undefined
  if (only) void state.startLogin(n.network, only.id)
}

/** Networks and mailboxes of your other computers that are not on this one. */
export function ConnectHere({ status }: { status: SyncStatus }) {
  const networks = useStore((s) => s.networks)
  const todo = status.connect_here
  const boxes = status.mail_sign_in ?? []
  const left = todo.length + boxes.length
  const skipped = status.connect_skipped
  const setSkipped = (v: boolean): void => {
    void attempt(getClient().syncOptions({ connect_skipped: v }))
  }
  return (
    <>
      {left > 0 && !skipped && (
        <Group title="Also use these on this computer">
          {todo.map((n) => (
            <NetworkRow
              key={n.key}
              n={n}
              action={
                <button className="btn primary" type="button" onClick={() => connect(n)}>
                  <Plus size={14} aria-hidden="true" /> Connect
                </button>
              }
              networks={networks}
            />
          ))}
          {boxes.map((b) => (
            <MailSignInRow key={b.id} box={b} />
          ))}
          <Row
            title="Why this step?"
            hint="Network sign-ins never leave a computer, so each one links its networks itself. Message history comes from the networks, per computer, and what you get differs per network: some send history to a new computer, some only send new messages."
          >
            <button className="btn" type="button" onClick={() => setSkipped(true)}>
              Skip for now
            </button>
          </Row>
        </Group>
      )}
      {left > 0 && skipped && (
        <Group title="Also use these on this computer">
          <Row
            title={
              left === 1
                ? '1 network or mailbox is not connected here'
                : `${left} networks and mailboxes are not connected here`
            }
            hint="You skipped this. You can come back to it whenever you like."
          >
            <button className="btn" type="button" onClick={() => setSkipped(false)}>
              Show the list
            </button>
          </Row>
        </Group>
      )}
    </>
  )
}

function NetworkRow({
  n,
  action,
  networks,
}: {
  n: SyncNetwork
  action?: React.ReactNode
  networks: ReturnType<typeof useStore.getState>['networks']
}) {
  const info = networkInfo(networks, n.network)
  const where = connectedOn(n.devices)

  return (
    <div className="srow account">
      <NetworkBadge id={n.network} size={28} />
      <div className="srow-text">
        <b>
          {n.name || info.name}
          {n.handle ? ` (${n.handle})` : ''}
        </b>
        <span>{where}</span>
      </div>
      {action && <div className="srow-actions">{action}</div>}
    </div>
  )
}

/** "Connected on this computer and Laptop", from the names the core lists. */
function connectedOn(devices: string[]): string {
  const here = devices.includes('This computer')
  const others = devices.filter((d) => d !== 'This computer').map(placeInText)
  if (here && others.length === 0) return 'Connected on this computer'
  if (here) return `Connected on this computer and ${others.join(', ')}`
  if (others.length > 0) return `Connected on ${others.join(', ')}`
  return 'Not connected on any computer right now'
}
