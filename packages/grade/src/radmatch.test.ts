import { describe, expect, it } from 'vitest'
import { addShape, areaMask, gridOf, sanitize } from './grade'
import type { AreaMask, AreaRad } from './grade'

// red | blue halves, 80 x 40
const RED: [number, number, number] = [0.6, 0.05, 0.05]
const g = gridOf((x, _y, o) => { const c = x < 40 ? RED : [0.05, 0.05, 0.6]; o[0] = c[0]; o[1] = c[1]; o[2] = c[2] }, 80, 40, 80)
const mask = (m: AreaMask) => areaMask({ ...m, feather: 0 }, g)
const at = (m: Uint8Array, x: number): number => m[20 * 80 + x] / 255
const wide: AreaRad = { x: 0.25, y: 0.5, r: 0.9, feather: 0 }

describe('radial in a mask: own match colour and stop at edges', () => {
  it('match on keeps only colours like mc, off keeps everything', () => {
    const off = mask({ rad: wide }), on = mask({ rad: { ...wide, match: 30, mc: RED } })
    expect(at(off, 70)).toBeGreaterThan(0.95)
    expect(at(on, 10)).toBeGreaterThan(0.9)
    expect(at(on, 70)).toBeLessThan(0.05)
  })
  it('edges stop at the synthetic edge', () => {
    expect(at(mask({ rad: { ...wide, edges: true } }), 10)).toBeGreaterThan(0.9)
    expect(at(mask({ rad: { ...wide, edges: true } }), 70)).toBeLessThan(0.05)
  })
  it('moving the radial moves the effect (also as a part)', () => {
    const mk = (x: number): AreaMask => addShape({ sens: 50, rad: { x: 0.5, y: 0.1, r: 0.01, feather: 0 } }, 'rad', { x, y: 0.5, r: 0.2, feather: 0, match: 30, mc: RED })
    const a = mask(mk(0.25)), b = mask(mk(0.75))
    expect(at(a, 10)).toBeGreaterThan(0.9) // red under the radial
    expect(at(b, 70)).toBeLessThan(0.05) // blue under the radial: not matched
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false)
    const e = (x: number) => mask({ rad: { x, y: 0.5, r: 0.2, feather: 0, edges: true } })
    expect(at(e(0.25), 10)).toBeGreaterThan(0.9)
    expect(at(e(0.25), 50)).toBeLessThan(0.05)
    expect(at(e(0.75), 70)).toBeGreaterThan(0.9)
    expect(at(e(0.75), 10)).toBeLessThan(0.05)
  })
  it('a recipe without them is byte-identical to before', () => {
    const a = mask({ rad: wide }), b = mask({ rad: { ...wide, match: undefined, mc: undefined, edges: false } })
    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true)
  })
  it('sanitize round-trips and clamps', () => {
    const rad = { ...wide, match: 40, mc: RED, edges: true }
    const o = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { sens: 50, rad, parts: [{ rad }] } }] }).local![0].mask!
    expect(o.rad).toEqual(rad)
    expect(o.parts![0].rad).toEqual(rad)
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { rad: { ...wide, match: 500, mc: [9, -1, 99] } } }] }).local![0].mask!.rad).toMatchObject({ match: 100, mc: [9, 0, 64] })
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { rad: { ...wide, match: 50 } } }] }).local![0].mask!.rad).toEqual(wide)
  })
})
