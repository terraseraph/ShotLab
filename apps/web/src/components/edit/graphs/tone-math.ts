import { applyPixel, prepare, srgbToLinear, type FocusRange, type RangeCol, type RangeLum, type Recipe } from '@shared/grade'

// Pure maths for the tone-* helper graphs. It mirrors packages/grade/src/grade.ts (areaMask lum / col, applyPixel focus) so
// the graphs draw what the renderer does.

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
/** grade.ts `smooth`. */
export const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

/** The Range mask's luminance weight at y (0..1): a ramp up over [lo - w, lo], flat, a ramp down over [hi, hi + w], w = soft / 2. */
export const lumWeight = (m: RangeLum, y: number): number => {
  const wd = Math.max(0.001, m.soft * 0.5)
  return smooth(m.lo - wd, m.lo, y) * (1 - smooth(m.hi, m.hi + wd, y))
}

/** Tonal focus: how much of the kept range a luminance y has (1 = kept untouched, 0 = fully darkened / greyed). `balance` is the grade's balance. */
export const focusWeight = (range: FocusRange, y: number, balance = 0): number => {
  const t = y - balance, ms = 1 - smooth(0, 0.5, t), mh = smooth(0.5, 1, t)
  return range === 'shadows' ? ms : range === 'highlights' ? mh : 1 - ms - mh
}

/** The brightness factor outside the kept range (grade.ts: 1 - 0.78 * darken). darken 0..100. */
export const focusDim = (darken: number): number => 1 - 0.78 * (darken / 100)

/** Hue 0..360 of an rgb (0..1); 0 for greys. */
export function hueOf([r, g, b]: [number, number, number]): number {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b)
  if (d < 1e-6) return 0
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return h * 60
}

/**
 * The picked colour's reach on the hue ring, as half-widths in degrees: `core` is where the mask is full, `edge` where it has
 * faded out (both are half-widths either side of the hue). The mask measures chroma distance (grade.ts areaMask col), so on a ring of the target's own chroma c a hue
 * step of t degrees is a distance 2c sin(t / 2); ranges wider than the ring give 180 (all hues).
 */
export function hueReach(m: RangeCol): { hue: number; core: number; edge: number; chroma: number } {
  const [r, g, b] = m.rgb, y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const c = Math.hypot(r - y, g - y, b - y)
  const R = 0.02 + m.range * 0.9, wd = 0.01 + m.soft * 0.3
  // the chord d between two points of a ring of radius c spans an angle 2 asin(d / 2c): that is the reach either side of the hue
  const reach = (d: number): number => (c < 1e-4 || d >= 2 * c ? 180 : (2 * Math.asin(d / (2 * c)) * 180) / Math.PI)
  return { hue: hueOf(m.rgb), core: reach(Math.max(0, R - wd * 0.2)), edge: reach(R + wd), chroma: c }
}

/**
 * The Light sliders' combined response: a grey ramp of n + 1 steps (display 0..1 in, display 0..1 out) through the renderer's own
 * pixel stage, with only exposure, contrast, highlights, shadows, whites and blacks of the recipe in play.
 */
export function toneResponse(rc: Recipe, n = 32): number[] {
  const p = prepare({ exposure: rc.exposure, contrast: rc.contrast, highlights: rc.highlights, shadows: rc.shadows, whites: rc.whites, blacks: rc.blacks })
  const o = new Float32Array(3)
  return Array.from({ length: n + 1 }, (_, i) => {
    const v = srgbToLinear(i / n)
    applyPixel(p, v, v, v, o, 0)
    return clamp01(o[1]!)
  })
}

/** An svg path (viewBox 0 0 100 h) for a histogram of 0..100 bins, filled down to the bottom. `pad` keeps the tallest bin off the top edge. */
export function histPath(bins: number[], h = 40, pad = 2): string {
  const n = bins.length - 1 || 1
  return `M0 ${h} ${bins.map((v, i) => `L${((i / n) * 100).toFixed(1)} ${(h - (v / 100) * (h - pad)).toFixed(1)}`).join(' ')} L100 ${h}Z`
}
