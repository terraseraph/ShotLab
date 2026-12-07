import { describe, expect, it } from 'vitest'
import {
  BASE_JPEG, BASE_RAW, HEADROOM, HI_KNEE, HI_KNEE_PULL, applyPixel, headroomOf, headroomShoulder, MAX_LOCAL, MAX_SPOTS, MAX_STROKES, autoSource, colourOnly, curveLut, denoiseOf, gainsToTempTint, linearToSrgb, lookOf, prepare, render, pcg, cellNoise, grainNoise, grainWeight, finishPixel, type Mods,
  sanitize, sanitizeGeometry, scaleLook, srgbToLinear, summarize, wbGains, withLook, type Recipe
} from './grade'
import { LOOKS, LOOK_GROUPS, withPop } from './looks'
import { fastNr, fastReach, nrReach, nrSigmas } from './gl'

describe('sanitize', () => {
  it('returns {} for junk', () => {
    for (const j of [undefined, null, 5, 'x', [], {}]) expect(sanitize(j)).toEqual({})
  })

  it('clamps sliders and drops neutral values and unknown fields', () => {
    const r = sanitize({ exposure: 9, contrast: -500, shadows: 0, vibrance: NaN, saturation: '10', bogus: 1 })
    expect(r).toEqual({ exposure: 4, contrast: -100 })
  })

  it('wraps wheel hue into 0..360 and drops zero-saturation wheels', () => {
    const r = sanitize({ grade: { shadows: { hue: -30, sat: 50 }, midtones: { hue: 10, sat: 0 }, highlights: { hue: 365, sat: 200 }, balance: 0 } })
    expect(r.grade).toEqual({ shadows: { hue: 330, sat: 50 }, highlights: { hue: 5, sat: 100 } })
  })

  it('keeps only non-zero HSL fields', () => {
    expect(sanitize({ hsl: { red: { h: 0, s: 20, l: 0 }, blue: { h: 0 }, nope: { s: 5 } } }).hsl).toEqual({ red: { s: 20 } })
  })

  it('drops an identity curve, sorts and caps the points', () => {
    expect(sanitize({ curve: [[0, 0], [1, 1]] }).curve).toBeUndefined()
    expect(sanitize({ curve: [[1, 1]] }).curve).toBeUndefined()
    expect(sanitize({ curve: [[1, 1], [0, 0.2], [0.5, 0.4]] }).curve).toEqual([[0, 0.2], [0.5, 0.4], [1, 1]])
    const many = Array.from({ length: 30 }, (_, i) => [i / 29, (i / 29) ** 2])
    expect(sanitize({ curve: many }).curve).toHaveLength(16)
  })

  it('grade: lum and a global wheel are kept, and the global one adds to every range', () => {
    expect(sanitize({ grade: { shadows: { hue: 10, sat: 0, lum: 500 }, global: { hue: 200, sat: 30 } } }).grade).toEqual({ shadows: { hue: 10, sat: 0, lum: 100 }, global: { hue: 200, sat: 30 } })
    const g = prepare({ grade: { global: { hue: 0, sat: 100 } } }).wheels, s = prepare({ grade: { shadows: { hue: 0, sat: 100 }, midtones: { hue: 0, sat: 100 }, highlights: { hue: 0, sat: 100 } } }).wheels
    expect([...g].map((v) => +v.toFixed(5))).toEqual([...s].map((v) => +v.toFixed(5)))
    const l = prepare({ grade: { midtones: { hue: 0, sat: 0, lum: 100 } } }).wheels
    expect(l[3]).toBeGreaterThan(0.1)
    expect(l[3]).toBeCloseTo(l[5]!, 6)
  })

  it('cleans channel curves and parametric regions', () => {
    expect(sanitize({ curveR: [[1, 1], [0, 0.3]], curveG: [[0, 0], [1, 1]], curveB: 'x' })).toEqual({ curveR: [[0, 0.3], [1, 1]] })
    expect(sanitize({ curvePara: { shadows: 500, darks: 0, lights: -20, nope: 5 } }).curvePara).toEqual({ shadows: 100, lights: -20 })
    expect(sanitize({ curvePara: { shadows: 0 } }).curvePara).toBeUndefined()
  })

  it('a channel curve moves only its own channel; the parametric regions move their own tones', () => {
    const N = 4096
    const none = prepare({})
    expect([...none.toneLut.subarray(0, N)]).toEqual([...none.toneLut.subarray(N, 2 * N)])
    const r = prepare({ curveR: [[0, 0], [0.5, 0.7], [1, 1]] })
    expect(r.toneLut[Math.round(0.5 * (N - 1))]).toBeGreaterThan(0.65)
    expect(r.toneLut[N + Math.round(0.5 * (N - 1))]).toBeCloseTo(0.5, 2)
    const o = new Float32Array(3)
    applyPixel(r, 0.2, 0.2, 0.2, o, 0)
    expect(o[0]).toBeGreaterThan(o[1]!)
    expect(o[1]).toBeCloseTo(o[2]!, 5)
    const sh = prepare({ curvePara: { shadows: 100 } }), at = (p: ReturnType<typeof prepare>, x: number): number => p.toneLut[Math.round(x * (N - 1))]!
    expect(at(sh, 0.12)).toBeGreaterThan(at(none, 0.12) + 0.1)
    expect(at(sh, 0.9)).toBeCloseTo(at(none, 0.9), 3)
    expect(at(prepare({ curvePara: { highlights: -100 } }), 0.88)).toBeLessThan(at(none, 0.88) - 0.1)
  })

  it('caps radials, spots and strokes and gives spots a heal source', () => {
    expect(sanitize({ local: Array.from({ length: 30 }, () => ({ exposure: 1 })) }).local).toHaveLength(MAX_LOCAL)
    expect(sanitize({ spots: Array.from({ length: 50 }, () => ({ x: 0.2, y: 0.5 })) }).spots).toHaveLength(MAX_SPOTS)
    const strokes = Array.from({ length: 60 }, () => ({ pts: [[0.1, 0.1]], amount: 30 }))
    expect(sanitize({ strokes }).strokes).toHaveLength(MAX_STROKES)
    const s = sanitize({ spots: [{ x: 0.2, y: 0.5, r: 0.02 }] }).spots![0]!
    expect(s.sx).toBeCloseTo(0.2 + 0.02 * 2.4, 9)
    expect(s.sy).toBe(0.5)
  })

  it('drops strokes with no points or no amount, and clamps coordinates', () => {
    const r = sanitize({ strokes: [{ pts: [], amount: 50 }, { pts: [[0, 0]], amount: 0 }, { pts: [[2, -1]], amount: 500, r: 5 }] })
    expect(r.strokes).toEqual([{ pts: [[1, 0]], r: 0.2, amount: 100, soft: 60 }])
  })

  it('keeps a radial colour hue only with colour, and trims labels', () => {
    const r = sanitize({ local: [{ colour: 40, hue: 400, label: '  hi  ' }, { hue: 100, exposure: 1 }] }).local!
    expect(r[0]).toMatchObject({ colour: 40, hue: 40, label: 'hi' })
    expect(r[1]!.hue).toBeUndefined()
  })

  it('keeps denoise 0 (it overrides the RAW default) but not ai 0', () => {
    expect(sanitize({ denoise: { luma: 0, color: 0, ai: 0 } }).denoise).toEqual({ luma: 0, color: 0 })
    expect(sanitize({ denoise: { luma: 150.6 } }).denoise).toEqual({ luma: 100 })
    expect(sanitize({ denoise: {} }).denoise).toBeUndefined()
  })

  it('trims and caps the reason', () => {
    expect(sanitize({ reason: '  warm  ' }).reason).toBe('warm')
    expect(sanitize({ reason: 'x'.repeat(1000) }).reason).toHaveLength(400)
    expect(sanitize({ reason: '   ' }).reason).toBeUndefined()
  })

  it('is idempotent', () => {
    const once = sanitize({ exposure: 1.5, hsl: { red: { s: 20 } }, curve: [[0.2, 0.1], [0.8, 0.9]], local: [{ x: 0.3, exposure: 1 }], vignette: { amount: -30 }, geometry: { rot: 1, angle: 3.337 } })
    expect(sanitize(once)).toEqual(once)
  })
})

describe('sanitizeGeometry', () => {
  it('is null when nothing changes', () => {
    expect(sanitizeGeometry(null)).toBeNull()
    expect(sanitizeGeometry({})).toBeNull()
    expect(sanitizeGeometry({ rot: 0, angle: 0, crop: { x: 0, y: 0, w: 1, h: 1 } })).toBeNull()
  })
  it('accepts only 1-3 quarter turns and boolean flips', () => {
    expect(sanitizeGeometry({ rot: 4, flipH: 1 })).toBeNull()
    expect(sanitizeGeometry({ rot: 3, flipV: true })).toEqual({ rot: 3, flipV: true })
  })
  it('clamps and rounds the angle', () => {
    expect(sanitizeGeometry({ angle: 99 })).toEqual({ angle: 45 })
    expect(sanitizeGeometry({ angle: 1.23456 })).toEqual({ angle: 1.23 })
  })
  it('keeps a crop inside the frame', () => {
    expect(sanitizeGeometry({ crop: { x: 0.8, y: 0.1, w: 0.9, h: 0.5 } })!.crop).toEqual({ x: 0.8, y: 0.1, w: 0.2, h: 0.5 })
    expect(sanitizeGeometry({ crop: { x: 5, y: 0, w: 0, h: 1 } })!.crop).toEqual({ x: 0.98, y: 0, w: 0.02, h: 1 })
  })
})

describe('looks', () => {
  const edit: Recipe = { exposure: 0.7, temp: 12, tint: -4, contrast: 5, geometry: { rot: 1 }, denoise: { luma: 10 }, local: [{ x: 0.5, y: 0.5, r: 0.2, exposure: 1 }] }

  it('lookOf drops per-photo corrections and retouching', () => {
    expect(lookOf({ ...edit, saturation: 10, reason: 'r' })).toEqual({ contrast: 5, saturation: 10 })
  })

  it('withLook keeps the photo corrections and adds the look colour shift to its white balance', () => {
    const r = withLook(edit, { temp: 8, tint: 2, saturation: -20 })
    expect(r).toMatchObject({ exposure: 0.7, temp: 20, tint: -2, saturation: -20, geometry: { rot: 1 }, denoise: { luma: 10 } })
    expect(r.local).toHaveLength(1)
    expect(r.contrast).toBeUndefined() // the old look's settings are replaced
  })

  it('switching looks does not stack colour shifts when the pre-look white balance is passed', () => {
    const wb = { temp: 10, tint: 0 }
    const a = withLook({ ...edit, temp: 99 }, { temp: 8 }, wb)
    expect(a.temp).toBe(18)
  })

  it('scaleLook scales toward neutral and returns the same look at full strength', () => {
    const look: Recipe = { contrast: 40, hsl: { red: { s: 20 } }, grade: { shadows: { hue: 200, sat: 40 }, balance: 10 }, vignette: { amount: -50 }, curve: [[0, 0.1], [1, 1]] }
    expect(scaleLook(look, 1)).toBe(look)
    const half = scaleLook(look, 0.5)
    expect(half.contrast).toBe(20)
    expect(half.hsl!.red!.s).toBe(10)
    expect(half.grade!.shadows).toEqual({ hue: 200, sat: 20 })
    expect(half.vignette!.amount).toBe(-25)
    expect(half.curve![0]).toEqual([0, 0.05])
    expect(scaleLook(look, 0).contrast).toBe(0)
  })

  it('withPop leaves mono, very desaturated and very saturated looks alone and adds colour to others', () => {
    const r: Recipe = { contrast: 5 }
    expect(withPop(r, 'mono')).toBe(r)
    expect(withPop({ saturation: -60 }, 'cinema')).toEqual({ saturation: -60 })
    expect(withPop({ saturation: 25 })).toEqual({ saturation: 25 })
    expect(withPop(r, 'mood', 0)).toBe(r)
    expect(withPop(r, 'mood').hsl!.red).toEqual({ s: 35 })
    expect(withPop({ hsl: { red: { s: 90 } } }, 'mood').hsl!.red!.s).toBe(100)
  })

  it('every built-in look has a unique id, a known group and a recipe that survives sanitize', () => {
    const groups = new Set(LOOK_GROUPS.map((g) => g.id))
    expect(new Set(LOOKS.map((l) => l.id)).size).toBe(LOOKS.length)
    for (const l of LOOKS) {
      expect(groups.has(l.group), l.id).toBe(true)
      expect(sanitize(l.recipe), l.id).toEqual(l.recipe)
    }
  })

  it('summarize and colourOnly do not throw on a heavy recipe', () => {
    const r = LOOKS[0]!.recipe
    expect(Array.isArray(summarize(r))).toBe(true)
    expect(colourOnly({ ...r, sharpen: 40, vignette: { amount: 30 } }).sharpen).toBeUndefined()
  })
})

describe('colour helpers', () => {
  it('sRGB transfer functions are inverses', () => {
    for (const v of [0, 0.001, 0.04, 0.2, 0.5, 1]) expect(linearToSrgb(srgbToLinear(v))).toBeCloseTo(v, 6)
    expect(srgbToLinear(0.5)).toBeCloseTo(0.2140, 3)
  })

  it('wbGains is neutral at 0, warm raises red and lowers blue, and preserves luminance', () => {
    const [r0, g0, b0] = wbGains()
    expect([r0, g0, b0].map((x) => +x.toFixed(6))).toEqual([1, 1, 1])
    const [r, g, b] = wbGains(60, 0)
    expect(r).toBeGreaterThan(1)
    expect(b).toBeLessThan(1)
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 1)
  })

  it('gainsToTempTint roughly inverts wbGains', () => {
    for (const [t, n] of [[0, 0], [40, 0], [-30, 20], [60, -40]] as const) {
      const [r, g, b] = wbGains(t, n)
      const back = gainsToTempTint(r, g, b)
      expect(Math.abs(back.temp - t)).toBeLessThanOrEqual(2)
      expect(Math.abs(back.tint - n)).toBeLessThanOrEqual(2)
    }
  })

  it('autoSource moves toward the frame centre and stays inside', () => {
    expect(autoSource({ x: 0.1, y: 0.4, r: 0.05 }).sx).toBeCloseTo(0.22, 9)
    expect(autoSource({ x: 0.9, y: 0.4, r: 0.05 }).sx).toBeCloseTo(0.78, 9)
    expect(autoSource({ x: 0.5, y: 0.4, r: 0.5 }).sx).toBeCloseTo(0, 9) // x == 0.5 goes left, clamped
  })
})

describe('curveLut', () => {
  it('is the identity without points', () => {
    const l = curveLut(undefined, 5)
    expect([...l]).toEqual([0, 0.25, 0.5, 0.75, 1])
  })
  it('passes through its points, stays in 0..1 and never goes backwards for monotone input', () => {
    const pts: [number, number][] = [[0, 0], [0.25, 0.1], [0.5, 0.5], [0.75, 0.95], [1, 1]]
    const l = curveLut(pts, 1025)
    expect(l[256]).toBeCloseTo(0.1, 3)
    expect(l[512]).toBeCloseTo(0.5, 3)
    for (let i = 1; i < l.length; i++) {
      expect(l[i]!).toBeGreaterThanOrEqual(l[i - 1]! - 1e-6)
      expect(l[i]!).toBeLessThanOrEqual(1)
      expect(l[i]!).toBeGreaterThanOrEqual(0)
    }
  })
  it('does not overshoot on a sharp knee (monotone cubic)', () => {
    const l = curveLut([[0, 0], [0.4, 0.05], [0.6, 0.95], [1, 1]], 512)
    for (let i = 0; i < l.length; i++) expect(l[i]!).toBeLessThanOrEqual(1 + 1e-6)
  })
  it('extends from a first point after 0 and a last point before 1', () => {
    const l = curveLut([[0.5, 0.3], [0.8, 0.6]], 11)
    expect(l[0]).toBeCloseTo(0.3, 6)
    expect(l[10]).toBeCloseTo(0.6, 6)
  })
})

describe('prepare / render', () => {
  it('counts only non-neutral HSL bands, with their centres', () => {
    const p = prepare({ hsl: { red: { s: 10 }, green: {}, blue: { l: -5 } } })
    expect(p.bandCount).toBe(2)
    expect([...p.bands.subarray(0, 8)]).toEqual([0, 0, 10, 0, 225, 0, 0, -5])
  })

  it('skips disabled radials and spots', () => {
    const p = prepare({ local: [{ x: 0.5, y: 0.5, r: 0.2, exposure: 1, off: true }, { x: 0.5, y: 0.5, r: 0.2, exposure: 1 }], spots: [{ x: 0.1, y: 0.1, r: 0.01, sx: 0.2, sy: 0.1, off: true }] })
    expect(p.localCount).toBe(1)
    expect(p.spotCount).toBe(0)
  })

  it('flags detail passes only when something needs neighbouring pixels', () => {
    expect(prepare({ contrast: 10 }).detail).toBe(false)
    expect(prepare({ sharpen: 10 }).detail).toBe(true)
    expect(prepare({ local: [{ x: 0.5, y: 0.5, r: 0.2, blur: 20 }] }).detail).toBe(true)
  })

  it('denoise: the RAW base default applies unless the recipe sets it, and 0 overrides it', () => {
    expect(denoiseOf({}, BASE_JPEG)).toEqual({ luma: 0, color: 0 })
    expect(denoiseOf({}, BASE_RAW)).toEqual({ luma: 0, color: 25 })
    expect(denoiseOf({ denoise: { color: 0 } }, BASE_RAW).color).toBe(0)
    expect(denoiseOf({ denoise: { luma: 40 } }, BASE_RAW)).toEqual({ luma: 40, color: 25 })
  })

  const px = Float32Array.from([0.2, 0.2, 0.2, 0.6, 0.2, 0.2])
  it('more exposure is brighter, and a neutral recipe keeps grey grey', () => {
    const a = render(px, {}), b = render(px, { exposure: 1 })
    expect(b[0]!).toBeGreaterThan(a[0]!)
    expect(a[0]).toBeCloseTo(a[1]!, 5)
    expect(a[0]).toBeCloseTo(a[2]!, 5)
    for (const v of render(px, { exposure: 4, contrast: 100 })) expect(v).toBeLessThanOrEqual(1)
  })

  it('an HSL band only moves colours near its centre', () => {
    const red = Float32Array.from([0.6, 0.15, 0.15]), blue = Float32Array.from([0.15, 0.15, 0.6])
    const sat = (c: Float32Array) => Math.max(...c) - Math.min(...c)
    const r: Recipe = { hsl: { red: { s: -100 } } }
    expect(sat(render(red, r))).toBeLessThan(sat(render(red, {})) * 0.5)
    expect(sat(render(blue, r))).toBeCloseTo(sat(render(blue, {})), 4)
  })

  it('the red band wraps around hue 0 (a magenta-leaning red is still caught)', () => {
    const c = Float32Array.from([0.6, 0.15, 0.2]) // hue ~ 350
    const sat = (v: Float32Array) => Math.max(...v) - Math.min(...v)
    expect(sat(render(c, { hsl: { red: { s: -100 } } }))).toBeLessThan(sat(render(c, {})) * 0.8)
  })
})

describe('Fast Denoise', () => {
  it('recipe: fast is clamped, rounded, dropped at 0; old denoise recipes are unchanged', () => {
    expect(sanitize({ denoise: { fast: 40.4 } }).denoise).toEqual({ fast: 40 })
    expect(sanitize({ denoise: { fast: 900 } }).denoise).toEqual({ fast: 100 })
    expect(sanitize({ denoise: { fast: 0, luma: 5 } }).denoise).toEqual({ luma: 5 })
    expect(sanitize({ denoise: { luma: 10, color: 20, ai: 30 } }).denoise).toEqual({ luma: 10, color: 20, ai: 30 })
    expect(prepare({}).fast).toBe(0)
    expect(prepare({ denoise: { luma: 10 } }).fast).toBe(0)
  })
  it('prepare: fast amount 0..1, and off while AI Denoise is on', () => {
    expect(prepare({ denoise: { fast: 50 } }).fast).toBe(0.5)
    expect(prepare({ denoise: { fast: 50, ai: 40 } }).fast).toBe(0)
  })
  it('radii are relative to the photo size; stronger = wider; the apron covers it', () => {
    expect(fastNr(0.5, 1000).stride).toBe(1)
    expect(fastNr(0.5, 2048).stride).toBe(1)
    expect(fastNr(0.5, 8192).stride).toBeCloseTo(4, 9)
    expect(fastNr(0.5, 8192).chroma).toBeCloseTo(fastNr(0.5, 2048).chroma * 4, 9)
    expect(fastNr(1, 4000).sigma).toBeGreaterThan(fastNr(0.1, 4000).sigma)
    expect(fastReach(0, 4000)).toBe(0)
    expect(nrReach([0, 0], 4000, 0)).toBe(2)
    expect(nrReach([0, 0], 4000, 0.5)).toBe(2 + fastReach(0.5, 4000))
    expect(fastReach(0.5, 8000)).toBeGreaterThan(fastReach(0.5, 4000))
  })
})

describe('noise filter reach', () => {
  it('scales with the photo size and has a floor', () => {
    expect(nrSigmas(0, 0, 100)).toEqual({ luma: 0.7 * 0.6, color: 1.5 })
    const a = nrSigmas(0.5, 0.5, 8000), b = nrSigmas(0.5, 0.5, 24000)
    expect(b.luma).toBeCloseTo(a.luma * 3, 9)
    expect(b.color).toBeCloseTo(a.color * 3, 9)
  })
  it('stronger settings reach further', () => {
    expect(nrSigmas(1, 1, 4000).luma).toBeGreaterThan(nrSigmas(0, 1, 4000).luma)
    expect(nrSigmas(1, 1, 4000).color).toBeGreaterThan(nrSigmas(1, 0, 4000).color)
  })
  it('reaches only as far as the passes that are on', () => {
    expect(nrReach([0, 0], 4000)).toBe(2)
    const both = nrReach([0.5, 0.5], 4000)
    expect(nrReach([0.5, 0], 4000)).toBeLessThan(both)
    expect(nrReach([0, 0.5], 4000)).toBeLessThan(both)
    expect(nrReach([0.5, 0.5], 8000)).toBeGreaterThan(both)
  })
})

describe('film grain', () => {
  it('sanitize keeps it clamped with defaults, and drops it at amount 0', () => {
    expect(sanitize({ grain: { amount: 140, size: -5 } }).grain).toEqual({ amount: 100, size: 0, roughness: 50 })
    expect(sanitize({ grain: { amount: 0, size: 80 } }).grain).toBeUndefined()
    expect('grain' in sanitize({})).toBe(false)
  })
  it('prepare carries it as 0..1', () => {
    expect(prepare({ grain: { amount: 50, size: 20, roughness: 100 } }).grain).toEqual([0.5, 0.2, 1])
    expect(prepare({}).grain[0]).toBe(0)
  })
  it('the hash is deterministic and spreads', () => {
    expect(pcg(12345)).toBe(pcg(12345))
    expect(cellNoise(3, 7)).toBe(cellNoise(3, 7))
    const vals = new Set(Array.from({ length: 50 }, (_, i) => cellNoise(i, 2)))
    expect(vals.size).toBe(50)
    for (const v of vals) expect(Math.abs(v)).toBeLessThanOrEqual(1)
  })
  it('the pattern is the same at twice the output size (long-edge units)', () => {
    // pixel (x, y) of a 2048 px output and pixel (2x, 2y) of a 4096 px one are the same place
    for (const [x, y] of [[100, 40], [733, 512], [2000, 1500]]) {
      const small = grainNoise(x / 2048, y / 2048, 0.5, 0.5), big = grainNoise((2 * x) / 4096, (2 * y) / 4096, 0.5, 0.5)
      expect(big).toBeCloseTo(small, 9)
    }
  })
  it('does not depend on the tile: a whole-output coordinate gives one value, and finishPixel matches grainNoise', () => {
    const p = prepare({ grain: { amount: 100, size: 50, roughness: 50 } })
    // the same whole-output position reached as the corner of one tile or the middle of another
    const nx = 0.4321, ny = 0.7, long = 3000
    const px = (): Float32Array => { const d = Float32Array.from([0.5, 0.5, 0.5]); finishPixel(p, nx, ny, d, null, null, { clarity: 0, blur: 0 } as Mods, 1.5, null, long); return d }
    const a = px(), b = px()
    expect(Array.from(a)).toEqual(Array.from(b))
    const want = 0.5 + grainNoise(nx, ny / 1.5, 0.5, 0.5) * 0.12 * grainWeight(0.5)
    expect(a[0]).toBeCloseTo(want, 5)
    expect(a[0]).toBeCloseTo(a[2], 9) // monochrome
  })
  it('weighs midtones above deep shadows and highlights', () => {
    expect(grainWeight(0.5)).toBeGreaterThan(grainWeight(0.02) * 2.5)
    expect(grainWeight(0.5)).toBeGreaterThan(grainWeight(0.98) * 2.5)
  })
})

describe('highlight headroom (RAW, pipeline 2)', () => {
  const lut = (lin: number, rc: Recipe, headroom: number): number => {
    const o = new Float32Array(3)
    const p = prepare(rc, BASE_RAW, headroom)
    applyPixel(p, lin, lin, lin, o, 0)
    return o[1]
  }
  it('the shoulder is the identity up to its knee, monotonic, and lands on 1 at the largest value', () => {
    let last = -1
    for (let v = 0; v <= 0.8; v += 0.05) expect(headroomShoulder(v, 0.8, 8)).toBeCloseTo(v, 12)
    for (let v = 0; v <= 12; v += 0.1) {
      const s = headroomShoulder(v, 0.8, 8)
      expect(s).toBeGreaterThanOrEqual(last)
      expect(s).toBeLessThanOrEqual(1)
      last = s
    }
    expect(headroomShoulder(8, 0.8, 8)).toBeCloseTo(1, 12)
    expect(headroomShoulder(20, 0.8, 8)).toBe(1)
  })
  it('a negative Highlights lowers the knee and pulls more of the range in', () => {
    expect(prepare({}, BASE_RAW, 4).hiKnee).toBeCloseTo(HI_KNEE, 12)
    expect(prepare({ highlights: 40 }, BASE_RAW, 4).hiKnee).toBeCloseTo(HI_KNEE, 12) // positive: unchanged
    const k = prepare({ highlights: -100 }, BASE_RAW, 4).hiKnee
    expect(k).toBeCloseTo(HI_KNEE - HI_KNEE_PULL, 12)
    // value 1.0 in the working image (clipped white) x 2 EV base gain: below the max, it sits lower with the pulled knee
    expect(headroomShoulder(2, k, 8)).toBeLessThan(headroomShoulder(2, HI_KNEE, 8))
  })
  it('the CPU twin: headroom 4 holds detail above white that headroom 1 flattens, and Highlights -100 darkens it more', () => {
    // 1.5 and 4 are "above white" in the working image
    const a = lut(0.25, {}, 4), b = lut(0.75, {}, 4), c = lut(1.5, {}, 4), d = lut(4, {}, 4)
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
    expect(c).toBeLessThan(d)
    expect(d).toBeCloseTo(1, 2) // the headroom maximum is white
    expect(lut(1.5, { highlights: -100 }, 4)).toBeLessThan(c)
  })
  it('without headroom the output is exactly the old path (JPEGs and old RAW edits)', () => {
    for (const rc of [{}, { highlights: -100 }, { exposure: 1, contrast: 20 }] as Recipe[]) {
      for (const v of [0, 0.05, 0.3, 0.7, 1]) {
        const p1 = prepare(rc, BASE_RAW), p2 = prepare(rc, BASE_RAW, 1)
        const o1 = new Float32Array(3), o2 = new Float32Array(3)
        applyPixel(p1, v, v, v, o1, 0)
        applyPixel(p2, v, v, v, o2, 0)
        expect(Array.from(o1)).toEqual(Array.from(o2))
      }
    }
  })
  it('rebuilt colour above white (a pink clipped window) comes out neutral; colour below white is untouched', () => {
    const o = new Float32Array(3), p = prepare({}, BASE_RAW, 4)
    applyPixel(p, 2.83, 0.74, 1.34, o, 0)
    expect(Math.max(...o) - Math.min(...o)).toBeLessThan(0.03)
    const q = new Float32Array(3)
    applyPixel(p, 0.5, 0.3, 0.1, q, 0)
    expect(q[0] - q[2]).toBeGreaterThan(0.2) // below white: still colourful
  })
  it('headroomOf: RAW gets 4 when stamped or unedited, old edits and JPEGs get 1', () => {
    expect(headroomOf({}, true)).toBe(HEADROOM)
    expect(headroomOf({ pipeline: 2 }, true)).toBe(HEADROOM)
    expect(headroomOf({ pipeline: 2, exposure: 1 }, true)).toBe(HEADROOM)
    expect(headroomOf({ exposure: 1 }, true)).toBe(1)
    expect(headroomOf({}, false)).toBe(1)
    expect(headroomOf({ pipeline: 2, exposure: 1 }, false)).toBe(1)
  })
  it('pipeline survives sanitize but never a look, a preset or withLook onto an unstamped photo', () => {
    expect(sanitize({ pipeline: 2, exposure: 1 }).pipeline).toBe(2)
    expect(sanitize({ pipeline: 1 }).pipeline).toBeUndefined()
    expect(lookOf({ pipeline: 2, contrast: 10 })).toEqual({ contrast: 10 })
    expect(withLook({ exposure: 1 }, { pipeline: 2, contrast: 10 }).pipeline).toBeUndefined()
    expect(withLook({ exposure: 1, pipeline: 2 }, { contrast: 10 }).pipeline).toBe(2)
  })
})
