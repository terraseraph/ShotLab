import { HDR_MAX_BOOST } from '@shotlab/grade'
import { encodeJpeg } from './jpeg'

/**
 * HDR gain-map JPEG (Android's Ultra HDR v1 with the ISO 21496-1 metadata beside it, plan step 16).
 *
 * File: [primary JPEG (the normal SDR export) + XMP + ISO + MPF] [gain-map JPEG (+ its XMP + ISO)].
 * The gain map holds, per pixel, log2(HDR / SDR) scaled to 0..255 between GainMapMin (0: we never darken) and GainMapMax.
 * A screen that can't show HDR ignores everything after the SDR picture, so it looks exactly like the plain export.
 */

const enc = new TextEncoder()
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) (out.set(p, o), (o += p.length))
  return out
}
const seg = (marker: number, payload: Uint8Array): Uint8Array => cat(new Uint8Array([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]), payload)

/** Largest boost the map may carry, in stops, and the smallest worth writing (below it the photo has nothing HDR to show). */
export const MAX_STOPS = Math.log2(HDR_MAX_BOOST)
const MIN_STOPS = 0.1

/** The map's top end in stops: the brightest cell, capped. 0 means "nothing above SDR": write a plain JPEG. */
export function gainMax(gain: Float32Array): number {
  let m = 0
  for (const g of gain) if (g > m) m = g
  return m < MIN_STOPS ? 0 : Math.min(MAX_STOPS, m)
}

/** log2 gain per cell -> the 8-bit recovery values (gamma 1, min 0): round(255 * log2gain / max). */
export function quantiseGain(gain: Float32Array, max: number): Uint8Array {
  const out = new Uint8Array(gain.length)
  for (let i = 0; i < gain.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, gain[i]! / max)) * 255)
  return out
}

/** A small grey JPEG of the quantised map (one channel; Android allows one or three). */
export const gainJpeg = (q: Uint8Array, gw: number, gh: number): Promise<Blob> =>
  encodeJpeg(gw, gh, (y, n) => {
    const rgba = new Uint8Array(gw * n * 4)
    for (let i = 0; i < gw * n; i++) rgba.fill(q[y * gw + i]!, i * 4, i * 4 + 3)
    return rgba
  }, 85, true)

const XMP_ID = enc.encode('http://ns.adobe.com/xap/1.0/\0')
const f = (v: number): string => String(Math.round(v * 1e6) / 1e6)

/** The hdrgm block shared by both images' XMP (Version is the signal readers look for). */
const hdrgm = (max: number): string =>
  `hdrgm:Version="1.0" hdrgm:GainMapMin="0" hdrgm:GainMapMax="${f(max)}" hdrgm:Gamma="1" hdrgm:OffsetSDR="0" hdrgm:OffsetHDR="0" hdrgm:HDRCapacityMin="0" hdrgm:HDRCapacityMax="${f(max)}" hdrgm:BaseRenditionIsHDR="False"`
const wrap = (desc: string): Uint8Array =>
  seg(0xe1, cat(XMP_ID, enc.encode(`<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="ShotLab"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/"${desc}</rdf:Description></rdf:RDF></x:xmpmeta>`)))

/** Primary image XMP: the container directory (primary, then the gain map with its byte length) plus hdrgm:Version. */
export const primaryXmp = (gainLength: number): Uint8Array =>
  wrap(` xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/" hdrgm:Version="1.0"><Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gainLength}"/></rdf:li></rdf:Seq></Container:Directory>`)
/** Gain-map image XMP: the gain map metadata. */
export const gainXmp = (max: number): Uint8Array => wrap(` ${hdrgm(max)}>`)

// ---- ISO 21496-1 (the same numbers as fractions; big-endian, field order as libultrahdr writes it)
const ISO_ID = enc.encode('urn:iso:std:iso:ts:21496:-1\0')
const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
const FRAC = 1 << 16 // denominators: log2 values keep 16 fractional bits
/** The primary image carries only the version (min 0, writer 0). */
export const isoPrimary = (): Uint8Array => seg(0xe2, cat(ISO_ID, new Uint8Array([0, 0, 0, 0])))
/** The gain-map image carries the full single-channel description. */
export function isoGain(max: number): Uint8Array {
  const m = Math.round(max * FRAC)
  const body = [
    0, 0, 0, 0, // min version, writer version
    0x40, // flags: single channel, use base colour space
    ...be32(0), ...be32(1), // base HDR headroom (SDR) = 0 stops
    ...be32(m), ...be32(FRAC), // alternate (HDR) headroom = the map's top
    ...be32(0), ...be32(1), // gain map min (stops)
    ...be32(m), ...be32(FRAC), // gain map max (stops)
    ...be32(1), ...be32(1), // gamma 1
    ...be32(0), ...be32(1), // base offset (SDR)
    ...be32(0), ...be32(1) // alternate offset (HDR)
  ]
  return seg(0xe2, cat(ISO_ID, new Uint8Array(body)))
}

/** The MPF APP2 segment (fixed size, 88 bytes with the marker): two JPEGs, the second `secondaryOffset` bytes after the 'MM' header. */
export function mpf(primaryLength: number, secondaryLength: number, secondaryOffset: number): Uint8Array {
  const b: number[] = [...enc.encode('MPF\0'), 0x4d, 0x4d, 0, 0x2a, ...be32(8)] // big-endian TIFF header, first IFD at 8
  const u16 = (v: number): number[] => [v >> 8, v & 255]
  b.push(...u16(3))
  b.push(...u16(0xb000), ...u16(7), ...be32(4), ...enc.encode('0100')) // MPF version
  b.push(...u16(0xb001), ...u16(4), ...be32(1), ...be32(2)) // number of images
  b.push(...u16(0xb002), ...u16(7), ...be32(32), ...be32(50)) // MP entries: 2 x 16 bytes, at 50 (= 8 + 2 + 3 x 12 + 4)
  b.push(...be32(0)) // no next IFD
  b.push(...be32(0x030000), ...be32(primaryLength), ...be32(0), ...u16(0), ...u16(0)) // primary: baseline MP primary, JPEG
  b.push(...be32(0), ...be32(secondaryLength), ...be32(secondaryOffset), ...u16(0), ...u16(0))
  return seg(0xe2, new Uint8Array(b))
}

/** Where a JPEG's header segments end (the first marker that is not APP0..APP15). */
function headerEnd(b: Uint8Array): number {
  let o = 2
  while (o + 4 <= b.length && b[o] === 0xff && b[o + 1]! >= 0xe0 && b[o + 1]! <= 0xef) o += 2 + ((b[o + 2]! << 8) | b[o + 3]!)
  return o
}

/**
 * Joins the SDR JPEG (already carrying EXIF and its ICC profile) and the gain-map JPEG into one Ultra HDR file. The new
 * segments go after the existing header segments; the gain map gets its own XMP and ISO block in front of its data.
 */
export function assembleUltraHdr(primary: Uint8Array, gain: Uint8Array, max: number): Uint8Array {
  const sec = cat(new Uint8Array([0xff, 0xd8]), gainXmp(max), isoGain(max), gain.subarray(2))
  const xmp = primaryXmp(sec.length), iso = isoPrimary()
  const at = headerEnd(primary)
  const head = cat(primary.subarray(0, at), xmp, iso)
  const mpfLen = mpf(0, 0, 0).length
  const primaryLength = head.length + mpfLen + (primary.length - at)
  // the 'MM' header sits 8 bytes into the MPF segment (marker 2 + length 2 + 'MPF\0' 4); offsets count from it
  const mm = head.length + 8
  return cat(head, mpf(primaryLength, sec.length, primaryLength - mm), primary.subarray(at), sec)
}

/** Reads an Ultra HDR file back: the second JPEG (found through MPF) and the XMP text of each image. Used by the tests and checks. */
export function parseUltraHdr(b: Uint8Array): { gain: Uint8Array; primaryXmp: string; gainXmp: string } | null {
  const xmpOf = (img: Uint8Array): string => {
    for (let o = 2; o + 4 <= img.length && img[o] === 0xff && img[o + 1] !== 0xda; ) {
      const end = o + 2 + ((img[o + 2]! << 8) | img[o + 3]!)
      if (img[o + 1] === 0xe1 && new TextDecoder().decode(img.subarray(o + 4, o + 33)).startsWith('http://ns.adobe.com/xap/1.0/')) return new TextDecoder().decode(img.subarray(o + 33, end))
      o = end
    }
    return ''
  }
  for (let o = 2; o + 4 <= b.length && b[o] === 0xff && b[o + 1] !== 0xda; ) {
    const end = o + 2 + ((b[o + 2]! << 8) | b[o + 3]!)
    if (b[o + 1] === 0xe2 && String.fromCharCode(...b.subarray(o + 4, o + 8)) === 'MPF\0') {
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength), mm = o + 8
      const ifd = mm + dv.getUint32(mm + 4), entries = mm + dv.getUint32(ifd + 2 + 2 * 12 + 8)
      const secStart = mm + dv.getUint32(entries + 16 + 8), secLen = dv.getUint32(entries + 16 + 4)
      const gain = b.subarray(secStart, secStart + secLen)
      return { gain, primaryXmp: xmpOf(b), gainXmp: xmpOf(gain) }
    }
    o = end
  }
  return null
}
