import type { GeoLocation } from '@/api/types'

const NUMBER = '(-?\\d{1,3}\\.\\d+)'
const PATTERNS = [
  new RegExp(`!3d${NUMBER}!4d${NUMBER}`),
  new RegExp(`[?&]mlat=${NUMBER}&mlon=${NUMBER}`),
  new RegExp(`[?&](?:q|ll|query|destination|center)=(?:loc:)?${NUMBER}(?:,|%2C)\\s*${NUMBER}`),
  new RegExp(`@${NUMBER},${NUMBER}`),
  new RegExp(`#map=\\d+/${NUMBER}/${NUMBER}`),
  new RegExp(`^\\s*(?:geo:)?${NUMBER}\\s*[,;\\s]\\s*${NUMBER}`),
]

/** Finds coordinates in a map link or in "52.37, 4.90". */
export function parseLocation(input: string): GeoLocation | null {
  for (const pattern of PATTERNS) {
    const match = pattern.exec(input)
    if (!match) continue
    const [lat, lng] = [Number(match[1]), Number(match[2])]
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
  }
  return null
}

export const MAPS = ['auto', 'apple', 'google', 'osm'] as const
/** Which map a person wants. Auto takes the one of the device where it has one. */
export type Maps = (typeof MAPS)[number]

/** The first two open in their app on a phone that has it. */
const search = (maps: Maps, q: string): string | null =>
  maps === 'apple'
    ? `https://maps.apple.com/?q=${q}`
    : maps === 'google'
      ? `https://www.google.com/maps/search/?api=1&query=${q}`
      : null

export function mapUrl({ lat, lng }: GeoLocation, maps: Maps = 'auto'): string {
  const own = search(maps, `${lat}%2C${lng}`)
  if (own) return own
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`
}

/** Not somewhere to go to: a meeting on the computer. */
const ONLINE =
  /^(?:online|video ?call|telefonisch|phone|(?:microsoft )?teams\b.*|zoom\b.*|google meet\b.*|webex\b.*|skype\b.*|jitsi\b.*)$/i

/** Where to look up a place that somebody wrote down; null when it is no place on a map. */
export function placeUrl(place: string, apple: boolean, maps: Maps = 'auto'): string | null {
  const text = place.replace(/\s+/g, ' ').trim()
  if (!text || /:\/\//.test(text) || ONLINE.test(text)) return null
  const q = encodeURIComponent(text)
  return (
    search(apple && maps === 'auto' ? 'apple' : maps, q) ??
    `https://www.openstreetmap.org/search?query=${q}`
  )
}
