import { useEffect, useState } from 'react'
import { getClient } from '@/api/session'
import type { Typed, TypedSettings } from '@/api/types'
import { useStore } from '@/store'

const NONE: Typed[] = []

let settingsCache: { key: string; promise: Promise<TypedSettings> } | null = null
const typedCache = new Map<string, { key: string; list: Typed[] }>()

/** Shared typed-settings lookup per session epoch + settings version. */
export function readTypedSettings(epoch: number, settingsVersion: number): Promise<TypedSettings> {
  const key = `${epoch}:${settingsVersion}`
  if (settingsCache?.key === key) return settingsCache.promise
  const promise = getClient()
    .typedSettings()
    .catch((err) => {
      if (settingsCache?.key === key) settingsCache = null
      throw err
    })
  settingsCache = { key, promise }
  return promise
}

function cachedFor(ids: string[], epoch: number, versions: Record<string, number>): Typed[] | null {
  const lists: Typed[][] = []
  for (const id of ids) {
    const k = `${epoch}:${versions[id] ?? 0}`
    const hit = typedCache.get(id)
    if (!hit || hit.key !== k) return null
    lists.push(hit.list)
  }
  const merged = lists.flat().sort((a, b) => a.to - b.to)
  return merged.length > 0 ? merged : NONE
}

/** Who began to write in these chats and sent nothing, oldest first. Empty while that is off. */
export function useTyped(chatIds: string[]): Typed[] {
  const key = chatIds.join(',')
  const epoch = useStore((s) => s.epoch)
  const settingsVersion = useStore((s) => s.typedVersions[''] ?? 0)
  const version = useStore((s) =>
    ['', ...chatIds].reduce((n, id) => n + (s.typedVersions[id] ?? 0), 0),
  )
  const [found, setFound] = useState<{ key: string; list: Typed[] }>(() => {
    const ids = key.split(',').filter(Boolean)
    const hit = ids.length ? cachedFor(ids, epoch, useStore.getState().typedVersions) : NONE
    return hit ? { key, list: hit } : { key: '', list: NONE }
  })
  useEffect(() => {
    let live = true
    const ids = key.split(',').filter(Boolean)
    if (ids.length === 0) return
    const versions = useStore.getState().typedVersions
    const hit = cachedFor(ids, epoch, versions)
    if (hit) {
      setFound({ key, list: hit })
      return
    }
    void readTypedSettings(epoch, settingsVersion)
      .then((settings) => {
        if (!live) return
        if (!settings.on) {
          for (const id of ids)
            typedCache.set(id, { key: `${epoch}:${versions[id] ?? 0}`, list: NONE })
          setFound({ key, list: NONE })
          return
        }
        return Promise.all(
          ids.map(async (id) => {
            const k = `${epoch}:${versions[id] ?? 0}`
            const existing = typedCache.get(id)
            if (existing?.key === k) return existing.list
            const list = await getClient().typed(id)
            typedCache.set(id, { key: k, list: list.length > 0 ? list : NONE })
            return list
          }),
        ).then((lists) => {
          if (!live) return
          const list = lists.flat().sort((a, b) => a.to - b.to)
          setFound({ key, list: list.length > 0 ? list : NONE })
        })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [key, version, epoch, settingsVersion])
  return found.key === key ? found.list : NONE
}
