import { describe, expect, it } from 'vitest'
import { workEdgeFor } from './device'

describe('workEdgeFor', () => {
  it('desktop with enough memory (or no figure) gets 3072', () => {
    expect(workEdgeFor(false, false, 8, false)).toBe(3072)
    expect(workEdgeFor(false, false, undefined, false)).toBe(3072)
  })
  it('phones, iOS, under 8 GB and slow full develops keep 2048', () => {
    expect(workEdgeFor(true, false, 8, false)).toBe(2048)
    expect(workEdgeFor(false, true, undefined, false)).toBe(2048)
    expect(workEdgeFor(false, false, 4, false)).toBe(2048)
    expect(workEdgeFor(false, false, 8, true)).toBe(2048)
  })
})
