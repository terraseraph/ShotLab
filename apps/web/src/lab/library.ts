import type { PhotoEntry, PhotoSource } from '@shotlab/sources'
import type { FileKind, Shot } from '../shot'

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

function toShot(id: number, p: PhotoEntry, label: string, flag: Shot['flag'] = 0): Shot {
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
    rating: 0,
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
  return photos.map((p) => {
    const key = `${p.dir}\u0000${p.id}`
    let id = idOf.get(key)
    if (id === undefined) {
      id = nextId++
      idOf.set(key, id)
    }
    const prev = byId.get(id)
    const shot = toShot(id, p, source.label, prev?.shot.flag)
    byId.set(id, { photo: p, shot })
    return shot
  })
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

/** Pick / reject flags are kept for the session for now (XMP ratings are on the roadmap). */
export function setFlag(ids: number[], flag: Shot['flag']): void {
  for (const id of ids) {
    const e = byId.get(id)
    if (e) e.shot = { ...e.shot, flag }
  }
}

export function shotOf(id: number): Shot | undefined {
  return byId.get(id)?.shot
}
