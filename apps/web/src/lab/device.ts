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
