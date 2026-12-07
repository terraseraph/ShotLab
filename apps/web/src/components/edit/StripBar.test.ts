import { describe, expect, it } from 'vitest'
import type { Shot } from '@shared/types'
import { matchesFilter } from './StripBar'

const shot = (rating: number, flag: -1 | 0 | 1 = 0) => ({ id: 1, rating, flag }) as Shot

describe('strip rating filters', () => {
  it('★1+, ★3+ and ★5 keep photos at or above the stars', () => {
    const none = new Set<number>()
    expect([0, 1, 3, 5].map((r) => matchesFilter('r1', shot(r), none))).toEqual([false, true, true, true])
    expect([0, 1, 3, 5].map((r) => matchesFilter('r3', shot(r), none))).toEqual([false, false, true, true])
    expect([0, 1, 3, 5].map((r) => matchesFilter('r5', shot(r), none))).toEqual([false, false, false, true])
    expect(matchesFilter('picks', shot(0, 1), none)).toBe(true)
  })
})
