/**
 * What this device can take, for the big jobs (AI Denoise, full-size exports). Browsers don't say how much memory a
 * tab may use; this is a conservative guess so phones get a warning instead of a crashed tab.
 */
export const isIOS = typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

/** navigator.deviceMemory: GB, Chromium only, reported as 0.25..8. */
const deviceGB = (): number | undefined => (navigator as Navigator & { deviceMemory?: number }).deviceMemory

/** Bytes one tab can reasonably use for a single job here. */
export function memoryBudget(): number {
  const gb = deviceGB()
  if (isIOS) return 1.0e9 // Safari kills tabs around 1-1.5 GB, whatever the phone
  if (gb) return Math.min(3e9, gb * 1e9 * 0.35)
  return 3e9 // desktop Firefox / Safari: no figure; desktops have room
}

/** True on phones and small devices: keep fewer full-size images around. */
export function lowMemory(): boolean {
  const gb = deviceGB()
  return isIOS || (gb !== undefined && gb <= 4)
}

/**
 * Peak memory of AI Denoise for a photo of `w` x `h`: the decoder's sensor data, the half-float assembly, the 16-bit
 * result and its copy out of WebAssembly (worker), the result kept by the page, plus the model and runtime.
 */
export function aiMemoryNeeded(w: number, h: number): number {
  return w * h * 26 + 1.5e8
}

/**
 * Peak memory of AI Denoise's photo model (NAFNet) for a picture of `w` x `h`: the full-size decode (6 B/px), the copy handed to
 * the worker (6), the result (6) and the copy kept by the page (6), plus the model weights and runtime.
 */
export function photoMemoryNeeded(w: number, h: number): number {
  return w * h * 24 + 2e8
}

/**
 * Longest edge (pixels) of a full-detail zoom region: 2048 on phones and touch devices, 4096 on desktops, and never more
 * than the viewport needs (its longer side in device pixels, with a little room for the browser's smooth scaling).
 */
export function detailBudget(viewW = 0, viewH = 0, dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1): number {
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  const cap = coarse || isIOS ? 2048 : 4096
  const need = Math.ceil(Math.max(viewW, viewH) * dpr * 1.25)
  return need > 0 ? Math.max(512, Math.min(cap, need)) : cap
}

/** The edge choice itself, split out so it can be tested: phones and small-memory devices keep 2048, desktops get 3072. */
export function workEdgeFor(coarse: boolean, ios: boolean, gb: number | undefined, slowFull: boolean): number {
  if (coarse || ios || slowFull || (gb !== undefined && gb < 8)) return 2048
  return 3072
}

// Set by decode.ts from how long the last full-size RAW develop took: on a slow machine, go back to 2048 (binning).
let slowFull = false
export const setSlowFull = (v: boolean): void => {
  slowFull = v
}

/**
 * Long edge of the working image the editor grades live. 3072 on desktops (sharper at 100% zoom on big screens; a RAW is
 * then fully demosaiced, not binned), 2048 on phones, touch devices, under 8 GB, or when full development was too slow.
 */
export function workEdge(): number {
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  return workEdgeFor(coarse, isIOS, typeof navigator !== 'undefined' ? deviceGB() : undefined, slowFull)
}
