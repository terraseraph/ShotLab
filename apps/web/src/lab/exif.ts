/** Camera facts shown beside a photo. Missing fields stay undefined and are hidden. */
export interface Camera {
  make?: string
  model?: string
  lens?: string
  /** Seconds. */
  shutter?: number
  /** f-number. */
  aperture?: number
  iso?: number
  /** mm. */
  focal?: number
  /** Capture time, "2026-11-03 14:22:10". */
  date?: string
}

const TYPE_BYTES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 }
interface Entry {
  type: number
  count: number
  /** Absolute offset of the value (inline values sit in the entry itself). */
  at: number
}

/** EXIF of a JPEG from its first bytes (the APP1 segment comes before the image data). Unreadable -> {}. */
export function readJpegExif(b: Uint8Array): Camera {
  if (b[0] !== 0xff || b[1] !== 0xd8) return {}
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let o = 2; o + 4 <= b.length && b[o] === 0xff; ) {
    const marker = b[o + 1]!
    if (marker === 0xda) break // start of the image data: no EXIF after this
    if (marker === 0xe1 && String.fromCharCode(...b.subarray(o + 4, o + 10)) === 'Exif\0\0') return tiff(d, o + 10)
    o += 2 + d.getUint16(o + 2)
  }
  return {}
}

/** The TIFF block at `t` (offsets inside it are relative to `t`). Stops quietly at the first value it cannot read. */
function tiff(d: DataView, t: number): Camera {
  const out: Camera = {}
  try {
    const le = d.getUint16(t) === 0x4949
    const u16 = (o: number) => d.getUint16(o, le)
    const u32 = (o: number) => d.getUint32(o, le)
    const ifd = (off: number): Map<number, Entry> => {
      const m = new Map<number, Entry>()
      for (let i = 0, n = u16(t + off); i < n; i++) {
        const e = t + off + 2 + i * 12
        const type = u16(e + 2), count = u32(e + 4)
        m.set(u16(e), { type, count, at: (TYPE_BYTES[type] ?? 0) * count <= 4 ? e + 8 : t + u32(e + 8) })
      }
      return m
    }
    const text = (m: Map<number, Entry>, tag: number): string | undefined => {
      const e = m.get(tag)
      if (!e) return undefined
      let s = ''
      for (let i = 0; i < Math.min(e.count, 200); i++) s += String.fromCharCode(d.getUint8(e.at + i))
      return s.replace(/\0[\s\S]*$/, '').trim() || undefined
    }
    const rat = (m: Map<number, Entry>, tag: number): number | undefined => {
      const e = m.get(tag)
      const den = e ? u32(e.at + 4) : 0
      return den ? u32(e!.at) / den : undefined
    }

    const zero = ifd(u32(t + 4))
    const exif = zero.has(0x8769) ? ifd(u32(zero.get(0x8769)!.at)) : new Map<number, Entry>()
    out.make = text(zero, 0x010f)
    out.model = text(zero, 0x0110)
    out.lens = text(exif, 0xa434)
    out.shutter = rat(exif, 0x829a)
    out.aperture = rat(exif, 0x829d)
    out.focal = rat(exif, 0x920a)
    const iso = exif.get(0x8827)
    if (iso) out.iso = iso.type === 4 ? u32(iso.at) : u16(iso.at)
    out.date = text(exif, 0x9003)?.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')
  } catch {
    // Truncated or corrupt: keep what was read.
  }
  return out
}

/** "1/250 s" for fast speeds (when the value is a clean 1/n), else "2 s" or "0.4 s". */
function shutterText(t: number): string {
  const n = Math.round(1 / t)
  return t < 0.5 && Math.abs(1 / n - t) <= t * 0.02 ? `1/${n} s` : `${+t.toPrecision(2)} s`
}

/** "1/250 s · f/2.8 · ISO 400 · 35 mm" (only the parts that are known). */
export function exposureText(c: Camera): string {
  const parts: string[] = []
  if (c.shutter) parts.push(shutterText(c.shutter))
  if (c.aperture) parts.push(`f/${+c.aperture.toFixed(1)}`)
  if (c.iso) parts.push(`ISO ${Math.round(c.iso)}`)
  if (c.focal) parts.push(`${+c.focal.toFixed(1)} mm`)
  return parts.join(' · ')
}

/** "Canon EOS R5": the make goes in front unless the model already names it. */
export function cameraName(c: Camera): string {
  const brand = (c.make ?? '').split(/\s+/)[0] ?? ''
  if (!c.model) return c.make ?? ''
  return brand && !c.model.toUpperCase().includes(brand.toUpperCase()) ? `${brand} ${c.model}` : c.model
}

/** One line for a header: camera, lens, exposure. */
export function cameraLine(c: Camera): string {
  return [cameraName(c), c.lens, exposureText(c)].filter(Boolean).join(' · ')
}

const check = (ok: unknown, what: string): void => {
  if (!ok) throw new Error(`EXIF self-check failed: ${what}`)
}

/** Builds a tiny little-endian JPEG with EXIF and checks the parser and formatting. Throws if anything is off. */
export function exifSelfCheck(): void {
  const b = new Uint8Array(256), dv = new DataView(b.buffer)
  const T = 12 // the TIFF block: after FFD8, FFE1, the length (214) and "Exif\0\0"
  const rel = (abs: number) => abs - T
  const bytes = (at: number, s: string) => b.set([...s].map((c) => c.charCodeAt(0)), at)
  const entry = (at: number, tag: number, type: number, count: number, v: number) => {
    dv.setUint16(at, tag, true)
    dv.setUint16(at + 2, type, true)
    dv.setUint32(at + 4, count, true)
    if (type === 3) dv.setUint16(at + 8, v, true)
    else dv.setUint32(at + 8, v, true)
  }
  b.set([0xff, 0xd8, 0xff, 0xe1, 0, 214, 0x45, 0x78, 0x69, 0x66, 0, 0], 0)
  b.set([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0], T)
  // IFD0 at T+8: Make, Model, pointer to the Exif IFD. Values follow at 62 and 68.
  dv.setUint16(T + 8, 3, true)
  entry(T + 10, 0x010f, 2, 6, rel(62)); bytes(62, 'Canon\0')
  entry(T + 22, 0x0110, 2, 13, rel(68)); bytes(68, 'Canon EOS R5\0')
  entry(T + 34, 0x8769, 4, 1, rel(82))
  // Exif IFD at 82: ExposureTime 1/250, FNumber 28/10, ISO 400, FocalLength 35/1, DateTimeOriginal, LensModel.
  dv.setUint16(82, 6, true)
  entry(84, 0x829a, 5, 1, rel(194)); dv.setUint32(194, 1, true); dv.setUint32(198, 250, true)
  entry(96, 0x829d, 5, 1, rel(202)); dv.setUint32(202, 28, true); dv.setUint32(206, 10, true)
  entry(108, 0x8827, 3, 1, 400)
  entry(120, 0x920a, 5, 1, rel(210)); dv.setUint32(210, 35, true); dv.setUint32(214, 1, true)
  entry(132, 0x9003, 2, 20, rel(173)); bytes(173, '2026:11:03 14:22:10\0')
  entry(144, 0xa434, 2, 13, rel(160)); bytes(160, 'RF 35mm F1.8\0')

  const c = readJpegExif(b.subarray(0, 218))
  check(c.make === 'Canon' && c.model === 'Canon EOS R5', 'make and model')
  check(c.lens === 'RF 35mm F1.8', 'lens')
  check(c.shutter === 1 / 250 && c.aperture === 2.8 && c.iso === 400 && c.focal === 35, 'exposure values')
  check(c.date === '2026-11-03 14:22:10', 'date')
  check(exposureText(c) === '1/250 s · f/2.8 · ISO 400 · 35 mm', `exposure text (${exposureText(c)})`)
  check(cameraLine(c) === 'Canon EOS R5 · RF 35mm F1.8 · 1/250 s · f/2.8 · ISO 400 · 35 mm', 'camera line')
  check(cameraName({ make: 'SONY', model: 'ILCE-7M4' }) === 'SONY ILCE-7M4', 'make added when missing from model')
  check(exposureText({ shutter: 0.4, aperture: 4 }) === '0.4 s · f/4', 'slow shutter and whole f-number')
  check(JSON.stringify(readJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))) === '{}', 'no EXIF gives nothing')
  check(JSON.stringify(readJpegExif(new Uint8Array([1, 2, 3]))) === '{}', 'not a JPEG gives nothing')
}
