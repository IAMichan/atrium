import type { Identity } from '@/api/types'

/** The account whose photo the user chose for a person: the newest choice, or none for automatic. */
export function chosenPhoto(identities: readonly Identity[]): Identity | undefined {
  return identities
    .filter((i) => i.photo_at)
    .reduce<Identity | undefined>(
      (a, b) => (a && (a.photo_at ?? 0) >= (b.photo_at ?? 0) ? a : b),
      undefined,
    )
}
