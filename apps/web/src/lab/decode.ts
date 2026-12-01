import { analyse, srgbToLinear, type GradeStats } from '@shotlab/grade'
import { browserCanShow } from '@shotlab/sources'
import { entry, source } from './library'

/** Long edge of the working image graded live (matches ShotDrop's WORK_EDGE). */
export const WORK_EDGE = 2048

/** 8-bit sRGB code value -> 16-bit linear, the same linearisation ShotDrop applies to JPEGs. */
const LIN16 = new Uint16Array(256).map((_, i) => Math.round(Math.min(1, srgbToLinear(i / 255)) * 65535))

export interface Linear16 {
  width: number
  height: number
  raw: boolean
  /** Linear RGB, 3 values per pixel, 0..65535. */
  data: Uint16Array
}

async function bitmap(id: number): Promise<ImageBitmap> {
  const { photo } = entry(id)
  if (photo.kind === 'raw') throw new Error('RAW files open once the in-browser RAW decoder lands (ShotLab phase 2). JPEG, PNG and WebP work now.')
  if (photo.kind === 'video') throw new Error('Video editing comes in a later phase.')
  if (!browserCanShow(photo.name)) throw new Error(`This browser can't decode ${photo.name.split('.').pop()?.toUpperCase()} yet.`)
  const blob = await source().read(photo)
  return createImageBitmap(blob, { imageOrientation: 'from-image' })
}

/** Decode a photo to linear 16-bit RGB, scaled so its long edge is at most `edge` (Infinity = full size). */
export async function decodeLinear(id: number, edge = Infinity, signal?: AbortSignal): Promise<Linear16> {
  const bmp = await bitmap(id)
  try {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const k = Math.min(1, edge / Math.max(bmp.width, bmp.height))
    const width = Math.max(1, Math.round(bmp.width * k))
    const height = Math.max(1, Math.round(bmp.height * k))
    const c = new OffscreenCanvas(width, height)
    const g = c.getContext('2d', { willReadFrequently: true })
    if (!g) throw new Error('Canvas 2D is not available')
    g.imageSmoothingEnabled = true
    g.imageSmoothingQuality = 'high'
    g.drawImage(bmp, 0, 0, width, height)
    const px = g.getImageData(0, 0, width, height).data
    const data = new Uint16Array(width * height * 3)
    for (let i = 0, o = 0; i < px.length; i += 4, o += 3) {
      data[o] = LIN16[px[i]!]!
      data[o + 1] = LIN16[px[i + 1]!]!
      data[o + 2] = LIN16[px[i + 2]!]!
    }
    return { width, height, raw: false, data }
  } finally {
    bmp.close()
  }
}

/** ShotDrop's binary working image ('SDW1', u32 width, u32 height, u32 raw, u16 LE linear RGB), for parseWorking. */
export function toSdw1(img: Linear16): ArrayBuffer {
  const buf = new ArrayBuffer(16 + img.data.length * 2)
  const dv = new DataView(buf)
  ;[83, 68, 87, 49].forEach((c, i) => dv.setUint8(i, c))
  dv.setUint32(4, img.width, true)
  dv.setUint32(8, img.height, true)
  dv.setUint32(12, img.raw ? 1 : 0, true)
  new Uint16Array(buf, 16).set(img.data) // little-endian on every platform browsers run on
  return buf
}

// The working image of the last few photos, so flipping back and forth and auto/match don't decode again.
const working = new Map<number, Promise<Linear16>>()
const stats = new Map<number, GradeStats>()

export function workingImage(id: number): Promise<Linear16> {
  let p = working.get(id)
  if (!p) {
    p = decodeLinear(id, WORK_EDGE)
    working.set(id, p)
    p.catch(() => working.delete(id))
    while (working.size > 6) working.delete(working.keys().next().value!)
  }
  return p
}

export async function statsOf(id: number): Promise<GradeStats> {
  let s = stats.get(id)
  if (!s) {
    const w = await workingImage(id)
    const lin = new Float32Array(w.data.length)
    for (let i = 0; i < lin.length; i++) lin[i] = w.data[i]! / 65535
    s = analyse(lin)
    stats.set(id, s)
  }
  return s
}
