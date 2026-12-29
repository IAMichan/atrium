/** What a photo says about itself in its first part, before the pixels. */
export interface PhotoFile {
  format: string
  width?: number
  height?: number
  /** Bits for each color of a pixel. */
  bits?: number
  /** 1 to 100, worked out from how strongly a JPEG was compressed when it was last saved. */
  quality?: number
  lossless?: boolean
  camera?: CameraData
  /** Everything before the pixels was read, so what is not here is not in the file. */
  complete?: boolean
}

export interface CameraData {
  device?: string
  lens?: string
  /** The clock of the camera, read as the time here: it seldom says in which time zone it was. */
  takenAt?: number
  /** In seconds. */
  exposure?: number
  aperture?: number
  iso?: number
  /** In millimeters, as on a 35 mm camera when the photo says so. */
  focal?: number
  software?: string
  place?: { lat: number; lng: number }
}

/** Enough for everything before the pixels, also with a color profile and a small preview in it. */
export const HEAD = 256 * 1024

/** The first part of a photo and the size of the whole file. */
export async function readHead(
  url: string,
  signal: AbortSignal,
): Promise<{ head: Uint8Array; size: number }> {
  // The photo may be cached from an <img>, without the header that lets a script read it.
  const response = await fetch(url, {
    headers: { Range: `bytes=0-${HEAD - 1}` },
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const head = new Uint8Array(await response.arrayBuffer())
  const size = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1]
  return { head, size: response.status === 206 && size ? Number(size) : head.length }
}

/** Reads the start of a photo. Null when it is not a kind that is known here. */
export function readPhoto(head: Uint8Array): PhotoFile | null {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const word = (at: number, length = 4): string =>
    String.fromCharCode(...head.subarray(at, at + length))
  if (view.byteLength < 16) return null
  if (view.getUint16(0) === 0xffd8) return jpeg(view, word)
  if (view.getUint32(0) === 0x89504e47) return png(view, word)
  if (word(0) === 'RIFF' && word(8) === 'WEBP') return webp(view, word)
  if (word(0, 3) === 'GIF')
    return { format: 'GIF', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  if (word(4) === 'ftyp') {
    const brand = word(8)
    if (brand === 'avif' || brand === 'avis') return { format: 'AVIF' }
    if (/^(hei|hev|mif1|msf1)/.test(brand)) return { format: 'HEIC' }
  }
  if (word(0, 2) === 'BM') return { format: 'BMP' }
  return null
}

type Word = (at: number, length?: number) => string

function jpeg(view: DataView, word: Word): PhotoFile {
  const file: PhotoFile = { format: 'JPEG' }
  let turned = false
  let at = 2
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) break
    const marker = view.getUint8(at + 1)
    // A marker may have more of these in front of it.
    if (marker === 0xff) {
      at++
      continue
    }
    // From here on there are pixels.
    if (marker === 0xda || marker === 0xd9) {
      file.complete = true
      break
    }
    const from = at + 4
    const end = at + 2 + view.getUint16(at + 2)
    if (end < from || end > view.byteLength) break
    if (marker === 0xdb) file.quality ??= qualityIn(view, from, end)
    else if (isFrame(marker) && end - from >= 5) {
      file.bits = view.getUint8(from)
      file.height = view.getUint16(from + 1)
      file.width = view.getUint16(from + 3)
    } else if (marker === 0xe1 && word(from, 6) === 'Exif\0\0') {
      const exif = readExif(view, from + 6, end)
      file.camera ??= exif?.camera
      turned ||= !!exif?.turned
    }
    at = end
  }
  if (turned) [file.width, file.height] = [file.height, file.width]
  return file
}

/** The part with the size: C0 to CF, except the three that are tables. */
const isFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc

/** The table for brightness from the JPEG standard, at quality 50 and in the order of the file. */
// prettier-ignore
const STANDARD = [
  16, 11, 12, 14, 12, 10, 16, 14, 13, 14, 18, 17, 16, 19, 24, 40,
  26, 24, 22, 22, 24, 49, 35, 37, 29, 40, 58, 51, 61, 60, 57, 51,
  56, 55, 64, 72, 92, 78, 64, 68, 87, 69, 55, 56, 80, 109, 81, 87,
  95, 98, 103, 104, 103, 62, 77, 113, 121, 112, 100, 120, 92, 101, 103, 99,
]

function qualityIn(view: DataView, from: number, end: number): number | undefined {
  for (let at = from; at < end;) {
    const wide = view.getUint8(at) >> 4 ? 2 : 1
    const id = view.getUint8(at) & 15
    if (at + 1 + 64 * wide > end) return undefined
    if (id === 0) {
      const start = at + 1
      return closestQuality(
        STANDARD.map((_, i) =>
          wide === 2 ? view.getUint16(start + i * 2) : view.getUint8(start + i),
        ),
      )
    }
    at += 1 + 64 * wide
  }
  return undefined
}

/**
 * A JPEG does not keep its quality, only the table that came from it. This is the quality whose
 * table is the most like it: exact for most programs, close for cameras with tables of their own.
 */
function closestQuality(table: number[]): number {
  let best = 1
  let least = Infinity
  for (let quality = 1; quality <= 100; quality++) {
    const scale = quality < 50 ? 5000 / quality : 200 - quality * 2
    const off = STANDARD.reduce((sum, value, i) => {
      const made = Math.min(255, Math.max(1, Math.floor((value * Math.floor(scale) + 50) / 100)))
      return sum + Math.abs(made - table[i]!)
    }, 0)
    if (off < least) [best, least] = [quality, off]
  }
  return best
}

function png(view: DataView, word: Word): PhotoFile {
  const file: PhotoFile = { format: 'PNG', lossless: true }
  let at = 8
  while (at + 8 <= view.byteLength) {
    const length = view.getUint32(at)
    const kind = word(at + 4)
    const from = at + 8
    if (from + length > view.byteLength) break
    if (kind === 'IHDR' && length >= 13) {
      file.width = view.getUint32(from)
      file.height = view.getUint32(from + 4)
      // With a palette these bits are the number of a color, and the color itself has 8.
      file.bits = view.getUint8(from + 9) === 3 ? 8 : view.getUint8(from + 8)
    } else if (kind === 'eXIf') file.camera = readExif(view, from, from + length)?.camera
    at = from + length + 4
  }
  return file
}

function webp(view: DataView, word: Word): PhotoFile {
  const file: PhotoFile = { format: 'WebP', bits: 8 }
  const three = (at: number): number => view.getUint16(at, true) | (view.getUint8(at + 2) << 16)
  let at = 12
  while (at + 18 <= view.byteLength) {
    const kind = word(at)
    const length = view.getUint32(at + 4, true)
    const from = at + 8
    if (kind === 'VP8X') {
      file.width = three(from + 4) + 1
      file.height = three(from + 7) + 1
    } else if (kind === 'VP8L') {
      const size = view.getUint32(from + 1, true)
      file.lossless = true
      file.width ??= (size & 0x3fff) + 1
      file.height ??= ((size >> 14) & 0x3fff) + 1
    } else if (kind === 'VP8 ') {
      file.width ??= view.getUint16(from + 6, true) & 0x3fff
      file.height ??= view.getUint16(from + 8, true) & 0x3fff
    } else if (kind === 'EXIF' && from + length <= view.byteLength) {
      const start = word(from, 6) === 'Exif\0\0' ? from + 6 : from
      file.camera = readExif(view, start, from + length)?.camera
    }
    at = from + length + (length % 2)
  }
  return file
}

type Tags = Map<number, { type: number; count: number; at: number }>

/** Bytes of one value, by its type. */
const WIDTHS: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }

/** It comes from strangers and can be damaged: whatever points outside of it counts as not there. */
function readExif(
  whole: DataView,
  from: number,
  end: number,
): { camera?: CameraData; turned: boolean } | null {
  const view = new DataView(whole.buffer, whole.byteOffset + from, end - from)
  if (view.byteLength < 8) return null
  const order = view.getUint16(0)
  if (order !== 0x4949 && order !== 0x4d4d) return null
  const little = order === 0x4949

  const tagsAt = (at: number | undefined): Tags => {
    const tags: Tags = new Map()
    if (!at || at + 2 > view.byteLength) return tags
    const count = view.getUint16(at, little)
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12
      if (entry + 12 > view.byteLength) break
      const type = view.getUint16(entry + 2, little)
      const values = view.getUint32(entry + 4, little)
      const bytes = (WIDTHS[type] ?? 0) * values
      const place = bytes > 4 ? view.getUint32(entry + 8, little) : entry + 8
      if (bytes > 0 && place + bytes <= view.byteLength)
        tags.set(view.getUint16(entry, little), { type, count: values, at: place })
    }
    return tags
  }
  const number = (tags: Tags, tag: number, nth = 0): number | undefined => {
    const it = tags.get(tag)
    if (!it || nth >= it.count) return undefined
    const at = it.at + nth * WIDTHS[it.type]!
    if (it.type === 3) return view.getUint16(at, little)
    if (it.type === 4) return view.getUint32(at, little)
    if (it.type !== 5) return undefined
    const value = view.getUint32(at, little) / view.getUint32(at + 4, little)
    return Number.isFinite(value) ? value : undefined
  }
  const positive = (tags: Tags, tag: number): number | undefined => number(tags, tag) || undefined
  const text = (tags: Tags, tag: number): string | undefined => {
    const it = tags.get(tag)
    if (it?.type !== 2) return undefined
    const bytes = new Uint8Array(view.buffer, view.byteOffset + it.at, Math.min(it.count, 100))
    return new TextDecoder().decode(bytes).split('\0')[0]!.trim() || undefined
  }

  const main = tagsAt(view.getUint32(4, little))
  const shot = tagsAt(number(main, 0x8769))
  const gps = tagsAt(number(main, 0x8825))
  const degrees = (tag: number, ref: number, negative: string): number | undefined => {
    const [d, m, s] = [0, 1, 2].map((nth) => number(gps, tag, nth))
    if (d === undefined) return undefined
    const value = d + (m ?? 0) / 60 + (s ?? 0) / 3600
    return text(gps, ref) === negative ? -value : value
  }
  const lat = degrees(2, 1, 'S')
  const lng = degrees(4, 3, 'W')
  const known =
    lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180

  const all: CameraData = {
    device: deviceName(text(main, 0x010f), text(main, 0x0110)),
    lens: text(shot, 0xa434),
    takenAt: cameraTime(text(shot, 0x9003)),
    exposure: positive(shot, 0x829a),
    aperture: positive(shot, 0x829d),
    iso: positive(shot, 0x8827),
    focal: positive(shot, 0xa405) ?? positive(shot, 0x920a),
    software: text(main, 0x0131),
    // Zero for both is what a camera writes that did not know where it was.
    place: known && (lat !== 0 || lng !== 0) ? { lat, lng } : undefined,
  }
  const some = Object.values(all).some((value) => value !== undefined)
  return { camera: some ? all : undefined, turned: (number(main, 0x0112) ?? 1) >= 5 }
}

/** "Canon" and "Canon EOS R6" is one name, "Apple" and "iPhone 15" are two. */
function deviceName(make?: string, model?: string): string | undefined {
  if (!make || !model) return model ?? make
  const brand = make.split(' ')[0]!.toLowerCase()
  return model.toLowerCase().startsWith(brand) ? model : `${make} ${model}`
}

/** "2026:11:14 10:32:05". */
function cameraTime(text?: string): number | undefined {
  const parts = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text ?? '')
  if (!parts || Number(parts[1]) < 1900) return undefined
  const [y, mo, d, h, mi, s] = parts.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  return new Date(y, mo - 1, d, h, mi, s).getTime()
}

/** "1/120" for a short time and "2.5" for a long one, in seconds. */
export const shutter = (seconds: number, format: (n: number) => string): string =>
  seconds < 0.3 ? `1/${Math.round(1 / seconds)}` : format(seconds)
