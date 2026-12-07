import { describe, expect, it } from 'vitest'
import { headerSize } from './imagesize'

const u16 = (n: number) => [n >> 8, n & 255]
/** A JPEG skeleton: SOI, an optional EXIF orientation, a start-of-frame. */
function jpeg(w: number, h: number, orient?: number, sof = 0xc0): Uint8Array {
  const exif = orient
    ? [0xff, 0xe1, ...u16(2 + 6 + 8 + 2 + 12 + 4), ...[...'Exif\0\0'].map((c) => c.charCodeAt(0)), 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, orient, 0, 0, 0, 0, 0, 0, 0]
    : []
  return new Uint8Array([0xff, 0xd8, ...exif, 0xff, sof, ...u16(11), 8, ...u16(h), ...u16(w), 1, 1, 0x11, 0])
}

describe('headerSize', () => {
  it('reads baseline and progressive JPEG', () => {
    expect(headerSize(jpeg(4000, 3000))).toEqual({ w: 4000, h: 3000 })
    expect(headerSize(jpeg(640, 480, undefined, 0xc2))).toEqual({ w: 640, h: 480 })
  })
  it('swaps for sideways EXIF orientations only', () => {
    expect(headerSize(jpeg(4000, 3000, 6))).toEqual({ w: 3000, h: 4000 })
    expect(headerSize(jpeg(4000, 3000, 1))).toEqual({ w: 4000, h: 3000 })
  })
  it('reads PNG', () => {
    const b = new Uint8Array(24)
    b.set([0x89, 0x50, 0x4e, 0x47])
    new DataView(b.buffer).setUint32(16, 1920)
    new DataView(b.buffer).setUint32(20, 1080)
    expect(headerSize(b)).toEqual({ w: 1920, h: 1080 })
  })
  it('reads WebP VP8X and VP8L', () => {
    const head = (kind: string) => [...'RIFF', 0, 0, 0, 0, ...'WEBP', ...kind].map((c) => (typeof c === 'string' ? c.charCodeAt(0) : c))
    const x = new Uint8Array([...head('VP8X'), 0, 0, 0, 0, 0, 0, 0, 0, ...[1999 & 255, 1999 >> 8, 0], ...[999 & 255, 999 >> 8, 0]])
    expect(headerSize(x)).toEqual({ w: 2000, h: 1000 })
    const v = (1999) | (999 << 14)
    const l = new Uint8Array([...head('VP8L'), 0, 0, 0, 0, 0x2f, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255])
    expect(headerSize(l)).toEqual({ w: 2000, h: 1000 })
  })
  it('returns null for junk', () => {
    expect(headerSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })
})
