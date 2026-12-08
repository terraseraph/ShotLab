import { lensGain, lensR2, type Lens } from '@shared/grade'
import { apply3, geoView, inv3, lensMap, lensUnmap } from '@shotlab/grade/geometry'

// ShotLab: the maths behind the optics helper graphs (Vignette / Radial falloff, Lens grid, Keystone grid, Fringe split).
// Every formula is the renderer's own (grade.ts, geometry.ts); smooth() is not exported there, so its one line lives here.

export type Pt = [number, number]

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
export const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

/** The falloff graphs' x range: distance from the centre, 1 = the corners' circle (vignette) or the radial's edge. */
export const FALLOFF_MAX = 1.2

/**
 * Vignette effect on a mid-grey (0.5) pixel against distance from the centre, as the final pass draws it
 * (grade.ts: e = smooth(mid, min(1.4, mid + max(.05, feather)), r); negative darkens by 1 + a*e, positive lifts toward white).
 * amount -100..100, midpoint and feather 0..100. Returns n+1 points (x = distance 0..FALLOFF_MAX, y = result 0..1).
 */
export function vignetteCurve(amount: number, midpoint = 50, feather = 50, n = 48): Pt[] {
  const a = amount / 100, m = midpoint / 100, f = feather / 100
  return Array.from({ length: n + 1 }, (_, i) => {
    const r = (i / n) * FALLOFF_MAX, e = smooth(m, Math.min(1.4, m + Math.max(0.05, f)), r), g = 0.5
    return [r, a < 0 ? g * (1 + a * e) : g + (1 - g) * a * e]
  })
}

/** Where the vignette's ramp starts and ends (distance units), as the renderer reads them. */
export const vignetteEdges = (midpoint = 50, feather = 50): Pt => [midpoint / 100, Math.min(1.4, midpoint / 100 + Math.max(0.05, feather / 100))]

/** A radial's weight against distance from its edge circle's centre (radialMask: 1 - smooth(1 - f, 1, d); a hard edge at f = 0). feather 0..100. */
export function radialCurve(feather: number, n = 48): Pt[] {
  const f = feather / 100
  return Array.from({ length: n + 1 }, (_, i) => {
    const d = (i / n) * FALLOFF_MAX
    return [d, f > 0 ? 1 - smooth(1 - f, 1, d) : d <= 1 ? 1 : 0]
  })
}

/** SVG path data for a polyline set; non-finite points break the line. */
export function pathOf(lines: Pt[][]): string {
  return lines
    .map((l) => {
      let d = '', pen = false
      for (const [x, y] of l) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) pen = false
        else (d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`), (pen = true)
      }
      return d
    })
    .join('')
}

/**
 * Lines of a `cols` x `rows` grid over the unit square (rows and columns include the outer edge), each sampled `seg` times
 * and run through `map` (unit square -> anything), so a bend or a tilt shows on the lines.
 */
export function gridLines(map: (x: number, y: number) => Pt, cols = 6, rows = 4, seg = 16): Pt[][] {
  const out: Pt[][] = []
  for (let c = 0; c <= cols; c++) out.push(Array.from({ length: seg + 1 }, (_, i) => map(c / cols, i / seg)))
  for (let r = 0; r <= rows; r++) out.push(Array.from({ length: seg + 1 }, (_, i) => map(i / seg, r / rows)))
  return out
}

/** A straight photo grid as the Lens distortion draws it: each source point lands where lensUnmap puts it in the frame (unit square). */
export const lensGridMap = (dist: number, w: number, h: number) => (x: number, y: number): Pt => {
  const l = { dist } as Lens, q = lensUnmap(l, w, h, x, y), b = lensMap(l, w, h, q[0], q[1])
  // strong pincushion pushes the photo's edge past what the frame can show (no inverse): leave those points out
  return Math.abs(b[0] - x) + Math.abs(b[1] - y) > 1e-4 ? [NaN, NaN] : q
}

/** The lens vignette's brightness on the photo (a gain, 1 = unchanged) at a unit-square position. */
export const lensVigGain = (vig: number, w: number, h: number, x: number, y: number): number => lensGain(vig / 100, lensR2(x, y, w, h))

export interface Persp { v?: number; h?: number; rot?: number; asp?: number; sc?: number }

/**
 * A straight photo grid as Perspective draws it: source position -> its place in the straightened frame (unit square), by the
 * inverse of geoView's frame -> source homography. The identity when there is no perspective.
 */
export function perspMap(p: Persp, w: number, h: number): (x: number, y: number) => Pt {
  const gv = geoView({ persp: p }, w, h, 'frame')
  if (!gv) return (x, y) => [x, y]
  const m = gv.m // column-major -> row-major
  const inv = inv3([m[0]!, m[3]!, m[6]!, m[1]!, m[4]!, m[7]!, m[2]!, m[5]!, m[8]!])
  return inv ? (x, y) => apply3(inv, x, y) : () => [NaN, NaN]
}

/** Fringe diagram: how far (in the diagram's units, `scale` per full slider) the red and blue copies sit from green, along +x = away from the centre. */
export function fringeOffsets(caR: number, caB: number, scale = 8): { r: number; b: number } {
  // lensChannelPos: red reads the source scaled by 1 + caR*k about the centre, so its picture moves toward the centre; blue the opposite way
  return { r: (-caR / 100) * scale, b: (caB / 100) * scale }
}
