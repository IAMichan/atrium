import { ImageOff, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Attachment } from '@/api/types'
import { useStore } from '@/store'
import { clamp, formatDuration } from './format'
import { useLoadAgain } from './loadAgain'
import { LateSpinner } from './Placeholder'
import { playAlone, stopped } from './playing'
import { srcOf } from './save'
import { VideoPoster } from './VideoPoster'

/** How wide the circle is, in CSS pixels. */
export const ROUND = 220

/** A video message: a circle that plays in the chat itself, with sound, and pauses at a press. */
export function RoundVideo({ attachment: a }: { attachment: Attachment }) {
  const video = useRef<HTMLVideoElement>(null)
  const { broken, gaveUp, failed, loadAgain } = useLoadAgain()
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [time, setTime] = useState(0)
  const [measured, setMeasured] = useState(0)
  // The poster stays until there is a frame to show, and comes back at the end.
  const [shown, setShown] = useState(false)
  const length = a.duration_ms ? a.duration_ms / 1000 : measured
  const progress = length > 0 ? clamp(time / length, 0, 1) : 0

  useEffect(() => {
    const el = video.current
    return () => stopped(el)
  }, [])

  const toggle = (): void => {
    const el = video.current
    if (!el) return
    if (!el.paused) return el.pause()
    // Within the press itself: a phone browser refuses sound after it.
    el.play().catch((error: unknown) => {
      setBusy(false)
      // Paused again before it could start.
      if (error instanceof DOMException && error.name === 'AbortError') return
      useStore.getState().showToast('This video could not be played.', { tone: 'error' })
    })
  }

  return (
    <button
      type="button"
      className="media round"
      data-attachment={a.id}
      style={{ width: ROUND }}
      aria-label={gaveUp ? 'Try again' : on ? 'Pause video message' : 'Play video message'}
      aria-busy={busy || undefined}
      onClick={gaveUp ? loadAgain : toggle}
    >
      <video
        ref={video}
        className={shown ? undefined : 'unseen'}
        src={srcOf(a)}
        preload="none"
        playsInline
        onPlay={(e) => {
          playAlone(e.currentTarget)
          setOn(true)
        }}
        onWaiting={() => setBusy(true)}
        onPlaying={() => {
          setBusy(false)
          setShown(true)
        }}
        onPause={() => {
          setOn(false)
          setBusy(false)
        }}
        onEnded={() => {
          setShown(false)
          setTime(0)
        }}
        onTimeUpdate={(e) => {
          if (!e.currentTarget.ended) setTime(e.currentTarget.currentTime)
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d)) setMeasured(d)
        }}
      />
      {gaveUp ? (
        <span className="media-broken">
          <ImageOff size={20} aria-hidden="true" />
          Not available
          <span className="media-again">Try again</span>
        </span>
      ) : (
        !shown && !broken && <VideoPoster attachment={a} width={ROUND} onError={failed} />
      )}
      {time > 0 && (
        <svg className="round-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r="48.5"
            pathLength="1"
            style={{ strokeDashoffset: 1 - progress }}
          />
        </svg>
      )}
      {busy && (
        <span className="media-waiting">
          <LateSpinner />
        </span>
      )}
      {!gaveUp && (
        <span className="media-play">
          {!on && <Play size={16} fill="currentColor" aria-hidden="true" />}
          {length > 0 && <span>{formatDuration(Math.max(0, length - time) * 1000)}</span>}
        </span>
      )}
    </button>
  )
}
