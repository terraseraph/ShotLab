import { describe, expect, it } from 'vitest'
import { parseWorking } from '@shotlab/grade/gl'
import { toSdw2, wantsUpgrade, type Linear16 } from './decode'

/** The old 16-byte-header format, built by hand: what an older build or a stored buffer would hold. */
function sdw1(img: Linear16): ArrayBuffer {
  const buf = new ArrayBuffer(16 + img.data.length * 2), dv = new DataView(buf)
  ;[83, 68, 87, 49].forEach((c, i) => dv.setUint8(i, c))
  dv.setUint32(4, img.width, true)
  dv.setUint32(8, img.height, true)
  dv.setUint32(12, img.raw ? 1 : 0, true)
  new Uint16Array(buf, 16).set(img.data)
  return buf
}
const px = new Uint16Array([0, 1, 255, 1000, 20000, 32768, 40000, 65534, 65535, 12345, 54321, 7])
const halfToFloat = (h: number): number => {
  const e = (h >> 10) & 31, m = h & 1023
  return e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15)
}

describe('working image format', () => {
  it('SDW1 still parses, as headroom 1', () => {
    const w = parseWorking(sdw1({ width: 2, height: 2, raw: true, data: px }))
    expect(w).toMatchObject({ width: 2, height: 2, raw: true, headroom: 1 })
    expect(halfToFloat(w.half[8])).toBeCloseTo(1, 6)
  })
  it('a JPEG-source image (headroom 1) gives identical half floats through SDW2 and SDW1', () => {
    const img: Linear16 = { width: 2, height: 2, raw: false, data: px } // a JPEG: no headroom set
    const a = parseWorking(toSdw2(img)), b = parseWorking(sdw1(img))
    expect(a.headroom).toBe(1)
    expect(Array.from(a.half)).toEqual(Array.from(b.half))
  })
  it('SDW2 carries the headroom and scales exactly by it', () => {
    const buf = toSdw2({ width: 2, height: 2, raw: true, data: px, headroom: 4 })
    new DataView(buf).setUint32(20, 0, true) // force sRGB: headroom 4 is Rec.2020 by default (next test)
    const w = parseWorking(buf)
    expect(w.headroom).toBe(4)
    const one = parseWorking(toSdw2({ width: 2, height: 2, raw: true, data: px, headroom: 1 }))
    // a power-of-two scale is exact in half floats: the same mantissa, the exponent two higher
    for (let i = 0; i < px.length; i++) expect(halfToFloat(w.half[i])).toBe(halfToFloat(one.half[i]) * 4)
    expect(halfToFloat(w.half[8])).toBe(4)
  })
  it('a headroom image is Rec.2020: greys stay grey, a saturated colour goes negative in sRGB (kept, not clipped)', () => {
    const w = parseWorking(toSdw2({ width: 2, height: 1, raw: true, data: new Uint16Array([30000, 30000, 30000, 40000, 0, 0]), headroom: 4 }))
    expect(w.space).toBe(1)
    const f = (i: number): number => {
      const h = w.half[i]!, v = halfToFloat(h & 0x7fff)
      return h & 0x8000 ? -v : v
    }
    expect(f(0)).toBeCloseTo(f(1), 2)
    expect(f(1)).toBeCloseTo(f(2), 2)
    expect(f(4)).toBeLessThan(0) // deep red: green is outside sRGB
  })
  it('rejects anything else', () => {
    expect(() => parseWorking(new ArrayBuffer(32))).toThrow()
  })
})

describe('wantsUpgrade', () => {
  it('desktop RAW: 2048 -> 3072 for a 5600 px photo', () => expect(wantsUpgrade(2048, 3072, 5600)).toBe(true))
  it('never on phones (wanted size is the same)', () => expect(wantsUpgrade(2048, 2048, 5600)).toBe(false))
  it('not when the photo is no bigger than what we have', () => expect(wantsUpgrade(2048, 3072, 2048)).toBe(false))
  it('not once already upgraded', () => expect(wantsUpgrade(3072, 3072, 5600)).toBe(false))
})
