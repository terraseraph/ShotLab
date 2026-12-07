import { describe, expect, it } from 'vitest'
import { encodeJpeg } from './jpeg'

const solid = (w: number, rgb: [number, number, number]) => (_y: number, n: number) => {
  const a = new Uint8ClampedArray(w * n * 4)
  for (let i = 0; i < a.length; i += 4) a.set([...rgb, 255], i)
  return a
}
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!

/** Marker segments up to SOS, as [marker, offset, length]. */
function segments(b: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = []
  let i = 2
  while (i < b.length) {
    expect(b[i]).toBe(0xff)
    const m = b[i + 1]!
    const len = u16(b, i + 2)
    out.push([m, i, len])
    if (m === 0xda) break
    i += 2 + len
  }
  return out
}

describe('encodeJpeg', () => {
  it('writes SOI, JFIF, DQT, SOF0, DHT, SOS ... EOI', async () => {
    const b = await bytes(await encodeJpeg(20, 10, solid(20, [200, 100, 50])))
    expect([b[0], b[1]]).toEqual([0xff, 0xd8])
    expect([b[b.length - 2], b[b.length - 1]]).toEqual([0xff, 0xd9])
    const segs = segments(b)
    expect(segs.map((s) => s[0].toString(16))).toEqual(['e0', 'db', 'c0', 'c4', 'da'])
    expect(String.fromCharCode(...b.subarray(segs[0]![1] + 4, segs[0]![1] + 8))).toBe('JFIF')
  })

  it('declares the real height and width in SOF0 (height first)', async () => {
    const b = await bytes(await encodeJpeg(37, 19, solid(37, [1, 2, 3])))
    const sof = segments(b).find((s) => s[0] === 0xc0)!
    expect(b[sof[1] + 4]).toBe(8) // precision
    expect(u16(b, sof[1] + 5)).toBe(19)
    expect(u16(b, sof[1] + 7)).toBe(37)
    expect(b[sof[1] + 9]).toBe(3)
  })

  it('segment lengths match their content (DQT 132, DHT runs right up to SOS)', async () => {
    const b = await bytes(await encodeJpeg(8, 8, solid(8, [9, 9, 9])))
    const segs = segments(b)
    expect(segs.find((s) => s[0] === 0xdb)![2]).toBe(132)
    const dht = segs.find((s) => s[0] === 0xc4)!
    expect(dht[1] + 2 + dht[2]).toBe(segs.find((s) => s[0] === 0xda)![1])
  })

  it('never lets an unstuffed 0xFF into the scan data', async () => {
    const w = 64, h = 64
    const noise = (y: number, n: number) => {
      const a = new Uint8ClampedArray(w * n * 4)
      for (let i = 0; i < a.length; i++) a[i] = (Math.imul(i + 1, 2654435761) + y * 97) >>> 24
      return a
    }
    const b = await bytes(await encodeJpeg(w, h, noise))
    const sos = segments(b).find((s) => s[0] === 0xda)!
    for (let i = sos[1] + 2 + sos[2]; i < b.length - 2; i++) if (b[i] === 0xff) expect(b[i + 1]).toBe(0)
  })

  it('asks for rows in strips of 8 and handles sizes that are not multiples of 8', async () => {
    const calls: [number, number][] = []
    await encodeJpeg(13, 21, (y, n) => (calls.push([y, n]), new Uint8Array(13 * n * 4)))
    expect(calls).toEqual([[0, 8], [8, 8], [16, 5]])
  })

  it('accepts async row sources', async () => {
    const b = await bytes(await encodeJpeg(8, 8, async () => new Uint8Array(8 * 8 * 4)))
    expect(b.length).toBeGreaterThan(100)
  })

  it('higher quality gives a bigger file, and out-of-range quality is clamped', async () => {
    const rows = (_y: number, n: number) => Uint8Array.from({ length: 32 * n * 4 }, (_, i) => (i * 7919) % 251)
    const size = async (q: number) => (await encodeJpeg(32, 32, rows, q)).size
    expect(await size(95)).toBeGreaterThan(await size(30))
    expect(await size(1000)).toBe(await size(100))
    expect(await size(-5)).toBe(await size(1))
  })
})

describe('grey JPEG', () => {
  it('has one component and a shorter header', async () => {
    const rgb = await bytes(await encodeJpeg(16, 16, solid(16, [90, 90, 90])))
    const g = await bytes(await encodeJpeg(16, 16, solid(16, [90, 90, 90]), 90, true))
    expect(g.length).toBeLessThan(rgb.length)
    let p = 2
    while (g[p + 1] !== 0xc0) p += 2 + ((g[p + 2]! << 8) | g[p + 3]!)
    expect(g[p + 9]).toBe(1)
    expect([g[g.length - 2], g[g.length - 1]]).toEqual([0xff, 0xd9])
  })
})
