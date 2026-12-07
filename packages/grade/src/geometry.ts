import { LENS_DIST, lensR2, type Geometry, type Lens } from './grade'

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
/** Full 3x3 (row-major) for the perspective step; the affine helpers above stay for the turn / straighten / crop parts. */
type H = [number, number, number, number, number, number, number, number, number]
const h3 = (m: M): H => [m[0], m[1], m[2], m[3], m[4], m[5], 0, 0, 1]
const mul3 = (p: H, q: H): H => {
  const o = new Array(9).fill(0) as H
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = p[r * 3]! * q[c]! + p[r * 3 + 1]! * q[3 + c]! + p[r * 3 + 2]! * q[6 + c]!
  return o
}
/** Inverse of a 3x3 (row-major); null when it is singular. */
export function inv3(m: ArrayLike<number>): H | null {
  const [a, b, c, d, e, f, g, h, i] = m as unknown as H
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-14) return null
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
}
/** Map a point through a 3x3 (row-major) with the divide by z, as the shader does. z <= 0 (behind the camera) gives NaN. */
export function apply3(m: ArrayLike<number>, x: number, y: number): [number, number] {
  const z = m[6]! * x + m[7]! * y + m[8]!
  if (z <= 1e-9) return [NaN, NaN]
  return [(m[0]! * x + m[1]! * y + m[2]!) / z, (m[3]! * x + m[4]! * y + m[5]!) / z]
}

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

const hasPersp = (g: Geometry | undefined): boolean => {
  const p = g?.persp
  return !!p && (!!p.v || !!p.h || !!p.rot || !!p.asp || (p.sc !== undefined && p.sc !== 100))
}

/**
 * The perspective homography in centred pixels (straightened frame -> oriented photo), or null for none.
 * It is the inverse of the forward warp: keystone (a divide by 1 + h*x + v*y, in units of half the long edge), then the
 * aspect stretch (x by f, y by 1/f), then rotate, then scale.
 */
function perspective(g: Geometry | undefined, ow: number, oh: number): H | null {
  if (!hasPersp(g)) return null
  const p = g!.persp!
  const k = 0.3 // keystone 100 changes w by 30% at the photo's edge, so w stays well above 0 inside the photo
  const f = Math.pow(1.5, (p.asp ?? 0) / 100), a = ((p.rot ?? 0) * Math.PI) / 180, sc = (p.sc ?? 100) / 100
  const keystone: H = [1, 0, 0, 0, 1, 0, ((p.h ?? 0) / 100) * k, ((p.v ?? 0) / 100) * k, 1]
  const fwd = mul3(h3(S(sc, sc)), mul3(h3(R(a)), mul3(h3(S(f, 1 / f)), keystone)))
  const inv = inv3(fwd)
  if (!inv) return null
  const half = Math.max(ow, oh) / 2
  // pixels -> units, apply, units -> pixels
  return mul3(h3(S(half, half)), mul3(inv, h3(S(1 / half, 1 / half))))
}

/**
 * Straightened-frame normalised position -> source normalised position (a 3x3: divide by z).
 * Order from the frame outward: undo the straighten, then the perspective (so its axes stay the photo's own, as the
 * photo is seen after turns and mirror, and the straighten spins the corrected result), then undo turns and mirror.
 */
function frameToSource(g: Geometry | undefined, w: number, h: number): H {
  const [ow, oh] = orientedSize(g, w, h)
  const a = ((g?.angle ?? 0) * Math.PI) / 180
  // to centred pixels, undo the straighten (and perspective), back to oriented 0..1, then undo turns and mirror
  const px = perspective(g, ow, oh)
  const inner = h3(mul(R(-a), mul(S(ow, oh), T(-0.5, -0.5))))
  return mul3(h3(unorient(g)), mul3(h3(mul(T(0.5, 0.5), S(1 / ow, 1 / oh))), px ? mul3(px, inner) : inner))
}

/**
 * Lens distortion, the last step of the output -> source chain: a point in the (uncorrected-photo-sized) frame space is
 * moved radially, img = c + (p - c) * (1 + k * r^2), with r^2 = 0 at the centre and 1 at the corners (true pixel units).
 * k = -dist/100 * LENS_DIST, so a positive slider pulls the edges outward (corrects barrel). The shader does the same.
 * Areas, spots and strokes stay in uncorrected source coordinates, so these maps are what hit-testing needs.
 */
const lensK = (l: Lens | undefined): number => (l?.dist ? (-l.dist / 100) * LENS_DIST : 0)
export const hasLensDist = (l: Lens | undefined): boolean => !!l?.dist

/** Frame-space position -> uncorrected source position (identity when there is no distortion). NaN stays NaN. */
export function lensMap(l: Lens | undefined, w: number, h: number, x: number, y: number): [number, number] {
  const k = lensK(l)
  if (!k) return [x, y]
  const f = 1 + k * lensR2(x, y, w, h)
  return [0.5 + (x - 0.5) * f, 0.5 + (y - 0.5) * f]
}

/** The inverse of lensMap (source position -> frame space), by fixed-point iteration; k is small so it settles fast. */
export function lensUnmap(l: Lens | undefined, w: number, h: number, x: number, y: number): [number, number] {
  const k = lensK(l)
  if (!k) return [x, y]
  let qx = x, qy = y
  for (let i = 0; i < 40; i++) {
    const f = 1 + k * lensR2(qx, qy, w, h)
    const nx = 0.5 + (x - 0.5) / f, ny = 0.5 + (y - 0.5) / f
    if (Math.abs(nx - qx) + Math.abs(ny - qy) < 1e-10) return [nx, ny]
    qx = nx
    qy = ny
  }
  return [qx, qy]
}

export function isIdentity(g: Geometry | undefined): boolean {
  return !g || (!g.rot && !g.flipH && !g.flipV && !g.angle && !g.crop && !hasPersp(g))
}

/** A column-major GPU mat3 as a row-major 3x3. */
const rowMajor = (m: ArrayLike<number>): H => [m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!]

/**
 * A GPU view's matrix as the nearest plain affine (same layout, z row 0 0 1), fitted about the middle of the output.
 * For overlays that can only draw a flat transform: exact for turns / straighten / crop, a close fit near the middle
 * for perspective.
 */
export function affineOf(m: Float32Array): Float32Array {
  if (!m[2] && !m[5]) return m
  const r = rowMajor(m)
  const a = apply3(r, 0.75, 0.5), b = apply3(r, 0.25, 0.5), c = apply3(r, 0.5, 0.75), d = apply3(r, 0.5, 0.25), o = apply3(r, 0.5, 0.5)
  const A = (a[0] - b[0]) * 2, D = (a[1] - b[1]) * 2, B = (c[0] - d[0]) * 2, E = (c[1] - d[1]) * 2
  return new Float32Array([A, D, 0, B, E, 0, o[0] - 0.5 * A - 0.5 * B, o[1] - 0.5 * D - 0.5 * E, 1])
}

/** The GPU view for a photo of w x h; null = draw the photo as it is. */
export function geoView(g: Geometry | undefined, w: number, h: number, mode: GeoMode = 'final', lens?: Lens): GeoView | null {
  const crop = mode === 'frame' ? FULL : g?.crop ?? FULL
  // distortion is drawn by the same view (the shader applies it after the matrix), so it needs a view even for a plain photo
  if (!hasLensDist(lens) && (isIdentity(g) || (mode === 'frame' && !g!.rot && !g!.flipH && !g!.flipV && !g!.angle && !hasPersp(g)))) return null
  const [ow, oh] = orientedSize(g, w, h)
  const m = mul3(frameToSource(g, w, h), h3(mul(T(crop.x, crop.y), S(crop.w, crop.h))))
  return {
    // column-major mat3
    m: new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]),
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
  const col = (m: H): Float32Array => new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])
  const c = g!.crop ?? FULL
  // straightened frame -> final output: undo the crop
  const fromFrame = h3(mul(S(1 / c.w, 1 / c.h), T(-c.x, -c.y)))
  if (mode === 'frame') return c === FULL ? null : col(fromFrame)
  // source -> final: invert frameToSource (projective with a perspective), then undo the crop
  const inv = inv3(frameToSource(g, w, h))
  if (!inv) return null
  return col(mul3(fromFrame, inv))
}

/** Does the crop (in the straightened frame) only cover the photo, with no empty corners? */
function inside(g: Geometry | undefined, w: number, h: number, c: Rect, lens?: Lens): boolean {
  const m = frameToSource(g, w, h)
  const eps = 1e-6
  // a projective map keeps straight lines straight, so the four corners landing in the photo is enough (NaN fails);
  // distortion bends them, so with it the edges are sampled at 13 points each
  const N = hasLensDist(lens) ? 12 : 1
  for (let i = 0; i <= N; i++) {
    const t = i / N
    for (const [x, y] of [[c.x + c.w * t, c.y], [c.x + c.w * t, c.y + c.h], [c.x, c.y + c.h * t], [c.x + c.w, c.y + c.h * t]] as const) {
      const [sx, sy] = lensMap(lens, w, h, ...apply3(m, x, y))
      if (!(sx >= -eps && sy >= -eps && sx <= 1 + eps && sy <= 1 + eps)) return false
    }
  }
  return true
}

/** Keep a crop inside the frame and off the empty corners a straighten leaves, shrinking it about its centre. */
export function fitCrop(g: Geometry | undefined, w: number, h: number, c: Rect, lens?: Lens): Rect {
  let r = { x: Math.max(0, c.x), y: Math.max(0, c.y), w: Math.min(1, c.w), h: Math.min(1, c.h) }
  r.x = Math.min(r.x, 1 - r.w)
  r.y = Math.min(r.y, 1 - r.h)
  if (inside(g, w, h, r, lens)) return r
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2
  let lo = 0, hi = 1
  for (let i = 0; i < 24; i++) {
    const k = (lo + hi) / 2
    const t = { x: cx - (r.w * k) / 2, y: cy - (r.h * k) / 2, w: r.w * k, h: r.h * k }
    if (inside(g, w, h, t, lens)) lo = k
    else hi = k
  }
  r = { x: cx - (r.w * lo) / 2, y: cy - (r.h * lo) / 2, w: r.w * lo, h: r.h * lo }
  return r
}

/** The largest crop of pixel aspect `aspect` (w/h) centred on the current crop's centre, fitted. */
export function cropForAspect(g: Geometry | undefined, w: number, h: number, aspect: number, lens?: Lens): Rect {
  const [ow, oh] = orientedSize(g, w, h)
  const c = g?.crop ?? FULL
  const frame = ow / oh
  // as large as the frame allows at this aspect, in normalised units
  const nw = aspect >= frame ? 1 : aspect / frame
  const nh = aspect >= frame ? frame / aspect : 1
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2
  return fitCrop(g, w, h, { x: Math.min(1 - nw, Math.max(0, cx - nw / 2)), y: Math.min(1 - nh, Math.max(0, cy - nh / 2)), w: nw, h: nh }, lens)
}

const clean = (g: Geometry): Geometry | undefined => {
  const out: Geometry = {}
  if (g.rot) out.rot = g.rot
  if (g.flipH) out.flipH = true
  if (g.flipV) out.flipV = true
  if (g.angle) out.angle = g.angle
  if (g.crop && (g.crop.x > 1e-4 || g.crop.y > 1e-4 || g.crop.w < 0.9999 || g.crop.h < 0.9999)) out.crop = g.crop
  if (g.aspect) out.aspect = g.aspect
  if (hasPersp(g)) {
    out.persp = g.persp
    if (g.constrain === false) out.constrain = false
  }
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
  // the perspective is defined on the on-screen frame, so a turn swaps its keystone axes (and flips the aspect stretch)
  const p = cur.persp
  const persp = p && { ...p, v: dir === 1 ? p.h : p.h && -p.h, h: dir === 1 ? p.v && -p.v : p.v, asp: p.asp && -p.asp }
  return clean({ ...cur, rot: (rot || undefined) as Geometry['rot'], flipH: cur.flipV, flipV: cur.flipH, crop, aspect: cur.aspect ? 1 / cur.aspect : undefined, persp })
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
    persp: cur.persp && { ...cur.persp, rot: cur.persp.rot && -cur.persp.rot, ...(axis === 'h' ? { h: cur.persp.h && -cur.persp.h } : { v: cur.persp.v && -cur.persp.v }) },
    crop: c ? (axis === 'h' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h }) : undefined
  })
}

/** Refit the crop after the frame changed: start from the crop as framed at its aspect, so dragging back restores it. */
function refit(next: Geometry, w: number, h: number, lens?: Lens): Geometry | undefined {
  const base = next.crop ?? FULL
  const [ow, oh] = orientedSize(next, w, h)
  const aspect = next.aspect ?? (base.w * ow) / (base.h * oh)
  return clean({ ...next, crop: fitCrop(next, w, h, cropForAspect({ ...next, crop: base }, w, h, aspect, lens), lens) })
}

/** After the lens distortion changed: refit the crop so no empty edge shows (a no-op when it already fits). */
export function refitForLens(g: Geometry | undefined, w: number, h: number, lens: Lens | undefined): Geometry | undefined {
  if (g?.constrain === false || !hasLensDist(lens)) return g
  return refit(g ?? {}, w, h, lens)
}

/** Set the straighten angle, keeping the crop clear of the corners it opens up. */
export function straighten(g: Geometry | undefined, w: number, h: number, angle: number, lens?: Lens): Geometry | undefined {
  const next: Geometry = { ...(g ?? {}), angle: Math.max(-45, Math.min(45, angle)) || undefined }
  return next.angle || hasPersp(next) || hasLensDist(lens) ? refit(next, w, h, lens) : clean(next)
}

/** The sliders' clamps, shared with the sanitiser's. */
export const PERSP_RANGE = { v: [-100, 100], h: [-100, 100], rot: [-45, 45], asp: [-100, 100], sc: [50, 150] } as const

/** Change perspective values; the crop is refitted inside the warped photo unless Constrain crop is off. */
export function setPersp(g: Geometry | undefined, w: number, h: number, patch: NonNullable<Geometry['persp']>, lens?: Lens): Geometry | undefined {
  const persp = { ...(g?.persp ?? {}), ...patch }
  for (const k of Object.keys(PERSP_RANGE) as (keyof typeof PERSP_RANGE)[]) {
    const [lo, hi] = PERSP_RANGE[k]
    if (persp[k] !== undefined) persp[k] = Math.max(lo, Math.min(hi, persp[k]!))
    if (persp[k] === 0 || (k === 'sc' && persp[k] === 100)) delete persp[k]
  }
  const next: Geometry = { ...(g ?? {}), persp }
  return next.constrain === false ? clean(next) : refit(next, w, h, lens)
}
