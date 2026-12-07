import { encodeJpeg } from './jpeg'
import { encodeTiff } from './tiff'
import { addMetadata, iccFor } from './exif-write'
import { assembleUltraHdr, gainJpeg, gainMax, quantiseGain } from './ultrahdr'
import type { OutSpace } from '@shotlab/grade'
import { boxDown, sharpen, watermark, type Px } from './pixels'
import { FORMAT_MIME, type ExportFormat, type SharpenAmount, type SharpenTarget, type Watermark } from './export-options'
import type { Camera } from './exif'

/**
 * One encode job. `px` is RGBA bytes (8-bit) or RGB u16 (16-bit tiff), at `w` x `h`. It runs in encode-worker.ts, or on
 * the page when workers can't. Order: shrink by `box` (area filter) -> sharpen -> watermark -> encode -> metadata.
 */
export interface EncodeJob {
  kind: ExportFormat
  w: number
  h: number
  px: Px
  /** 1-100 */
  quality: number
  /** The render is `box` times bigger than the output in each direction (1 = no shrink). */
  box?: number
  sharpen?: { target: Exclude<SharpenTarget, 'off'>; amount: SharpenAmount } | null
  watermark?: Watermark | null
  /** Camera facts to embed; null/undefined = no EXIF. */
  camera?: Camera | null
  icc?: boolean
  /** The colour space of the pixels (default sRGB). Anything but sRGB is always tagged: `icc` is on whenever this is set. 'gray' writes one channel (TIFF, JPEG). */
  space?: OutSpace
  /** JPEG only: the gain map (mean log2 boost per block, gw x gh) to write an Ultra HDR file with. Dropped when there is no real boost. */
  hdr?: { gain: Float32Array<ArrayBuffer>; gw: number; gh: number }
}
export type Encoder = 'canvas' | 'js' | 'tiff'
export interface Encoded {
  blob: Blob
  encoder: Encoder
  /** The format actually written (a canvas that can't take the size falls back to JPEG). */
  format: ExportFormat
  width: number
  height: number
  /** The file carries a gain map (HDR). */
  hdr?: boolean
}

/** A canvas this browser will actually make at this size (phones cap the area; desktops ~268 MP). */
function canvasFor(w: number, h: number): OffscreenCanvasRenderingContext2D | null {
  try {
    const c = new OffscreenCanvas(w, h)
    const g = c.getContext('2d')
    if (!g) return null
    g.fillRect(w - 1, h - 1, 1, 1) // a canvas over the limit fails here (or silently draws nothing)
    return g.getImageData(w - 1, h - 1, 1, 1).data[3] === 255 ? g : null
  } catch {
    return null
  }
}

export async function encodePixels(j: EncodeJob): Promise<Encoded> {
  const stride = j.px instanceof Uint16Array ? 3 : 4
  const small = boxDown(j.px, j.w, j.h, j.box ?? 1, stride)
  const { px, w, h } = small
  if (j.sharpen) sharpen(px, w, h, stride, j.sharpen.target, j.sharpen.amount)
  if (j.watermark) watermark(px, w, h, stride, j.watermark)
  const camera = j.camera ?? null
  const icc = j.icc ?? false
  const space = j.space ?? 'srgb'
  const done = async (blob: Blob, encoder: Encoder, format: ExportFormat): Promise<Encoded> => {
    const meta = await addMetadata(blob, format, camera, icc, space)
    const max = j.hdr && format === 'jpeg' ? gainMax(j.hdr.gain) : 0
    if (!j.hdr || !max) return { blob: meta, encoder, format, width: w, height: h }
    const gain = new Uint8Array(await (await gainJpeg(quantiseGain(j.hdr.gain, max), j.hdr.gw, j.hdr.gh)).arrayBuffer())
    return { blob: new Blob([assembleUltraHdr(new Uint8Array(await meta.arrayBuffer()), gain, max) as BlobPart], { type: 'image/jpeg' }), encoder, format, width: w, height: h, hdr: true }
  }

  if (j.kind === 'tiff') return { blob: encodeTiff(w, h, px, { camera, icc: icc ? iccFor(space) : null, gray: space === 'gray' }), encoder: 'tiff', format: 'tiff', width: w, height: h }
  const rgba = px as Uint8ClampedArray<ArrayBuffer>
  // A grey JPEG is one channel, which the canvas can't write: the strip encoder does it at any size.
  if (space === 'gray') return done(await encodeJpeg(w, h, (y, n) => rgba.subarray(y * w * 4, (y + n) * w * 4), j.quality, true), 'js', 'jpeg')
  const g = canvasFor(w, h)
  if (g) {
    g.putImageData(new ImageData(rgba, w, h), 0, 0)
    const c = g.canvas as OffscreenCanvas
    if (j.kind === 'jpeg') return done(await c.convertToBlob({ type: 'image/jpeg', quality: j.quality / 100 }), 'canvas', 'jpeg')
    try {
      const blob = await c.convertToBlob({ type: FORMAT_MIME[j.kind], quality: j.quality / 100 })
      if (blob.type === FORMAT_MIME[j.kind]) return done(blob, 'canvas', j.kind)
    } catch {
      /* fall through to JPEG */
    }
    return done(await c.convertToBlob({ type: 'image/jpeg', quality: j.quality / 100 }), 'canvas', 'jpeg')
  }
  // Too big for a canvas: the strip encoder writes JPEG at any size (the other types need a canvas).
  return done(await encodeJpeg(w, h, (y, n) => rgba.subarray(y * w * 4, (y + n) * w * 4), j.quality), 'js', 'jpeg')
}
