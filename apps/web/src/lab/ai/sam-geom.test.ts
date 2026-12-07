import { describe, expect, it } from 'vitest'
import { LOGIT_STEP, SAM_LOW, lowToMap, promptOf, samLayout, toModelPoint } from './sam-geom'

describe('Select object coordinates', () => {
  it('lays a photo into the 1024 square from its top-left', () => {
    expect(samLayout(3000, 2000)).toEqual({ iw: 1024, ih: 683 })
    expect(samLayout(2000, 3000)).toEqual({ iw: 683, ih: 1024 })
    expect(samLayout(512, 512)).toEqual({ iw: 1024, ih: 1024 }) // small photos are scaled up
  })

  it('maps normalised points to model pixels (no flip: the grade already works in the oriented photo)', () => {
    const l = samLayout(3000, 2000)
    expect(toModelPoint(0, 0, l)).toEqual([0, 0])
    expect(toModelPoint(1, 1, l)).toEqual([1024, 683])
    expect(toModelPoint(0.5, 0.25, l)).toEqual([512, 683 * 0.25])
  })

  it('turns a box into a centre point unless an inside point is already in it', () => {
    const l = { iw: 1000, ih: 500 }
    expect(promptOf({ m: 'x', pts: [[0.9, 0.9, 1]], box: [0.2, 0.2, 0.4, 0.6] }, l)).toEqual({ xy: [900, 450, 300, 200].map((v) => expect.closeTo(v, 5)), labels: [1, 1] })
    expect(promptOf({ m: 'x', pts: [[0.3, 0.3, 1], [0.9, 0.9, 0]], box: [0.2, 0.2, 0.4, 0.6] }, l)).toEqual({ xy: [300, 150, 900, 450], labels: [1, 0] })
  })

  it('crops the padding off the 256 x 256 logits and keeps pixels in place', () => {
    // a portrait-ish 1024 x 512 photo fills the top half of the square: rows 0..127 of the 256 are the photo
    const l = { iw: 1024, ih: 512 }
    const logits = new Float32Array(SAM_LOW * SAM_LOW).fill(-5)
    for (let y = 0; y < 128; y++) for (let x = 128; x < SAM_LOW; x++) logits[y * SAM_LOW + x] = 5 // photo's right half
    const m = lowToMap(logits, l, undefined, 256)
    expect([m.w, m.h]).toEqual([256, 128])
    expect(m.data[64 * 256 + 200]).toBe(128 + 5 * LOGIT_STEP)
    expect(m.data[64 * 256 + 50]).toBe(128 - 5 * LOGIT_STEP)
    // the padding rows never leak into the bottom edge of the map
    expect(m.data[127 * 256 + 200]).toBe(128 + 5 * LOGIT_STEP)
  })

  it('cuts outside a box', () => {
    const logits = new Float32Array(SAM_LOW * SAM_LOW).fill(5)
    const m = lowToMap(logits, { iw: 1024, ih: 1024 }, [0.5, 0, 1, 1], 64)
    expect(m.data[10 * 64 + 10]).toBe(0)
    expect(m.data[10 * 64 + 50]).toBeGreaterThan(128)
  })
})
