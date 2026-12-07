import { describe, expect, it } from 'vitest'
import { readJpegExif } from './exif'
import { ADOBE_FROM_SRGB } from '@shotlab/grade'
import { adobeIcc, buildExif, grayIcc, iccFor, injectJpeg, injectPng, p3Icc, prophotoIcc, srgbIcc } from './exif-write'
import { encodeJpeg } from './jpeg'
import { boxDown, sharpen } from './pixels'

const solid = (w: number) => (_y: number, n: number) => new Uint8ClampedArray(w * n * 4).fill(180)
const jpeg = async (): Promise<Uint8Array> => new Uint8Array(await (await encodeJpeg(16, 16, solid(16))).arrayBuffer())
const cam = { make: 'Canon', model: 'Canon EOS R5', lens: 'RF 35mm F1.8', shutter: 1 / 250, aperture: 2.8, iso: 400, focal: 35, date: '2026-11-03 14:22:10' }

/** Marker segments up to SOS: [marker, payload start, payload length]. */
function segments(b: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let i = 2; i + 4 <= b.length; ) {
    expect(b[i]).toBe(0xff)
    const len = (b[i + 2]! << 8) | b[i + 3]!
    out.push([b[i + 1]!, i + 4, len - 2])
    if (b[i + 1] === 0xda) break
    i += 2 + len
  }
  return out
}

describe('JPEG metadata', () => {
  it('round-trips the camera facts through readJpegExif', async () => {
    const out = injectJpeg(await jpeg(), buildExif(cam), null)
    expect(readJpegExif(out)).toEqual(cam)
  })
  it('writes only what is known, and never GPS', async () => {
    const out = injectJpeg(await jpeg(), buildExif({ make: 'Sony' }), null)
    expect(readJpegExif(out)).toEqual({ make: 'Sony' })
    expect(String.fromCharCode(...out).includes('GPS')).toBe(false)
  })
  it('keeps SOI first and JFIF before EXIF and ICC, with the rest intact', async () => {
    const src = await jpeg()
    const out = injectJpeg(src, buildExif(cam), srgbIcc())
    expect([out[0], out[1]]).toEqual([0xff, 0xd8])
    const s = segments(out)
    expect(s.map((x) => x[0]).slice(0, 3)).toEqual([0xe0, 0xe1, 0xe2])
    // the ICC segment carries the whole profile
    const [, at, len] = s[2]!
    expect(String.fromCharCode(...out.subarray(at, at + 11))).toBe('ICC_PROFILE')
    expect(len).toBe(14 + srgbIcc().length)
    // the original image data (from the first marker after JFIF) is still there, byte for byte, up to EOI
    const afterJfif = (b: Uint8Array) => {
      const j = segments(b)[0]!
      return b.subarray(j[1] + j[2])
    }
    const o = afterJfif(out)
    expect(Array.from(o.subarray(o.length - afterJfif(src).length))).toEqual(Array.from(afterJfif(src)))
    expect([out[out.length - 2], out[out.length - 1]]).toEqual([0xff, 0xd9])
  })
  it('replaces an existing EXIF instead of adding a second one', async () => {
    const once = injectJpeg(await jpeg(), buildExif({ make: 'A' }), srgbIcc())
    const twice = injectJpeg(once, buildExif({ make: 'B' }), srgbIcc())
    expect(segments(twice).filter((x) => x[0] === 0xe1)).toHaveLength(1)
    expect(segments(twice).filter((x) => x[0] === 0xe2)).toHaveLength(1)
    expect(readJpegExif(twice).make).toBe('B')
  })
})

describe('sRGB profile', () => {
  it('has a valid header and matching size', () => {
    const p = srgbIcc()
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength)
    expect(dv.getUint32(0)).toBe(p.length)
    expect(String.fromCharCode(...p.subarray(36, 40))).toBe('acsp')
    expect(String.fromCharCode(...p.subarray(12, 20))).toBe('mntrRGB ')
    expect(dv.getUint32(128)).toBe(9) // tag count
  })
})

describe('PNG metadata', () => {
  it('puts iCCP and eXIf after IHDR and keeps the image chunks', () => {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const ch = (t: string, n: number) => [0, 0, 0, n, ...[...t].map((c) => c.charCodeAt(0)), ...new Array<number>(n).fill(0), 0, 0, 0, 0]
    const src = new Uint8Array([...sig, ...ch('IHDR', 13), ...ch('sRGB', 1), ...ch('IDAT', 4), ...ch('IEND', 0)])
    const out = injectPng(src, buildExif(cam), srgbIcc())
    const types: string[] = []
    for (let o = 8; o < out.length; ) {
      const len = new DataView(out.buffer, out.byteOffset).getUint32(o)
      types.push(String.fromCharCode(...out.subarray(o + 4, o + 8)))
      o += 12 + len
    }
    expect(types).toEqual(['IHDR', 'iCCP', 'eXIf', 'IDAT', 'IEND'])
  })
})

describe('pixel passes', () => {
  it('boxDown averages blocks exactly', () => {
    const px = new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255, 200, 200, 200, 255, 100, 100, 100, 255])
    const r = boxDown(px, 2, 2, 2, 4)
    expect([r.w, r.h]).toEqual([1, 1])
    expect(Array.from(r.px)).toEqual([100, 100, 100, 255])
  })
  it('sharpen leaves flat areas alone and boosts an edge', () => {
    const w = 20, h = 4
    const px = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) px.set(i % w < 10 ? [60, 60, 60, 255] : [200, 200, 200, 255], i * 4)
    sharpen(px, w, h, 4, 'screen', 'std')
    expect(px[0]).toBe(60)
    expect(px[(w - 1) * 4]).toBe(200)
    expect(px[9 * 4]!).toBeLessThan(60) // dark side of the edge undershoots
    expect(px[10 * 4]!).toBeGreaterThan(200) // bright side overshoots
  })

  it('builds a Display P3 profile of its own (same layout, different primaries)', () => {
    const a = srgbIcc(), b = p3Icc()
    expect(b.length).toBeGreaterThan(2000)
    expect(String.fromCharCode(...b.subarray(36, 40))).toBe('acsp')
    expect(new DataView(b.buffer).getUint32(0)).toBe(b.length)
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false)
  })
})

describe('colour space profiles', () => {
  // the published D50-adapted colorants (Adobe's profile; the ICC's ROMM profile)
  const colorants = (p: Uint8Array): number[][] => {
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength)
    const out: number[][] = []
    for (let i = 0, n = dv.getUint32(128); i < n; i++) {
      const sig = String.fromCharCode(...p.subarray(132 + i * 12, 136 + i * 12)), off = dv.getUint32(136 + i * 12)
      if (/^[rgb]XYZ$/.test(sig)) out.push([dv.getInt32(off + 8) / 65536, dv.getInt32(off + 12) / 65536, dv.getInt32(off + 16) / 65536])
    }
    return out
  }
  it('Adobe RGB colorants match the published ones', () => {
    const c = colorants(adobeIcc())
    const want = [[0.60974, 0.31111, 0.01947], [0.20528, 0.62567, 0.06087], [0.14919, 0.06322, 0.74457]]
    want.forEach((w, i) => w.forEach((v, j) => expect(c[i]![j]).toBeCloseTo(v, 3)))
  })
  it('ProPhoto colorants match the published ones', () => {
    const c = colorants(prophotoIcc())
    const want = [[0.79767, 0.28804, 0], [0.13519, 0.71188, 0], [0.0313, 0.00009, 0.8249]]
    want.forEach((w, i) => w.forEach((v, j) => expect(c[i]![j]).toBeCloseTo(v, 3)))
  })
  it('sRGB-to-Adobe matrix keeps white white', () => {
    const m = ADOBE_FROM_SRGB
    for (let r = 0; r < 3; r++) expect(m[r * 3]! + m[r * 3 + 1]! + m[r * 3 + 2]!).toBeCloseTo(1, 4)
    expect(m[0]).toBeCloseTo(0.7152, 3) // the published sRGB -> Adobe RGB red row starts 0.7152
  })
  it('the grey profile is a one-curve GRAY profile; each profile is self-consistent', () => {
    const g = grayIcc()
    expect(String.fromCharCode(...g.subarray(16, 20))).toBe('GRAY')
    for (const p of [adobeIcc(), prophotoIcc(), g]) {
      expect(new DataView(p.buffer, p.byteOffset).getUint32(0)).toBe(p.length)
      expect(String.fromCharCode(...p.subarray(36, 40))).toBe('acsp')
    }
    expect(new DataView(g.buffer, g.byteOffset).getUint32(128)).toBe(4) // desc, cprt, wtpt, kTRC
    expect(iccFor('gray')).toBe(g)
  })
})
