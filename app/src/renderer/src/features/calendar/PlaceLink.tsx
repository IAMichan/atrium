import { isMac } from '@/lib/keys'
import { linkify } from '@/lib/links'
import { placeUrl } from '@/lib/location'
import { plainText } from '@/lib/richtext'
import { useStore } from '@/store'
import { isAppleTouch } from '@/web/installed'

/** Where something is, with a link to the map when it is somewhere to go to, or to a meeting online. */
export function PlaceLink({ place }: { place: string }) {
  const maps = useStore((s) => s.prefs.maps)
  const map = placeUrl(place, isMac || isAppleTouch(), maps)
  const parts = linkify(place.trim())
  const address = parts.length === 1 && parts[0]?.type === 'link'
  if (!map || address) return <bdi>{plainText(place)}</bdi>
  return (
    <a href={map} target="_blank" rel="noreferrer noopener" title="Show on the map">
      <bdi>{place}</bdi>
    </a>
  )
}
