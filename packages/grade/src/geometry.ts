import type { Geometry } from './grade'

/**
 * Geometry as the GPU applies it: a 3x3 affine matrix (column-major, for a GLSL mat3) taking an output pixel's
 * normalised position (0..1, y down) to the source photo's normalised position, plus the output size in pixels.
 */
export interface GeoView {
  m: Float32Array
  w: number
  h: number
}

/** 'final': the cropped result. 'frame': the whole straightened frame (the crop tool). */
export type GeoMode = 'final' | 'frame'

type Rect = { x: number; y: number; w: number; h: number }
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
type M = [number, number, number, number, number, number] // row-major affine: [a b c; d e f; 0 0 1]

const mul = (p: M, q: M): M => [
  p[0] * q[0] + p[1] * q[3], p[0] * q[1] + p[1] * q[4], p[0] * q[2] + p[1] * q[5] + p[2],
  p[3] * q[0] + p[4] * q[3], p[3] * q[1] + p[4] * q[4], p[3] * q[2] + p[4] * q[5] + p[5]
]
const T = (x: number, y: number): M => [1, 0, x, 0, 1, y]
const S = (x: number, y: number): M => [x, 0, 0, 0, y, 0]
/** Clockwise by `a` radians on screen (y down). */
const R = (a: number): M => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0]
const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]]

/** Size of the photo after its quarter turns. */
export function orientedSize(g: Geometry | undefined, w: number, h: number): [number, number] {
  return (g?.rot ?? 0) % 2 ? [h, w] : [w, h]
}

/** Oriented (turned + mirrored) normalised position -> source normalised position. */
function unorient(g: Geometry | undefined): M {
  let m: M = [1, 0, 0, 0, 1, 0]
  // mirror (applied after the turns, so undone first)
  if (g?.flipH) m = mul([-1, 0, 1, 0, 1, 0], m)
  if (g?.flipV) m = mul([1, 0, 0, 0, -1, 1], m)
  // quarter turns clockwise: oriented q from source s is (1 - s.y, s.x) for one turn, so s = (q.y, 1 - q.x)
  const turn: M = [0, 1, 0, -1, 0, 1]
  for (let i = 0; i < (g?.rot ?? 0); i++) m = mul(turn, m)
  return m
}

/** Straightened-frame normalised position -> source normalised position. */
function frameToSource(g: Geometry | undefined, w: number, h: number): M {
  const [ow, oh] = orientedSize(g, w, h)
  const a = ((g?.angle ?? 0) * Math.PI) / 180
  // to centred pixels, undo the straighten, back to oriented 0..1, then undo turns and mirror
  return mul(unorient(g), mul(T(0.5, 0.5), mul(S(1 / ow, 1 / oh), mul(R(-a), mul(S(ow, oh), T(-0.5, -0.5))))))
}

export function isIdentity(g: Geometry | undefined): boolean {
  return !g || (!g.rot && !g.flipH && !g.flipV && !g.angle && !g.crop)
}

/** The GPU view for a photo of w x h; null = draw the photo as it is. */
export function geoView(g: Geometry | undefined, w: number, h: number, mode: GeoMode = 'final'): GeoView | null {
  const crop = mode === 'frame' ? FULL : g?.crop ?? FULL
  if (isIdentity(g) || (mode === 'frame' && !g!.rot && !g!.flipH && !g!.flipV && !g!.angle)) return null
  const [ow, oh] = orientedSize(g, w, h)
  const m = mul(frameToSource(g, w, h), mul(T(crop.x, crop.y), S(crop.w, crop.h)))
  return {
    // column-major mat3
    m: new Float32Array([m[0], m[3], 0, m[1], m[4], 0, m[2], m[5], 1]),
    w: Math.max(1, Math.round(crop.w * ow)),
    h: Math.max(1, Math.round(crop.h * oh))
  }
}

/**
 * Where the final frame is, for the vignette, when the canvas shows something else: 'frame' (the Crop tool's whole
 * straightened frame) or 'source' (the photo as it is, for the Local tool). A column-major mat3 from the canvas'
 * normalised position (y down) to the final output's; null when the canvas is the final output.
 */
export function vignetteMap(g: Geometry | undefined, w: number, h: number, mode: GeoMode | 'source'): Float32Array | null {
  if (mode === 'final' || isIdentity(g)) return null
  const col = (m: M): Float32Array => new Float32Array([m[0], m[3], 0, m[1], m[4], 0, m[2], m[5], 1])
  const c = g!.crop ?? FULL
  // straightened frame -> final output: undo the crop
  const fromFrame = mul(S(1 / c.w, 1 / c.h), T(-c.x, -c.y))
  if (mode === 'frame') return c === FULL ? null : col(fromFrame)
  // source -> final: invert frameToSource (affine), then undo the crop
  const f = frameToSource(g, w, h)
  const det = f[0] * f[4] - f[1] * f[3]
  if (Math.abs(det) < 1e-12) return null
  const inv: M = [f[4] / det, -f[1] / det, (f[1] * f[5] - f[4] * f[2]) / det, -f[3] / det, f[0] / det, (f[3] * f[2] - f[0] * f[5]) / det]
  return col(mul(fromFrame, inv))
}

/** Does the crop (in the straightened frame) only cover the photo, with no empty corners? */
function inside(g: Geometry | undefined, w: number, h: number, c: Rect): boolean {
  const m = frameToSource(g, w, h)
  const eps = 1e-6
  for (const [x, y] of [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]] as const) {
    const [sx, sy] = apply(m, x, y)
    if (sx < -eps || sy < -eps || sx > 1 + eps || sy > 1 + eps) return false
  }
  return true
}

/** Keep a crop inside the frame and off the empty corners a straighten leaves, shrinking it about its centre. */
export function fitCrop(g: Geometry | undefined, w: number, h: number, c: Rect): Rect {
  let r = { x: Math.max(0, c.x), y: Math.max(0, c.y), w: Math.min(1, c.w), h: Math.min(1, c.h) }
  r.x = Math.min(r.x, 1 - r.w)
  r.y = Math.min(r.y, 1 - r.h)
  if (inside(g, w, h, r)) return r
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2
  let lo = 0, hi = 1
  for (let i = 0; i < 24; i++) {
    const k = (lo + hi) / 2
    const t = { x: cx - (r.w * k) / 2, y: cy - (r.h * k) / 2, w: r.w * k, h: r.h * k }
    if (inside(g, w, h, t)) lo = k
    else hi = k
  }
  r = { x: cx - (r.w * lo) / 2, y: cy - (r.h * lo) / 2, w: r.w * lo, h: r.h * lo }
  return r
}

/** The largest crop of pixel aspect `aspect` (w/h) centred on the current crop's centre, fitted. */
export function cropForAspect(g: Geometry | undefined, w: number, h: number, aspect: number): Rect {
  const [ow, oh] = orientedSize(g, w, h)
  const c = g?.crop ?? FULL
  const frame = ow / oh
  // as large as the frame allows at this aspect, in normalised units
  const nw = aspect >= frame ? 1 : aspect / frame
  const nh = aspect >= frame ? frame / aspect : 1
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2
  return fitCrop(g, w, h, { x: Math.min(1 - nw, Math.max(0, cx - nw / 2)), y: Math.min(1 - nh, Math.max(0, cy - nh / 2)), w: nw, h: nh })
}

const clean = (g: Geometry): Geometry | undefined => {
  const out: Geometry = {}
  if (g.rot) out.rot = g.rot
  if (g.flipH) out.flipH = true
  if (g.flipV) out.flipV = true
  if (g.angle) out.angle = g.angle
  if (g.crop && (g.crop.x > 1e-4 || g.crop.y > 1e-4 || g.crop.w < 0.9999 || g.crop.h < 0.9999)) out.crop = g.crop
  if (g.aspect) out.aspect = g.aspect
  return Object.keys(out).length ? out : undefined
}

/** A quarter turn (1 = clockwise, -1 = anticlockwise) of what's on screen: crop and mirror turn with it. */
export function turn(g: Geometry | undefined, dir: 1 | -1): Geometry | undefined {
  const cur = g ?? {}
  const rot = ((((cur.rot ?? 0) + dir) % 4) + 4) % 4
  const c = cur.crop
  // A turn commutes with the straighten (both about the centre); turning a mirror swaps its axis
  // (turn . mirrorH = mirrorV . turn), and the crop turns with the frame.
  const crop = c ? (dir === 1 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w }) : undefined
  return clean({ ...cur, rot: (rot || undefined) as Geometry['rot'], flipH: cur.flipV, flipV: cur.flipH, crop, aspect: cur.aspect ? 1 / cur.aspect : undefined })
}

/** Mirror what's on screen, left-right ('h') or top-bottom ('v'). The straighten and the crop mirror with it. */
export function mirror(g: Geometry | undefined, axis: 'h' | 'v'): Geometry | undefined {
  const cur = g ?? {}
  const c = cur.crop
  // Mirrors apply after the turns, so a mirror on screen is a mirror of the oriented frame whatever the turn;
  // it reverses the straighten's direction (mirror . straighten(a) = straighten(-a) . mirror).
  return clean({
    ...cur,
    flipH: axis === 'h' ? (cur.flipH ? undefined : true) : cur.flipH,
    flipV: axis === 'v' ? (cur.flipV ? undefined : true) : cur.flipV,
    angle: cur.angle ? -cur.angle : undefined,
    crop: c ? (axis === 'h' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h }) : undefined
  })
}

/** Set the straighten angle, keeping the crop clear of the corners it opens up. */
export function straighten(g: Geometry | undefined, w: number, h: number, angle: number): Geometry | undefined {
  const next: Geometry = { ...(g ?? {}), angle: Math.max(-45, Math.min(45, angle)) || undefined }
  const base = g?.crop ?? FULL
  // Start from the crop as the user framed it at this aspect, so dragging the angle back restores it.
  const [ow, oh] = orientedSize(next, w, h)
  const aspect = next.aspect ?? (base.w * ow) / (base.h * oh)
  const fitted = next.angle ? fitCrop(next, w, h, cropForAspect({ ...next, crop: base }, w, h, aspect)) : base
  return clean({ ...next, crop: fitted })
}
