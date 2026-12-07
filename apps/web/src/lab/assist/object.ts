/**
 * "Describe it": the model names a thing ("the red chair") and gives a box and a few points on it; the app turns that into
 * an object-selection area (SAM prompts) or, when the Object model isn't on the device, a plain tap selection. Pure
 * helpers, no browser APIs, so they're easy to test.
 *
 * Coordinates: the AI preview is the whole photo (no crop, no rotation: assist.ts preview() draws it without the
 * geometry view), 0..1 left to right and top to bottom, the same as the pins and every area's taps. So preview
 * coordinates ARE normalised source coordinates and are used as they are.
 */
import type { AreaMask, AreaObj } from '@shared/grade'

export interface ObjectPick {
  label: string
  box: [number, number, number, number]
  /** 1-3 points on the thing. */
  pos: [number, number][]
  /** 0-3 points on neighbours that must stay out. */
  neg: [number, number][]
}

/** A box smaller than this share of the photo is a guess at a speck; bigger is "everything" (no object at all). */
export const BOX_MIN = 0.02
export const BOX_MAX = 0.98

const c01 = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v)
  return Number.isFinite(n) ? Math.min(1, Math.max(0, Math.round(n * 1000) / 1000)) : null
}
const points = (v: unknown, max: number): [number, number][] =>
  (Array.isArray(v) ? v : []).flatMap((p): [number, number][] => {
    const x = Array.isArray(p) ? c01(p[0]) : null, y = Array.isArray(p) ? c01(p[1]) : null
    return x === null || y === null ? [] : [[x, y]]
  }).slice(0, max)

/** The model's box and points, clamped to the photo; null when there's no usable object (so the caller says so). */
export function cleanPick(v: unknown): ObjectPick | null {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  if (!o || !Array.isArray(o.box) || o.box.length !== 4) return null
  const b = o.box.map(c01)
  if (b.some((n) => n === null)) return null
  const [x0, y0, x1, y1] = [Math.min(b[0]!, b[2]!), Math.min(b[1]!, b[3]!), Math.max(b[0]!, b[2]!), Math.max(b[1]!, b[3]!)]
  const area = (x1 - x0) * (y1 - y0)
  if (area < BOX_MIN || area > BOX_MAX) return null
  const pos = points(o.pos, 3)
  if (!pos.length) return null
  return { label: String(o.label ?? '').slice(0, 60), box: [x0, y0, x1, y1], pos, neg: points(o.neg, 3) }
}

/** The area's mask: object prompts when the model is on the device, otherwise taps on the positive points. */
export function pickMask(p: ObjectPick, model: string | null): AreaMask {
  if (!model) return { taps: p.pos.map(([x, y]) => [x, y] as [number, number]), sens: 50 }
  const obj: AreaObj = { m: model, pts: [...p.pos.map(([x, y]): [number, number, number] => [x, y, 1]), ...p.neg.map(([x, y]): [number, number, number] => [x, y, 0])], box: p.box }
  return { obj }
}

/** A request that is only about picking something ("select the red chair"): worth asking the model with no pin placed. */
export const wantsObject = (note: string): boolean => /^\s*(please\s+)?(select|mask|isolate|cut\s*out|outline)\b/i.test(note)

/** What to tell when the description gave nothing usable. */
export const notFound = (label: string): string => `Couldn't find '${label.trim() || 'that'}': tap it instead.`
