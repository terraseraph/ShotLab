// ShotLab: small thumbnails for the library, kept in this browser so a photo seen once never has to be read and
// decoded whole again just to show a 100 px tile. That matters most on phones: a camera JPEG is 5-10 MB, and on
// Android every read from a folder goes through the slow storage framework.
import type { PhotoEntry, PhotoSource } from '@shotlab/sources'
import { idb } from './idb'
import { smallThumb } from './recents'

const MAX = 2000
const INDEX = 'thumb-index'
const key = (k: string): string => 'thumb:' + k

/** The same file in a later session (source ids are per session, so they're not part of it). */
export function thumbKey(src: PhotoSource, p: PhotoEntry): string | null {
  if (p.size == null || p.modified == null) return null
  return `${src.kind}:${p.dir}/${p.name}:${p.size}:${p.modified}`
}

export const getThumb = (k: string): Promise<Blob | undefined> => idb.get<Blob>(key(k))

// The index (oldest first) is updated one write at a time, so parallel tiles don't overwrite each other's entries.
let indexQueue: Promise<unknown> = Promise.resolve()
export function putThumb(k: string, b: Blob): void {
  indexQueue = indexQueue
    .then(async () => {
      await idb.set(key(k), b)
      const list = ((await idb.get<string[]>(INDEX)) ?? []).filter((x) => x !== k)
      list.push(k)
      for (const old of list.splice(0, Math.max(0, list.length - MAX))) await idb.del(key(old))
      await idb.set(INDEX, list)
    })
    .catch(() => undefined)
}

// Making thumbnails: a few at a time, so a screenful of tiles doesn't starve the photo being opened in the editor.
const LIMIT = 3
let running = 0
const waiting: (() => void)[] = []
async function slot<T>(alive: () => boolean, job: () => Promise<T>): Promise<T | null> {
  if (running >= LIMIT) await new Promise<void>((r) => waiting.push(r))
  running++
  try {
    return alive() ? await job() : null // scrolled away while waiting: skip it
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** A small thumbnail for a photo: from this browser's cache, else made from `full` (then kept). */
export async function cachedThumb(src: PhotoSource, p: PhotoEntry, full: () => Promise<Blob | null>, alive: () => boolean): Promise<Blob | null> {
  const k = thumbKey(src, p)
  if (k) {
    const hit = await getThumb(k).catch(() => undefined)
    if (hit) return hit
  }
  return slot(alive, async () => {
    const img = await full()
    if (!img) return null
    const t = (await smallThumb(img)) ?? img
    if (k && t !== img) putThumb(k, t)
    return t
  })
}
