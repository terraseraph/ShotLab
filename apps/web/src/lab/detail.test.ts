import { describe, expect, it } from 'vitest'
import { geoView } from '@shotlab/grade'
import { fitSize, layerBox, planDetail, uprightSize, visibleRect, wantsDetail } from './detail'

const box = { w: 1000, h: 600 }
const flat = (): number => 18

describe('visibleRect / layerBox', () => {
  const fit = fitSize(box, 1.5) // 900 x 600, centred
  it('fit: the whole photo is visible and the layer box is the photo', () => {
    expect(fit).toEqual({ w: 900, h: 600 })
    const r = visibleRect(box, fit, { s: 1, x: 0, y: 0 })
    expect(r).toEqual([0, 0, 1, 1])
    expect(layerBox(box, fit, r)).toEqual([50, 0, 900, 600])
  })
  it('2x at the centre shows the middle half', () => {
    const r = visibleRect(box, fit, { s: 2, x: 0, y: 0 })
    expect(r[0]).toBeCloseTo(200 / 900) // (-500 / 2 + 450) / 900
    expect(r[1]).toBeCloseTo(0.25)
    expect(r[3]).toBeCloseTo(0.75)
  })
  it('the layer box lands where the zoomed stage shows that part (round trip)', () => {
    const z = { s: 3, x: -400, y: 150 }
    const r = visibleRect(box, fit, z)
    const [l, t, w, h] = layerBox(box, fit, r)
    // stage position of the layer box's top-left: centre + translate + scale * (point - centre)
    const sx = box.w / 2 + z.x + z.s * (l - box.w / 2), sy = box.h / 2 + z.y + z.s * (t - box.h / 2)
    // the rect is clamped to the photo, so it only reaches the stage edge on the sides the photo overflows
    expect(sx).toBeGreaterThanOrEqual(-1e-6)
    expect(sy).toBeGreaterThanOrEqual(-1e-6)
    expect(sx + w * z.s).toBeLessThanOrEqual(box.w + 1e-6)
    expect(sy + h * z.s).toBeLessThanOrEqual(box.h + 1e-6)
  })
  it('panned past an edge clamps to the photo', () => {
    const r = visibleRect(box, fit, { s: 2, x: 5000, y: 0 })
    expect(r[0]).toBe(0)
  })
})

describe('wantsDetail', () => {
  const base = { fitW: 1000, s: 1, dpr: 1, workW: 2048, fullW: 6000 }
  it('not while the working image is already sharper than the screen', () => expect(wantsDetail(base)).toBe(false))
  it('when the screen magnifies the working image', () => expect(wantsDetail({ ...base, s: 2.5 })).toBe(true))
  it('device pixels count', () => expect(wantsDetail({ ...base, s: 1, dpr: 3 })).toBe(true))
  it('not when the photo is no bigger than the working image', () => expect(wantsDetail({ ...base, s: 8, fullW: 2048 })).toBe(false))
})

describe('uprightSize', () => {
  it('keeps a landscape sensor when the upright photo is landscape', () => expect(uprightSize({ width: 6000, height: 4000 }, { width: 2048, height: 1365 })).toEqual({ w: 6000, h: 4000 }))
  it('turns it for a portrait shot', () => expect(uprightSize({ width: 6000, height: 4000 }, { width: 1365, height: 2048 })).toEqual({ w: 4000, h: 6000 }))
})

describe('planDetail', () => {
  const recipe = {}
  const args = { fullW: 6000, fullH: 4000, recipe, apron: flat, maxSize: 16384 }
  it('maps the visible rect to output and source pixels at full resolution', () => {
    const p = planDetail({ ...args, geo: null, vis: [0.25, 0.25, 0.5, 0.5], budget: 4096 })!
    expect(p.out).toEqual([1500, 1000, 1500, 1000])
    expect(p.k).toBe(1)
    expect(p.src).toEqual([1482, 982, 3018, 2018]) // + 18 px apron
    expect([p.tw, p.th, p.sw, p.sh]).toEqual([1500, 1000, 1536, 1036])
    expect(p.norm).toEqual([0.25, 0.25, 0.5, 0.5])
  })
  it('reduces a region bigger than the budget', () => {
    const p = planDetail({ ...args, geo: null, vis: [0, 0, 1, 1], budget: 2048 })!
    expect(p.k).toBeCloseTo(2048 / 6000)
    expect(p.tw).toBe(2048)
    expect(p.src[0]).toBe(0)
    expect(p.src[2]).toBe(6000)
  })
  it('follows a crop: the source is the cropped part of the photo', () => {
    const geo = geoView({ crop: { x: 0.5, y: 0, w: 0.5, h: 1 } }, 6000, 4000, 'final')!
    expect([geo.w, geo.h]).toEqual([3000, 4000])
    const p = planDetail({ ...args, geo, vis: [0, 0, 1, 0.5], budget: 8192 })!
    expect(p.out).toEqual([0, 0, 3000, 2000])
    expect(p.src[0]).toBe(3000 - 18)
    expect(p.src[2]).toBe(6000)
    expect(p.src[3]).toBe(2018)
  })
  it('follows a 90 degree turn: output top is the source left side', () => {
    const geo = geoView({ rot: 1 }, 6000, 4000, 'final')!
    expect([geo.w, geo.h]).toEqual([4000, 6000])
    const p = planDetail({ ...args, geo, vis: [0, 0, 1, 0.25], budget: 8192 })!
    expect(p.out).toEqual([0, 0, 4000, 1500])
    // a quarter of the output's height covers a quarter of the source's width (an edge of it), all of its height
    expect(p.src[3] - p.src[1]).toBe(4000)
    expect(p.src[2] - p.src[0]).toBe(1500 + 18)
    expect(p.src[0] === 0 || p.src[2] === 6000).toBe(true)
  })
  it('gives up when the source would not fit the GPU, or the region is empty', () => {
    expect(planDetail({ ...args, geo: null, vis: [0, 0, 1, 1], budget: 8192, maxSize: 4096 })).toBeNull()
    expect(planDetail({ ...args, geo: null, vis: [0.5, 0.5, 0.5, 0.5], budget: 4096 })).toBeNull()
  })
})
