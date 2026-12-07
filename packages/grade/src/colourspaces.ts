/**
 * Export colour spaces (plan step 17): every matrix is derived here from the published primaries and white points, so the
 * numbers in the shader and the ones in the ICC profiles cannot drift apart. Pure maths, no DOM.
 */
export type OutSpace = 'srgb' | 'p3' | 'adobe' | 'prophoto' | 'gray'
/** The shader's `uSpace` value for each space. */
export const OUT_SPACE_ID: Record<OutSpace, number> = { srgb: 0, p3: 1, adobe: 2, prophoto: 3, gray: 4 }

type V3 = [number, number, number]
type M3 = [V3, V3, V3]
const xy = (x: number, y: number): V3 => [x / y, 1, (1 - x - y) / y] // white point as XYZ with Y = 1
export const D65 = xy(0.3127, 0.329)
export const D50 = xy(0.3457, 0.3585)

const mul = (a: M3, b: M3): M3 => a.map((r) => [0, 1, 2].map((j) => r[0]! * b[0]![j]! + r[1]! * b[1]![j]! + r[2]! * b[2]![j]!)) as M3
const apply = (m: M3, v: V3): V3 => m.map((r) => r[0]! * v[0] + r[1]! * v[1] + r[2]! * v[2]) as V3
function inv(m: M3): M3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = m as [V3, V3, V3]
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C
  return [[A / det, (c * h - b * i) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, (c * d - a * f) / det], [C / det, (b * g - a * h) / det, (a * e - b * d) / det]]
}

/** RGB -> XYZ matrix of a space with these chromaticities (r, g, b as x, y pairs) and white (XYZ, Y = 1). */
function rgbToXyz(p: [number, number][], white: V3): M3 {
  const cols = p.map(([x, y]) => xy(x, y))
  const m: M3 = [[cols[0]![0], cols[1]![0], cols[2]![0]], [cols[0]![1], cols[1]![1], cols[2]![1]], [cols[0]![2], cols[1]![2], cols[2]![2]]]
  const s = apply(inv(m), white)
  return m.map((r) => r.map((v, j) => v * s[j]!)) as M3
}

/** Bradford chromatic adaptation from one white to another. */
const BRADFORD: M3 = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]]
function adapt(from: V3, to: V3): M3 {
  const a = apply(BRADFORD, from), b = apply(BRADFORD, to)
  const d: M3 = [[b[0] / a[0], 0, 0], [0, b[1] / a[1], 0], [0, 0, b[2] / a[2]]]
  return mul(inv(BRADFORD), mul(d, BRADFORD))
}

const PRIM: Record<Exclude<OutSpace, 'gray'>, { p: [number, number][]; white: V3 }> = {
  srgb: { p: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], white: D65 },
  p3: { p: [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06]], white: D65 },
  adobe: { p: [[0.64, 0.33], [0.21, 0.71], [0.15, 0.06]], white: D65 },
  prophoto: { p: [[0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001]], white: D50 }
}
const SRGB_XYZ = rgbToXyz(PRIM.srgb.p, D65)

/** Linear sRGB (D65) -> linear RGB of `s`, row-major. Rows outside sRGB's gamut come out negative / above 1 (that is the point). */
export function fromSrgbMatrix(s: Exclude<OutSpace, 'gray'>): number[] {
  const t = PRIM[s]
  return mul(inv(rgbToXyz(t.p, t.white)), mul(adapt(D65, t.white), SRGB_XYZ)).flat()
}

/** The profile's colorants: the space's RGB primaries as XYZ adapted to the ICC connection space white (D50), as columns r, g, b. */
export function iccColorants(s: Exclude<OutSpace, 'gray'>): [number, number, number][] {
  const t = PRIM[s]
  const m = mul(adapt(t.white, D50), rgbToXyz(t.p, t.white))
  return [0, 1, 2].map((j) => [m[0]![j]!, m[1]![j]!, m[2]![j]!])
}

/** Adobe RGB's gamma is 563/256 (what a profile's 8.8 fixed-point curve holds); Gray Gamma 2.2 is stored the same way. */
export const ADOBE_GAMMA = 563 / 256
export const GRAY_GAMMA = 2.2
/** ProPhoto's curve: gamma 1.8 with a straight line below 1/512. Linear in, encoded out (0..1). */
export const prophotoEncode = (v: number): number => (v < 1 / 512 ? 16 * v : Math.pow(v, 1 / 1.8))
export const ADOBE_FROM_SRGB = fromSrgbMatrix('adobe')
export const PROPHOTO_FROM_SRGB = fromSrgbMatrix('prophoto')

/** The biggest boost a gain-map JPEG may carry: 4x brighter than the SDR picture (two stops). */
export const HDR_MAX_BOOST = 4
