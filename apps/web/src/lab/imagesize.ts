/**
 * An image's upright pixel size read from its file header (JPEG, PNG, WebP), so zooming in doesn't need a throwaway
 * full decode just to learn the size. Returns null when the bytes aren't understood: the caller then decodes.
 */
export function headerSize(b: Uint8Array): { w: number; h: number } | null {
  try {
    const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const tag = (o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n))
    if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b, d)
    if (tag(1, 3) === 'PNG') return d.getUint32(16) && d.getUint32(20) ? { w: d.getUint32(16), h: d.getUint32(20) } : null
    if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') return webp(b, d, tag)
  } catch {
    // truncated bytes: fall through to null
  }
  return null
}

function jpeg(b: Uint8Array, d: DataView): { w: number; h: number } | null {
  let orient = 1
  for (let o = 2; o + 4 <= b.length && b[o] === 0xff; ) {
    const m = b[o + 1]!
    if (m === 0xff) { o++; continue } // fill byte
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { o += 2; continue } // markers with no length
    const len = d.getUint16(o + 2)
    if (m === 0xe1 && String.fromCharCode(...b.subarray(o + 4, o + 10)) === 'Exif\0\0') orient = exifOrientation(d, o + 10)
    // start of frame (baseline / extended / progressive): height then width
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      const h = d.getUint16(o + 5), w = d.getUint16(o + 7)
      if (!w || !h) return null
      return orient >= 5 && orient <= 8 ? { w: h, h: w } : { w, h }
    }
    if (m === 0xda) return null
    o += 2 + len
  }
  return null
}

/** EXIF Orientation (1-8) from the TIFF block at `t`; 1 when absent or unreadable. */
function exifOrientation(d: DataView, t: number): number {
  try {
    const le = d.getUint16(t) === 0x4949
    const ifd = t + d.getUint32(t + 4, le)
    for (let i = 0, n = d.getUint16(ifd, le); i < n; i++) {
      const e = ifd + 2 + i * 12
      if (d.getUint16(e, le) === 0x112) return d.getUint16(e + 8, le)
    }
  } catch {
    // no orientation
  }
  return 1
}

function webp(b: Uint8Array, d: DataView, tag: (o: number, n: number) => string): { w: number; h: number } | null {
  const k = tag(12, 4)
  if (k === 'VP8X') return { w: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), h: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) }
  if (k === 'VP8L') {
    if (b[20] !== 0x2f) return null
    const v = d.getUint32(21, true)
    return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }
  }
  if (k === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null
    return { w: d.getUint16(26, true) & 0x3fff, h: d.getUint16(28, true) & 0x3fff }
  }
  return null
}
