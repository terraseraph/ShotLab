/**
 * Export options: what the Export panel chooses and how the file is named and sized. Pure helpers plus the saved
 * choice in localStorage (code defaults; nothing to configure).
 */
import type { OutSpace } from '@shotlab/grade'

export type ExportFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'tiff'
export const FORMATS: ExportFormat[] = ['jpeg', 'png', 'webp', 'avif', 'tiff']
export const FORMAT_EXT: Record<ExportFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', avif: 'avif', tiff: 'tif' }
export const FORMAT_MIME: Record<ExportFormat, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', tiff: 'image/tiff' }

export type ResizeMode = 'none' | 'long' | 'mp' | 'pct'
export type SharpenTarget = 'off' | 'screen' | 'matte' | 'glossy'
export type SharpenAmount = 'low' | 'std' | 'high'
export type Corner = 'tl' | 'tr' | 'bl' | 'br'

export interface Watermark {
  text: string
  corner: Corner
  /** Text height as a percent of the output's long edge. */
  sizePct: number
  /** 0..1 */
  opacity: number
}

export interface ExportOptions {
  format: ExportFormat
  /** 1-100 (jpeg, webp, avif). */
  quality: number
  /** TIFF only. */
  bits: 8 | 16
  resize: { mode: ResizeMode; value: number }
  exif: 'none' | 'camera'
  /** Embed an sRGB profile. */
  icc: boolean
  /** The colour space of the pixels (always tagged with its profile unless sRGB): see `spacesFor` for what each format offers. */
  space: OutSpace
  /** JPEG: also write a gain map (Ultra HDR) for photos with highlight headroom; other photos export as usual. */
  hdr: boolean
  sharpen: { target: SharpenTarget; amount: SharpenAmount }
  /** Tokens: {name} {date} {n} {w} {h} {camera} */
  nameTemplate: string
  watermark: Watermark | null
}

export const DEFAULT_EXPORT: ExportOptions = {
  format: 'jpeg',
  quality: 90,
  bits: 8,
  resize: { mode: 'none', value: 2048 },
  exif: 'camera',
  icc: true,
  space: 'srgb',
  hdr: false,
  sharpen: { target: 'off', amount: 'std' },
  nameTemplate: '{name}-edit',
  watermark: null
}

export const DEFAULT_WATERMARK: Watermark = { text: '', corner: 'br', sizePct: 3, opacity: 0.6 }

/**
 * The colour spaces a format can carry. WebP and AVIF can't hold a profile, so only sRGB. ProPhoto needs 16-bit TIFF (its
 * colours need the precision). Grey is one channel: TIFF and JPEG (our encoder), not PNG (the canvas writes colour).
 */
export function spacesFor(format: ExportFormat, bits: 8 | 16): OutSpace[] {
  if (format === 'jpeg') return ['srgb', 'p3', 'adobe', 'gray']
  if (format === 'png') return ['srgb', 'p3', 'adobe']
  if (format === 'tiff') return bits === 16 ? ['srgb', 'p3', 'adobe', 'prophoto', 'gray'] : ['srgb', 'p3', 'adobe', 'gray']
  return ['srgb']
}

const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d)
const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)

/** Anything (saved JSON, a half-filled object) -> a complete, in-range options object. */
export function sanitizeExport(raw: unknown): ExportOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const d = DEFAULT_EXPORT
  const format = pick(o.format, FORMATS, d.format)
  const w = o.watermark
  const bits = format === 'tiff' && o.bits === 16 ? 16 : 8
  const space = pick(o.space, spacesFor(format, bits), 'srgb')
  const text = w && typeof w.text === 'string' ? w.text.slice(0, 80) : ''
  return {
    format,
    quality: Math.round(num(o.quality, 1, 100, d.quality)),
    bits,
    resize: { mode: pick(o.resize?.mode, ['none', 'long', 'mp', 'pct'] as const, 'none'), value: num(o.resize?.value, 0.1, 100000, d.resize.value) },
    exif: pick(o.exif, ['none', 'camera'] as const, d.exif),
    icc: typeof o.icc === 'boolean' ? o.icc : d.icc,
    space,
    // HDR is not offered for grey files
    hdr: format === 'jpeg' && space !== 'gray' && o.hdr === true,
    sharpen: { target: pick(o.sharpen?.target, ['off', 'screen', 'matte', 'glossy'] as const, 'off'), amount: pick(o.sharpen?.amount, ['low', 'std', 'high'] as const, 'std') },
    nameTemplate: typeof o.nameTemplate === 'string' && o.nameTemplate.trim() ? o.nameTemplate.slice(0, 120) : d.nameTemplate,
    watermark: w && text.trim() ? { text, corner: pick(w.corner, ['tl', 'tr', 'bl', 'br'] as const, 'br'), sizePct: num(w.sizePct, 0.5, 20, 3), opacity: num(w.opacity, 0.05, 1, 0.6) } : null
  }
}

const KEY = 'shotlab.export.options'
export function loadExport(): ExportOptions {
  try {
    return sanitizeExport(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return sanitizeExport(null)
  }
}
export function saveExport(o: ExportOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(o))
  } catch {
    /* not remembered */
  }
}

const illegal = /[\\/:*?"<>|\u0000-\u001f]+/g

/** File name (no extension) from a template. Unknown tokens are kept as written; illegal characters become "_". */
export function expandName(template: string, v: { name: string; date: string; n: number; w: number; h: number; camera: string }): string {
  const map: Record<string, string> = { name: v.name, date: v.date, n: String(v.n), w: String(v.w), h: String(v.h), camera: v.camera }
  const s = template.replace(/\{(\w+)\}/g, (m, k: string) => map[k] ?? m).replace(illegal, '_').replace(/\s+/g, ' ').trim()
  return s.slice(0, 120).replace(/^\.+|\.+$/g, '') || 'edit'
}

/** Output size for a source of srcW x srcH. Never larger than the source. `scale` is the linear factor (<= 1). */
export function targetSize(srcW: number, srcH: number, r: ExportOptions['resize']): { w: number; h: number; scale: number } {
  let s = 1
  if (r.mode === 'long') s = r.value / Math.max(srcW, srcH)
  else if (r.mode === 'mp') s = Math.sqrt((r.value * 1e6) / (srcW * srcH))
  else if (r.mode === 'pct') s = r.value / 100
  if (!(s > 0) || s >= 1) return { w: srcW, h: srcH, scale: 1 }
  return { w: Math.max(1, Math.round(srcW * s)), h: Math.max(1, Math.round(srcH * s)), scale: s }
}

let detected: Promise<Set<ExportFormat>> | null = null
/** Formats this browser can write: asks the canvas once per type and checks the blob it hands back. */
export function supportedFormats(): Promise<Set<ExportFormat>> {
  detected ??= (async () => {
    const ok = new Set<ExportFormat>(['jpeg', 'tiff'])
    if (typeof OffscreenCanvas === 'undefined') return ok
    for (const f of ['png', 'webp', 'avif'] as const) {
      try {
        // a canvas with no context refuses to encode at all, so give it one first
        const c = new OffscreenCanvas(1, 1)
        c.getContext('2d')
        const b = await c.convertToBlob({ type: FORMAT_MIME[f] })
        if (b.type === FORMAT_MIME[f]) ok.add(f)
      } catch {
        /* not supported */
      }
    }
    return ok
  })()
  return detected
}
