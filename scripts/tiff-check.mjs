// Self-check for the TIFF writer (apps/web/src/lab/tiff.ts): header fields and a few pixel values, 8 and 16-bit.
//   node --experimental-strip-types scripts/tiff-check.mjs   (Node 22.18+ needs no flag)
import assert from 'node:assert/strict'
import { encodeTiff } from '../apps/web/src/lab/tiff.ts'

async function parse(blob) {
  const dv = new DataView(await blob.arrayBuffer())
  const n = dv.getUint16(8, true), tags = {}
  for (let i = 0; i < n; i++) tags[dv.getUint16(10 + i * 12, true)] = dv.getUint32(10 + i * 12 + 8, true) // value/offset (u16 values read below)
  return { dv, n, tags }
}

// 2x1 image: 16-bit RGB
{
  const px = new Uint16Array([0, 32768, 65535, 1, 2, 3])
  const { dv, tags } = await parse(encodeTiff(2, 1, px))
  assert.equal(dv.getUint16(0), 0x4949) // "II"
  assert.equal(dv.getUint16(2, true), 42)
  assert.equal(tags[256], 2)
  assert.equal(tags[257], 1)
  assert.equal(dv.getUint16(tags[258], true), 16) // BitsPerSample x3
  assert.equal(dv.getUint16(tags[258] + 4, true), 16)
  assert.equal(tags[279], 12) // StripByteCounts
  const at = tags[273]
  assert.equal(dv.byteLength, at + 12)
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => dv.getUint16(at + i * 2, true)), [0, 32768, 65535, 1, 2, 3])
}
// 8-bit RGBA -> RGB bytes, alpha dropped
{
  const { dv, tags } = await parse(encodeTiff(2, 1, new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255])))
  assert.equal(dv.getUint16(tags[258], true), 8)
  assert.equal(tags[279], 6)
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => dv.getUint8(tags[273] + i)), [10, 20, 30, 40, 50, 60])
}
console.log('tiff-check ok')
