import { describe, expect, it } from 'vitest'
import { RemoteSource, type RemoteClient, type RemoteEntry } from './remote'
import { newSidecar } from './sidecar'

/** An in-memory server: files by path (relative to the start folder). */
function fake(files: Record<string, Uint8Array | string>) {
  const store = new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]))
  const calls: string[] = []
  const client: RemoteClient = {
    async list(dir) {
      calls.push('list ' + dir)
      const prefix = dir ? dir + '/' : ''
      const seen = new Map<string, RemoteEntry>()
      for (const [path, bytes] of store) {
        if (!path.startsWith(prefix)) continue
        const rest = path.slice(prefix.length)
        const slash = rest.indexOf('/')
        if (slash < 0) seen.set(rest, { name: rest, isDir: false, size: bytes.length, modified: 1000 })
        else seen.set(rest.slice(0, slash), { name: rest.slice(0, slash), isDir: true })
      }
      return seen.size || !dir ? [...seen.values()] : null
    },
    async read(path) {
      calls.push('read ' + path)
      return store.get(path) ?? null
    },
    async readRange(path, offset, length) {
      calls.push(`range ${path} ${offset} ${length}`)
      return store.get(path)?.slice(offset, offset + length) ?? null
    },
    async write(path, bytes) {
      calls.push('write ' + path)
      store.set(path, bytes)
    },
    close: () => void calls.push('close')
  }
  return { client, store, calls }
}

const src = (f: ReturnType<typeof fake>) => new RemoteSource('r1', f.client, 'Studio NAS', 'sftp', 'prof1')

describe('RemoteSource', () => {
  const files = { 'a.jpg': 'jpg', 'B.NEF': 'raw', 'clip.mp4': 'v', 'notes.txt': 'x', '.hidden/x.jpg': 'x', '_edits/a.jpg.json': '{}', 'trip/c.png': 'p', 'trip/Edited/c.jpg': 'e' }

  it('lists photos, folders and hides clutter', async () => {
    const l = await src(fake(files)).list()
    expect(l.photos.map((p) => [p.id, p.kind, p.size])).toEqual([['a.jpg', 'image', 3], ['B.NEF', 'raw', 3], ['clip.mp4', 'video', 1]])
    expect(l.folders.map((f) => f.id)).toEqual(['trip'])
    const sub = await src(fake(files)).list('trip')
    expect(sub.photos.map((p) => p.id)).toEqual(['trip/c.png'])
    expect(sub.folders.map((f) => f.name)).toEqual(['Edited'])
  })

  it('fails clearly for a missing folder', async () => {
    await expect(src(fake(files)).list('gone')).rejects.toThrow(/not found on Studio NAS/)
  })

  it('reads originals once and keeps the last few', async () => {
    const f = fake(files)
    const s = src(f)
    const [p] = (await s.list()).photos
    const [x, y] = await Promise.all([s.read(p), s.read(p)])
    expect(await x.text()).toBe('jpg')
    expect(y).toBe(x)
    await s.read(p)
    expect(f.calls.filter((c) => c === 'read a.jpg')).toHaveLength(1)
    for (let i = 0; i < 6; i++) f.store.set(`z${i}.jpg`, new Uint8Array([i]))
    for (let i = 0; i < 6; i++) await s.read({ id: `z${i}.jpg`, name: `z${i}.jpg`, kind: 'image', dir: '' })
    await s.read(p) // evicted by now: fetched again
    expect(f.calls.filter((c) => c === 'read a.jpg')).toHaveLength(2)
  })

  it('reports a vanished original', async () => {
    await expect(src(fake({})).read({ id: 'x.jpg', name: 'x.jpg', kind: 'image', dir: '' })).rejects.toThrow(/no longer on/)
  })

  it('reads and writes sidecars in _edits, listing the folder only once', async () => {
    const f = fake(files)
    const s = src(f)
    const photos = (await s.list()).photos
    expect(await s.readSidecar(photos[1])).toBeNull() // B.NEF has none
    expect(await s.readSidecar(photos[0])).toBeNull() // '{}' is not a valid sidecar
    expect(f.calls.filter((c) => c === 'list _edits')).toHaveLength(1)
    const sc = newSidecar({ name: 'B.NEF' }, { exposure: 1 }, 'test')
    await s.writeSidecar(photos[1], sc)
    expect(f.calls).toContain('write _edits/B.NEF.json')
    expect(await s.readSidecar(photos[1])).toEqual(sc)
  })

  it('writes sidecars and copies beside photos in subfolders', async () => {
    const f = fake(files)
    const s = src(f)
    const [p] = (await s.list('trip')).photos
    await s.writeSidecar(p, newSidecar({ name: p.name }, {}, 't'))
    await s.saveCopy(p, 'c.jpg', new Blob([new Uint8Array([1, 2, 3])]))
    expect(f.calls).toContain('write trip/_edits/c.png.json')
    expect([...f.store.get('trip/Edited/c.jpg')!]).toEqual([1, 2, 3])
  })

  it('is writable, knows its saved connection, and closes the client', () => {
    const f = fake(files)
    const s = src(f)
    expect(s.capabilities).toEqual({ browse: true, write: true })
    expect(s.profileId).toBe('prof1')
    s.close()
    expect(f.calls).toContain('close')
  })
})

describe('RemoteSource.rawPreview', () => {
  // A minimal little-endian TIFF: IFD0 at 8 with a 640x424 JPEGInterchangeFormat at the end of a 5 MB file.
  const jpg = new Uint8Array(4000).fill(1)
  jpg[0] = 0xff
  jpg[1] = 0xd8
  const raw = new Uint8Array(5_000_000)
  const dv = new DataView(raw.buffer)
  raw.set([0x49, 0x49, 42, 0])
  dv.setUint32(4, 8, true)
  const ents: [number, number][] = [[0x100, 640], [0x101, 424], [0x201, raw.length - jpg.length], [0x202, jpg.length]]
  dv.setUint16(8, ents.length, true)
  ents.forEach(([tag, val], i) => (dv.setUint16(10 + i * 12, tag, true), dv.setUint16(12 + i * 12, 4, true), dv.setUint32(14 + i * 12, 1, true), dv.setUint32(18 + i * 12, val, true)))
  raw.set(jpg, raw.length - jpg.length)

  it('reads the embedded JPEG by ranges and never downloads the file', async () => {
    const f = fake({ 'a.nef': raw })
    const s = src(f)
    const photo = (await s.list('')).photos[0]!
    const p = await s.rawPreview(photo)
    expect(new Uint8Array(await p!.jpeg.arrayBuffer())).toEqual(jpg)
    expect(p!.orientation).toBe(1)
    expect(f.calls.some((c) => c.startsWith('read '))).toBe(false)
    const n = f.calls.length
    await s.rawPreview(photo)
    expect(f.calls).toHaveLength(n) // the second ask was cached
  })
  it('does nothing for non-RAWs, and without readRange', async () => {
    const f = fake({ 'a.jpg': 'x', 'b.nef': raw })
    const s = src(f)
    const [a, b] = (await s.list('')).photos
    expect(await s.rawPreview(a!)).toBeNull()
    delete f.client.readRange
    expect(await s.rawPreview(b!)).toBeNull()
  })
  it('runs at most two reads at once', async () => {
    const f = fake({ 'a.nef': raw, 'b.nef': raw, 'c.nef': raw, 'd.nef': raw })
    let now = 0
    let peak = 0
    const inner = f.client.readRange!
    f.client.readRange = async (...a) => {
      peak = Math.max(peak, ++now)
      await new Promise((r) => setTimeout(r, 5))
      now--
      return inner(...a)
    }
    const s = src(f)
    await Promise.all((await s.list('')).photos.map((p) => s.rawPreview(p)))
    expect(peak).toBe(2)
  })
})
