import { useSyncExternalStore } from 'react'
import { idb } from './idb'

/**
 * Albums: named lists of photo keys (the same stable keys as ratings, see marksKey). They hold references, never
 * copies, and never delete anything: a key whose photo is not open or is gone just counts as "missing".
 * Stored in IndexedDB under `albums`.
 */
export interface Album {
  id: string
  name: string
  keys: string[]
}

let list: Album[] = []
const subs = new Set<() => void>()
let loaded: Promise<void> | null = null

const commit = (next: Album[]): void => {
  list = next
  void idb.set('albums', next)
  subs.forEach((f) => f())
}

/** Load the saved albums once. */
export function loadAlbums(): Promise<void> {
  loaded ??= idb.get<Album[]>('albums').then((a) => {
    if (a) list = a
    subs.forEach((f) => f())
  })
  return loaded
}

export const albums = (): Album[] => list
export function useAlbums(): Album[] {
  void loadAlbums()
  return useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), albums)
}

export function createAlbum(name: string, keys: string[] = []): Album {
  const a: Album = { id: Math.random().toString(36).slice(2, 10), name: name.trim() || 'Untitled', keys: [...new Set(keys)] }
  commit([...list, a])
  return a
}
export const renameAlbum = (id: string, name: string): void => commit(list.map((a) => (a.id === id && name.trim() ? { ...a, name: name.trim() } : a)))
export const deleteAlbum = (id: string): void => commit(list.filter((a) => a.id !== id))
export const addToAlbum = (id: string, keys: string[]): void => commit(list.map((a) => (a.id === id ? { ...a, keys: [...new Set([...a.keys, ...keys])] } : a)))
export const removeFromAlbum = (id: string, keys: string[]): void => commit(list.map((a) => (a.id === id ? { ...a, keys: a.keys.filter((k) => !keys.includes(k)) } : a)))

/** How many of the album's photos are not among the `present` keys. */
export const missing = (a: Album, present: Set<string>): number => a.keys.filter((k) => !present.has(k)).length
