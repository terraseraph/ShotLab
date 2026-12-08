import { describe, expect, it } from 'vitest'
import { fringeOffsets, gridLines, lensGridMap, perspMap, radialCurve, vignetteCurve, vignetteEdges } from './optics-math'

describe('optics-math', () => {
  it('vignette: flat at 0, dark corners when negative, lifted when positive, ramp starts at the midpoint', () => {
    expect(vignetteCurve(0).every(([, y]) => y === 0.5)).toBe(true)
    const neg = vignetteCurve(-100, 50, 50), pos = vignetteCurve(100, 50, 50)
    expect(neg[0]![1]).toBe(0.5)
    expect(neg.find(([x]) => x >= 1)![1]).toBeCloseTo(0, 1)
    expect(pos[pos.length - 1]![1]).toBeGreaterThan(0.9)
    expect(vignetteCurve(-100, 80, 20).find(([x]) => x > 0.79)![1]).toBeCloseTo(0.5, 1)
    expect(vignetteEdges(50, 50)).toEqual([0.5, 1])
  })
  it('radial: full inside the feather, falls to 0 at the edge, hard when feather is 0', () => {
    const c = radialCurve(50)
    expect(c[0]![1]).toBe(1)
    expect(c.find(([x]) => x >= 1)![1]).toBeCloseTo(0, 1)
    expect(radialCurve(0).filter(([x]) => x < 0.99).every(([, y]) => y === 1)).toBe(true)
  })
  it('lens grid: zero is straight, corners move out for + and in for -', () => {
    expect(lensGridMap(0, 3, 2)(0.2, 0.9)).toEqual([0.2, 0.9])
    expect(lensGridMap(40, 3, 2)(0.9, 0.9)[0]).toBeGreaterThan(0.9)
    expect(lensGridMap(-80, 3, 2)(1, 1)[0]).toBeLessThan(1)
    expect(lensGridMap(100, 3, 2)(1, 1)[0]).toBeNaN() // no inverse past the frame
    expect(gridLines((x, y) => [x, y], 6, 4)).toHaveLength(7 + 5)
  })
  it('keystone grid: identity at 0, a vertical keystone changes the widths of top and bottom differently', () => {
    expect(perspMap({}, 3, 2)(0.3, 0.7)).toEqual([0.3, 0.7])
    const m = perspMap({ v: 60 }, 3, 2)
    const top = m(1, 0)[0] - m(0, 0)[0], bot = m(1, 1)[0] - m(0, 1)[0]
    expect(Math.abs(top - bot)).toBeGreaterThan(0.02)
  })
  it('fringe: + red moves toward the centre, + blue away', () => {
    expect(fringeOffsets(100, 0).r).toBeLessThan(0)
    expect(fringeOffsets(0, 100).b).toBeGreaterThan(0)
  })
})
