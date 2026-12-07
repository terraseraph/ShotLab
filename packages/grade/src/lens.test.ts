import { describe, expect, it } from 'vitest'
import { fitCrop, geoView, lensMap, lensUnmap, refitForLens } from './geometry'
import { LENS_CA, LENS_VIG, lensChannelPos, lensGain, lensR2, prepare, sanitize } from './grade'

describe('lens: zero is identity', () => {
  it('adds no view, no matrix change and no uniforms for an empty lens', () => {
    expect(geoView(undefined, 300, 200, 'final', {})).toBeNull()
    expect(geoView(undefined, 300, 200, 'final', { vig: 40, caR: 10 })).toBeNull() // only distortion needs the view
    const a = geoView({ angle: 2 }, 300, 200, 'final')!, b = geoView({ angle: 2 }, 300, 200, 'final', { vig: 30 })!
    expect([...b.m]).toEqual([...a.m])
    expect(lensMap(undefined, 300, 200, 0.2, 0.9)).toEqual([0.2, 0.9])
    expect(prepare({}).lens).toEqual([0, 0, 0, 0])
    expect(lensGain(0, 0.7)).toBe(1)
    expect(lensChannelPos(0, 0, 0.1, 0.9)[0]).toBeCloseTo(0.1, 12)
  })
  it('gets an identity view when only distortion is set', () => {
    const v = geoView(undefined, 300, 200, 'final', { dist: 50 })!
    expect(v.w).toBe(300)
    expect(v.h).toBe(200)
    expect([...v.m]).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
  })
})

describe('lensMap', () => {
  it('leaves the centre alone and pulls corner samples inward for + (barrel fix)', () => {
    const l = { dist: 60 }
    expect(lensMap(l, 300, 200, 0.5, 0.5)).toEqual([0.5, 0.5])
    const [x, y] = lensMap(l, 300, 200, 1, 1)
    expect(x).toBeLessThan(1)
    expect(y).toBeLessThan(1)
    expect(lensMap({ dist: -60 }, 300, 200, 1, 1)[0]).toBeGreaterThan(1)
  })
  it('lensUnmap inverts it (round trip)', () => {
    for (const dist of [-100, -40, 30, 100])
      for (const [x, y] of [[0.1, 0.2], [0.9, 0.8], [0.5, 0.05], [0.33, 0.77]] as const) {
        const [u, v] = lensMap({ dist }, 3000, 2000, x, y)
        const [bx, by] = lensUnmap({ dist }, 3000, 2000, u, v)
        expect(bx).toBeCloseTo(x, 7)
        expect(by).toBeCloseTo(y, 7)
      }
  })
  it('fitCrop and refitForLens keep a pincushion fix (dist < 0) off the empty edge', () => {
    const lens = { dist: -80 }
    const full = { x: 0, y: 0, w: 1, h: 1 }
    const c = fitCrop(undefined, 300, 200, full, lens)
    expect(c.w).toBeLessThan(1)
    for (const [x, y] of [[c.x, c.y], [c.x + c.w, c.y + c.h], [c.x + c.w / 2, c.y], [c.x, c.y + c.h / 2]] as const) {
      const [sx, sy] = lensMap(lens, 300, 200, x, y)
      expect(sx).toBeGreaterThanOrEqual(-1e-6)
      expect(sx).toBeLessThanOrEqual(1 + 1e-6)
      expect(sy).toBeGreaterThanOrEqual(-1e-6)
      expect(sy).toBeLessThanOrEqual(1 + 1e-6)
    }
    expect(refitForLens(undefined, 300, 200, { dist: 50 })).toBeUndefined() // a barrel fix never shows an edge
    expect(refitForLens(undefined, 300, 200, lens)!.crop).toBeTruthy()
  })
})

describe('lens gain and fringe (CPU twins of the shader)', () => {
  it('lensR2 is 0 at the centre and 1 at the corners whatever the aspect', () => {
    expect(lensR2(0.5, 0.5, 300, 200)).toBe(0)
    expect(lensR2(0, 0, 300, 200)).toBeCloseTo(1, 10)
    expect(lensR2(1, 0, 6000, 1000)).toBeCloseTo(1, 10)
  })
  it('gain: 1 at the centre, brighter corners for +, darker for -, never negative', () => {
    expect(lensGain(0.7, 0)).toBe(1)
    expect(lensGain(1, 1)).toBeCloseTo(1 + LENS_VIG * 1.5, 10)
    expect(lensGain(-1, 1)).toBeCloseTo(1 / (1 + LENS_VIG * 1.5), 10)
    expect(lensGain(-1, 4)).toBeGreaterThan(0)
  })
  it('red and blue scale about the centre in opposite directions; the centre stays', () => {
    expect(lensChannelPos(1, 0, 0.5, 0.5)).toEqual([0.5, 0.5])
    const r = lensChannelPos(1, 0, 1, 0.5), b = lensChannelPos(1, 2, 1, 0.5)
    expect(r[0]).toBeCloseTo(0.5 + 0.5 * (1 + LENS_CA), 10)
    expect(b[0]).toBeCloseTo(0.5 + 0.5 * (1 - LENS_CA), 10)
    expect(r[1]).toBe(0.5)
  })
})

describe('lens sanitize', () => {
  it('clamps, rounds, drops zeros and unknown keys, and omits an all-zero lens', () => {
    expect(sanitize({ lens: { dist: 500, vig: -3.456, caR: 0, caB: 'x', junk: 1 } }).lens).toEqual({ dist: 100, vig: -3.46 })
    expect(sanitize({ lens: { dist: 0, vig: 0 } }).lens).toBeUndefined()
    expect(sanitize({ lens: 5 }).lens).toBeUndefined()
    expect('lens' in sanitize({})).toBe(false)
  })
  it('prepare turns the sliders into -1..1', () => {
    expect(prepare({ lens: { dist: 50, vig: -20, caR: 100, caB: -100 } }).lens).toEqual([0.5, -0.2, 1, -1])
  })
})
