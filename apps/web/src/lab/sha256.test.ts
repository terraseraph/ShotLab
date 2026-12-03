import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sha256js } from './sha256'

describe('sha256js', () => {
  it('matches node crypto at every padding edge', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_003]) {
      const d = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255)
      expect(Buffer.from(sha256js(d)).toString('hex')).toBe(createHash('sha256').update(d).digest('hex'))
    }
  })
})
