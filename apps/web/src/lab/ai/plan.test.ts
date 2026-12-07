import { describe, expect, it } from 'vitest'
import { aiModelFor, blocksFor, feather, inputOf, OVERLAP, pad8, tileStarts, TILE, unionOf } from './plan'

describe('model choice', () => {
  it('Bayer RAWs use RawNIND, every other picture SCUNet, video nothing', () => {
    expect(aiModelFor('raw', 'bayer')).toBe('rawnind')
    for (const cfa of ['xtrans', 'other', null] as const) expect(aiModelFor('raw', cfa)).toBe('scunet')
    expect(aiModelFor('image')).toBe('scunet')
    expect(aiModelFor('video')).toBeNull()
  })
})

describe('SCUNet tile layout', () => {
  it('rounds sides up to a multiple of 8', () => {
    expect([pad8(1), pad8(8), pad8(4001), pad8(6000)]).toEqual([8, 8, 4008, 6000])
  })
  it('tiles are full size, multiples of 8, cover the side, overlap by at least the overlap, and end at the edge', () => {
    for (const len of [8, 64, 504, 512, 520, 960, 1024, 4008, 6000]) {
      const { starts, size } = tileStarts(len)
      expect(size % 8).toBe(0)
      expect(size).toBe(Math.min(TILE, len))
      expect(starts[0]).toBe(0)
      expect(starts.at(-1)! + size).toBe(len)
      starts.forEach((s, i) => {
        expect(s % 8).toBe(0)
        if (i) {
          expect(s).toBeGreaterThan(starts[i - 1]!)
          expect(starts[i - 1]! + size - s).toBeGreaterThanOrEqual(Math.min(OVERLAP, size))
        }
      })
    }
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
