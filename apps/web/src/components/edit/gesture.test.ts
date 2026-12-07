import { describe, expect, it } from 'vitest'
import { ARB0, arbitrate } from './gesture'

const seq = (evs: ('d' | 'D' | 'u')[]) => {
  let s = ARB0
  return evs.map((e) => { const o = arbitrate(s, e === 'u' ? 'up' : 'down', e === 'D'); s = o.s; return o })
}

describe('arbitrate', () => {
  it('one finger is a plain single-finger action', () => {
    const [d, u] = seq(['D', 'u'])
    expect(d).toMatchObject({ pair: false, ignore: false })
    expect(u).toMatchObject({ ignore: false, s: ARB0 })
  })
  it('the second finger pairs, and the first lift after it is part of the multi-touch', () => {
    const [, d2, u1, u2] = seq(['D', 'd', 'u', 'u'])
    expect(d2).toMatchObject({ pair: true, ignore: true })
    expect(u1).toMatchObject({ pairEnd: true, ignore: true, s: { n: 1, multi: true } })
    expect(u2).toMatchObject({ ignore: true, s: ARB0 }) // the remaining finger's lift: no tap
  })
  it('a finger put down while one is left over stays ignored until all lift, then a fresh touch works', () => {
    const o = seq(['D', 'd', 'u', 'd', 'u', 'u', 'D'])
    expect(o[3]).toMatchObject({ pair: true, ignore: true })
    expect(o[6]).toMatchObject({ ignore: false, pair: false })
  })
  it('a new primary finger forgets stale ones', () => {
    const o = seq(['D', 'd', 'D'])
    expect(o[2]).toMatchObject({ ignore: false, s: { n: 1, multi: false } })
  })
})
