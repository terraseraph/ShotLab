import { describe, expect, it } from 'vitest'
import { readRawPreview } from './rawpreview'

const jpeg = (n: number, fill: number): Uint8Array => {
  const b = new Uint8Array(n).fill(fill)
  b[0] = 0xff
  b[1] = 0xd8
  return b
}
/** A reader over a buffer that records what it was asked for. */
function over(file: Uint8Array) {
  const calls: [number, number][] = []
  return { calls, read: async (o: number, l: number) => (calls.push([o, l]), file.slice(o, o + l)), total: () => calls.reduce((a, c) => a + c[1], 0) }
}

type Entry = [tag: number, type: number, count: number, value: number]
/** A TIFF with the given IFDs at the given offsets (each `[offset, entries, nextIfd]`), padded to `size`, JPEGs placed at their offsets. */
function tiff(le: boolean, ifds: [number, Entry[], number][], blobs: [number, Uint8Array][], size: number, magic = 42): Uint8Array {
  const f = new Uint8Array(size)
  const v = new DataView(f.buffer)
  f[0] = f[1] = le ? 0x49 : 0x4d
  v.setUint16(2, magic, le)
  v.setUint32(4, ifds[0]![0], le)
  for (const [off, entries, next] of ifds) {
    v.setUint16(off, entries.length, le)
    entries.forEach(([tag, type, count, value], i) => {
      const e = off + 2 + i * 12
      v.setUint16(e, tag, le)
      v.setUint16(e + 2, type, le)
      v.setUint32(e + 4, count, le)
      if (type === 3 && count === 1) v.setUint16(e + 8, value, le)
      else v.setUint32(e + 8, value, le)
    })
    v.setUint32(off + 2 + entries.length * 12, next, le)
  }
  for (const [o, b] of blobs) f.set(b, o)
  return f
}

describe('readRawPreview: TIFF RAWs', () => {
  it('finds a SubIFD preview far into a big file, reading little', async () => {
    const big = jpeg(40_000, 1)
    const thumb = jpeg(5_000, 2)
    // IFD0 at 8: orientation 6, SubIFDs -> [0x1000, 0x1100]; SubIFD 1 is a 160px thumb, SubIFD 2 a 1024x683 preview.
    const f = tiff(
      true,
      [
        [8, [[0x112, 3, 1, 6], [0x14a, 4, 2, 0x200]], 0],
        [0x1000, [[0x100, 4, 1, 160], [0x101, 4, 1, 120], [0x103, 3, 1, 7], [0x106, 3, 1, 6], [0x111, 4, 1, 0x3000], [0x117, 4, 1, thumb.length]], 0],
        [0x1100, [[0x100, 4, 1, 1024], [0x101, 4, 1, 683], [0x103, 3, 1, 7], [0x106, 3, 1, 2], [0x111, 4, 1, 0x4000], [0x117, 4, 1, big.length]], 0]
      ],
      [[0x3000, thumb], [0x4000, big]],
      30_000_000
    )
    new DataView(f.buffer).setUint32(0x200, 0x1000, true)
    new DataView(f.buffer).setUint32(0x204, 0x1100, true)
    const r = over(f)
    const p = await readRawPreview(r.read, f.length)
    expect(p?.orientation).toBe(6)
    expect(p?.jpeg).toEqual(big)
    expect(r.total()).toBeLessThan(400_000)
  })

  it('reads IFD1 JPEGInterchangeFormat (big-endian, CR2/ARW style) and follows IFD chains beyond the first read', async () => {
    const pv = jpeg(20_000, 3)
    const f = tiff(false, [[8, [[0x112, 3, 1, 1]], 0x50000], [0x50000, [[0x100, 4, 1, 640], [0x101, 4, 1, 424], [0x201, 4, 1, 0x60000], [0x202, 4, 1, pv.length]], 0]], [[0x60000, pv]], 1_000_000)
    const r = over(f)
    expect((await readRawPreview(r.read, f.length))?.jpeg).toEqual(pv)
    expect(r.calls.length).toBeGreaterThanOrEqual(3) // header, far IFD, the JPEG
  })

  it('picks the smallest preview of at least 320 px, else the largest of unknown size', async () => {
    const a = jpeg(3_000, 1) // 160 px
    const b = jpeg(30_000, 2) // 800 px
    const c = jpeg(300_000, 3) // 3000 px
    const f = tiff(true, [[8, [[0x100, 4, 1, 160], [0x101, 4, 1, 100], [0x201, 4, 1, 0x1000], [0x202, 4, 1, a.length]], 0x100], [0x100, [[0x100, 4, 1, 800], [0x101, 4, 1, 600], [0x201, 4, 1, 0x2000], [0x202, 4, 1, b.length]], 0x200], [0x200, [[0x100, 4, 1, 3000], [0x101, 4, 1, 2000], [0x201, 4, 1, 0x10000], [0x202, 4, 1, c.length]], 0]], [[0x1000, a], [0x2000, b], [0x10000, c]], 1_000_000)
    expect((await readRawPreview(over(f).read, f.length))?.jpeg).toEqual(b)
    // Same file, sizes unknown: the largest.
    const g = tiff(true, [[8, [[0x201, 4, 1, 0x1000], [0x202, 4, 1, a.length]], 0x100], [0x100, [[0x201, 4, 1, 0x10000], [0x202, 4, 1, c.length]], 0]], [[0x1000, a], [0x10000, c]], 1_000_000)
    expect((await readRawPreview(over(g).read, g.length))?.jpeg).toEqual(c)
  })

  it('ignores lossless-JPEG raw strips, and bytes that are not a JPEG', async () => {
    const raw = jpeg(50_000, 9)
    const f = tiff(true, [[8, [[0x103, 3, 1, 7], [0x106, 3, 1, 32803], [0x111, 4, 1, 0x1000], [0x117, 4, 1, raw.length]], 0]], [[0x1000, raw]], 100_000)
    expect(await readRawPreview(over(f).read, f.length)).toBeNull()
    const junk = new Uint8Array(5_000).fill(5)
    const g = tiff(true, [[8, [[0x201, 4, 1, 0x1000], [0x202, 4, 1, junk.length]], 0]], [[0x1000, junk]], 100_000)
    expect(await readRawPreview(over(g).read, g.length)).toBeNull()
  })

  it('finds the Panasonic RW2 JpgFromRaw (tag 0x2E, modified magic)', async () => {
    const pv = jpeg(60_000, 4)
    const f = tiff(true, [[0x18, [[0x2e, 7, pv.length, 0x2000]], 0]], [[0x2000, pv]], 500_000, 0x55)
    expect((await readRawPreview(over(f).read, f.length))?.jpeg).toEqual(pv)
  })

  it('finds an Olympus ORF preview (modified magic) in the EXIF IFD when nothing else has one', async () => {
    const pv = jpeg(10_000, 6)
    const f = tiff(true, [[8, [[0x8769, 4, 1, 0x300]], 0], [0x300, [[0x201, 4, 1, 0x2000], [0x202, 4, 1, pv.length]], 0]], [[0x2000, pv]], 100_000, 0x4f52)
    expect((await readRawPreview(over(f).read, f.length))?.jpeg).toEqual(pv)
  })

  it('gives up on junk, tiny files and loops', async () => {
    expect(await readRawPreview(over(new Uint8Array(100)).read, 100)).toBeNull()
    expect(await readRawPreview(over(new Uint8Array(5)).read, 5)).toBeNull()
    const loop = tiff(true, [[8, [[0x112, 3, 1, 1]], 8]], [], 1000)
    expect(await readRawPreview(over(loop).read, loop.length)).toBeNull()
  })
})

describe('readRawPreview: Fujifilm RAF', () => {
  it('reads the JPEG offset and length from the header', async () => {
    const pv = jpeg(30_000, 7)
    const f = new Uint8Array(2_000_000)
    f.set(new TextEncoder().encode('FUJIFILMCCD-RAW 0201FF39'))
    new DataView(f.buffer).setUint32(84, 0x1000, false)
    new DataView(f.buffer).setUint32(88, pv.length, false)
    f.set(pv, 0x1000)
    const r = over(f)
    expect((await readRawPreview(r.read, f.length))?.jpeg).toEqual(pv)
    expect(r.total()).toBeLessThan(300_000 + pv.length)
  })
})

describe('readRawPreview: Canon CR3', () => {
  const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
    const body = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
    let o = 0
    for (const p of parts) (body.set(p, o), (o += p.length))
    const out = new Uint8Array(8 + body.length)
    new DataView(out.buffer).setUint32(0, out.length, false)
    out.set(new TextEncoder().encode(type), 4)
    out.set(body, 8)
    return out
  }
  it('walks the boxes to the PRVW preview, skipping a large moov', async () => {
    const pv = jpeg(50_000, 8)
    const prvwHead = new Uint8Array(16)
    const v = new DataView(prvwHead.buffer)
    v.setUint16(4, 1, false)
    v.setUint16(6, 1620, false)
    v.setUint16(8, 1080, false)
    v.setUint16(10, 1, false)
    v.setUint32(12, pv.length, false)
    const uuid = new Uint8Array([0xea, 0xf4, 0x2b, 0x5e, 0x1c, 0x98, 0x4b, 0x88, 0xb9, 0xfb, 0xb7, 0xdc, 0x40, 0x6e, 0x4d, 0x16])
    const ftyp = box('ftyp', new TextEncoder().encode('crx '), new Uint8Array(4), new TextEncoder().encode('crx isom'))
    const f = new Uint8Array([...ftyp, ...box('moov', new Uint8Array(150_000)), ...box('uuid', uuid, new Uint8Array(8), box('PRVW', prvwHead, pv)), ...box('mdat', new Uint8Array(2_000_000))])
    const r = over(f)
    expect((await readRawPreview(r.read, f.length))?.jpeg).toEqual(pv)
    expect(r.total()).toBeLessThan(300_000 + pv.length)
  })
})
