import { describe, expect, it } from 'vitest'
import { OBJ, areaMask, clearObjMaps, gridOf, objKey, sanitize, setObjMap, setSeg, type AreaObj, type Sampler } from './grade'

const flat: Sampler = (_x, _y, out) => out.set([0.3, 0.3, 0.3])
const obj: AreaObj = { m: 'slimsam-77', pts: [[0.75, 0.5, 1]] }
/** A 4 x 2 map: the right half is inside (logit +2), the left outside (-2). */
const half = (): { w: number; h: number; data: Uint8Array } => ({ w: 4, h: 2, data: new Uint8Array([128 - 24, 128 - 24, 128 + 24, 128 + 24, 128 - 24, 128 - 24, 128 + 24, 128 + 24]) })

describe('object (tap-an-object) areas', () => {
  it('survive sanitize: 3 decimals, clamped, no masks stored', () => {
    const [l] = sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { obj: { m: 'slimsam-77', pts: [[0.123456, 1.4, 1], [0.2, 0.3, 0]], box: [0.9, 0.8, 0.1, 0.2], data: 'x' } } }] }).local!
    expect(l.mask?.obj).toEqual({ m: 'slimsam-77', pts: [[0.123, 1, 1], [0.2, 0.3, 0]], box: [0.1, 0.2, 0.9, 0.8] })
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { obj: { m: 'bad id!', pts: [[0.5, 0.5, 1]] } } }] }).local![0]!.mask?.obj).toBeUndefined()
    expect(sanitize({ local: [{ x: 0.5, y: 0.5, r: 0.2, mask: { obj: { m: 'a', pts: [] } } }] }).local![0]!.mask?.obj).toBeUndefined()
  })

  it('are skipped until the map arrives, then threshold the map (any grid size) and join by ops', () => {
    clearObjMaps()
    const g = gridOf(flat, 60, 20, 60)
    expect(areaMask({ obj, feather: 0 }, g)[10 * 60 + 50]).toBe(0)
    setObjMap(objKey(obj), half())
    const m = areaMask({ obj, feather: 0 }, g)
    expect(m[10 * 60 + 50]).toBeGreaterThan(240)
    expect(m[10 * 60 + 10]).toBeLessThan(15)
    // a different grid size reads the same map
    const g2 = gridOf(flat, 30, 10, 30), m2 = areaMask({ obj, feather: 0 }, g2)
    expect(m2[5 * 30 + 25]).toBeGreaterThan(240)
    expect(m2[5 * 30 + 5]).toBeLessThan(15)
    // take it out of a whole-photo subject map (the first component adds; the object, joining later, subtracts)
    setSeg({ w: 1, h: 1, data: new Uint8Array([2]) })
    const sub = areaMask({ seg: [2], obj, ops: { obj: 'sub' }, feather: 0 }, g)
    setSeg(null)
    expect(sub[10 * 60 + 50]).toBeLessThan(15)
    expect(sub[10 * 60 + 5]).toBeGreaterThan(240)
    // the area's feather softens the edge
    const soft = areaMask({ obj, feather: 100 }, g)
    expect(soft[10 * 60 + 30]).toBeGreaterThan(20)
    expect(soft[10 * 60 + 30]).toBeLessThan(235)
    OBJ.maps.clear()
  })

  it("keys differ when the prompts, box or model differ", () => {
    expect(objKey(obj)).not.toBe(objKey({ ...obj, box: [0, 0, 1, 1] }))
    expect(objKey(obj)).not.toBe(objKey({ ...obj, m: 'other' }))
    expect(objKey(obj)).not.toBe(objKey({ ...obj, pts: [[0.75, 0.5, 0]] }))
  })
})
