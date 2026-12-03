import { describe, expect, it } from 'vitest'
import {
  FLARE_AT, LOCAL_STRIDE, SHOW_MODES, applyPixel, centreColour, colourOnly, edgeMask, finishPixel, flareLight, fringeReach, gridOf, localMods, localTone,
  localWeight, lookOf, prepare, sanitize, scaleLook, type Mods, type Radial, type Sampler
} from './grade'

const SKIN: [number, number, number] = [0.5, 0.3, 0.22]
const mods = (): Mods => ({ gain: [1, 1, 1], sat: 1, clarity: 0, blur: 0 })

/** A sampler from a colour function of the pixel position. */
const sampler = (f: (x: number, y: number) => [number, number, number]): Sampler => (x, y, out) => out.set(f(x, y))

describe('local adjustments', () => {
  it('sanitize keeps match only with its colour, clamps the tone fields and keeps edges', () => {
    const [a, b] = sanitize({
      local: [
        { x: 0.5, y: 0.5, r: 0.2, match: 150, mc: [0.5, -1, 99], contrast: 300, highlights: -20, shadows: 0, edges: true },
        { x: 0.5, y: 0.5, r: 0.2, match: 40, edges: 'yes' }
      ]
    }).local!
    expect(a).toMatchObject({ match: 100, mc: [0.5, 0, 64], contrast: 100, highlights: -20, edges: true })
    expect(a!.shadows).toBeUndefined()
    expect(b!.match).toBeUndefined()
    expect(b!.edges).toBeUndefined()
  })

  it('packs six vec4s per local, the match colour in sqrt space, edges off when inverted', () => {
    expect(LOCAL_STRIDE).toBe(24)
    const p = prepare({ local: [{ x: 0.5, y: 0.5, r: 0.2, match: 0, mc: [1, 1, 1], contrast: 50, edges: true }, { x: 0.5, y: 0.5, r: 0.2, match: 100, mc: [0.25, 0.04, 1], invert: true, edges: true }] })
    expect([...p.locals.subarray(16, 24)]).toEqual([0, 0, 0, 0, 0.5, 0, 0, 1])
    expect([...p.locals.subarray(LOCAL_STRIDE + 16, LOCAL_STRIDE + 24)].map((v) => +v.toFixed(3))).toEqual([0.5, 0.2, 1, 0.3, 0, 0, 0, 0])
  })

  it('match colour keeps the weight on the sampled colour and drops it on others, wider with more tolerance', () => {
    const l: Radial = { x: 0.5, y: 0.5, r: 0.5, feather: 0, mc: SKIN }
    const w = (match: number, c: [number, number, number]): number => localWeight(prepare({ local: [{ ...l, match }] }), 0, 50, 50, 100, 100, c)
    expect(w(30, SKIN)).toBeCloseTo(1, 5)
    expect(w(30, [0.05, 0.08, 0.3])).toBeLessThan(0.01)
    expect(w(100, [0.45, 0.32, 0.25])).toBeGreaterThan(w(10, [0.45, 0.32, 0.25]))
    expect(w(0, [0.05, 0.08, 0.3])).toBe(1) // off
  })

  it('centreColour averages a small patch at the normalised position', () => {
    const s = sampler((x) => (x < 50 ? [0.2, 0.2, 0.2] : [0.8, 0.8, 0.8]))
    for (const v of centreColour(s, 100, 100, 0.25, 0.5)) expect(v).toBeCloseTo(0.2, 5)
    const mid = centreColour(s, 100, 100, 0.5, 0.5)[0]
    expect(mid).toBeGreaterThan(0.2)
    expect(mid).toBeLessThan(0.8)
  })

  it('local tone: shadows lift the darks, highlights pull down the brights, contrast spreads around mid grey', () => {
    expect(localTone(0.2, 0, 0, 1)).toBeGreaterThan(0.25)
    expect(localTone(0.9, 0, 0, 1)).toBeCloseTo(0.9, 1)
    expect(localTone(0.8, 0, -1, 0)).toBeLessThan(0.75)
    expect(localTone(0.2, 1, 0, 0)).toBeLessThan(0.2)
    expect(localTone(0.7, 1, 0, 0)).toBeGreaterThan(0.7)
    expect(localTone(0.5, 0, 0, 0)).toBe(0.5)
  })

  it('local tone only applies inside the local and keeps grey grey', () => {
    const p = prepare({ local: [{ x: 0.25, y: 0.5, r: 0.2, feather: 0, shadows: 100 }] })
    const inside = new Float32Array(3), outside = new Float32Array(3), m = mods()
    applyPixel(p, 0.03, 0.03, 0.03, inside, 0, localMods(p, 25, 50, 100, 100, m))
    applyPixel(p, 0.03, 0.03, 0.03, outside, 0, localMods(p, 75, 50, 100, 100, m))
    expect(inside[0]).toBeGreaterThan(outside[0]! + 0.03)
    expect(inside[0]).toBeCloseTo(inside[2]!, 5)
  })
})

describe('edgeMask', () => {
  // Left: skin with gentle shading (muscle); right: a dark background, or grey-blue clothing.
  const scene = (right: [number, number, number]): Sampler =>
    sampler((x, y) => (x < 120 ? (SKIN.map((v) => v * (0.75 + 0.25 * Math.sin(x / 15) * Math.cos(y / 20))) as [number, number, number]) : right))
  const local: Radial = { x: 0.25, y: 0.5, r: 0.9, feather: 0, exposure: 1, edges: true }
  const cases: [string, [number, number, number]][] = [['a dark background', [0.02, 0.025, 0.03]], ['clothing', [0.12, 0.14, 0.2]]]

  for (const [name, right] of cases) {
    it(`grows over shaded skin and stops at ${name}`, () => {
      const g = gridOf(scene(right), 200, 150, 100)
      const m = edgeMask(prepare({ local: [local] }), 0, g)
      const at = (x: number, y: number): number => m[Math.floor(y * g.h) * g.w + Math.floor(x * g.w)]!
      expect(g.w).toBe(100)
      for (const [x, y] of [[0.05, 0.1], [0.3, 0.9], [0.5, 0.5], [0.25, 0.5]]) expect(at(x!, y!)).toBe(255)
      for (const [x, y] of [[0.7, 0.5], [0.95, 0.1], [0.65, 0.9]]) expect(at(x!, y!)).toBe(0)
      // softened across the edge, by about a cell
      expect(at(0.6, 0.5)).toBeGreaterThan(0)
      expect(at(0.6, 0.5)).toBeLessThan(255)
    })
  }

  it('stays inside the radial and multiplies into the local weight', () => {
    const g = gridOf(scene([0.02, 0.025, 0.03]), 200, 150, 100)
    const p = prepare({ local: [{ ...local, r: 0.1 }] })
    const m = edgeMask(p, 0, g)
    expect(m[Math.floor(0.5 * g.h) * g.w + Math.floor(0.05 * g.w)]).toBe(0)
    const masks = { w: g.w, h: g.h, layers: [m] }
    expect(localWeight(p, 0, 50, 75, 200, 150, undefined, masks)).toBeCloseTo(1, 5)
    expect(localWeight(p, 0, 50, 75, 200, 150, undefined, { ...masks, layers: [new Uint8Array(m.length)] })).toBe(0)
  })
})

describe('effects', () => {
  it('sanitize keeps halation, fringe and flare (with its position, 0 included) like glow', () => {
    expect(sanitize({ halation: 140, fringe: -5, flare: 50, flareX: 0, flareY: 2 })).toEqual({ halation: 100, flare: 50, flareX: 0, flareY: 1 })
    expect(sanitize({ flareX: 0.3 })).toEqual({})
  })

  it('looks carry them, scaleLook scales them, colourOnly drops them', () => {
    const r = { halation: 40, fringe: 20, flare: 60, flareX: 0.2 }
    expect(lookOf(r)).toEqual(r)
    expect(scaleLook(r, 0.5)).toMatchObject({ halation: 20, fringe: 10, flare: 30, flareX: 0.2 })
    expect(colourOnly({ ...r, contrast: 5 })).toEqual({ contrast: 5 })
  })

  it('prepare: halation and stop at edges need the detail passes; the flare defaults near the top right', () => {
    const p = prepare({ halation: 50, fringe: 30, flare: 80 })
    expect(p.detail).toBe(true)
    expect([p.halation, p.fringe]).toEqual([0.5, 0.3])
    expect(p.flare).toEqual([0.8, ...FLARE_AT])
    expect(prepare({ fringe: 30, flare: 80 }).detail).toBe(false)
    expect(prepare({ local: [{ x: 0.5, y: 0.5, r: 0.2, edges: true }] }).detail).toBe(true)
  })

  it('the flare is brightest and warm at its light, with ghosts on the far side of the centre', () => {
    const [lx, ly] = FLARE_AT
    const at = (x: number, y: number): [number, number, number] => flareLight(x, y, 1.5, lx, ly)
    expect(at(lx, ly)[0]).toBeGreaterThan(1)
    expect(at(lx, ly)[0]).toBeGreaterThan(at(lx, ly)[2])
    expect(at(0.1, 0.9)[0]).toBeLessThan(0.1)
    const t = 1.7, gx = lx + (0.5 - lx) * t, gy = ly + (0.5 - ly) * t
    expect(at(gx, gy)[2]).toBeGreaterThan(at(gx + 0.2, gy)[2] + 0.05)
  })

  it('finishPixel: halation reddens around highlights only, the flare lights its corner', () => {
    const p = prepare({ halation: 100, flare: 100 }), bl = Float32Array.from([0.1, 0.1, 0.1])
    const d = Float32Array.from([0.1, 0.1, 0.1])
    finishPixel(p, 0.1, 0.9, d, bl, bl, mods(), 1.5, Float32Array.from([0.3, 0.3, 0.3]))
    expect(d[0]).toBeGreaterThan(d[1]! + 0.2)
    const e = Float32Array.from([0.1, 0.1, 0.1])
    finishPixel(p, 0.1, 0.9, e, bl, bl, mods(), 1.5, Float32Array.from([0, 0, 0]))
    expect(e[0]).toBeCloseTo(0.1, 2)
    const f = Float32Array.from([0.1, 0.1, 0.1])
    finishPixel(p, FLARE_AT[0], FLARE_AT[1], f, null, null, mods(), 1.5)
    expect(f[0]).toBeGreaterThan(0.9)
  })

  it('fringeReach is 0 without fringe and grows with it and with the photo', () => {
    expect(fringeReach(prepare({}), 6000)).toBe(0)
    expect(fringeReach(prepare({ fringe: 100 }), 6000)).toBeGreaterThan(fringeReach(prepare({ fringe: 50 }), 6000))
    expect(fringeReach(prepare({ fringe: 100 }), 6000)).toBeGreaterThan(fringeReach(prepare({ fringe: 100 }), 2000))
  })

  it('SHOW_MODES covers every setting the app has an eye for', () => {
    const keys = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'vibrance', 'saturation', 'sharpen', 'clarity', 'glow', 'vignette', 'halation', 'fringe', 'flare']
    expect(Object.keys(SHOW_MODES).sort()).toEqual(keys.sort())
    for (const v of Object.values(SHOW_MODES)) expect(v >= 2 && v <= 19 && v !== 11).toBe(true)
  })
})

describe('dodge & burn sessions', () => {
  it('keeps the extra paths of a stroke and draws each one additively', async () => {
    const { sanitize, strokeSvgs, DB_STACK } = await import('./grade')
    const r = sanitize({ strokes: [{ pts: [[0.1, 0.1], [0.2, 0.2]], more: [[[0.3, 0.3]], 'x', []], amount: -40 }] })
    expect(r.strokes?.[0].more).toEqual([[[0.3, 0.3]]])
    const { burn } = strokeSvgs(r.strokes, 100, 100)
    expect(burn.match(/<polyline/g)).toHaveLength(2)
    expect(burn).toContain('mix-blend-mode:plus-lighter')
    expect(burn).toContain(`stroke-opacity="${(0.4 / DB_STACK).toFixed(4)}"`)
  })
})
