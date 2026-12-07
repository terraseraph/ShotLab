import { describe, expect, it } from 'vitest'
import { marksKey } from './marks'

const p = (o: object) => ({ id: 'x', name: 'a.jpg', kind: 'image' as const, dir: 'day1', ...o })

describe('marksKey', () => {
  it('ignores size and modified time for folder photos, so an edit keeps its marks', () => {
    const f = { kind: 'folder' as const, label: 'Trip' }
    expect(marksKey(f, p({ size: 1, modified: 1 }))).toBe(marksKey(f, p({ size: 99, modified: 5 })))
    expect(marksKey(f, p({}))).toBe('marks:folder:Trip:day1/a.jpg')
  })
  it('tells folders and paths apart', () => {
    const f = { kind: 'folder' as const, label: 'Trip' }
    expect(marksKey(f, p({ dir: 'day2' }))).not.toBe(marksKey(f, p({})))
    expect(marksKey({ kind: 'folder', label: 'Other' }, p({}))).not.toBe(marksKey(f, p({})))
  })
  it('uses name, size and time for picked files', () => {
    const k = marksKey({ kind: 'picked', label: 'x' }, p({ dir: '', size: 5, modified: 7 }))
    expect(k).toBe('marks:picked:/a.jpg:5:7')
  })
  it('uses the backend id for clouds', () => expect(marksKey({ kind: 'gdrive', label: 'Drive' }, p({ id: 'abc' }))).toBe('marks:gdrive:abc'))
})
