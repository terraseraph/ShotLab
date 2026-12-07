import { describe, expect, it } from 'vitest'
import { encodeTiff } from './tiff'

const PX = [10, 20, 30, 255, 40, 50, 60, 0]

describe('encodeTiff', () => {
  it('writes a little-endian baseline RGB header', async () => {
    const blob = encodeTiff(2, 1, new Uint8ClampedArray(PX))
    expect(blob.type).toBe('image/tiff')
    const dv = new DataView(await blob.arrayBuffer())
    expect(String.fromCharCode(dv.getUint8(0), dv.getUint8(1))).toBe('II')
    expect(dv.getUint16(2, true)).toBe(42)
    expect(dv.getUint32(4, true)).toBe(8)
    expect(dv.getUint16(8, true)).toBe(11) // entries
    const tags = new Map<number, number>()
    for (let i = 0; i < 11; i++) tags.set(dv.getUint16(10 + i * 12, true), dv.getUint32(10 + i * 12 + 8, true))
    expect(tags.get(256)).toBe(2)
    expect(tags.get(257)).toBe(1)
    expect(tags.get(259)).toBe(1) // uncompressed
    expect(tags.get(279)).toBe(6) // 2 px x 3 bytes
    expect(dv.getUint32(10 + 11 * 12, true)).toBe(0) // no next IFD
  })

  it('drops alpha and stores RGB at StripOffsets', async () => {
    const buf = await encodeTiff(2, 1, new Uint8ClampedArray(PX)).arrayBuffer()
    const dv = new DataView(buf)
    let off = 0
    for (let i = 0; i < 11; i++) if (dv.getUint16(10 + i * 12, true) === 273) off = dv.getUint32(10 + i * 12 + 8, true)
    expect(buf.byteLength).toBe(off + 6)
    expect([...new Uint8Array(buf, off)]).toEqual([10, 20, 30, 40, 50, 60])
  })

  it('writes 16-bit RGB samples as given', async () => {
    const buf = await encodeTiff(2, 1, new Uint16Array([1, 28496, 65535, 257, 0, 47839])).arrayBuffer()
    const dv = new DataView(buf)
    let off = 0, count = 0
    for (let i = 0; i < 11; i++) {
      const tag = dv.getUint16(10 + i * 12, true), v = dv.getUint32(10 + i * 12 + 8, true)
      if (tag === 273) off = v
      if (tag === 279) count = v
    }
    expect(count).toBe(12) // 2 px x 3 x 2 bytes
    expect(buf.byteLength).toBe(off + 12)
    expect([...new Uint16Array(buf.slice(off))]).toEqual([1, 28496, 65535, 257, 0, 47839])
  })
})

describe('grey TIFF', () => {
  it('writes one BlackIsZero sample per pixel', async () => {
    const buf = await encodeTiff(2, 1, new Uint8ClampedArray(PX), { gray: true }).arrayBuffer()
    const dv = new DataView(buf)
    const tags = new Map<number, number>()
    for (let i = 0, n = dv.getUint16(8, true); i < n; i++) tags.set(dv.getUint16(10 + i * 12, true), dv.getUint32(10 + i * 12 + 8, true))
    expect(tags.get(262)).toBe(1)
    expect(tags.get(277)).toBe(1)
    expect(tags.get(258)).toBe(8)
    expect(tags.get(279)).toBe(2)
    expect([...new Uint8Array(buf, tags.get(273)!, 2)]).toEqual([10, 40])
  })
  it('16-bit grey takes the red value of each pixel', async () => {
    const buf = await encodeTiff(2, 1, new Uint16Array([1000, 0, 0, 2000, 5, 5]), { gray: true }).arrayBuffer()
    const dv = new DataView(buf)
    const at = buf.byteLength - 4
    expect([dv.getUint16(at, true), dv.getUint16(at + 2, true)]).toEqual([1000, 2000])
  })
})
