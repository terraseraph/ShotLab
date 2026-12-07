import { describe, expect, it } from 'vitest'
import { cleanPick, notFound, pickMask, wantsObject } from './object'

const ok = { label: 'the red chair', box: [0.1, 0.4, 0.35, 0.9], pos: [[0.22, 0.65]], neg: [[0.5, 0.6]] }

describe('cleanPick', () => {
  it('accepts a good pick and keeps it in 0..1 order', () => {
    expect(cleanPick({ ...ok, box: [0.35, 0.9, 0.1, 0.4] })).toEqual({ label: 'the red chair', box: [0.1, 0.4, 0.35, 0.9], pos: [[0.22, 0.65]], neg: [[0.5, 0.6]] })
  })
  it('clamps points and box, drops junk, caps counts', () => {
    const p = cleanPick({ box: [-1, 0.2, 0.6, 2], pos: [[2, -1], ['x', 1], [0.5], [0.1, 0.1], [0.2, 0.2], [0.3, 0.3]], neg: [[0.9, 0.9], [0.8, 0.8], [0.7, 0.7], [0.6, 0.6]] })!
    expect(p.box).toEqual([0, 0.2, 0.6, 1])
    expect(p.pos).toEqual([[1, 0], [0.1, 0.1], [0.2, 0.2]])
    expect(p.neg).toHaveLength(3)
  })
  it('rejects tiny and whole-photo boxes, bad shapes and no positive point', () => {
    expect(cleanPick({ ...ok, box: [0.5, 0.5, 0.6, 0.6] })).toBeNull() // 1% of the photo
    expect(cleanPick({ ...ok, box: [0, 0, 1, 1] })).toBeNull()
    expect(cleanPick({ ...ok, box: [0.1, 0.1, 0.5] })).toBeNull()
    expect(cleanPick({ ...ok, box: [0.1, 'a', 0.5, 0.5] })).toBeNull()
    expect(cleanPick({ ...ok, pos: [] })).toBeNull()
    expect(cleanPick(null)).toBeNull()
  })
})

describe('pickMask', () => {
  const p = cleanPick(ok)!
  it('uses the preview coordinates as source coordinates (the preview is the whole uncropped photo)', () => {
    expect(pickMask(p, 'slimsam-77')).toEqual({ obj: { m: 'slimsam-77', pts: [[0.22, 0.65, 1], [0.5, 0.6, 0]], box: [0.1, 0.4, 0.35, 0.9] } })
  })
  it('falls back to taps on the positive points when the model is not downloaded', () => {
    const m = pickMask(p, null)
    expect(m.obj).toBeUndefined()
    expect(m.taps).toEqual([[0.22, 0.65]])
  })
})

describe('request text', () => {
  it('spots pick-only requests', () => {
    expect(wantsObject('select the red chair')).toBe(true)
    expect(wantsObject('Please mask the sky')).toBe(true)
    expect(wantsObject('brighten the man')).toBe(false)
  })
  it('says what could not be found', () => {
    expect(notFound('the thing on the left')).toBe("Couldn't find 'the thing on the left': tap it instead.")
  })
})
