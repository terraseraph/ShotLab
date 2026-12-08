import { describe, expect, it } from 'vitest'
import { aiModelFor, blocksFor, feather, inputOf, OVERLAP, reflect, tileStarts, TILE, unionOf } from './plan'

describe('model choice', () => {
  it('Bayer RAWs use RawNIND, every other picture NAFNet, video nothing', () => {
    expect(aiModelFor('raw', 'bayer')).toBe('rawnind')
    for (const cfa of ['xtrans', 'other', null] as const) expect(aiModelFor('raw', cfa)).toBe('nafnet')
    expect(aiModelFor('image')).toBe('nafnet')
    expect(aiModelFor('video')).toBeNull()
  })
})

describe('NAFNet tile layout (fixed 512 input)', () => {
  it('tiles are always 512, cover the side, overlap by at least the overlap, and end at the edge', () => {
    for (const side of [1, 100, 511, 512, 513, 520, 961, 1024, 4001, 6000]) {
      const len = Math.max(side, TILE) // what the worker passes: a short side is mirrored out to 512
      const { starts, size } = tileStarts(len)
      expect(size).toBe(TILE)
      expect(starts[0]).toBe(0)
      expect(starts.at(-1)! + size).toBe(len)
      starts.forEach((s, i) => {
        if (i) {
          expect(s).toBeGreaterThan(starts[i - 1]!)
          expect(starts[i - 1]! + size - s).toBeGreaterThanOrEqual(OVERLAP)
        }
      })
    }
  })
  it('reflection padding mirrors about the edge pixels and stays inside the photo', () => {
    expect([0, 1, 4, 5, 6, 8, 9, 10].map((i) => reflect(i, 5))).toEqual([0, 1, 4, 3, 2, 0, 1, 2])
    expect([-1, -2, -4, -5].map((i) => reflect(i, 5))).toEqual([1, 2, 4, 3])
    expect(reflect(7, 1)).toBe(0)
    for (let i = -600; i < 1200; i += 7) expect(reflect(i, 100)).toBeGreaterThanOrEqual(0), expect(reflect(i, 100)).toBeLessThan(100)
  })
  it('a short side is one tile; a long one needs more', () => {
    expect(tileStarts(512).starts).toEqual([0])
    expect(tileStarts(520).starts).toEqual([0, 8])
    expect(tileStarts(960).starts).toEqual([0, 448])
  })
  it('feathering fades a tile in over the overlap, and not at all at the photo edge', () => {
    expect(feather(0, false)).toBe(1)
    expect(feather(0, true)).toBeLessThan(0.05)
    expect(feather(OVERLAP, true)).toBe(1)
    expect(feather(10, true)).toBeLessThan(feather(20, true))
  })
})

describe('zoomed region blocks', () => {
  it('a region touches only the grid blocks it overlaps, clipped to the photo', () => {
    expect(blocksFor({ x: 0, y: 0, w: 384, h: 384 }, 1000, 800).map((b) => [b.bx, b.by])).toEqual([[0, 0]])
    expect(blocksFor({ x: 383, y: 0, w: 2, h: 1 }, 1000, 800).map((b) => [b.bx, b.by])).toEqual([[0, 0], [1, 0]])
    const last = blocksFor({ x: 900, y: 700, w: 500, h: 500 }, 1000, 800)
    expect(last).toEqual([{ bx: 2, by: 1, x: 768, y: 384, w: 232, h: 384 }, { bx: 2, by: 2, x: 768, y: 768, w: 232, h: 32 }])
    expect(blocksFor({ x: 5, y: 5, w: 0, h: 10 }, 1000, 800)).toEqual([])
  })
  it('a block reads at most 512 px: core plus context, inside the photo', () => {
    expect(inputOf({ x: 384, y: 384, w: 384, h: 384 }, 5568, 3712)).toEqual({ x: 320, y: 320, w: 512, h: 512 })
    expect(inputOf({ x: 0, y: 0, w: 384, h: 384 }, 5568, 3712)).toEqual({ x: 0, y: 0, w: 448, h: 448 })
    expect(inputOf({ x: 0, y: 0, w: 100, h: 50 }, 100, 50)).toEqual({ x: 0, y: 0, w: 100, h: 50 })
  })
  it('the union of rects', () => {
    expect(unionOf([{ x: 10, y: 20, w: 5, h: 5 }, { x: 0, y: 30, w: 8, h: 10 }])).toEqual({ x: 0, y: 20, w: 15, h: 20 })
  })
})
