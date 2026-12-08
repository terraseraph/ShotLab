/** Pure maths for the colour scope and the export size estimate. */

/** Largest chroma radius (pure red, BT.601 U/V), so points land inside the unit circle. */
const MAXC = 0.632

/** Skin-tone ("I") line, degrees counter-clockwise from +U (right) in the vectorscope's U/V layout (Cr up). */
export const SKIN_DEG = 123

/** Angle in degrees (0..360, counter-clockwise from the right, Cr up) of an sRGB colour (0..1) on the scope. */
export function rgbAngle(r: number, g: number, b: number): number {
  const cb = -0.147 * r - 0.289 * g + 0.436 * b, cr = 0.615 * r - 0.515 * g - 0.1 * b
  return ((Math.atan2(cr, cb) * 180) / Math.PI + 360) % 360
}

/** Scope angle of an HSV hue (0..360, red = 0) at full saturation: where a Mixer band's colour sits on the wheel. */
export function hueAngle(h: number): number {
  const k = (n: number): number => {
    const x = (n + h / 60) % 6
    return 1 - Math.max(0, Math.min(x, 4 - x, 1))
  }
  return rgbAngle(k(5), k(3), k(1))
}

/**
 * Colours of an RGBA buffer as scope points: every `step`-th pixel in x and y -> x, y in -1..1 (x right = U, y UP = V).
 * Grey sits at the centre; saturation is the distance from it. Returns a flat [x0, y0, x1, y1, ...].
 */
export function scopePoints(rgba: ArrayLike<number>, w: number, h: number, step = 1): Float32Array {
  const out = new Float32Array(2 * Math.ceil(w / step) * Math.ceil(h / step))
  let n = 0
  for (let y = 0; y < h; y += step)
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4, r = rgba[i]! / 255, g = rgba[i + 1]! / 255, b = rgba[i + 2]! / 255
      out[n++] = (-0.147 * r - 0.289 * g + 0.436 * b) / MAXC
      out[n++] = (0.615 * r - 0.515 * g - 0.1 * b) / MAXC
    }
  return out.subarray(0, n)
}

export interface SizeSample { q: number; bytes: number }

/**
 * Estimated file bytes at quality `q` from encoded samples (sorted by q) of a `samplePx`-pixel thumbnail, scaled to `outPx`
 * pixels. Interpolates in log(bytes), since size grows roughly exponentially with quality; clamps outside the sampled range.
 */
export function estimateBytes(samples: SizeSample[], q: number, samplePx: number, outPx: number): number {
  if (!samples.length || samplePx <= 0) return 0
  let lo = samples[0]!, hi = samples[samples.length - 1]!
  for (let i = 1; i < samples.length; i++)
    if (samples[i]!.q >= q) {
      lo = samples[i - 1]!
      hi = samples[i]!
      break
    }
  const t = hi.q === lo.q ? 0 : Math.min(1, Math.max(0, (q - lo.q) / (hi.q - lo.q)))
  const b = Math.exp(Math.log(Math.max(1, lo.bytes)) * (1 - t) + Math.log(Math.max(1, hi.bytes)) * t)
  return (b * outPx) / samplePx
}

/** "3.4 MB" / "820 KB". */
export const fmtBytes = (b: number): string => (b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)
