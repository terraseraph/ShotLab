import { describe, expect, it } from 'vitest'
import { geoView, apply3, lensMap, prepare } from '@shotlab/grade'
import { apronFor, needsTiles, sourceRect } from './tiles'

const lim = { maxSize: 8192, budget: 5e8 }

describe('needsTiles', () => {
  it('is false for a small photo', () => expect(needsTiles(2048, 1536, 2048, 1536, lim)).toBe(false))

  it('is true when any side exceeds the GPU texture limit', () => {
    expect(needsTiles(9000, 100, 100, 100, lim)).toBe(true)
    expect(needsTiles(100, 9000, 100, 100, lim)).toBe(true)
    expect(needsTiles(100, 100, 9000, 100, lim)).toBe(true) // output, e.g. an upscaled crop
    expect(needsTiles(100, 100, 100, 9000, lim)).toBe(true)
  })

  it('treats exactly maxSize as fitting', () => expect(needsTiles(8192, 100, 100, 100, lim)).toBe(false))

  it('is true when the memory budget is exceeded even if every side fits', () => {
    // 6000x4000 = 24 MP * 36 B = 864 MB
    expect(needsTiles(6000, 4000, 6000, 4000, lim)).toBe(true)
    expect(needsTiles(6000, 4000, 6000, 4000, { maxSize: 8192, budget: 2e9 })).toBe(false)
  })

  it('counts the output canvas in the budget', () => {
    const sw = 100, sh = 100
    const src = sw * sh * 36
    expect(needsTiles(sw, sh, 10, 10, { maxSize: 99999, budget: src + 400 })).toBe(false)
    expect(needsTiles(sw, sh, 10, 10, { maxSize: 99999, budget: src + 399 })).toBe(true)
  })
})

describe('sourceRect with lens distortion and fringe', () => {
  it('covers every sampled output pixel of the tile once the lens moves it', () => {
    const W = 3000, H = 2000
    for (const dist of [-100, 100]) {
      const lens = { dist }
      const geo = geoView({ angle: 2, crop: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } }, W, H, 'final', lens)!
      const m = [geo.m[0]!, geo.m[3]!, geo.m[6]!, geo.m[1]!, geo.m[4]!, geo.m[7]!, geo.m[2]!, geo.m[5]!, geo.m[8]!]
      const ow = geo.w, oh = geo.h, tw = 600, th = 500, ox = ow - tw, oy = oh - th // a corner tile: the most bent
      const [x0, y0, x1, y1] = sourceRect({ width: W, height: H }, geo, { lens }, 18, ox, oy, tw, th, ow, oh)
      for (let i = 0; i <= 20; i++)
        for (let j = 0; j <= 20; j++) {
          const [u, v] = lensMap(lens, W, H, ...apply3(m, (ox + (tw * i) / 20) / ow, (oy + (th * j) / 20) / oh))
          expect(Math.min(W, Math.max(0, u * W))).toBeLessThanOrEqual(x1)
          expect(Math.min(H, Math.max(0, v * H))).toBeLessThanOrEqual(y1)
          expect(Math.min(W, Math.max(0, u * W))).toBeGreaterThanOrEqual(x0)
          expect(Math.min(H, Math.max(0, v * H))).toBeGreaterThanOrEqual(y0)
        }
    }
  })
  it('adds the fringe reach to the apron', () => {
    expect(apronFor(prepare({ lens: { caR: 100 } }), 6000)).toBeGreaterThan(apronFor(prepare({}), 6000) + 10)
    expect(apronFor(prepare({ lens: { vig: 100, dist: 50 } }), 6000)).toBe(apronFor(prepare({}), 6000))
  })
})

describe('sourceRect with perspective', () => {
  it('covers every sampled output pixel of the tile (plus the apron)', () => {
    const W = 3000, H = 2000
    const geo = geoView({ persp: { v: 80, h: 40 }, angle: 3, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } }, W, H)!
    const m = [geo.m[0]!, geo.m[3]!, geo.m[6]!, geo.m[1]!, geo.m[4]!, geo.m[7]!, geo.m[2]!, geo.m[5]!, geo.m[8]!]
    const ow = geo.w, oh = geo.h, tw = 400, th = 300, ox = 200, oy = 150, apron = 18
    const [x0, y0, x1, y1] = sourceRect({ width: W, height: H }, geo, {}, apron, ox, oy, tw, th, ow, oh)
    for (let i = 0; i <= 20; i++)
      for (let j = 0; j <= 20; j++) {
        const [u, v] = apply3(m, (ox + (tw * i) / 20) / ow, (oy + (th * j) / 20) / oh)
        expect(u * W).toBeGreaterThanOrEqual(x0)
        expect(u * W).toBeLessThanOrEqual(x1)
        expect(v * H).toBeGreaterThanOrEqual(y0)
        expect(v * H).toBeLessThanOrEqual(y1)
      }
  })
})
