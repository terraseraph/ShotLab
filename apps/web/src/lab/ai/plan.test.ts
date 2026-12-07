import { describe, expect, it } from 'vitest'
import { aiModelFor, feather, OVERLAP, pad8, tileStarts, TILE } from './plan'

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
