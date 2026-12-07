/**
 * Colour of video frames, and how it reaches the app's working space (linear sRGB, like a photo).
 *
 * The browser does the YUV -> RGB step: a decoded VideoFrame carries its own colorSpace (matrix, range, primaries,
 * transfer from the file), and drawing it to a canvas converts to sRGB with those. We then linearise the 8-bit canvas
 * values with the same sRGB curve as JPEG photos (srgbToLinear), so a frame grades exactly like a photo of the scene.
 * `yuvToRgb` is the reference for the first step: what limited-range (16..235 luma, 16..240 chroma, the usual for video)
 * and full-range (0..255) code values mean. It is what the frame check compares the browser against.
 */
export type Matrix = 'bt709' | 'bt601' | 'bt2020'
const KR_KB: Record<Matrix, [number, number]> = { bt709: [0.2126, 0.0722], bt601: [0.299, 0.114], bt2020: [0.2627, 0.0593] }

/** 8-bit Y'CbCr code values to non-linear R'G'B' in 0..1 (clamped). */
export function yuvToRgb(y: number, cb: number, cr: number, matrix: Matrix = 'bt709', fullRange = false): [number, number, number] {
  const [kr, kb] = KR_KB[matrix], kg = 1 - kr - kb
  const Y = fullRange ? y / 255 : (y - 16) / 219
  const U = fullRange ? (cb - 128) / 255 : (cb - 128) / 224
  const V = fullRange ? (cr - 128) / 255 : (cr - 128) / 224
  const r = Y + 2 * (1 - kr) * V, b = Y + 2 * (1 - kb) * U
  const g = (Y - kr * r - kb * b) / kg
  const c = (v: number): number => Math.min(1, Math.max(0, v))
  return [c(r), c(g), c(b)]
}
