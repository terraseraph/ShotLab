import { describe, expect, it } from 'vitest'
import { needsTiles } from './tiles'

const lim = { maxSize: 8192, budget: 5e8 }

describe('needsTiles', () => {
  it('is false for a small photo', () => expect(needsTiles(2048, 1536, 2048, 1536, lim)).toBe(false))

  it('is true when any side exceeds the GPU texture limit', () => {
    expect(needsTiles(9000, 100, 100, 100, lim)).toBe(true)
    expect(needsTiles(100, 9000, 100, 100, lim)).toBe(true)
    expect(needsTiles(100, 100, 9000, 100, lim)).toBe(true) // output, e.g. an upscaled crop
    expect(needsTiles(100, 100, 100, 9000, lim)).toBe(true)
  })

  it('treats exactly maxSize as fitting', () => expect(needsTiles(8192, 100, 100, 100, lim)).toBe(false))

  it('is true when the memory budget is exceeded even if every side fits', () => {
    // 6000x4000 = 24 MP * 36 B = 864 MB
    expect(needsTiles(6000, 4000, 6000, 4000, lim)).toBe(true)
    expect(needsTiles(6000, 4000, 6000, 4000, { maxSize: 8192, budget: 2e9 })).toBe(false)
  })

  it('counts the output canvas in the budget', () => {
    const sw = 100, sh = 100
    const src = sw * sh * 36
    expect(needsTiles(sw, sh, 10, 10, { maxSize: 99999, budget: src + 400 })).toBe(false)
    expect(needsTiles(sw, sh, 10, 10, { maxSize: 99999, budget: src + 399 })).toBe(true)
  })
})
