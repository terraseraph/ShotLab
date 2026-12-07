import { describe, expect, it } from 'vitest'
import { NONE, chips, facets, filterShots, type Criteria, type Filterable } from './filters'

const d = (s: string): number => new Date(s + 'T12:00:00').getTime()
const mk = (id: number, o: Partial<Filterable> = {}): Filterable => ({ id, rating: 0, flag: 0, camera: null, lens: null, iso: null, capturedAt: d('2026-05-10'), ...o })
const shots = [
  mk(1, { rating: 5, flag: 1, camera: 'Canon R5', lens: '50mm', iso: 100, capturedAt: d('2026-05-01') }),
  mk(2, { rating: 3, camera: 'Sony A7', lens: '35mm', iso: 3200, capturedAt: d('2026-05-20') }),
  mk(3, { rating: 0, flag: -1 })
]
const ids = (c: Partial<Criteria>, ctx = {}): number[] => filterShots(shots, { ...NONE, ...c }, ctx).map((s) => s.id)

describe('filterShots', () => {
  it('no criteria keeps everything', () => expect(ids({})).toEqual([1, 2, 3]))
  it('rating and flag', () => {
    expect(ids({ minRating: 3 })).toEqual([1, 2])
    expect(ids({ flag: 'picks' })).toEqual([1])
    expect(ids({ flag: 'unflagged' })).toEqual([2])
  })
  it('camera and lens (unknown ones drop out)', () => {
    expect(ids({ cameras: ['Sony A7'] })).toEqual([2])
    expect(ids({ lenses: ['50mm', '35mm'] })).toEqual([1, 2])
  })
  it('ISO range is inclusive', () => {
    expect(ids({ isoMin: 100, isoMax: 100 })).toEqual([1])
    expect(ids({ isoMin: 200 })).toEqual([2])
  })
  it('date range covers whole days', () => {
    expect(ids({ from: '2026-05-01', to: '2026-05-01' })).toEqual([1])
    expect(ids({ from: '2026-05-05' })).toEqual([2, 3])
  })
  it('edited and album', () => {
    const isTwo = (s: Filterable): boolean => s.id === 2
    expect(ids({ edited: 'edited' }, { edited: isTwo })).toEqual([2])
    expect(ids({ edited: 'unedited' }, { edited: isTwo })).toEqual([1, 3])
    expect(ids({ album: 'a' }, { keyOf: (s: Filterable) => `k${s.id}`, albumKeys: new Set(['k3']) })).toEqual([3])
  })
  it('facets and chips', () => {
    expect(facets(shots)).toEqual({ cameras: ['Canon R5', 'Sony A7'], lenses: ['35mm', '50mm'], iso: [100, 3200] })
    expect(chips({ ...NONE, minRating: 3, cameras: ['x'] }).map((c) => c.label)).toEqual(['★3+', 'x'])
  })
})
