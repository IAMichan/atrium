import { Tick } from '@/components/Tick'
import { AccountAvatar } from '@/components/AccountAvatar'
import { viaName } from '@/lib/accounts'
import {
  Archive,
  ArchiveRestore,
  ArrowDownToLine,
  BellOff,
  ChevronLeft,
  ChevronRight,
  Check,
  CheckCheck,
  Eye,
  ListFilter,
  LockKeyhole,
  Mail,
  MailOpen,
  Megaphone,
  PenLine,
  Reply,
  UserPlus,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Popover } from '@/components/Popover'
import { hasLocked } from '@/lib/chatList'
import { type Conversation, type InboxTab } from '@/lib/merge'
import { networkInfo } from '@/lib/networks'
import { useStore } from '@/store'
import { selectedConversations } from '@/store/selectors'

export const MORE: { id: InboxTab; label: string; icon: LucideIcon }[] = [
  { id: 'groups', label: 'Groups', icon: Users },
  { id: 'channels', label: 'Channels', icon: Megaphone },
  { id: 'drafts', label: 'Drafts', icon: PenLine },
  { id: 'unanswered', label: 'Unanswered', icon: Reply },
  { id: 'low', label: 'Low priority', icon: ArrowDownToLine },
  { id: 'requests', label: 'Requests', icon: UserPlus },
  { id: 'archived', label: 'Archived', icon: Archive },
  { id: 'locked', label: 'Locked chats', icon: LockKeyhole },
]

/** Takes the place of the tabs while chats are selected. */
export function SelectionBar({ visible }: { visible: Conversation[] }) {
  const selected = useStore((s) => s.selected)
  const { changeSelected, clearSelection } = useStore.getState()
  const picked = selectedConversations(visible, selected)
  const archived = picked.length > 0 && picked.every((c) => c.archived)
  const muted = picked.length > 0 && picked.every((c) => c.muted)
  const archiveLabel = archived ? 'Move to inbox' : 'Archive'
  const muteLabel = muted ? 'Unmute' : 'Mute'
  return (
    <div className="select-bar" role="toolbar" aria-label="Selected chats">
      <span role="status">{picked.length} selected</span>
      <button
        className="icon-btn small"
        aria-label="Mark as read"
        title="Mark as read"
        disabled={picked.every((c) => c.unread === 0)}
        onClick={() => changeSelected('read')}
      >
        <MailOpen size={16} />
      </button>
      <button
        className="icon-btn small"
        aria-label={muteLabel}
        title={muteLabel}
        onClick={() => changeSelected('mute')}
      >
        <BellOff size={16} />
      </button>
      <button
        className="icon-btn small"
        aria-label={archiveLabel}
        title={archiveLabel}
        onClick={() => changeSelected('archive')}
      >
        {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
      </button>
      <button
        className="icon-btn small"
        aria-label="Clear selection"
        title="Clear selection (Esc)"
        onClick={clearSelection}
      >
        <X size={16} />
      </button>
    </div>
  )
}

export function FilterMenu({
  counts,
}: {
  counts: { requests: number; low: number; drafts: number }
}) {
  const tab = useStore((s) => s.tab)
  const accounts = useStore((s) => s.accounts)
  const networks = useStore((s) => s.networks)
  const hiddenAccounts = useStore((s) => s.prefs.hiddenAccounts)
  const hasMail = useStore((s) => s.mail.boxes.length > 0)
  const mailInInbox = useStore((s) => s.prefs.mailInInbox)
  const { setTab, archiveRead, readAll, toggleAccountHidden, setPref } = useStore.getState()
  const inboxes = Object.values(accounts)
    .map((a) => ({
      id: a.id,
      name: viaName(accounts, a.id, networkInfo(networks, a.network).name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  /** The menu shows which accounts are in All chats, instead of the filters. */
  const [choosing, setChoosing] = useState(false)
  const total = inboxes.length + (hasMail ? 1 : 0)
  const showing =
    inboxes.filter((a) => !hiddenAccounts.includes(a.id)).length + (hasMail && mailInInbox ? 1 : 0)
  const active = MORE.find((m) => m.id === tab)
  const anyLocked = useStore((s) => hasLocked(s.chats))
  const hints: Partial<Record<InboxTab, number>> = {
    requests: counts.requests,
    low: counts.low,
    drafts: counts.drafts,
  }
  const canTidy = ['all', 'unread', 'people', 'groups', 'channels', 'unanswered', 'low'].includes(
    tab,
  )
  return (
    <Popover
      label="More filters"
      align="end"
      trigger={(p) => (
        <button
          className="tab-more"
          aria-pressed={!!active}
          aria-label={active ? `Filter: ${active.label}` : 'More filters'}
          title="More filters"
          {...p}
          onClick={() => {
            setChoosing(false)
            p.onClick()
          }}
        >
          {active ? (
            <>
              <active.icon size={14} aria-hidden="true" /> <span>{active.label}</span>
            </>
          ) : (
            <ListFilter size={15} aria-hidden="true" />
          )}
        </button>
      )}
    >
      {(close) =>
        choosing ? (
          <>
            <button className="menu-item menu-back" autoFocus onClick={() => setChoosing(false)}>
              <ChevronLeft size={15} aria-hidden="true" />
              <span>Show in All chats</span>
            </button>
            <div className="menu-inboxes scroll" role="group" aria-label="Show in All chats">
              {hasMail && (
                <button
                  className="menu-item"
                  aria-pressed={mailInInbox}
                  onClick={() => setPref('mailInInbox', !mailInInbox)}
                >
                  <Mail size={16} aria-hidden="true" />
                  <span className="truncate">Mail</span>
                  {mailInInbox && <Check size={14} className="menu-check" aria-hidden="true" />}
                  <Tick />
                </button>
              )}
              {inboxes.map(({ id, name }) => {
                const shown = !hiddenAccounts.includes(id)
                return (
                  <button
                    key={id}
                    className="menu-item"
                    aria-pressed={shown}
                    onClick={() => toggleAccountHidden(id)}
                  >
                    <AccountAvatar accountId={id} size={22} />
                    <span className="truncate">{name}</span>
                    {shown && <Check size={14} className="menu-check" aria-hidden="true" />}
                    <Tick />
                  </button>
                )
              })}
            </div>
          </>
        ) : (
          <>
            {MORE.filter((m) => m.id !== 'locked' || anyLocked || tab === 'locked').map(
              ({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  className="menu-item"
                  aria-pressed={tab === id}
                  onClick={() => {
                    close()
                    setTab(tab === id ? 'all' : id)
                  }}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span>{label}</span>
                  {tab === id ? (
                    <Check size={14} className="menu-check" aria-hidden="true" />
                  ) : (
                    !!hints[id] && <span className="hint">{hints[id]}</span>
                  )}
                  <Tick />
                </button>
              ),
            )}
            <div className="menu-sep" role="separator" />
            <button
              className="menu-item"
              disabled={!canTidy}
              onClick={() => {
                close()
                archiveRead()
              }}
            >
              <Archive size={15} aria-hidden="true" />
              <span>Archive all read</span>
            </button>
            <button
              className="menu-item"
              onClick={() => {
                close()
                readAll()
              }}
            >
              <CheckCheck size={15} aria-hidden="true" />
              <span>Mark all as read</span>
            </button>
            {total > 0 && (
              <>
                <div className="menu-sep" role="separator" />
                <button className="menu-item" onClick={() => setChoosing(true)}>
                  <Eye size={15} aria-hidden="true" />
                  <span>Show in All chats</span>
                  <span className="hint">{`${showing} of ${total}`}</span>
                  <ChevronRight size={14} className="menu-next" aria-hidden="true" />
                </button>
              </>
            )}
          </>
        )
      }
    </Popover>
  )
}
