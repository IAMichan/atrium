import { Spinner } from '@/components/Spinner'
import { useEffect, useRef, useState } from 'react'
import { HtmlFrame } from '@/components/HtmlFrame'
import { readDocumentAway } from '@/lib/webDocumentAway'
import { StageError } from './StageError'

/** A Word, Excel, csv or text file in the browser version. */
export function WebDocumentFrame({
  load,
  name,
  onSave,
}: {
  load: () => Promise<Blob>
  name: string
  onSave: () => void
}) {
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const get = useRef(load)

  useEffect(() => {
    let live = true
    get
      .current()
      .then((blob) => readDocumentAway(blob, name))
      .then(
        (page) => live && setHtml(page),
        (e: unknown) =>
          live && setError((e instanceof Error && e.message) || 'Could not open this file'),
      )
    return () => {
      live = false
    }
  }, [name, attempt])

  if (error)
    return (
      <StageError
        text={error}
        onRetry={() => {
          setError('')
          setHtml(null)
          setAttempt((n) => n + 1)
        }}
        onSave={onSave}
      />
    )
  return (
    <div className="lightbox-stage document">
      {html === null ? (
        <Spinner label="Loading" />
      ) : (
        <HtmlFrame className="viewer-doc" html={html} title={name} />
      )}
    </div>
  )
}
