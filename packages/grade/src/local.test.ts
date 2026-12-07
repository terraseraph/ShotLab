import { describe, expect, it } from 'vitest'
import {
  FLARE_AT, LOCAL_STRIDE, SHOW_MODES, applyPixel, areaMask, areaRecipe, setSeg, centreColour, colourOnly, edgeMask, finishPixel, flareLight, fringeReach, gridOf, localMods, localTone,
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

  it('flare size: kept only off 50, scales the glow, 50 is as drawn', () => {
    expect(sanitize({ flare: 40, flareSize: 80 }).flareSize).toBe(80)
    expect(sanitize({ flare: 40, flareSize: 50 }).flareSize).toBeUndefined()
    expect(sanitize({ flareSize: 80 })).toEqual({})
    expect(prepare({ flare: 40 }).flareSize).toBe(1)
    expect(prepare({ flare: 40, flareSize: 100 }).flareSize).toBe(2)
    const [lx, ly] = FLARE_AT
    expect(flareLight(lx + 0.1, ly, 1, lx, ly, 2)[0]).toBeGreaterThan(flareLight(lx + 0.1, ly, 1, lx, ly, 1)[0])
    expect(flareLight(lx + 0.1, ly, 1, lx, ly)[0]).toBe(flareLight(lx + 0.1, ly, 1, lx, ly, 1)[0])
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
    const keys = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint', 'vibrance', 'saturation', 'sharpen', 'clarity', 'glow', 'vignette', 'halation', 'fringe', 'flare', 'sharpenMask']
    expect(Object.keys(SHOW_MODES).sort()).toEqual(keys.sort())
    for (const v of Object.values(SHOW_MODES)) expect(v >= 2 && v <= 20 && v !== 11).toBe(true)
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

describe('selected areas', () => {
  // three vertical bands: dark | bright | dark, on a 60 x 20 grid
  const g = gridOf(sampler((x) => (x < 20 || x >= 40 ? [0.02, 0.02, 0.02] : [0.6, 0.5, 0.4])), 60, 20, 60)
  const at = (m: Uint8Array, x: number): number => m[10 * g.w + x] / 255

  it('a tap fills its region up to the edges, a second tap adds another, erase cuts, invert flips', () => {
    const one = areaMask({ taps: [[0.5, 0.5]], feather: 0 }, g)
    expect(at(one, 30)).toBeGreaterThan(0.95)
    expect(at(one, 5)).toBeLessThan(0.05)
    const two = areaMask({ taps: [[0.5, 0.5], [0.05, 0.5]], feather: 0 }, g)
    expect(at(two, 5)).toBeGreaterThan(0.95)
    expect(at(two, 50)).toBeLessThan(0.05) // the right band was never tapped
    const cut = areaMask({ taps: [[0.5, 0.5]], paint: [{ pts: [[0.5, 0], [0.5, 1]], r: 0.05, soft: 0, erase: true }], feather: 0 }, g)
    expect(at(cut, 30)).toBeLessThan(0.05)
    expect(at(cut, 24)).toBeGreaterThan(0.95)
    expect(at(areaMask({ taps: [[0.5, 0.5]], feather: 0, invert: true }, g), 5)).toBeGreaterThan(0.95)
    // a hidden piece is skipped, and sanitize keeps the flags
    const stroke = { pts: [[0.5, 0], [0.5, 1]] as [number, number][], r: 0.05, soft: 0, erase: true }
    expect(at(areaMask({ taps: [[0.5, 0.5]], paint: [stroke], hide: ['erase'], feather: 0 }, g), 30)).toBeGreaterThan(0.95)
    expect(at(areaMask({ taps: [[0.5, 0.5]], hide: ['taps'], feather: 0 }, g), 30)).toBeLessThan(0.05)
    // the first piece hidden: the Brush that subtracts has nothing to cut, so it does not turn into an add
    const sub = areaMask({ taps: [[0.5, 0.5]], paint: [{ pts: [[0.5, 0], [0.5, 1]], r: 0.05, soft: 0 }], ops: { paint: 'sub' }, hide: ['taps'], feather: 0 }, g)
    expect(Math.max(...Array.from({ length: 60 }, (_, x) => at(sub, x)))).toBeLessThan(0.05)
    const m = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { taps: [[0.5, 0.5]], hide: ['erase', 'bogus'], parts: [{ taps: [[0.2, 0.2]], off: true }] } }] }).local![0].mask!
    expect(m.hide).toEqual(['erase'])
    expect(m.parts![0].off).toBe(true)
  })

  it('the smart brush keeps to what it started on', () => {
    const across: [number, number][] = [[0.05, 0.5], [0.95, 0.5]]
    const plain = areaMask({ paint: [{ pts: across, r: 0.08, soft: 0 }], feather: 0 }, g)
    const smart = areaMask({ paint: [{ pts: across, r: 0.08, soft: 0, smart: true }], feather: 0 }, g)
    expect(at(plain, 30)).toBeGreaterThan(0.95)
    expect(at(smart, 5)).toBeGreaterThan(0.95) // started on the dark band
    expect(at(smart, 30)).toBeLessThan(0.05) // the bright band is not like it
    expect(at(smart, 50)).toBeGreaterThan(0.95) // the other dark band is
  })

  it('edge-aware strokes stay on their side; smart erase takes out only what is like its start; each has its own sensitivity', () => {
    // a stroke along the middle of the bright band, wide enough to spill onto both dark bands
    const down: [number, number][] = [[0.5, 0], [0.5, 1]]
    const wide = { pts: down, r: 0.3, soft: 0 }
    expect(at(areaMask({ paint: [wide], feather: 0 }, g), 15)).toBeGreaterThan(0.95)
    const edged = areaMask({ paint: [{ ...wide, edges: true }], feather: 0 }, g)
    expect(at(edged, 30)).toBeGreaterThan(0.95)
    expect(at(edged, 15)).toBeLessThan(0.05) // across the edge from the path
    // everything in, then a smart erase started on the bright band: the dark bands stay
    const all = { pts: [[0, 0.5], [1, 0.5]] as [number, number][], r: 0.9, soft: 0 }
    const cut = areaMask({ paint: [all, { ...wide, erase: true, smart: true }], feather: 0 }, g)
    expect([at(cut, 15), at(cut, 30), at(cut, 45)].map((v) => v > 0.5)).toEqual([true, false, true])
    // a sensitivity of 0 lets the smart stroke spread over everything; the area's 100 would stop it
    const soft = gridOf(sampler((x) => (x < 20 || x >= 40 ? [0.25, 0.25, 0.25] : [0.4, 0.4, 0.4])), 60, 20, 60)
    const near = (m: Uint8Array): number => m[10 * soft.w + 15] / 255
    expect(near(areaMask({ sens: 100, paint: [{ ...wide, smart: true, sens: 0 }], feather: 0 }, soft))).toBeGreaterThan(0.95)
    expect(near(areaMask({ sens: 100, paint: [{ ...wide, smart: true }], feather: 0 }, soft))).toBeLessThan(0.05)
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { paint: [{ pts: [[0, 0]], r: 0.05, edges: true, sens: 140, erase: true, smart: true }] } }] }).local![0].mask!.paint![0]).toEqual({ pts: [[0, 0]], r: 0.05, soft: 60, erase: true, smart: true, edges: true, sens: 100 })
  })

  it('a gradient is full where it starts and gone where it ends, whatever the photo', () => {
    const m = areaMask({ grad: [0.1, 0.5, 0.9, 0.5], feather: 0 }, g)
    expect(at(m, 3)).toBeGreaterThan(0.95)
    expect(at(m, 30)).toBeGreaterThan(0.3)
    expect(at(m, 30)).toBeLessThan(0.7)
    expect(at(m, 57)).toBeLessThan(0.05)
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { grad: [0, 0, 9, 'x'] } }] }).local![0].mask!.grad).toEqual([0, 0, 1.5, 0.5])
  })

  it('a tap joins the red already there: it closes the seam next to it and stops where it begins', () => {
    // dark | bright | a grey edge line at x 39 | dark; the bright band brushed in
    const s = gridOf(sampler((x) => (x === 39 ? [0.25, 0.25, 0.25] : x < 20 || x >= 40 ? [0.02, 0.02, 0.02] : [0.6, 0.5, 0.4])), 60, 20, 60)
    const brushed = [{ pts: [[29.5 / 60, 0], [29.5 / 60, 1]] as [number, number][], r: 0.16, soft: 0 }]
    expect(at(areaMask({ paint: brushed, feather: 0 }, s), 39)).toBeLessThan(0.3) // only the anti-aliasing
    const m = areaMask({ paint: brushed, taps: [[0.85, 0.5]], feather: 0 }, s)
    expect(at(m, 39)).toBeGreaterThan(0.5) // the edge line between them is filled
    expect(at(m, 50)).toBeGreaterThan(0.95)
    expect(at(m, 5)).toBeLessThan(0.05)
    // all one colour: a tap left of a brushed bar stops at the bar; a tap on the bar fills everything as before
    const flat = gridOf(sampler(() => [0.3, 0.3, 0.3]), 60, 20, 60)
    const bar = [{ pts: [[0.5, 0], [0.5, 1]] as [number, number][], r: 0.03, soft: 0 }]
    expect(at(areaMask({ paint: bar, taps: [[0.1, 0.5]], feather: 0 }, flat), 50)).toBeLessThan(0.05)
    expect(at(areaMask({ paint: bar, taps: [[0.5, 0.5]], feather: 0 }, flat), 50)).toBeGreaterThan(0.95)
  })

  it('a radial in the mask, and feather softens the edge further as it goes up', () => {
    const r = areaMask({ rad: { x: 0.5, y: 0.5, r: 0.1, feather: 0 }, feather: 0 }, g)
    expect(at(r, 30)).toBeGreaterThan(0.95)
    expect(at(r, 5)).toBeLessThan(0.05)
    const hard = areaMask({ taps: [[0.5, 0.5]], feather: 0 }, g), soft = areaMask({ taps: [[0.5, 0.5]], feather: 100 }, g)
    expect(at(hard, 17)).toBeLessThan(0.05)
    expect(at(soft, 17)).toBeGreaterThan(0.1)
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { rad: { x: 2, y: 0.4, r: 0.3, e: 3, a: 20 } } }] }).local!
    expect(l.mask?.rad).toEqual({ x: 1, y: 0.4, r: 0.3, feather: 60, e: 3, a: 20 })
    // a tap may carry its own sensitivity: a low one fills where the area's would stop
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { taps: [[0.1, 0.2, 140], [0.3, 0.4]] } }] }).local![0].mask!.taps).toEqual([[0.1, 0.2, 100], [0.3, 0.4]])
    const ramp = gridOf(sampler((x) => [0.05 + x * 0.006, 0.05 + x * 0.006, 0.05 + x * 0.006]), 60, 20, 60)
    expect(at(areaMask({ taps: [[0.05, 0.5, 0]], sens: 100, feather: 0 }, ramp), 40)).toBeGreaterThan(at(areaMask({ taps: [[0.05, 0.5]], sens: 100, feather: 0 }, ramp), 40))
  })

  it('a combined area is the union of its parts, each as it was (an Outside part still outside)', async () => {
    const { maskUsesSeg } = await import('./grade')
    const left = { rad: { x: 0.1, y: 0.5, r: 0.05, feather: 0 } }, mid = { taps: [[0.5, 0.5]] as [number, number][] }
    const m = areaMask({ parts: [left, mid], feather: 0 }, g)
    expect(at(m, 6)).toBeGreaterThan(0.95)
    expect(at(m, 30)).toBeGreaterThan(0.95)
    expect(at(m, 50)).toBeLessThan(0.05)
    // the middle band outside: everything but it
    const out = areaMask({ parts: [{ ...mid, invert: true }], feather: 0 }, g)
    expect([at(out, 5), at(out, 30), at(out, 55)].map((v) => v > 0.5)).toEqual([true, false, true])
    // erasing the combined area cuts every part
    expect(at(areaMask({ parts: [left, mid], paint: [{ pts: [[0.5, 0], [0.5, 1]], r: 0.05, soft: 0, erase: true }], feather: 0 }, g), 30)).toBeLessThan(0.05)
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { parts: [{ seg: ['hair'], invert: true }, 'x', { parts: [{ parts: [{ taps: [[0.5, 0.5]] }] }] }] } }] }).local!
    expect(l.mask?.parts?.[0]).toEqual({ sens: 50, seg: [1], invert: true })
    expect(l.mask?.parts?.length).toBe(2)
    expect(l.mask?.parts?.[1].parts?.[0]).toEqual({ sens: 50 }) // two levels deep at most
    expect(maskUsesSeg(l.mask)).toBe(true)
  })

  it('a selected area is everywhere its mask is: prepare turns on the mask layer and drops the circle', () => {
    const [l] = sanitize({ local: [{ x: 0.2, y: 0.2, r: 0.1, edges: true, mask: { taps: [[0.5, 0.5], 'x'], sens: 300, paint: [{ pts: [[0, 0]], r: 9 }] } }] }).local!
    expect(l.mask).toEqual({ taps: [[0.5, 0.5]], sens: 100, paint: [{ pts: [[0, 0]], r: 0.2, soft: 60 }] })
    expect(l.edges).toBeUndefined()
    const p = prepare({ local: [l] })
    expect(p.locals[23]).toBe(1)
    expect(p.areas?.[0]?.taps).toEqual([[0.5, 0.5]])
    expect(localWeight(p, 0, 1, 1, 100, 100)).toBe(1)
  })
})

describe('areas with the full controls', () => {
  const look = { contrast: 40, saturation: -30, hsl: { red: { s: 20 } } }
  it('sanitize keeps an area look (its look part only) and the extra controls', () => {
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, look: { id: 'noir', k: 150, rc: { ...look, exposure: 2, local: [{}] } }, adj: { whites: 30, blacks: 0, sharpen: 400, hsl: { blue: { l: -20 } } } }] }).local!
    expect(l.look).toEqual({ id: 'noir', k: 100, rc: sanitize(look) })
    expect(l.adj).toEqual({ whites: 30, sharpen: 100, hsl: { blue: { l: -20 } } })
  })

  it('an area look named by id alone (from the AI) is kept for the app to fill in', () => {
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, look: { id: 'bw-classic', k: 60 }, mask: { paint: [{ pts: [[0.1, 0.1], [0.2, 0.3]], r: 0.03, smart: true }] } }] }).local!
    expect(l.look).toEqual({ id: 'bw-classic', k: 60, rc: {} })
    expect(l.mask?.paint?.[0].smart).toBe(true)
  })

  it("an area's recipe: its look in place of the photo's, its extras on top, exposure and the areas kept", () => {
    const area = { x: 0.5, y: 0.5, r: 0.2, look: { id: 'x', k: 50, rc: look }, adj: { whites: 20, hsl: { red: { s: 10 } } } }
    const rc = areaRecipe({ exposure: 0.5, contrast: 10, whites: 5, local: [area] }, area)
    expect(rc.exposure).toBe(0.5)
    expect(rc.contrast).toBe(20) // the look at half strength replaces the photo's 10
    expect(rc.saturation).toBe(-15)
    expect(rc.whites).toBe(20) // the look has no whites (0) + the area's 20
    expect(rc.hsl?.red).toEqual({ h: 0, s: 20, l: 0 }) // half the look's 20 + the area's 10
    expect(rc.local?.[0].look).toBeUndefined()
    const p = prepare({ local: [area, { x: 0.2, y: 0.2, r: 0.1, adj: { sharpen: 50 } }] })
    expect(p.rich?.map((r) => r.i)).toEqual([0])
    expect(p.lsharp[1]).toBe(0.5)
    expect(p.detail).toBe(true)
  })
})

describe('texture and dehaze', () => {
  it('are kept, scaled for the shader, switch the detail passes on, and work per area', () => {
    const rc = sanitize({ texture: 250, dehaze: -40, local: [{ x: 0.5, y: 0.5, r: 0.2, adj: { texture: 30, dehaze: 20 } }] })
    expect([rc.texture, rc.dehaze]).toEqual([100, -40])
    const p = prepare(rc)
    expect([p.texture, p.dehaze, +p.ltex[0].toFixed(2), +p.lhaze[0].toFixed(2)]).toEqual([1, -0.4, 0.3, 0.2])
    expect(p.detail).toBe(true)
    expect(prepare({ dehaze: 10 }).detail).toBe(true)
  })
})

describe('subject (segmenter) areas', () => {
  it('take the cells of the chosen parts, by name or index, and nothing before the map arrives', () => {
    const g = gridOf(sampler(() => [0.3, 0.3, 0.3]), 60, 20, 60)
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { seg: ['skin', 1, 'nonsense'] } }] }).local!
    expect(l.mask?.seg).toEqual([1, 2, 3])
    setSeg(null)
    expect(areaMask({ seg: [2], feather: 0 }, g)[10 * 60 + 30]).toBe(0)
    // left half background (0), right half skin (2)
    setSeg({ w: 4, h: 2, data: new Uint8Array([0, 0, 2, 2, 0, 0, 2, 2]) })
    const m = areaMask({ seg: [2], feather: 0 }, g)
    expect(m[10 * 60 + 50]).toBeGreaterThan(240)
    expect(m[10 * 60 + 10]).toBeLessThan(15)
    setSeg(null)
  })
})
