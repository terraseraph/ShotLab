import { describe, expect, it } from 'vitest'
import { FileListFolderSource } from './filelist'
import { newSidecar } from './sidecar'

const f = (): File => new File(['x'], 'f', { lastModified: 1 })
const build = (paths: string[]): FileListFolderSource => new FileListFolderSource('t', paths.map((p) => [p, f()]))

describe('FileListFolderSource', () => {
  it('builds nested folders from relative paths and uses the picked folder as the label', async () => {
    const s = build(['Trip/a.jpg', 'Trip/day1/b.CR2', 'Trip/day1/raw/c.png', 'Trip/notes.txt'])
    expect(s.label).toBe('Trip')
    const root = await s.list('')
    expect(root.photos.map((p) => p.name)).toEqual(['a.jpg'])
    expect(root.folders.map((x) => x.id)).toEqual(['day1'])
    const d1 = await s.list('day1')
    expect(d1.photos.map((p) => [p.name, p.kind, p.dir])).toEqual([['b.CR2', 'raw', 'day1']])
    expect((await s.list('day1/raw')).photos[0]!.id).toBe('day1/raw/c.png')
    expect(s.size).toBe(3)
  })

  it('skips non-photos, hidden folders, _edits and Edited, and folders without photos', async () => {
    const s = build(['R/a.jpg', 'R/Edited/a.jpg', 'R/_edits/x.jpg', 'R/.git/y.jpg', 'R/docs/readme.txt', 'R/node_modules/z/q.png'])
    const l = await s.list('')
    expect(l.photos.map((p) => p.name)).toEqual(['a.jpg'])
    expect(l.folders).toEqual([])
  })

  it('keeps same-named files in different folders apart', async () => {
    const s = build(['R/a/IMG_1.jpg', 'R/b/IMG_1.jpg'])
    expect((await s.list('a')).photos[0]!.id).toBe('a/IMG_1.jpg')
    expect((await s.list('b')).photos[0]!.id).toBe('b/IMG_1.jpg')
  })

  it('picks up sidecars from _edits, per folder', async () => {
    const sc = newSidecar({ name: 'a.jpg' }, {}, 'shotdrop/1')
    const s = new FileListFolderSource('t', [
      ['R/sub/a.jpg', f()],
      ['R/sub/_edits/a.jpg.json', new File([JSON.stringify(sc)], 'a.jpg.json')],
      ['R/sub/_edits/orphan.jpg.json', new File([JSON.stringify(sc)], 'orphan.jpg.json')],
      ['R/b.jpg', f()]
    ])
    const [a] = (await s.list('sub')).photos
    expect((await s.readSidecar(a!))?.writer).toBe('shotdrop/1')
    expect(await s.readSidecar((await s.list('')).photos[0]!)).toBeNull()
  })

  it('handles a flat list with no folder part', async () => {
    const s = build(['a.jpg', 'b.png'])
    expect(s.label).toBe('Folder')
    expect((await s.list('')).photos).toHaveLength(2)
  })

  it('is read-only and browsable', () => {
    expect(build(['R/a.jpg']).capabilities).toEqual({ browse: true, write: false })
  })
})
