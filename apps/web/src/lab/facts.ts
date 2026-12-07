import type { PhotoEntry, PhotoSource } from '@shotlab/sources'
import { idb } from './idb'
import { cameraOf } from './camera'
import { cameraName } from './exif'

/**
 * Camera, lens, ISO and capture time for the library filters, read in the background and cached in IndexedDB under
 * the same stable key as ratings (marks.ts), with a `facts:` prefix instead of `marks:`.
 * `null` fields mean "the file doesn't say"; a photo that was read once is not read again.
 */
export interface Facts {
  camera: string | null
  lens: string | null
  iso: number | null
  /** Capture time (ms), null when the file has none. */
  at: number | null
}

/** The facts key for a marks key (see marksKey in marks.ts). */
export const factsKey = (marks: string): string => 'facts:' + marks.replace(/^marks:/, '')

export const loadFacts = (marks: string): Promise<Facts | undefined> => idb.get<Facts>(factsKey(marks))

/** "2026-11-03 14:22:10" (camera local time) to ms. */
function parseDate(s?: string): number | null {
  const t = s ? new Date(s.replace(' ', 'T')).getTime() : NaN
  return Number.isFinite(t) ? t : null
}

/** Read one photo's facts from the file (JPEG: first 64 KB of EXIF; RAW: the decoder's info) and cache them. */
export async function readFacts(src: PhotoSource, p: PhotoEntry, marks: string): Promise<Facts> {
  // HEIC has no cheap path here, and videos carry no EXIF: record "unknown" so they are not retried.
  const skip = p.kind === 'video' || /\.(heic|heif)$/i.test(p.name)
  const c = skip ? {} : await cameraOf(src, p)
  const f: Facts = { camera: cameraName(c) || null, lens: c.lens ?? null, iso: c.iso ?? null, at: parseDate(c.date) }
  await idb.set(factsKey(marks), f)
  return f
}
