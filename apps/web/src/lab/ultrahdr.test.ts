import { describe, expect, it } from 'vitest'
import { assembleUltraHdr, gainJpeg, gainMax, isoGain, mpf, parseUltraHdr, quantiseGain, MAX_STOPS } from './ultrahdr'
import { encodeJpeg } from './jpeg'
import { injectJpeg, srgbIcc, buildExif } from './exif-write'

const solid = (w: number) => (_y: number, n: number) => new Uint8ClampedArray(w * n * 4).fill(180)
const bytes = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer())
const text = (b: Uint8Array): string => new TextDecoder().decode(b)

describe('gain map values', () => {
  it('has no map when nothing is above SDR, and caps the top at two stops', () => {
    expect(gainMax(new Float32Array([0, 0.05, 0]))).toBe(0)
    expect(gainMax(new Float32Array([0, 1.2, 0.5]))).toBeCloseTo(1.2)
    expect(gainMax(new Float32Array([0, 5]))).toBe(MAX_STOPS)
  })
  it('scales log gain to 0..255 between 0 and the max, clamped', () => {
    const q = quantiseGain(new Float32Array([0, 0.5, 1, 3]), 1)
    expect([...q]).toEqual([0, 128, 255, 255])
  })
})

describe('Ultra HDR container', () => {
  it('points MPF at the gain map JPEG and carries both XMP packets', async () => {
    const primary = injectJpeg(await bytes(await encodeJpeg(16, 16, solid(16))), buildExif({ make: 'Canon' }), srgbIcc())
    const q = quantiseGain(new Float32Array(16).fill(1), 2)
    const gain = await bytes(await gainJpeg(q, 4, 4))
    const out = assembleUltraHdr(primary, gain, 2)
    expect([out[0], out[1]]).toEqual([0xff, 0xd8])
    const r = parseUltraHdr(out)!
    expect([r.gain[0], r.gain[1]]).toEqual([0xff, 0xd8]) // the offset lands on the second image's SOI
    expect([r.gain[r.gain.length - 2], r.gain[r.gain.length - 1]]).toEqual([0xff, 0xd9])
    expect(out.subarray(out.length - r.gain.length)).toEqual(r.gain) // and the second image runs to the end of the file
    expect(r.primaryXmp).toContain('hdrgm:Version="1.0"')
    expect(r.primaryXmp).toContain(`Item:Length="${r.gain.length}"`)
    expect(r.primaryXmp).toContain('Item:Semantic="GainMap"')
    expect(r.gainXmp).toContain('hdrgm:GainMapMax="2"')
    expect(r.gainXmp).toContain('hdrgm:BaseRenditionIsHDR="False"')
    expect(r.gainXmp).toContain('hdrgm:HDRCapacityMax="2"')
  })

  it('declares the primary length in MPF, and the gain map is a one-channel JPEG', async () => {
    const primary = await bytes(await encodeJpeg(16, 16, solid(16)))
    const gain = await bytes(await gainJpeg(new Uint8Array(16).fill(200), 4, 4))
    const out = assembleUltraHdr(primary, gain, 1)
    expect(mpf(0, 0, 0).length).toBe(90) // marker + length + 86 bytes
    let o = 2
    while (!(out[o + 1] === 0xe2 && text(out.subarray(o + 4, o + 7)) === 'MPF')) o += 2 + ((out[o + 2]! << 8) | out[o + 3]!)
    const dv = new DataView(out.buffer, out.byteOffset)
    const entries = o + 8 + 50
    expect(dv.getUint32(entries + 4)).toBe(out.length - parseUltraHdr(out)!.gain.length) // primary size
    expect(dv.getUint32(entries + 8)).toBe(0)
    const g = parseUltraHdr(out)!.gain
    let p = 2
    while (g[p + 1] !== 0xc0) p += 2 + ((g[p + 2]! << 8) | g[p + 3]!)
    expect(g[p + 9]).toBe(1) // SOF0 lists one component
  })

  it('writes the ISO 21496-1 block big-endian with the right top value', () => {
    const s = isoGain(2)
    const id = 'urn:iso:std:iso:ts:21496:-1\0'
    expect(text(s.subarray(4, 4 + id.length))).toBe(id)
    const dv = new DataView(s.buffer, s.byteOffset)
    const at = 4 + id.length
    expect(s.length - at).toBe(61) // single-channel descriptor
    expect(dv.getUint32(at + 13)).toBe(2 * 65536) // alternate headroom numerator (stops x 65536)
    expect(dv.getUint32(at + 21 + 8)).toBe(2 * 65536) // gain map max numerator
  })
})
