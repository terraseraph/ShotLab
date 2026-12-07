import type { PhotoEntry, PhotoSource } from '@shotlab/sources'
import type { FileKind, Shot } from '../shot'
import { loadMarks, marksKey, saveMarks } from './marks'
import { loadFacts, readFacts } from './facts'
import { idb } from './idb'

/**
 * The photos currently open, as ShotDrop-style `Shot`s with numeric ids (the shared editor UI keys everything by
 * number). Ids are stable for a photo while its source stays open.
 */
interface Entry {
  photo: PhotoEntry
  shot: Shot
}

let current: PhotoSource | null = null
const byId = new Map<number, Entry>()
const idOf = new Map<string, number>()
let nextId = 1

const fileKind = (p: PhotoEntry): FileKind => (p.kind === 'raw' ? 'raw' : p.kind === 'video' ? 'video' : 'jpeg')
const baseName = (n: string): string => n.replace(/\.[^.]+$/, '')

function toShot(id: number, p: PhotoEntry, label: string, rating = 0, flag: Shot['flag'] = 0): Shot {
  return {
    id,
    session: p.dir || label,
    name: baseName(p.name),
    capturedAt: p.modified ?? 0,
    importedAt: p.modified ?? 0,
    camera: null,
    lens: null,
    iso: null,
    shutter: null,
    aperture: null,
    focalLength: null,
    width: null,
    height: null,
    rating,
    flag,
    label: null,
    source: label,
    hasPreview: true,
    histogram: null,
    clipped: null,
    dark: null,
    sharpness: null,
    hash: null,
    faces: null,
    blink: null,
    files: [{ id, name: p.name, kind: fileKind(p), size: p.size ?? 0 }],
    edits: [],
    sync: {}
  }
}

/** Register a listing's photos; returns their shots in the same order. Switching source forgets the old one. */
export function register(source: PhotoSource, photos: PhotoEntry[]): Shot[] {
  if (source !== current) {
    current = source
    byId.clear()
    idOf.clear()
  }
  const fresh: number[] = []
  const shots = photos.map((p) => {
    const key = `${p.dir}\u0000${p.id}`
    let id = idOf.get(key)
    if (id === undefined) {
      id = nextId++
      idOf.set(key, id)
    }
    const prev = byId.get(id)
    if (!prev) fresh.push(id)
    const base = toShot(id, p, source.label, prev?.shot.rating, prev?.shot.flag)
    // facts read earlier for this photo stay (the listing is rebuilt on every refresh)
    const shot = prev ? { ...base, camera: prev.shot.camera, lens: prev.shot.lens, iso: prev.shot.iso, capturedAt: prev.shot.capturedAt } : base
    byId.set(id, { photo: p, shot })
    return shot
  })
  void loadSaved(source, fresh)
  void loadFacts_(source, fresh)
  return shots
}

const listeners = new Set<() => void>()
/** Called when saved ratings / flags arrive after a listing was shown (they load in the background). */
export function watchMarks(cb: () => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

/** Fill in saved marks for newly seen photos, a few at a time, then tell the UI once. */
async function loadSaved(src: PhotoSource, ids: number[]): Promise<void> {
  let next = 0
  let found = false
  const worker = async (): Promise<void> => {
    while (next < ids.length && current === src) {
      const id = ids[next++]!
      const e = byId.get(id)
      if (!e) continue
      const m = await loadMarks(src, e.photo)
      const now = byId.get(id)
      // a mark set by hand while this was loading wins
      if (m && now && current === src && now.shot.rating === 0 && now.shot.flag === 0) {
        now.shot = { ...now.shot, rating: m.rating, flag: m.flag }
        found = true
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker))
  if (found && current === src) listeners.forEach((f) => f())
}

/** Photos being read for facts: a few at a time, so a big folder (RAW especially) doesn't stall the page. */
const FACT_WORKERS = 3

/** Fill camera / lens / ISO / capture date: from the cache first, else read from the file. Notifies once per batch of news. */
async function loadFacts_(src: PhotoSource, ids: number[]): Promise<void> {
  let next = 0
  let changed = 0
  const flush = (): void => {
    if (changed && current === src) listeners.forEach((f) => f())
    changed = 0
  }
  const worker = async (): Promise<void> => {
    while (next < ids.length && current === src) {
      const e = byId.get(ids[next++]!)
      if (!e) continue
      const mk = marksKey(src, e.photo)
      try {
        const f = (await loadFacts(mk)) ?? (await readFacts(src, e.photo, mk))
        const now = byId.get(e.shot.id)
        if (now && current === src) {
          now.shot = { ...now.shot, camera: f.camera, lens: f.lens, iso: f.iso, capturedAt: f.at ?? now.shot.capturedAt }
          if (++changed >= 25) flush()
        }
      } catch {
        // unreadable or the source went away: try again next listing
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(FACT_WORKERS, ids.length) }, worker))
  flush()
}

/** A photo's stable key (as ratings use), for albums. Undefined when it is no longer open. */
export function keyOf(id: number): string | undefined {
  const e = byId.get(id)
  return e && current ? marksKey(current, e.photo) : undefined
}

/** Remember that a photo has (or no longer has) an edit, so the phone gallery can badge it without opening anything. */
export function markEdited(id: number, on: boolean): void {
  const k = keyOf(id)
  if (k) void (on ? idb.set('edited:' + k, true) : idb.del('edited:' + k))
}

export function source(): PhotoSource {
  if (!current) throw new Error('Nothing is open')
  return current
}

/** Like `entry`, but undefined instead of throwing (for rendering). */
export function maybeEntry(id: number): Entry | undefined {
  return byId.get(id)
}

export function entry(id: number): Entry {
  const e = byId.get(id)
  if (!e) throw new Error('That photo is no longer open')
  return e
}

/** A photo's identity for caches: its source, place, size and time (an edited-in-place file gets a new key). */
export function fileKey(src: PhotoSource, p: PhotoEntry): string {
  return `${src.id}:${p.dir}/${p.name}:${p.size ?? ''}:${p.modified ?? ''}`
}

export function allIds(): number[] {
  return [...byId.keys()]
}

/** Set stars and / or the pick flag on photos; kept across sessions (see marks.ts). */
export function setMarks(ids: number[], m: { rating?: number; flag?: Shot['flag'] }): void {
  for (const id of ids) {
    const e = byId.get(id)
    if (!e) continue
    const rating = m.rating === undefined ? e.shot.rating : Math.max(0, Math.min(5, Math.round(m.rating)))
    const flag = m.flag ?? e.shot.flag
    e.shot = { ...e.shot, rating, flag }
    saveMarks(current!, e.photo, { rating, flag })
  }
}

export const setFlag = (ids: number[], flag: Shot['flag']): void => setMarks(ids, { flag })

export function shotOf(id: number): Shot | undefined {
  return byId.get(id)?.shot
}
