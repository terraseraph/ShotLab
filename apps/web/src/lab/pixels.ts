import type { Corner, SharpenAmount, SharpenTarget, Watermark } from './export-options'

/** Final-pixel passes that run in the encode worker on the stitched image (so tiled renders get no seams). */
export type Px = Uint8ClampedArray<ArrayBuffer> | Uint16Array<ArrayBuffer>

const blank = (like: Px, n: number): Px => (like instanceof Uint16Array ? new Uint16Array(n) : new Uint8ClampedArray(n))

/** Averages every k x k block (a true area filter). The image is w x h with `stride` values per pixel; w and h divide by k. */
export function boxDown(px: Px, w: number, h: number, k: number, stride: number): { px: Px; w: number; h: number } {
  if (k <= 1) return { px, w, h }
  const nw = Math.floor(w / k), nh = Math.floor(h / k)
  const out = blank(px, nw * nh * stride)
  const sum = new Float64Array(nw * stride)
  for (let y = 0; y < nh; y++) {
    sum.fill(0)
    for (let r = 0; r < k; r++) {
      const i = (y * k + r) * w * stride
      for (let x = 0; x < nw; x++) for (let c = 0; c < stride; c++) for (let q = 0; q < k; q++) sum[x * stride + c]! += px[i + (x * k + q) * stride + c]!
    }
    for (let j = 0; j < sum.length; j++) out[y * nw * stride + j] = Math.round(sum[j]! / (k * k))
  }
  return { px: out, w: nw, h: nh }
}

/** Blur radius as a fraction of the output's long edge: tight for screens, wider for matte and glossy prints. */
const SIGMA: Record<Exclude<SharpenTarget, 'off'>, number> = { screen: 0.0005, matte: 0.0009, glossy: 0.0014 }
const AMOUNT: Record<SharpenAmount, number> = { low: 0.4, std: 0.8, high: 1.3 }

/** Three box passes along one axis (edges repeat). `step` is the distance between neighbours in `a`. */
function boxPass(a: Float32Array, t: Float32Array, n: number, lines: number, lineStep: number, step: number, r: number): void {
  const inv = 1 / (2 * r + 1)
  for (let l = 0; l < lines; l++) {
    const o = l * lineStep
    let s = 0
    for (let i = -r; i <= r; i++) s += a[o + Math.min(n - 1, Math.max(0, i)) * step]!
    for (let i = 0; i < n; i++) {
      t[o + i * step] = s * inv
      s += a[o + Math.min(n - 1, i + r + 1) * step]! - a[o + Math.max(0, i - r) * step]!
    }
  }
}

/**
 * Unsharp mask on brightness, sized from the output (so a small web size and a big print both look right). Not stored
 * in the recipe. Memory: two float planes of the image.
 * ponytail: for very large outputs (100 MP+) this float copy is big; upgrade to bands with an apron then.
 */
export function sharpen(px: Px, w: number, h: number, stride: number, target: Exclude<SharpenTarget, 'off'>, amount: SharpenAmount): void {
  const sigma = Math.max(0.8, SIGMA[target] * Math.max(w, h))
  const r = Math.max(1, Math.round((-1 + Math.sqrt(1 + 4 * sigma * sigma)) / 2)) // three box passes of radius r ~ gaussian sigma
  const max = px instanceof Uint16Array ? 65535 : 255
  const n = w * h
  const y = new Float32Array(n), t = new Float32Array(n)
  for (let i = 0; i < n; i++) y[i] = 0.2126 * px[i * stride]! + 0.7152 * px[i * stride + 1]! + 0.0722 * px[i * stride + 2]!
  const b = Float32Array.from(y)
  for (let pass = 0; pass < 3; pass++) {
    boxPass(b, t, w, h, w, 1, r)
    boxPass(t, b, h, w, 1, w, r)
  }
  const k = AMOUNT[amount]
  for (let i = 0; i < n; i++) {
    const d = k * (y[i]! - b[i]!)
    for (let c = 0; c < 3; c++) px[i * stride + c] = Math.min(max, Math.max(0, px[i * stride + c]! + d))
  }
}

/** Where the text's top-left goes for a corner, with a margin of 2% of the long edge. */
export function cornerOrigin(corner: Corner, w: number, h: number, tw: number, th: number): [number, number] {
  const m = Math.round(Math.max(w, h) * 0.02)
  return [corner === 'tl' || corner === 'bl' ? m : w - tw - m, corner === 'tl' || corner === 'tr' ? m : h - th - m]
}

/** Draws one line of text in a corner (white with a dark edge, so it reads on light and dark) onto the final pixels. */
export function watermark(px: Px, w: number, h: number, stride: number, wm: Watermark): void {
  if (typeof OffscreenCanvas === 'undefined') return
  const font = Math.max(10, Math.round((wm.sizePct / 100) * Math.max(w, h)))
  const pad = Math.ceil(font * 0.15)
  const probe = new OffscreenCanvas(1, 1).getContext('2d')!
  probe.font = `600 ${font}px sans-serif`
  const tw = Math.min(w, Math.ceil(probe.measureText(wm.text).width) + pad * 2), th = Math.min(h, Math.ceil(font * 1.3) + pad * 2)
  const c = new OffscreenCanvas(tw, th)
  const g = c.getContext('2d')!
  g.font = probe.font
  g.textBaseline = 'middle'
  g.lineJoin = 'round'
  g.lineWidth = Math.max(1, font / 14)
  g.strokeStyle = 'rgba(0,0,0,0.85)'
  g.strokeText(wm.text, pad, th / 2)
  g.fillStyle = '#fff'
  g.fillText(wm.text, pad, th / 2)
  const src = g.getImageData(0, 0, tw, th).data
  const [ox, oy] = cornerOrigin(wm.corner, w, h, tw, th)
  const scale = px instanceof Uint16Array ? 257 : 1
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const a = (src[(y * tw + x) * 4 + 3]! / 255) * wm.opacity
      if (!a) continue
      const dx = ox + x, dy = oy + y
      if (dx < 0 || dy < 0 || dx >= w || dy >= h) continue
      const o = (dy * w + dx) * stride
      // getImageData is un-premultiplied, so its colour is the stroke or fill colour as drawn
      for (let k = 0; k < 3; k++) px[o + k] = px[o + k]! * (1 - a) + src[(y * tw + x) * 4 + k]! * scale * a
    }
  }
}
