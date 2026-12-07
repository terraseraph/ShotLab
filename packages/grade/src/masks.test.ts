import { describe, expect, it } from 'vitest'
import { addShape, areaMask, gridOf, hasShape, partShape, sanitize } from './grade'
import type { AreaMask } from './grade'

const grid = (f: (x: number, y: number) => [number, number, number], W: number, H: number) =>
  gridOf((x, y, out) => { const c = f(Math.floor(x), Math.floor(y)); out[0] = c[0]; out[1] = c[1]; out[2] = c[2] }, W, H, Math.max(W, H))
const mask = (m: AreaMask, g: ReturnType<typeof grid>) => areaMask({ ...m, feather: 0 }, g)

describe('mask combine modes and ranges', () => {
  // dark | bright | dark bands, 60 x 20
  const g = grid((x) => (x < 20 || x >= 40 ? [0.02, 0.02, 0.02] : [0.6, 0.5, 0.4]), 60, 20)
  const at = (m: Uint8Array, x: number, w = 60): number => m[10 * w + x] / 255
  const mid = { taps: [[0.5, 0.5]] as [number, number][] }
  const left = { rad: { x: 0.1, y: 0.5, r: 0.05, feather: 0 } }

  it('an absent or empty op leaves masks byte-identical', () => {
    const a = mask({ parts: [left, mid], paint: [{ pts: [[0.9, 0.5]], r: 0.05, soft: 0 }] }, g)
    const b = mask({ parts: [{ ...left }, { ...mid }], paint: [{ pts: [[0.9, 0.5]], r: 0.05, soft: 0 }], ops: {} }, g)
    expect(Buffer.from(b).equals(Buffer.from(a))).toBe(true)
    expect(at(a, 6)).toBeGreaterThan(0.95)
  })

  it('sub takes a component out, int keeps only the overlap, the first component always adds', () => {
    const wide = { x: 0.5, y: 0.5, r: 0.12, feather: 0 }
    const sub = mask({ rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 }, taps: mid.taps, ops: { taps: 'sub' } }, g)
    expect(at(sub, 30)).toBeLessThan(0.05)
    expect(at(sub, 5)).toBeGreaterThan(0.95)
    const int = mask({ rad: wide, taps: mid.taps, ops: { taps: 'int' } }, g)
    expect(at(int, 30)).toBeGreaterThan(0.95)
    expect(at(int, 21)).toBeLessThan(0.05)
    // sub as the first (only) component still adds
    expect(at(mask({ rad: wide, ops: { rad: 'sub' } }, g), 30)).toBeGreaterThan(0.95)
    // a part, and sub / int taps flooding on their own
    expect(at(mask({ parts: [left, { ...mid, op: 'sub' }, { rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 } }] }, g), 30)).toBeGreaterThan(0.95)
    const pt = mask({ rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 }, parts: [{ ...mid, op: 'sub' }] }, g)
    expect(at(pt, 30)).toBeGreaterThan(0.95) // the part is first (parts draw before the radial), so it adds
    expect(at(mask({ parts: [{ rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 } }, { ...mid, op: 'sub' }] }, g), 30)).toBeLessThan(0.05)
    expect(at(mask({ rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 }, taps: mid.taps, ops: { taps: 'sub' } }, g), 30)).toBeLessThan(0.05)
    expect(at(mask({ rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 }, taps: mid.taps, ops: { taps: 'sub' } }, g), 5)).toBeGreaterThan(0.95)
    expect(at(mask({ rad: { x: 0.5, y: 0.5, r: 0.6, feather: 0 }, taps: mid.taps, ops: { taps: 'int' } }, g), 5)).toBeLessThan(0.05)
  })

  it('a luminance range picks the band of brightness, softly, and intersects by default', () => {
    const ramp = grid((x) => { const v = (x / 99) ** 2; return [v, v, v] }, 100, 10)
    const m = mask({ lum: { lo: 0.4, hi: 0.6, soft: 0.1 } }, ramp)
    const k = (x: number): number => m[5 * 100 + x] / 255
    expect(k(10)).toBeLessThan(0.05)
    expect(k(50)).toBeGreaterThan(0.95) // sqrt-space brightness 0.5
    expect(k(90)).toBeLessThan(0.05)
    // with another component it keeps only the overlap; 'add' makes it a union
    const rad = { x: 0.1, y: 0.5, r: 0.15, feather: 0 }
    const both = mask({ rad, lum: { lo: 0.4, hi: 0.6, soft: 0.1 } }, ramp)
    expect(both[5 * 100 + 50]).toBeLessThan(10)
    const uni = mask({ rad, lum: { lo: 0.4, hi: 0.6, soft: 0.1 }, ops: { lum: 'add' } }, ramp)
    expect(uni[5 * 100 + 50]).toBeGreaterThan(240)
    expect(uni[5 * 100 + 10]).toBeGreaterThan(240)
  })

  it('a colour range picks red from a red / blue grid and leaves blue and grey', () => {
    const rb = grid((x) => (x < 30 ? [0.5, 0.05, 0.05] : x < 60 ? [0.05, 0.05, 0.5] : [0.2, 0.2, 0.2]), 90, 10)
    const target: [number, number, number] = [Math.sqrt(0.5), Math.sqrt(0.05), Math.sqrt(0.05)]
    const m = mask({ col: { rgb: target, range: 0.2, soft: 0.1 } }, rb)
    const k = (x: number): number => m[5 * 90 + x] / 255
    expect(k(10)).toBeGreaterThan(0.95)
    expect(k(45)).toBeLessThan(0.05)
    expect(k(75)).toBeLessThan(0.05)
    // a wider range reaches further
    const wide = mask({ col: { rgb: target, range: 1, soft: 0.1 } }, rb)
    expect(wide[5 * 90 + 45]).toBeGreaterThan(200)
  })

  it('sanitize keeps ops, ranges and sky, clamps them and drops junk', () => {
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: {
      taps: [[0.5, 0.5]], ops: { taps: 'sub', rad: 'add', lum: 'add', bogus: 'sub', col: 'xor' },
      lum: { lo: 0.9, hi: 0.2, soft: 5 }, col: { rgb: [2, -1, 0.5], range: 9, soft: -1 }, sky: { sens: 400 },
      parts: [{ taps: [[0.1, 0.1]], op: 'int' }, { taps: [[0.2, 0.2]], op: 'add' }]
    } }] }).local!
    expect(l.mask?.ops).toEqual({ taps: 'sub', lum: 'add' })
    expect(l.mask?.lum).toEqual({ lo: 0.2, hi: 0.9, soft: 1 })
    expect(l.mask?.col).toEqual({ rgb: [1, 0, 0.5], range: 1, soft: 0 })
    expect(l.mask?.sky).toEqual({ sens: 100 })
    expect(l.mask?.parts?.map((p) => p.op)).toEqual(['int', undefined])
    const again = sanitize({ local: [l] }).local![0]
    expect(again.mask).toEqual(l.mask)
  })

  it('sky: finds a clean blue top, not the textured bottom', () => {
    const W = 64, H = 64
    const img = grid((x, y) => {
      if (y < 36) return [0.1 + y * 0.002, 0.25 + y * 0.003, 0.7] // blue, a little lighter toward the horizon
      const t = ((x * 7 + y * 13) % 5) / 5 // busy ground
      return [0.05 + t * 0.3, 0.1 + t * 0.2, 0.03 + t * 0.1]
    }, W, H)
    const m = mask({ sky: { sens: 50 } }, img)
    const k = (x: number, y: number): number => m[y * W + x] / 255
    expect(k(32, 6)).toBeGreaterThan(0.9)
    expect(k(10, 20)).toBeGreaterThan(0.7)
    expect(k(32, 56)).toBeLessThan(0.05)
    // it combines like any component: take the sky out of a whole-photo radial
    const rest = mask({ rad: { x: 0.5, y: 0.5, r: 1, feather: 0 }, sky: { sens: 50 }, ops: { sky: 'sub' } }, img)
    expect(rest[6 * W + 32] / 255).toBeLessThan(0.1)
    expect(rest[56 * W + 32] / 255).toBeGreaterThan(0.9)
  })
})

describe('areaMask field cache', () => {
  // the cached fields (and strokes) must give the very bytes a fresh grid does, also as a radial moves between calls
  const g = grid((x, y) => (x < 30 ? [0.1, 0.2, 0.6] : [0.7, 0.5, 0.2 + y / 100]), 60, 40)
  const base: AreaMask = {
    grad: [0, 0, 1, 0.5],
    paint: [{ pts: [[0.7, 0.3], [0.8, 0.5]], r: 0.1, soft: 40, smart: true, edges: true }, { pts: [[0.2, 0.6], [0.4, 0.6]], r: 0.08, erase: true }],
    lum: { lo: 0.2, hi: 0.8, soft: 0.3 },
    ops: { lum: 'int', grad: 'add' }
  }
  it('equals a fresh areaMask after each radial move', () => {
    for (const x of [0.3, 0.32, 0.5, 0.31]) {
      const m = { ...base, rad: { x, y: 0.5, r: 0.2, feather: 50 }, feather: 30 }
      const cached = areaMask(m, g), fresh = areaMask(m, { ...g })
      expect(Buffer.from(cached).equals(Buffer.from(fresh))).toBe(true)
    }
  })
})

describe('several radials and gradients in one area', () => {
  const g = grid(() => [0.3, 0.3, 0.3], 60, 20)
  const at = (m: Uint8Array, x: number): number => m[10 * 60 + x] / 255
  const A = { x: 0.1, y: 0.5, r: 0.05, feather: 0 }, B = { x: 0.9, y: 0.5, r: 0.05, feather: 0 }, C = { x: 0.5, y: 0.5, r: 0.5, feather: 0 }

  it('the first radial / gradient stays the legacy field, so old recipes are unchanged', () => {
    const m = addShape({ sens: 50 }, 'rad', A)
    expect(m).toEqual({ sens: 50, rad: A })
    expect(addShape({ sens: 50 }, 'grad', [0, 0, 1, 0])).toEqual({ sens: 50, grad: [0, 0, 1, 0] })
    expect(hasShape(m, 'rad')).toBe(true)
    expect(hasShape(m, 'grad')).toBe(false)
  })

  it('a second radial is a part; both union, and the first keeps its op and place', () => {
    const m = addShape({ sens: 50, rad: A }, 'rad', B)
    expect(m.rad).toBeUndefined()
    expect(m.parts).toEqual([{ rad: A }, { rad: B }])
    expect(partShape(m.parts![1])).toBe('rad')
    const u = mask(m, g)
    expect(at(u, 6)).toBeGreaterThan(0.95)
    expect(at(u, 54)).toBeGreaterThan(0.95)
    expect(at(u, 30)).toBeLessThan(0.05)
    // the same circles as one legacy radial each render alike
    expect(at(mask({ rad: A }, g), 6)).toBeGreaterThan(0.95)
  })

  it('op per radial: a later one can take away; the first one always adds', () => {
    let m = addShape({ sens: 50, rad: C }, 'rad', A)
    m = { ...m, parts: m.parts!.map((p, i) => (i === 1 ? { ...p, op: 'sub' as const } : p)) }
    const r = mask(m, g)
    expect(at(r, 30)).toBeGreaterThan(0.95)
    expect(at(r, 6)).toBeLessThan(0.05)
    const m2 = addShape({ sens: 50, rad: A, ops: { rad: 'int' }, hide: ['rad'] }, 'rad', B)
    expect(m2.parts![0]).toEqual({ rad: A, op: 'int', off: true })
    expect(m2.ops).toBeUndefined()
    expect(m2.hide).toBeUndefined()
  })

  it('hide per radial', () => {
    const m = addShape({ sens: 50, rad: A }, 'rad', B)
    const hid = { ...m, parts: [m.parts![0], { ...m.parts![1], off: true as const }] }
    const r = mask(hid, g)
    expect(at(r, 6)).toBeGreaterThan(0.95)
    expect(at(r, 54)).toBeLessThan(0.05)
  })

  it('gradients: a second one is a part, and a legacy radial moves in after the parts it drew after', () => {
    const m = addShape({ sens: 50, grad: [0, 0, 0.5, 0], rad: A }, 'grad', [1, 0, 0.5, 0])
    expect(m.grad).toEqual([0, 0, 0.5, 0])
    expect(m.rad).toBeUndefined()
    expect(m.parts).toEqual([{ rad: A }, { grad: [1, 0, 0.5, 0] }])
    expect(at(mask(m, g), 58)).toBeGreaterThan(0.9)
  })

  it('sanitize round-trips old and new recipes', () => {
    const old = { local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { sens: 50, rad: A, grad: [0, 0, 1, 0] } }] }
    const o = sanitize(old as never).local![0].mask!
    expect(o.rad).toEqual({ x: 0.1, y: 0.5, r: 0.05, feather: 0 })
    expect(o.grad).toEqual([0, 0, 1, 0])
    expect(o.parts).toBeUndefined()
    const next = { local: [{ x: 0.5, y: 0.5, r: 0.2, mask: addShape(addShape({ sens: 50, rad: A }, 'rad', B), 'grad', [0, 0, 1, 0]) }] }
    const n = sanitize(JSON.parse(JSON.stringify(next))).local![0].mask!
    expect(n.parts?.map(partShape)).toEqual(['rad', 'rad'])
    expect(n.grad).toEqual([0, 0, 1, 0])
    expect(sanitize(JSON.parse(JSON.stringify({ local: [{ ...next.local[0], mask: n }] }))).local![0].mask).toEqual(n)
  })
})
