/**
 * Minimal baseline TIFF writer: uncompressed RGB, one strip, little-endian, sRGB. Opens in Photoshop, Lightroom, Affinity.
 * `px` is RGBA bytes (8-bit file) or RGB u16 (16-bit file); alpha is dropped.
 */
export function encodeTiff(w: number, h: number, px: Uint8ClampedArray<ArrayBuffer> | Uint16Array<ArrayBuffer>): Blob {
  const deep = px instanceof Uint16Array
  const bits = deep ? 16 : 8
  const pixels = w * h * 3 * (bits / 8)
  const entries = 11
  const ifdSize = 2 + entries * 12 + 4
  const ifd = 8
  const bpsAt = ifd + ifdSize // BitsPerSample values (3 x u16)
  const resAt = bpsAt + 6 // X/Y resolution rationals (2 x 8 bytes)
  const dataAt = resAt + 16
  const buf = new ArrayBuffer(dataAt)
  const dv = new DataView(buf)
  dv.setUint16(0, 0x4949) // "II": little-endian
  dv.setUint16(2, 42, true)
  dv.setUint32(4, ifd, true)
  dv.setUint16(ifd, entries, true)
  let p = ifd + 2
  const tag = (t: number, type: number, count: number, value: number): void => {
    dv.setUint16(p, t, true)
    dv.setUint16(p + 2, type, true)
    dv.setUint32(p + 4, count, true)
    if (type === 3 && count === 1) dv.setUint16(p + 8, value, true)
    else dv.setUint32(p + 8, value, true)
    p += 12
  }
  const SHORT = 3, LONG = 4, RATIONAL = 5
  tag(256, LONG, 1, w) // ImageWidth
  tag(257, LONG, 1, h) // ImageLength
  tag(258, SHORT, 3, bpsAt) // BitsPerSample
  tag(259, SHORT, 1, 1) // Compression: none
  tag(262, SHORT, 1, 2) // Photometric: RGB
  tag(273, LONG, 1, dataAt) // StripOffsets
  tag(277, SHORT, 1, 3) // SamplesPerPixel
  tag(278, LONG, 1, h) // RowsPerStrip
  tag(279, LONG, 1, pixels) // StripByteCounts
  tag(282, RATIONAL, 1, resAt) // XResolution
  tag(283, RATIONAL, 1, resAt + 8) // YResolution
  dv.setUint32(p, 0, true) // no next IFD
  for (let i = 0; i < 3; i++) dv.setUint16(bpsAt + i * 2, bits, true)
  for (const at of [resAt, resAt + 8]) {
    dv.setUint32(at, 300, true)
    dv.setUint32(at + 4, 1, true)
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
