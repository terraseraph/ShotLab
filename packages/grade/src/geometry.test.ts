import { describe, expect, it } from 'vitest'
import { cropForAspect, fitCrop, geoView, isIdentity, mirror, orientedSize, straighten, turn, vignetteMap } from './geometry'
import type { Geometry } from './grade'

/** Source position of an output point (u, v), via the GPU matrix. */
const src = (m: Float32Array, u: number, v: number): [number, number] => [m[0]! * u + m[3]! * v + m[6]!, m[1]! * u + m[4]! * v + m[7]!]
const close = (a: [number, number], b: [number, number]) => {
  expect(a[0]).toBeCloseTo(b[0], 5)
  expect(a[1]).toBeCloseTo(b[1], 5)
}

describe('orientedSize / isIdentity', () => {
  it('swaps on odd quarter turns only', () => {
    expect(orientedSize(undefined, 300, 200)).toEqual([300, 200])
    expect(orientedSize({ rot: 1 }, 300, 200)).toEqual([200, 300])
    expect(orientedSize({ rot: 2 }, 300, 200)).toEqual([300, 200])
    expect(orientedSize({ rot: 3 }, 300, 200)).toEqual([200, 300])
  })
  it('knows an empty geometry changes nothing', () => {
    expect(isIdentity(undefined)).toBe(true)
    expect(isIdentity({})).toBe(true)
    expect(isIdentity({ aspect: 1.5 })).toBe(true) // aspect alone is a UI hint
    expect(isIdentity({ angle: 0.1 })).toBe(false)
    expect(isIdentity({ flipV: true })).toBe(false)
  })
})

describe('geoView', () => {
  it('is null for no geometry, and for the frame view of a crop-only edit', () => {
    expect(geoView(undefined, 100, 50)).toBeNull()
    expect(geoView({ crop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }, 100, 50, 'frame')).toBeNull()
  })

  it('sizes the output from the crop and the oriented size', () => {
    expect(geoView({ crop: { x: 0, y: 0, w: 0.5, h: 0.25 } }, 400, 200)).toMatchObject({ w: 200, h: 50 })
    expect(geoView({ rot: 1 }, 400, 200)).toMatchObject({ w: 200, h: 400 })
    expect(geoView({ crop: { x: 0, y: 0, w: 0.0001, h: 0.0001 } }, 100, 100)).toMatchObject({ w: 1, h: 1 }) // never 0
  })

  it('maps a crop corner to the right source position', () => {
    const v = geoView({ crop: { x: 0.25, y: 0.5, w: 0.5, h: 0.5 } }, 100, 100)!
    close(src(v.m, 0, 0), [0.25, 0.5])
    close(src(v.m, 1, 1), [0.75, 1])
  })

  it('one clockwise turn: output top-left is the source bottom-left', () => {
    const v = geoView({ rot: 1 }, 100, 100)!
    close(src(v.m, 0, 0), [0, 1])
    close(src(v.m, 1, 0), [0, 0])
    close(src(v.m, 0, 1), [1, 1])
  })

  it('mirrors', () => {
    close(src(geoView({ flipH: true }, 10, 10)!.m, 0, 0), [1, 0])
    close(src(geoView({ flipV: true }, 10, 10)!.m, 0, 0), [0, 1])
  })

  it('a 90 degree-equivalent straighten keeps the centre fixed', () => {
    const v = geoView({ angle: 20 }, 300, 200)!
    close(src(v.m, 0.5, 0.5), [0.5, 0.5])
  })
})

describe('vignetteMap', () => {
  it('is null when the canvas is the final output or nothing is applied', () => {
    expect(vignetteMap({ rot: 1 }, 10, 10, 'final')).toBeNull()
    expect(vignetteMap(undefined, 10, 10, 'source')).toBeNull()
    expect(vignetteMap({ angle: 5 }, 10, 10, 'frame')).toBeNull() // full crop
  })
  it('frame view undoes the crop', () => {
    const m = vignetteMap({ crop: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, angle: 3 }, 10, 10, 'frame')!
    close(src(m, 0.2, 0.2), [0, 0])
    close(src(m, 0.7, 0.7), [1, 1])
  })
  it('source view inverts the geometry (round trip through geoView)', () => {
    const g: Geometry = { rot: 1, flipH: true, angle: 10, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 } }
    const fwd = geoView(g, 300, 200)!
    const inv = vignetteMap(g, 300, 200, 'source')!
    const s = src(fwd.m, 0.3, 0.7) // output -> source
    close(src(inv, s[0], s[1]), [0.3, 0.7]) // source -> output
  })
})

describe('turn / mirror', () => {
  const g: Geometry = { rot: 1, flipH: true, angle: 7, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, aspect: 1.25 }

  it('four turns in one direction return to the start', () => {
    let x: Geometry | undefined = g
    for (let i = 0; i < 4; i++) x = turn(x, 1)
    expect(x).toMatchObject({ flipH: true, angle: 7, aspect: 1.25 })
    expect(x!.rot).toBe(1) // 1 + 4 turns
    expect(x!.crop!.x).toBeCloseTo(0.1, 9)
    expect(x!.crop!.y).toBeCloseTo(0.2, 9)
    expect(x!.crop!.w).toBeCloseTo(0.5, 9)
    expect(x!.crop!.h).toBeCloseTo(0.4, 9)
  })

  it('a turn then the opposite turn is a no-op', () => {
    const back = turn(turn(g, 1), -1)!
    expect(back.rot).toBe(1)
    expect(back.flipH).toBe(true)
    expect(back.crop!.x).toBeCloseTo(0.1, 9)
    expect(back.crop!.h).toBeCloseTo(0.4, 9)
  })

  it('turning with nothing set gives a plain rotation; four turns clear to undefined', () => {
    expect(turn(undefined, 1)).toEqual({ rot: 1 })
    expect(turn(undefined, -1)).toEqual({ rot: 3 })
    expect(turn(turn(turn(turn(undefined, 1), 1), 1), 1)).toBeUndefined()
  })

  it('a turn swaps the mirror axis and inverts the aspect', () => {
    expect(turn({ flipH: true, aspect: 2 }, 1)).toEqual({ rot: 1, flipV: true, aspect: 0.5 })
  })

  it('mirror twice is a no-op; it flips the straighten direction and the crop', () => {
    const m = mirror(g, 'h')!
    expect(m.flipH).toBeUndefined()
    expect(m.angle).toBe(-7)
    expect(m.crop!.x).toBeCloseTo(1 - 0.1 - 0.5, 9)
    expect(mirror(mirror(g, 'v'), 'v')).toMatchObject({ rot: 1, flipH: true, angle: 7 })
    expect(mirror(undefined, 'v')).toEqual({ flipV: true })
  })

  it('drops a crop that covers the whole frame', () => {
    expect(turn({ crop: { x: 0, y: 0, w: 1, h: 1 } }, 1)).toEqual({ rot: 1 })
  })
})

describe('fitCrop / cropForAspect / straighten', () => {
  it('leaves a crop alone when no angle is set, but clamps it into the frame', () => {
    expect(fitCrop(undefined, 100, 100, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 })).toEqual({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 })
    expect(fitCrop(undefined, 100, 100, { x: 0.8, y: -1, w: 0.5, h: 2 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 })
  })

  it('shrinks a full-frame crop about its centre when the photo is straightened', () => {
    const r = fitCrop({ angle: 10 }, 300, 200, { x: 0, y: 0, w: 1, h: 1 })
    expect(r.w).toBeLessThan(1)
    expect(r.h).toBeLessThan(1)
    expect(r.x + r.w / 2).toBeCloseTo(0.5, 6)
    expect(r.y + r.h / 2).toBeCloseTo(0.5, 6)
    // and the result has no empty corners: every corner lands inside the source
    const v = geoView({ angle: 10, crop: r }, 300, 200)!
    for (const [u, w] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
      const [sx, sy] = src(v.m, u, w)
      expect(sx).toBeGreaterThanOrEqual(-1e-4)
      expect(sx).toBeLessThanOrEqual(1 + 1e-4)
      expect(sy).toBeGreaterThanOrEqual(-1e-4)
      expect(sy).toBeLessThanOrEqual(1 + 1e-4)
    }
  })

  it('cropForAspect gives the largest crop of that pixel aspect', () => {
    const r = cropForAspect(undefined, 300, 200, 1) // square from 3:2
    expect(r.h).toBeCloseTo(1, 9)
    expect((r.w * 300) / (r.h * 200)).toBeCloseTo(1, 9)
    const wide = cropForAspect(undefined, 300, 200, 3) // 3:1
    expect(wide.w).toBeCloseTo(1, 9)
    expect((wide.w * 300) / (wide.h * 200)).toBeCloseTo(3, 9)
  })

  it('cropForAspect follows the oriented size after a turn', () => {
    const r = cropForAspect({ rot: 1 }, 300, 200, 1) // oriented 200x300
    expect(r.w).toBeCloseTo(1, 9)
    expect((r.w * 200) / (r.h * 300)).toBeCloseTo(1, 9)
  })

  it('straighten clamps to +-45 and returns undefined for a neutral result', () => {
    expect(straighten(undefined, 100, 100, 90)!.angle).toBe(45)
    expect(straighten(undefined, 100, 100, -90)!.angle).toBe(-45)
    expect(straighten(undefined, 100, 100, 0)).toBeUndefined()
  })

  // POSSIBLE BUG (geometry.ts straighten, ~line 175): the comment says dragging the angle back restores the crop, but
  // straighten() grows any crop to the largest one of its aspect that fits (cropForAspect) as soon as an angle is set,
  // so a 0.5 x 0.5 crop becomes ~0.74 wide and stays that size at angle 0. Not fixed here; see the report.
  it.fails('dragging the angle away and back restores the original crop', () => {
    const base: Geometry = { crop: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } }
    const tilted = straighten(base, 300, 200, 15)!
    expect(tilted.angle).toBe(15)
    const back = straighten(tilted, 300, 200, 0)
    expect(back?.angle).toBeUndefined()
    expect(back!.crop!.w).toBeCloseTo(0.5, 2)
  })
})
