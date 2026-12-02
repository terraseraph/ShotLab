// Self-check for the AI cache key and LRU policy: node --experimental-strip-types scripts/ai-cache-check.mjs
import assert from 'node:assert/strict'
import { cacheName, evictFor } from '../apps/web/src/lab/ai/lru.ts'

const head = new Uint8Array([1, 2, 3])
const a = await cacheName(['m', 1, 'k', 100, 5, head])
assert.equal(a, await cacheName(['m', 1, 'k', 100, 5, head]), 'stable')
for (const alt of [['m2', 1, 'k', 100, 5, head], ['m', 2, 'k', 100, 5, head], ['m', 1, 'k2', 100, 5, head], ['m', 1, 'k', 101, 5, head], ['m', 1, 'k', 100, 6, head], ['m', 1, 'k', 100, 5, new Uint8Array([1, 2, 4])]])
  assert.notEqual(a, await cacheName(alt), `differs: ${alt}`)
assert.notEqual(await cacheName(['a|b', 'c']), await cacheName(['a', 'b|c']), 'no separator collisions')

const idx = { a: { size: 10, used: 3, w: 1, h: 1 }, b: { size: 10, used: 1, w: 1, h: 1 }, c: { size: 10, used: 2, w: 1, h: 1 } }
assert.deepEqual(evictFor(idx, 5, 100), [], 'room: nothing dropped')
assert.deepEqual(evictFor(idx, 10, 40), [], 'exactly full')
assert.deepEqual(evictFor(idx, 15, 40), ['b'], 'oldest first')
assert.deepEqual(evictFor(idx, 25, 40), ['b', 'c'], 'as many as needed, in age order')
assert.equal(evictFor(idx, 50, 40), null, 'bigger than the cap')
console.log('ai-cache-check: ok')
