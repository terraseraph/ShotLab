/** Pure maths for the video engine (no WebCodecs here, so it runs under vitest). */

export type VideoSize = 'original' | '1080' | '720'

/** Bits per second for an export: bits per pixel per frame grows with quality (1..100), HEVC needs about 35% fewer for the same look. */
export function bitrateFor(quality: number, w: number, h: number, fps: number, codec: 'avc' | 'hevc'): number {
  const q = Math.min(100, Math.max(1, quality)) / 100
  const bpp = (0.02 + 0.2 * q * q) * (codec === 'hevc' ? 0.65 : 1)
  return Math.round(Math.min(100e6, Math.max(5e5, w * h * Math.min(60, Math.max(1, fps)) * bpp)))
}

/** 1080p = fits 1920 x 1080 (either way up), 720p = 1280 x 720. Phones never go above 1080p, even for 'original'. */
export function sizeScale(w: number, h: number, size: VideoSize, phone: boolean): number {
  const box = size === '720' ? [1280, 720] : size === '1080' || phone ? [1920, 1080] : null
  if (!box) return 1
  const [long, short] = [Math.max(w, h), Math.min(w, h)]
  return Math.min(1, box[0]! / long, box[1]! / short)
}

/** Encoders want even sizes. */
export const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)

/** The trim clamped to the clip (seconds); no trim = the whole clip. Always at least `min` long when the clip is. */
export function clampTrim(trim: [number, number] | undefined, duration: number, min = 0.1): [number, number] {
  if (!trim) return [0, duration]
  const a = Math.min(Math.max(0, trim[0]), Math.max(0, duration - min))
  const b = Math.min(duration, Math.max(trim[1], a + min))
  return [a, Math.max(a, b)]
}
