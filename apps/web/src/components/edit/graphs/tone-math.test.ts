import { describe, expect, it } from 'vitest'
import { focusWeight, hueOf, hueReach, lumWeight, toneResponse } from './tone-math'

describe('toneResponse', () => {
  it('identity recipe is the diagonal', () => {
    const r = toneResponse({}, 16)
    r.forEach((v, i) => expect(v).toBeCloseTo(i / 16, 1)) // the renderer's own highlight shoulder takes ~3% off white
  })
  it('+exposure lifts the mids above the diagonal, -exposure drops below', () => {
    expect(toneResponse({ exposure: 1 }, 16)[8]!).toBeGreaterThan(0.5 + 0.05)
    expect(toneResponse({ exposure: -1 }, 16)[8]!).toBeLessThan(0.5 - 0.05)
  })
})

describe('range maths', () => {
  it('lum weight: 1 inside, 0 far outside, ramp on the edge', () => {
    const m = { lo: 0.3, hi: 0.7, soft: 0.2 }
    expect(lumWeight(m, 0.5)).toBe(1)
    expect(lumWeight(m, 0.1)).toBe(0)
    expect(lumWeight(m, 0.25)).toBeGreaterThan(0)
    expect(lumWeight(m, 0.25)).toBeLessThan(1)
  })
  it('focus weights sum to 1 and pick the range', () => {
    expect(focusWeight('shadows', 0)).toBe(1)
    expect(focusWeight('highlights', 1)).toBe(1)
    expect(focusWeight('midtones', 0.5)).toBe(1)
    expect(focusWeight('midtones', 0)).toBe(0)
  })
  it('hue and reach', () => {
    expect(hueOf([1, 0, 0])).toBe(0)
    expect(hueOf([0, 1, 0])).toBe(120)
    const a = hueReach({ rgb: [0.8, 0.3, 0.2], range: 0.2, soft: 0.2 }), b = hueReach({ rgb: [0.8, 0.3, 0.2], range: 0.4, soft: 0.2 })
    expect(b.core).toBeGreaterThan(a.core)
    expect(a.edge).toBeGreaterThan(a.core)
  })
})
