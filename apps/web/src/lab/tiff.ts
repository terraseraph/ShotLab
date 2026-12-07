import type { Camera } from './exif'
import { exifDate } from './exif-write'

/**
 * Minimal baseline TIFF writer: uncompressed RGB, one strip, little-endian, sRGB. Opens in Photoshop, Lightroom, Affinity.
 * `px` is RGBA bytes (8-bit file) or RGB u16 (16-bit file); alpha is dropped. `gray` writes one channel (the red one: the
 * pixels are already neutral) as a BlackIsZero greyscale file.
 */
export function encodeTiff(w: number, h: number, px: Uint8ClampedArray<ArrayBuffer> | Uint16Array<ArrayBuffer>, meta?: { camera?: Camera | null; icc?: Uint8Array | null; gray?: boolean }): Blob {
  const deep = px instanceof Uint16Array
  const bits = deep ? 16 : 8
  const samples = meta?.gray ? 1 : 3
  const pixels = w * h * samples * (bits / 8)
  // Optional tags (sorted into place below): Make, Model, Orientation (pixels are upright), DateTime, ICC profile.
  const cam = meta?.camera
  const ascii = (s: string): Uint8Array => new TextEncoder().encode(s.replace(/[^\x20-\x7e]/g, '?') + '\0')
  const extras: { t: number; type: number; data: Uint8Array }[] = []
  if (cam?.make) extras.push({ t: 271, type: 2, data: ascii(cam.make) })
  if (cam?.model) extras.push({ t: 272, type: 2, data: ascii(cam.model) })
  if (cam) extras.push({ t: 274, type: 3, data: new Uint8Array([1, 0]) })
  const date = exifDate(cam?.date)
  if (date) extras.push({ t: 306, type: 2, data: ascii(date) })
  if (meta?.icc) extras.push({ t: 34675, type: 7, data: meta.icc })
  const entries = 11 + extras.length
  const ifdSize = 2 + entries * 12 + 4
  const ifd = 8
  const bpsAt = ifd + ifdSize // BitsPerSample values (3 x u16)
  const resAt = bpsAt + 6 // X/Y resolution rationals (2 x 8 bytes)
  let at = resAt + 16
  const placed = extras.map((e) => {
    const o = at
    at += e.data.length + (e.data.length % 2)
    return o
  })
  const dataAt = at
  const buf = new ArrayBuffer(dataAt)
  const dv = new DataView(buf)
  dv.setUint16(0, 0x4949) // "II": little-endian
  dv.setUint16(2, 42, true)
  dv.setUint32(4, ifd, true)
  dv.setUint16(ifd, entries, true)
  const SHORT = 3, LONG = 4, RATIONAL = 5
  // Every entry as [tag, type, count, 4 value bytes]; sorted by tag when written.
  const word = (_type: number, v: number): Uint8Array => {
    const e = new Uint8Array(4)
    new DataView(e.buffer).setUint32(0, v, true) // a SHORT stored alone sits in the low two bytes
    return e
  }
  const list: [number, number, number, Uint8Array][] = [
    [256, LONG, 1, word(LONG, w)], // ImageWidth
    [257, LONG, 1, word(LONG, h)], // ImageLength
    samples === 1 ? [258, SHORT, 1, word(SHORT, bits)] : [258, SHORT, 3, word(LONG, bpsAt)], // BitsPerSample
    [259, SHORT, 1, word(SHORT, 1)], // Compression: none
    [262, SHORT, 1, word(SHORT, samples === 1 ? 1 : 2)], // Photometric: BlackIsZero or RGB
    [273, LONG, 1, word(LONG, dataAt)], // StripOffsets
    [277, SHORT, 1, word(SHORT, samples)], // SamplesPerPixel
    [278, LONG, 1, word(LONG, h)], // RowsPerStrip
    [279, LONG, 1, word(LONG, pixels)], // StripByteCounts
    [282, RATIONAL, 1, word(LONG, resAt)], // XResolution
    [283, RATIONAL, 1, word(LONG, resAt + 8)] // YResolution
  ]
  extras.forEach((e, i) => {
    const count = e.type === 3 ? e.data.length / 2 : e.data.length
    list.push([e.t, e.type, count, e.data.length <= 4 ? new Uint8Array([...e.data, 0, 0, 0, 0].slice(0, 4)) : word(LONG, placed[i]!)])
  })
  list.sort((x, y) => x[0] - y[0])
  let p = ifd + 2
  for (const [t, type, count, val] of list) {
    dv.setUint16(p, t, true)
    dv.setUint16(p + 2, type, true)
    dv.setUint32(p + 4, count, true)
    new Uint8Array(buf).set(val, p + 8)
    p += 12
  }
  dv.setUint32(p, 0, true) // no next IFD
  for (let i = 0; i < 3; i++) dv.setUint16(bpsAt + i * 2, bits, true)
  for (const at of [resAt, resAt + 8]) {
    dv.setUint32(at, 300, true)
    dv.setUint32(at + 4, 1, true)
  }
  extras.forEach((e, i) => e.data.length > 4 && new Uint8Array(buf).set(e.data, placed[i]!))
  if (samples === 1) {
    const g = deep ? new Uint16Array(w * h) : new Uint8Array(w * h)
    for (let i = 0; i < g.length; i++) g[i] = px[i * (deep ? 3 : 4)]!
    return new Blob([buf, g], { type: 'image/tiff' })
  }
  if (deep) return new Blob([buf, px], { type: 'image/tiff' })
  const out = new Uint8Array(pixels)
  for (let i = 0, o = 0; i < px.length; i += 4, o += 3) {
    out[o] = px[i]!
    out[o + 1] = px[i + 1]!
    out[o + 2] = px[i + 2]!
  }
  return new Blob([buf, out], { type: 'image/tiff' })
}
