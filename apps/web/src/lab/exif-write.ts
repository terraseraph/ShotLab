import { ADOBE_GAMMA, GRAY_GAMMA, iccColorants, type OutSpace } from '@shotlab/grade'
import type { Camera } from './exif'

/** Writing metadata into finished files: EXIF (camera facts, never GPS) and an sRGB colour profile. */

// ---- sRGB ICC profile, built once (v2 matrix/TRC profile, D50-adapted primaries, 1024-point sRGB curve)
const fix = (v: number): number => Math.round(v * 65536) | 0
const enc = new TextEncoder()
const icc = new Map<string, Uint8Array>()
/** sRGB's D50-adapted primaries (columns of the matrix to the profile connection space). */
const SRGB_PRIMARIES: [number, number, number][] = [[0.4360747, 0.2225045, 0.0139322], [0.3850649, 0.7168786, 0.0971045], [0.1430804, 0.0606169, 0.7141733]]
/** Display P3's, D50-adapted (Bradford): what Apple's Display P3 profile holds. Same sRGB transfer curve. */
const P3_PRIMARIES: [number, number, number][] = [[0.5151, 0.2412, -0.0011], [0.292, 0.6922, 0.0419], [0.1571, 0.0666, 0.7841]]
const srgbCurve = (x: number): number => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4))
export const srgbIcc = (): Uint8Array => buildIcc('sRGB IEC61966-2.1', SRGB_PRIMARIES, srgbCurve)
export const p3Icc = (): Uint8Array => buildIcc('Display P3', P3_PRIMARIES, srgbCurve)
/** Adobe RGB (1998): D50-adapted colorants of its primaries, gamma 563/256 (a one-value curve, as Adobe's own profile). */
export const adobeIcc = (): Uint8Array => buildIcc('Adobe RGB (1998)', iccColorants('adobe'), ADOBE_GAMMA)
/** ProPhoto RGB: D50 primaries, gamma 1.8 with a linear toe (a sampled curve; v2 profiles have no parametric curve). */
export const prophotoIcc = (): Uint8Array => buildIcc('ProPhoto RGB', iccColorants('prophoto'), (x) => (x <= 16 / 512 ? x / 16 : Math.pow(x, 1.8)))
/** A grey profile: a single grey curve (Gray Gamma 2.2) and the D50 white, for one-channel files. */
export const grayIcc = (): Uint8Array => buildIcc('Gray Gamma 2.2', null, GRAY_GAMMA)
/** The profile for an export colour space. */
export const iccFor = (s: OutSpace): Uint8Array => (s === 'p3' ? p3Icc() : s === 'adobe' ? adobeIcc() : s === 'prophoto' ? prophotoIcc() : s === 'gray' ? grayIcc() : srgbIcc())
/** `curve` is decoded value (0..1) as a function of the encoded one, sampled at 1024 points; a plain number is a gamma (one 8.8 fixed-point value). */
function buildIcc(name: string, prim: [number, number, number][] | null, curve: number | ((x: number) => number)): Uint8Array {
  const hit = icc.get(name)
  if (hit) return hit
  const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))
  const w32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
  const xyz = (x: number, y: number, z: number): number[] => [...ascii('XYZ '), ...w32(0), ...w32(fix(x)), ...w32(fix(y)), ...w32(fix(z))]
  const text = (s: string): number[] => [...ascii('text'), ...w32(0), ...ascii(s), 0]
  const desc = (s: string): number[] => [...ascii('desc'), ...w32(0), ...w32(s.length + 1), ...ascii(s), 0, ...w32(0), ...w32(0), 0, 0, 0, ...new Array<number>(67).fill(0)]
  const trc: number[] = [...ascii('curv'), ...w32(0)]
  if (typeof curve === 'number') trc.push(...w32(1), (Math.round(curve * 256) >> 8) & 255, Math.round(curve * 256) & 255)
  else {
    trc.push(...w32(1024))
    for (let i = 0; i < 1024; i++) {
      const n = Math.round(curve(i / 1023) * 65535)
      trc.push(n >> 8, n & 255)
    }
  }
  const tags: [string, number[]][] = [
    ['desc', desc(name)],
    ['cprt', text('Public domain')],
    ['wtpt', xyz(0.9642, 1, 0.8249)],
    ...(prim ? ([['rXYZ', xyz(...prim[0]!)], ['gXYZ', xyz(...prim[1]!)], ['bXYZ', xyz(...prim[2]!)], ['rTRC', trc], ['gTRC', trc], ['bTRC', trc]] as [string, number[]][]) : ([['kTRC', trc]] as [string, number[]][]))
  ]
  const base = 128 + 4 + tags.length * 12
  const table: number[] = [...w32(tags.length)]
  const body: number[] = []
  const placed = new Map<number[], number>() // the three curves share one copy
  for (const [sig, data] of tags) {
    let off = placed.get(data)
    if (off === undefined) {
      off = base + body.length
      placed.set(data, off)
      body.push(...data)
      while (body.length % 4) body.push(0)
    }
    table.push(...ascii(sig), ...w32(off), ...w32(data.length))
  }
  const head = new Array<number>(128).fill(0)
  const put = (o: number, a: number[]): void => void head.splice(o, a.length, ...a)
  put(8, w32(0x02100000)) // version 2.1
  put(12, ascii('mntr'))
  put(16, ascii(prim ? 'RGB ' : 'GRAY'))
  put(20, ascii('XYZ '))
  put(24, [0x07, 0xe0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]) // creation date (not meaningful)
  put(36, ascii('acsp'))
  put(68, [...w32(fix(0.9642)), ...w32(fix(1)), ...w32(fix(0.8249))]) // PCS illuminant D50
  const all = new Uint8Array([...head, ...table, ...body])
  new DataView(all.buffer).setUint32(0, all.length)
  icc.set(name, all)
  return all
}

// ---- EXIF
interface Ent {
  tag: number
  type: number
  count: number
  /** Little-endian value bytes: inline when <= 4, else placed after the IFD. */
  data: Uint8Array
}
const SHORT = 3, LONG = 4, ASCII = 2, RATIONAL = 5

const asc = (s: string): Uint8Array => enc.encode(s.replace(/[^\x20-\x7e]/g, '?') + '\0')
const u16 = (v: number): Uint8Array => new Uint8Array([v & 255, v >> 8])
const u32 = (v: number): Uint8Array => new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255])
const rat = (n: number, d: number): Uint8Array => new Uint8Array([...u32(n), ...u32(d)])
const text = (tagNo: number, s: string): Ent => ({ tag: tagNo, type: ASCII, count: asc(s).length, data: asc(s) })

/** Shutter and the f-number / focal length as whole-number fractions. */
const shutterRat = (t: number): Uint8Array => (t < 1 ? rat(1, Math.max(1, Math.round(1 / t))) : rat(Math.round(t * 10), 10))
const tenths = (v: number): Uint8Array => rat(Math.round(v * 10), 10)

/** "2026-11-03 14:22:10" -> "2026:11:03 14:22:10", or undefined when it isn't that shape. */
export const exifDate = (d?: string): string | undefined => (d && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d) ? d.replace(/^(\d{4})-(\d{2})-(\d{2})/, '$1:$2:$3') : undefined)

/** An IFD placed at `at` (relative to the TIFF block), entries sorted by tag, out-of-line values appended. */
function ifdBytes(ents: Ent[], at: number): Uint8Array {
  ents = [...ents].sort((a, b) => a.tag - b.tag)
  const head = 2 + ents.length * 12 + 4
  const out: number[] = [...u16(ents.length)]
  const extra: number[] = []
  for (const e of ents) {
    out.push(...u16(e.tag), ...u16(e.type), ...u32(e.count))
    if (e.data.length <= 4) out.push(...e.data, ...new Array<number>(4 - e.data.length).fill(0))
    else {
      out.push(...u32(at + head + extra.length))
      extra.push(...e.data)
      if (extra.length % 2) extra.push(0)
    }
  }
  out.push(0, 0, 0, 0)
  return new Uint8Array([...out, ...extra])
}

/** The TIFF block of an EXIF segment: Orientation 1 (the pixels are already upright) and the camera facts known. No GPS. */
export function buildExif(c: Camera): Uint8Array {
  const ex: Ent[] = []
  if (c.shutter) ex.push({ tag: 0x829a, type: RATIONAL, count: 1, data: shutterRat(c.shutter) })
  if (c.aperture) ex.push({ tag: 0x829d, type: RATIONAL, count: 1, data: tenths(c.aperture) })
  if (c.iso) ex.push({ tag: 0x8827, type: SHORT, count: 1, data: u16(Math.round(c.iso)) })
  const date = exifDate(c.date)
  if (date) ex.push(text(0x9003, date))
  if (c.focal) ex.push({ tag: 0x920a, type: RATIONAL, count: 1, data: tenths(c.focal) })
  if (c.lens) ex.push(text(0xa434, c.lens))
  const zero: Ent[] = [{ tag: 0x0112, type: SHORT, count: 1, data: u16(1) }]
  if (c.make) zero.push(text(0x010f, c.make))
  if (c.model) zero.push(text(0x0110, c.model))
  // The Exif IFD follows IFD0, so the pointer needs IFD0's size (the pointer itself is inline, so it adds no extra bytes).
  const ptr: Ent = { tag: 0x8769, type: LONG, count: 1, data: u32(0) }
  if (ex.length) zero.push(ptr)
  if (ex.length) ptr.data = u32(8 + ifdBytes(zero, 8).length)
  const i0 = ifdBytes(zero, 8)
  const ie = ex.length ? ifdBytes(ex, 8 + i0.length) : new Uint8Array(0)
  return new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, ...i0, ...ie])
}

const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) (out.set(p, o), (o += p.length))
  return out
}
const tag = (s: string): Uint8Array => enc.encode(s)
const seg = (marker: number, payload: Uint8Array): Uint8Array => cat(new Uint8Array([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]), payload)

// ---- JPEG
/** Puts EXIF and/or the ICC profile into a JPEG after SOI (after a JFIF APP0 when there is one). Existing Exif / ICC segments are replaced. */
export function injectJpeg(b: Uint8Array, exif: Uint8Array | null, profile: Uint8Array | null): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b
  const keep: Uint8Array[] = []
  let first: Uint8Array | null = null
  let o = 2
  while (o + 4 <= b.length && b[o] === 0xff) {
    const m = b[o + 1]!
    if (m === 0xda) break
    const end = o + 2 + ((b[o + 2]! << 8) | b[o + 3]!)
    const id = String.fromCharCode(...b.subarray(o + 4, Math.min(end, o + 16)))
    const old = (m === 0xe1 && id.startsWith('Exif\0\0')) || (m === 0xe2 && id.startsWith('ICC_PROFILE'))
    if (m === 0xe0 && !first && keep.length === 0) first = b.subarray(o, end)
    else if (!old) keep.push(b.subarray(o, end))
    o = end
  }
  const add: Uint8Array[] = []
  if (exif) add.push(seg(0xe1, cat(tag('Exif\0\0'), exif)))
  if (profile) add.push(seg(0xe2, cat(tag('ICC_PROFILE\0'), new Uint8Array([1, 1]), profile)))
  return cat(new Uint8Array([0xff, 0xd8]), ...(first ? [first] : []), ...add, ...keep, b.subarray(o))
}

// ---- PNG
let crcTable: Uint32Array | null = null
function crc32(...parts: Uint8Array[]): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (const p of parts) for (let i = 0; i < p.length; i++) c = crcTable[(c ^ p[i]!) & 255]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const be32 = (v: number): Uint8Array => new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255])
const chunk = (type: string, data: Uint8Array): Uint8Array => cat(be32(data.length), tag(type), data, be32(crc32(tag(type), data)))

/** A zlib stream of stored (uncompressed) blocks: no compressor needed for a 3 KB profile. */
function zlibStored(d: Uint8Array): Uint8Array {
  const out: number[] = [0x78, 0x01]
  let a = 1, s = 0
  for (const v of d) {
    a = (a + v) % 65521
    s = (s + a) % 65521
  }
  for (let o = 0; o < d.length || o === 0; o += 65535) {
    const n = Math.min(65535, d.length - o)
    out.push(o + n >= d.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255)
    for (let i = 0; i < n; i++) out.push(d[o + i]!)
  }
  out.push(...be32(((s << 16) | a) >>> 0))
  return new Uint8Array(out)
}

/** Puts an iCCP and/or eXIf chunk straight after IHDR (before the image data). An existing sRGB / iCCP / eXIf chunk is replaced. */
export function injectPng(b: Uint8Array, exif: Uint8Array | null, profile: Uint8Array | null, profileName = 'sRGB'): Uint8Array {
  if (b.length < 33 || b[1] !== 0x50) return b
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const parts: Uint8Array[] = [b.subarray(0, 33)] // signature + IHDR
  if (profile) parts.push(chunk('iCCP', cat(tag(`${profileName}\0\0`), zlibStored(profile))))
  if (exif) parts.push(chunk('eXIf', exif))
  for (let o = 33; o + 12 <= b.length; ) {
    const len = dv.getUint32(o)
    const type = String.fromCharCode(...b.subarray(o + 4, o + 8))
    if (!['sRGB', 'iCCP', 'eXIf'].includes(type)) parts.push(b.subarray(o, o + 12 + len))
    o += 12 + len
  }
  return cat(...parts)
}

/** Adds the chosen metadata to an encoded JPEG or PNG. Other formats come back unchanged (TIFF writes its own tags; WebP and AVIF stay as the canvas made them). */
export async function addMetadata(blob: Blob, kind: string, camera: Camera | null, withIcc: boolean, space: OutSpace = 'srgb'): Promise<Blob> {
  if ((!camera && !withIcc) || (kind !== 'jpeg' && kind !== 'png')) return blob
  const b = new Uint8Array(await blob.arrayBuffer())
  const exif = camera ? buildExif(camera) : null
  const profile = withIcc ? iccFor(space) : null
  const out = kind === 'jpeg' ? injectJpeg(b, exif, profile) : injectPng(b, exif, profile, space === 'p3' ? 'Display P3' : space === 'adobe' ? 'Adobe RGB' : 'sRGB')
  return new Blob([out as BlobPart], { type: blob.type })
}
