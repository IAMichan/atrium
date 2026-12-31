import { Problem } from '@/components/Problem'
import { useEffect, useMemo, useState } from 'react'
import { getClient } from '@/api/session'
import type { Chat, Storage } from '@/api/types'
import { formatFileSize } from '@/lib/time'
import { saveBlob } from '@/lib/saveBlob'
import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { matches } from '../commands'
import { errorMessage } from '../dialogs/kit'
import { useOtherComputer } from '../sync/elsewhere'
import { BackupGroup } from './Backup'
import { Group, Row } from './kit'

/** Settings page "Storage and backup". */
export function DataSettings() {
  // A backup of made-up chats is of no use, and one that is put back there would be lost.
  const sample = useStore((s) => s.sample)
  return (
    <>
      <StorageGroup />
      {!sample && <BackupGroup />}
      <ExportGroup />
    </>
  )
}

function StorageGroup() {
  const elsewhere = useOtherComputer()
  const [storage, setStorage] = useState<Storage | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = (): void => {
    getClient()
      .storage()
      .then(setStorage)
      .catch(() => setError('Could not read the storage use.'))
  }
  useEffect(load, [])

  const clean = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const { freed_bytes } = await getClient().cleanStorage()
      setMessage(freed_bytes > 0 ? `Freed ${formatFileSize(freed_bytes)}.` : 'Nothing to clean up.')
      load()
    } catch (e) {
      setError(errorMessage(e, 'Could not clean up. Try again.'))
    }
    setBusy(false)
  }

  return (
    <Group title="Storage">
      <Row
        id="storage"
        title="Photos, videos and files"
        hint={
          storage
            ? elsewhere
              ? `${formatFileSize(storage.media_bytes)} on the computer with your chats, of which ${formatFileSize(storage.unused_bytes)} is no longer used by any message. Clean up in Atrium on that computer.`
              : isWebVersion
                ? `${formatFileSize(storage.media_bytes)} with your chats, of which ${formatFileSize(storage.unused_bytes)} is no longer used by any message.`
                : `${formatFileSize(storage.media_bytes)} on this computer, of which ${formatFileSize(storage.unused_bytes)} is no longer used by any message.`
            : error
              ? undefined
              : 'Reading…'
        }
      >
        {!elsewhere && (
          <button
            type="button"
            className="btn"
            disabled={busy || !storage || storage.unused_bytes === 0}
            onClick={() => void clean()}
          >
            {busy ? 'Cleaning…' : 'Clean up'}
          </button>
        )}
      </Row>
      {(message || error) && (
        <div className="srow">
          {error ? <Problem text={error} /> : <span className="fine">{message}</span>}
        </div>
      )}
    </Group>
  )
}

function ExportGroup() {
  const chats = useStore((s) => s.chats)
  const [query, setQuery] = useState('')
  const [chat, setChat] = useState<Chat | null>(null)
  const [format, setFormat] = useState<'txt' | 'json'>('txt')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const results = useMemo(
    () =>
      query.trim()
        ? Object.values(chats)
            .filter((c) => matches(query, c.title))
            .slice(0, 6)
        : [],
    [chats, query],
  )

  const run = async (): Promise<void> => {
    if (!chat) return
    setBusy(true)
    setError(null)
    try {
      const blob = await getClient().exportChat(chat.id, format)
      await saveBlob(blob, `${chat.title.replace(/[^\w -]+/g, '').trim() || 'chat'}.${format}`)
    } catch (e) {
      setError(errorMessage(e, 'Could not export. Try again.'))
    }
    setBusy(false)
  }

  return (
    <Group title="Export">
      <Row
        id="export"
        title="Export a chat"
        hint="Saves the messages of one chat as a file you can keep."
        stacked
      >
        {chat ? (
          <div className="secret">
            <span className="chip">{chat.title}</span>
            <button type="button" className="btn" onClick={() => setChat(null)}>
              Change
            </button>
          </div>
        ) : (
          <>
            <input
              className="input"
              aria-label="Find a chat to export"
              placeholder="Search for a chat…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {results.length > 0 && (
              <ul className="export-results">
                {results.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="menu-item" onClick={() => setChat(c)}>
                      <span className="truncate">{c.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <div className="secret">
          <select
            className="input select"
            aria-label="File type"
            value={format}
            onChange={(e) => setFormat(e.target.value as 'txt' | 'json')}
          >
            <option value="txt">Readable text (.txt)</option>
            <option value="json">All details (.json)</option>
          </select>
          <button type="button" className="btn" disabled={!chat || busy} onClick={() => void run()}>
            {busy ? 'Exporting…' : 'Export'}
          </button>
        </div>
        {error && <Problem text={error} />}
      </Row>
    </Group>
  )
}
