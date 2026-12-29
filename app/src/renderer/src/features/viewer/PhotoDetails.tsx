import { useEffect, useState, type ReactNode } from 'react'
import type { Attachment } from '@/api/types'
import { displayName } from '@/lib/files'
import { dateLocale } from '@/lib/i18n'
import { formatBuild, formatFileSize } from '@/lib/time'
import { srcOf } from '../thread-parts/save'
import { readHead, readPhoto, shutter, type CameraData, type PhotoFile } from './photoFile'

const whole = new Intl.NumberFormat(dateLocale)
const oneDigit = new Intl.NumberFormat(dateLocale, { maximumFractionDigits: 1 })
const plain = (n: number): string => oneDigit.format(n)

type Read = { size: number; file: PhotoFile | null } | 'loading' | 'failed'

/** The technical details of a photo, beside it. What the file says itself comes from its start. */
export function PhotoDetails({ attachment }: { attachment: Attachment }) {
  const here = !attachment.state
  const url = here ? srcOf(attachment) : null
  const [read, setRead] = useState<Read>('loading')

  useEffect(() => {
    if (!url) return
    const stop = new AbortController()
    readHead(url, stop.signal)
      .then(({ head, size }) => setRead({ size, file: readPhoto(head) }))
      .catch(() => {
        if (!stop.signal.aborted) setRead('failed')
      })
    return () => stop.abort()
  }, [url])

  const done = typeof read === 'object' ? read : null
  return (
    <aside className="photo-details" aria-label="Photo details">
      <PhotoFacts attachment={attachment} size={done?.size} file={done?.file ?? null} />
      {here && read === 'failed' && <p>The rest could not be read from the photo.</p>}
      {!here && <p>The rest shows when the photo is here.</p>}
    </aside>
  )
}

export function PhotoFacts({
  attachment: a,
  size = a.size,
  file,
}: {
  attachment: Attachment
  size?: number
  file: PhotoFile | null
}) {
  const width = file?.width || a.width
  const height = file?.height || a.height
  const pixels = width && height ? (width * height) / 1_000_000 : 0
  const type = file?.format ?? /^image\/([a-z]+)/.exec(a.mime)?.[1]?.toUpperCase()
  return (
    <>
      <h3>Photo</h3>
      <dl>
        <Fact label="Name">{displayName(a.name)}</Fact>
        <Fact label="Type">{type}</Fact>
        <Fact label="Size" title={size ? `${whole.format(size)} bytes` : undefined}>
          {size ? formatFileSize(size) : null}
        </Fact>
        <Fact label="Dimensions">{width && height ? `${width} × ${height}` : null}</Fact>
        <Fact label="Resolution">{pixels >= 0.1 ? `${plain(pixels)} megapixels` : null}</Fact>
        <Fact
          label="Quality"
          title="Worked out from how strongly the photo was compressed when it was last saved"
        >
          {file?.lossless ? 'Lossless' : file?.quality ? `About ${file.quality} out of 100` : null}
        </Fact>
        <Fact label="Color depth">{file?.bits ? `${file.bits} bits per color` : null}</Fact>
      </dl>
      {file?.camera && <CameraFacts camera={file.camera} />}
      {file?.complete && !file.camera && (
        <p>This photo has no camera data. Many networks take it out when a photo is sent.</p>
      )}
    </>
  )
}

function CameraFacts({ camera: c }: { camera: CameraData }) {
  const exposure = [
    c.exposure && `${shutter(c.exposure, plain)} s`,
    c.aperture && `f/${plain(c.aperture)}`,
    c.iso && `ISO ${c.iso}`,
  ].filter(Boolean)
  return (
    <>
      <h3>Camera</h3>
      <dl>
        <Fact label="Taken">{c.takenAt ? formatBuild(c.takenAt) : null}</Fact>
        <Fact label="Device">{c.device && displayName(c.device)}</Fact>
        <Fact label="Lens">{c.lens && displayName(c.lens)}</Fact>
        <Fact label="Exposure">{exposure.join(' · ')}</Fact>
        <Fact label="Focal length">{c.focal ? `${plain(c.focal)} mm` : null}</Fact>
        <Fact label="Software">{c.software && displayName(c.software)}</Fact>
        <Fact label="Location">
          {c.place && `${c.place.lat.toFixed(5)}, ${c.place.lng.toFixed(5)}`}
        </Fact>
      </dl>
    </>
  )
}

/** One line, or nothing when it is not known. */
function Fact({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  if (!children) return null
  return (
    <div title={title}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}
