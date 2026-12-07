import { describe, expect, it } from 'vitest'
import { sanitize } from '@shotlab/grade'
import { bitrateFor, clampTrim, even, sizeScale } from './plan'
import { yuvToRgb } from './colour'

describe('trim', () => {
  it('sanitize keeps start < end and drops junk', () => {
    expect(sanitize({ video: { trim: [1, 3] } }).video).toEqual({ trim: [1, 3] })
    expect(sanitize({ video: { trim: [-2, 3] } }).video).toEqual({ trim: [0, 3] })
    expect(sanitize({ video: { trim: [3, 3] } }).video).toBeUndefined()
    expect(sanitize({ video: { trim: [4, 1] } }).video).toBeUndefined()
    expect(sanitize({ video: { trim: [0, Infinity] } }).video).toBeUndefined()
    expect(sanitize({ video: { trim: 'x' } }).video).toBeUndefined()
  })
  it('clamps to the clip', () => {
    expect(clampTrim(undefined, 6)).toEqual([0, 6])
    expect(clampTrim([1, 99], 6)).toEqual([1, 6])
    expect(clampTrim([7, 9], 6)).toEqual([5.9, 6])
    expect(clampTrim([2, 2.01], 6)).toEqual([2, 2.1])
  })
})

describe('size and bitrate', () => {
  it('scales to 1080p / 720p by the box, either way up, never up', () => {
    expect(sizeScale(3840, 2160, 'original', false)).toBe(1)
    expect(sizeScale(3840, 2160, '1080', false)).toBeCloseTo(0.5)
    expect(sizeScale(608, 1080, '1080', false)).toBe(1)
    expect(sizeScale(1080, 1920, '720', false)).toBeCloseTo(720 / 1080)
  })
  it('caps phones at 1080p even for original', () => {
    expect(sizeScale(3840, 2160, 'original', true)).toBeCloseTo(0.5)
  })
  it('even sizes', () => expect([even(1079), even(1), even(608)]).toEqual([1080, 2, 608]))
  it('bitrate grows with quality and size, HEVC is lower, and is clamped', () => {
    const a = bitrateFor(50, 1920, 1080, 30, 'avc'), b = bitrateFor(90, 1920, 1080, 30, 'avc')
    expect(b).toBeGreaterThan(a)
    expect(a).toBeGreaterThan(3e6)
    expect(a).toBeLessThan(6e6)
    expect(bitrateFor(50, 1920, 1080, 30, 'hevc')).toBeLessThan(a)
    expect(bitrateFor(100, 7680, 4320, 60, 'avc')).toBe(100e6)
    expect(bitrateFor(1, 64, 64, 1, 'avc')).toBe(5e5)
  })
})

describe('yuvToRgb', () => {
  it('limited range: 16 is black, 235 is white, grey chroma stays grey', () => {
    expect(yuvToRgb(16, 128, 128)).toEqual([0, 0, 0])
    const w = yuvToRgb(235, 128, 128)
    w.forEach((v) => expect(v).toBeCloseTo(1, 5))
    const g = yuvToRgb(126, 128, 128)
    expect(g[0]).toBeCloseTo(0.5, 2)
    expect(g[1]).toBeCloseTo(g[0], 5)
  })
  it('full range: 0 is black, 255 white, and the same code is darker than limited', () => {
    expect(yuvToRgb(0, 128, 128, 'bt709', true)).toEqual([0, 0, 0])
    expect(yuvToRgb(255, 128, 128, 'bt709', true)[0]).toBeCloseTo(1, 5)
    expect(yuvToRgb(128, 128, 128, 'bt709', true)[0]).toBeLessThan(yuvToRgb(128, 128, 128)[0])
  })
  it('matrix matters: the same codes give different colours in BT.709 and BT.601', () => {
    const a = yuvToRgb(120, 90, 160), b = yuvToRgb(120, 90, 160, 'bt601')
    expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])).toBeGreaterThan(0.03)
  })
})
