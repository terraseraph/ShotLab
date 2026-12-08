import { describe, expect, it } from 'vitest'
import { estimateBytes, hueAngle, rgbAngle, scopePoints, SKIN_DEG } from './scope-math'

describe('scopePoints', () => {
  it('puts grey at the centre', () => {
    const p = scopePoints(new Uint8Array([128, 128, 128, 255]), 1, 1)
    expect(Math.hypot(p[0]!, p[1]!)).toBeLessThan(1e-3)
  })
  it("puts saturated red at red's angle, near the rim", () => {
    const p = scopePoints(new Uint8Array([255, 0, 0, 255]), 1, 1)
    expect(Math.hypot(p[0]!, p[1]!)).toBeCloseTo(1, 2)
    expect(((Math.atan2(p[1]!, p[0]!) * 180) / Math.PI + 360) % 360).toBeCloseTo(103.4, 0)
  })
  it('steps over pixels', () => {
    expect(scopePoints(new Uint8Array(4 * 16), 4, 4, 2).length).toBe(8)
  })
})
describe('angles', () => {
  it('hue 0 is red; the skin line sits between red and yellow', () => {
    expect(hueAngle(0)).toBeCloseTo(rgbAngle(1, 0, 0), 3)
    expect(SKIN_DEG).toBeGreaterThan(hueAngle(0))
    expect(SKIN_DEG).toBeLessThan(hueAngle(60))
  })
})
describe('estimateBytes', () => {
  const s = [{ q: 50, bytes: 1000 }, { q: 100, bytes: 4000 }]
  it('scales by pixel count and interpolates', () => {
    expect(estimateBytes(s, 50, 100, 1000)).toBeCloseTo(10000)
    expect(estimateBytes(s, 100, 100, 100)).toBeCloseTo(4000)
    expect(estimateBytes(s, 75, 100, 100)).toBeCloseTo(2000)
  })
})
