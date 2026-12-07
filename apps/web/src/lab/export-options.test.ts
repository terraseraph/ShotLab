import { describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT, expandName, sanitizeExport, targetSize } from './export-options'

const vars = { name: 'IMG_1', date: '2026-01-31', n: 3, w: 1600, h: 1067, camera: 'Canon EOS R5' }

describe('expandName', () => {
  it('fills every token', () => expect(expandName('{name}_{date}_{n}_{w}x{h}_{camera}', vars)).toBe('IMG_1_2026-01-31_3_1600x1067_Canon EOS R5'))
  it('keeps unknown tokens and cleans illegal characters', () => expect(expandName('{name}/{nope}:x', vars)).toBe('IMG_1_{nope}_x'))
  it('falls back to "edit" when nothing is left', () => expect(expandName('{camera}', { ...vars, camera: '' })).toBe('edit'))
})

describe('sanitizeExport', () => {
  it('turns junk into the defaults', () => {
    expect(sanitizeExport(null)).toEqual(DEFAULT_EXPORT)
    expect(sanitizeExport('x')).toEqual(DEFAULT_EXPORT)
    expect(sanitizeExport({ format: 'bmp', quality: 'high', sharpen: 5, resize: { mode: 'zip' } })).toEqual(DEFAULT_EXPORT)
  })
  it('clamps and keeps valid values', () => {
    const o = sanitizeExport({ format: 'tiff', bits: 16, quality: 500, resize: { mode: 'long', value: 1600 }, watermark: { text: ' (c) me ', corner: 'tl', sizePct: 99, opacity: 0 } })
    expect(o.format).toBe('tiff')
    expect(o.bits).toBe(16)
    expect(o.quality).toBe(100)
    expect(o.resize).toEqual({ mode: 'long', value: 1600 })
    expect(o.watermark).toEqual({ text: ' (c) me ', corner: 'tl', sizePct: 20, opacity: 0.05 })
  })
  it('16-bit is TIFF only and an empty watermark is none', () => {
    expect(sanitizeExport({ format: 'png', bits: 16 }).bits).toBe(8)
    expect(sanitizeExport({ watermark: { text: '  ' } }).watermark).toBeNull()
  })
})

describe('targetSize', () => {
  it('leaves the size alone for none', () => expect(targetSize(6000, 4000, { mode: 'none', value: 1 })).toEqual({ w: 6000, h: 4000, scale: 1 }))
  it('fits the long edge', () => expect(targetSize(6000, 4000, { mode: 'long', value: 1500 })).toEqual({ w: 1500, h: 1000, scale: 0.25 }))
  it('hits a megapixel target', () => {
    const t = targetSize(6000, 4000, { mode: 'mp', value: 6 })
    expect(t.w * t.h).toBeGreaterThan(5.9e6)
    expect(t.w * t.h).toBeLessThan(6.1e6)
  })
  it('takes a percentage', () => expect(targetSize(1000, 500, { mode: 'pct', value: 50 })).toEqual({ w: 500, h: 250, scale: 0.5 }))
  it('never upscales', () => {
    for (const r of [{ mode: 'long', value: 9000 }, { mode: 'mp', value: 100 }, { mode: 'pct', value: 200 }] as const) expect(targetSize(600, 400, r)).toEqual({ w: 600, h: 400, scale: 1 })
  })
  it('keeps at least one pixel', () => expect(targetSize(1000, 10, { mode: 'long', value: 1 }).h).toBe(1))
})

describe('colour spaces and HDR', () => {
  it('offers each space only where the file can carry it', () => {
    expect(sanitizeExport({ format: 'jpeg', space: 'adobe' }).space).toBe('adobe')
    expect(sanitizeExport({ format: 'jpeg', space: 'prophoto' }).space).toBe('srgb')
    expect(sanitizeExport({ format: 'png', space: 'gray' }).space).toBe('srgb')
    expect(sanitizeExport({ format: 'webp', space: 'p3' }).space).toBe('srgb')
    expect(sanitizeExport({ format: 'tiff', bits: 8, space: 'prophoto' }).space).toBe('srgb')
    expect(sanitizeExport({ format: 'tiff', bits: 16, space: 'prophoto' }).space).toBe('prophoto')
    expect(sanitizeExport({ format: 'tiff', space: 'gray' }).space).toBe('gray')
  })
  it('HDR is JPEG only and not for grey', () => {
    expect(sanitizeExport({ format: 'jpeg', hdr: true }).hdr).toBe(true)
    expect(sanitizeExport({ format: 'png', hdr: true }).hdr).toBe(false)
    expect(sanitizeExport({ format: 'jpeg', space: 'gray', hdr: true }).hdr).toBe(false)
  })
})
