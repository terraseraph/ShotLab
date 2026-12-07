import { useSyncExternalStore } from 'react'

/** What the library filters look at (a ShotLab `Shot` fits; so does a phone gallery item). */
export interface Filterable {
  id: number
  rating: number
  flag: -1 | 0 | 1
  camera: string | null
  lens: string | null
  iso: number | null
  /** ms since epoch */
  capturedAt: number
}

/** Every field narrows the list; an empty / null field does nothing. */
export interface Criteria {
  minRating: number
  flag: 'any' | 'picks' | 'rejects' | 'unflagged'
  cameras: string[]
  lenses: string[]
  isoMin: number | null
  isoMax: number | null
  /** Capture day range, "YYYY-MM-DD" (inclusive), as a date input gives them. */
  from: string
  to: string
  edited: 'any' | 'edited' | 'unedited'
  /** Album id: only photos listed in that album. */
  album: string | null
}

export const NONE: Criteria = { minRating: 0, flag: 'any', cameras: [], lenses: [], isoMin: null, isoMax: null, from: '', to: '', edited: 'any', album: null }

/** What the filter can also ask about a photo: is it edited, and which album keys is it in. */
export interface Context {
  edited?: (s: Filterable) => boolean
  /** Stable key of a photo (see marksKey), for the album filter. */
  keyOf?: (s: Filterable) => string | undefined
  /** The chosen album's keys. */
  albumKeys?: Set<string> | null
}

const dayStart = (d: string): number => new Date(d + 'T00:00:00').getTime()
const dayEnd = (d: string): number => new Date(d + 'T23:59:59.999').getTime()

/** Is one photo kept by the criteria? A photo whose camera / ISO / date is not known yet is dropped by that criterion. */
export function matches(s: Filterable, c: Criteria, ctx: Context = {}): boolean {
  if (s.rating < c.minRating) return false
  if (c.flag === 'picks' && s.flag !== 1) return false
  if (c.flag === 'rejects' && s.flag !== -1) return false
  if (c.flag === 'unflagged' && s.flag !== 0) return false
  if (c.cameras.length && !(s.camera && c.cameras.includes(s.camera))) return false
  if (c.lenses.length && !(s.lens && c.lenses.includes(s.lens))) return false
  if (c.isoMin !== null && !(s.iso !== null && s.iso >= c.isoMin)) return false
  if (c.isoMax !== null && !(s.iso !== null && s.iso <= c.isoMax)) return false
  if (c.from && !(s.capturedAt >= dayStart(c.from))) return false
  if (c.to && !(s.capturedAt <= dayEnd(c.to))) return false
  if (c.edited !== 'any') {
    const e = ctx.edited?.(s) ?? false
    if (e !== (c.edited === 'edited')) return false
  }
  if (c.album !== null) {
    const k = ctx.keyOf?.(s)
    if (!k || !ctx.albumKeys?.has(k)) return false
  }
  return true
}

export function filterShots<T extends Filterable>(shots: T[], c: Criteria, ctx: Context = {}): T[] {
  return isActive(c) ? shots.filter((s) => matches(s, c, ctx)) : shots
}

export const isActive = (c: Criteria): boolean => JSON.stringify(c) !== JSON.stringify(NONE)

/** The camera and lens names present, and the ISO span, for the filter's choices. */
export function facets(shots: Filterable[]): { cameras: string[]; lenses: string[]; iso: [number, number] | null } {
  const cams = new Set<string>()
  const lenses = new Set<string>()
  let lo = Infinity
  let hi = -Infinity
  for (const s of shots) {
    if (s.camera) cams.add(s.camera)
    if (s.lens) lenses.add(s.lens)
    if (s.iso !== null) {
      lo = Math.min(lo, s.iso)
      hi = Math.max(hi, s.iso)
    }
  }
  return { cameras: [...cams].sort(), lenses: [...lenses].sort(), iso: lo <= hi ? [lo, hi] : null }
}

/** One label per active field, with the criteria that clears just that field (for the removable chips). */
export function chips(c: Criteria, albumName?: (id: string) => string): { label: string; clear: Criteria }[] {
  const out: { label: string; clear: Criteria }[] = []
  const add = (label: string, patch: Partial<Criteria>): void => void out.push({ label, clear: { ...c, ...patch } })
  if (c.minRating) add(c.minRating === 5 ? '★5' : `★${c.minRating}+`, { minRating: 0 })
  if (c.flag !== 'any') add({ picks: 'Picks', rejects: 'Rejects', unflagged: 'Unflagged' }[c.flag], { flag: 'any' })
  if (c.cameras.length) add(c.cameras.join(', '), { cameras: [] })
  if (c.lenses.length) add(c.lenses.join(', '), { lenses: [] })
  if (c.isoMin !== null || c.isoMax !== null) add(`ISO ${c.isoMin ?? '…'}–${c.isoMax ?? '…'}`, { isoMin: null, isoMax: null })
  if (c.from || c.to) add(`${c.from || '…'} – ${c.to || '…'}`, { from: '', to: '' })
  if (c.edited !== 'any') add(c.edited === 'edited' ? 'Edited' : 'Not edited', { edited: 'any' })
  if (c.album !== null) add(`Album: ${albumName?.(c.album) ?? '…'}`, { album: null })
  return out
}

// The filter is shared by the editor strip and the library grid (one place, so they always agree).
let current: Criteria = NONE
const subs = new Set<() => void>()
export const getCriteria = (): Criteria => current
export function setCriteria(c: Criteria): void {
  current = c
  subs.forEach((f) => f())
}
export function useCriteria(): [Criteria, (c: Criteria) => void] {
  const c = useSyncExternalStore((cb) => (subs.add(cb), () => void subs.delete(cb)), getCriteria)
  return [c, setCriteria]
}
