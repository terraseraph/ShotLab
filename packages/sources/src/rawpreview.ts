/**
 * Finds a RAW's embedded JPEG preview with a few small ranged reads, so a remote RAW (20-60 MB) never has to be downloaded
 * just for a thumbnail. Pure: it only needs `read(offset, length)`, so FTP, SFTP, Drive or Dropbox can all use it.
 *
 * Handles TIFF-based RAWs (NEF NRW CR2 ARW SR2 DNG ORF RW2 PEF ERF 3FR IIQ SRW MEF MOS KDC: IFD0, its chain, SubIFDs and,
 * when nothing else turns up, the EXIF IFD), Fujifilm RAF (JPEG offset in the header) and Canon CR3 (PRVW box).
 * ponytail: maker-note-only previews (e.g. Nikon PreviewIFD, Canon CR3 THMB) are not looked at; those files fall back
 * to the caller's full download.
 */
export type RangeReader = (offset: number, length: number) => Promise<Uint8Array>

const HEADER_CAP = 1 << 20 // total bytes spent on reading headers
const FIRST = 256 << 10
const STEP = 64 << 10
const MAX_JPEG = 16 << 20
const SMALL = 3 << 20
const MIN_EDGE = 320

interface Cand {
  offset: number
  length: number
  w?: number
  h?: number
}

const dv = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength)
const ascii = (b: Uint8Array, o: number, n: number): string => String.fromCharCode(...b.subarray(o, o + n))

/** Reads headers through a few cached windows, within a total budget. */
class Window {
  private chunks: { start: number; bytes: Uint8Array }[] = []
  private used = 0
  constructor(
    private read: RangeReader,
    readonly size: number
  ) {}
  async get(off: number, len: number): Promise<Uint8Array> {
    if (!(off >= 0 && len >= 0 && off + len <= this.size)) throw new Error('outside the file')
    for (const c of this.chunks) if (off >= c.start && off + len <= c.start + c.bytes.length) return c.bytes.subarray(off - c.start, off - c.start + len)
    const want = Math.min(Math.max(len, this.chunks.length ? STEP : FIRST), this.size - off)
    if (this.used + want > HEADER_CAP) throw new Error('header too long')
    const bytes = await this.read(off, want)
    this.used += want
    if (bytes.length < len) throw new Error('short read')
    this.chunks.push({ start: off, bytes })
    return bytes.subarray(0, len)
  }
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 7: 1, 13: 4 }

async function tiffCandidates(w: Window): Promise<{ cands: Cand[]; orientation: number } | null> {
  const head = await w.get(0, 8)
  if (head[0] !== head[1] || (head[0] !== 0x49 && head[0] !== 0x4d)) return null
  const le = head[0] === 0x49
  const cands: Cand[] = []
  let orientation = 1
  const todo = [dv(head).getUint32(4, le)]
  const late: number[] = []
  const seen = new Set<number>()
  for (let guard = 0; guard < 12; guard++) {
    let off = todo.shift()
    if (off === undefined) {
      // Only now try the EXIF IFD: usually it holds no previews.
      if (cands.length || !late.length) break
      todo.push(...late.splice(0))
      continue
    }
    if (!off || seen.has(off)) continue
    seen.add(off)
    try {
      const n = dv(await w.get(off, 2)).getUint16(0, le)
      if (!n || n > 512) continue
      const b = await w.get(off + 2, n * 12 + 4)
      const v = dv(b)
      const tags = new Map<number, number>() // tag -> entry offset
      for (let i = 0; i < n; i++) tags.set(v.getUint16(i * 12, le), i * 12)
      const nums = async (tag: number): Promise<number[]> => {
        const e = tags.get(tag)
        if (e === undefined) return []
        const sz = TYPE_SIZE[v.getUint16(e + 2, le)]
        const count = v.getUint32(e + 4, le)
        if (!sz || count > 16) return []
        const total = sz * count
        const data = total <= 4 ? b.subarray(e + 8, e + 8 + total) : await w.get(v.getUint32(e + 8, le), total)
        const d = dv(data)
        return Array.from({ length: count }, (_, i) => (sz === 1 ? data[i]! : sz === 2 ? d.getUint16(i * 2, le) : d.getUint32(i * 4, le)))
      }
      const one = async (tag: number): Promise<number | undefined> => (await nums(tag))[0]
      if (seen.size === 1) orientation = (await one(0x112)) ?? 1
      const dims = { w: await one(0x100), h: await one(0x101) }
      const jpegAt = await one(0x201)
      const jpegLen = await one(0x202)
      if (jpegAt && jpegLen) cands.push({ offset: jpegAt, length: jpegLen, ...dims })
      // Panasonic RW2: JpgFromRaw is an UNDEFINED value whose count is the JPEG's length.
      const rw2 = tags.get(0x2e)
      if (rw2 !== undefined && v.getUint16(rw2 + 2, le) === 7 && v.getUint32(rw2 + 4, le) > 1000) cands.push({ offset: v.getUint32(rw2 + 8, le), length: v.getUint32(rw2 + 4, le) })
      // A JPEG stored as one strip (compression 6/7) of an RGB/YCbCr image; lossless-JPEG raw data is neither.
      const comp = await one(0x103)
      const photo = await one(0x106)
      const so = await nums(0x111)
      const sc = await nums(0x117)
      if ((comp === 6 || comp === 7) && (photo === 2 || photo === 6) && so.length === 1 && sc.length === 1) cands.push({ offset: so[0]!, length: sc[0]!, ...dims })
      todo.push(...(await nums(0x14a)))
      const exif = await one(0x8769)
      if (exif) late.push(exif)
      off = v.getUint32(n * 12 + 0, le)
      if (off) todo.push(off)
    } catch {
      // A broken or far-away IFD: use what the others gave.
    }
  }
  return { cands, orientation }
}

async function rafCandidate(w: Window): Promise<Cand[]> {
  const v = dv(await w.get(0, 92))
  return [{ offset: v.getUint32(84, false), length: v.getUint32(88, false) }]
}

/** Canon CR3 (ISO-BMFF): top-level boxes until the uuid box that holds PRVW (a ~1620 px JPEG). */
async function cr3Candidate(w: Window): Promise<Cand[]> {
  const PRVW_UUID = 'eaf42b5e1c984b88b9fbb7dc406e4d16'
  let off = 0
  for (let i = 0; i < 24 && off + 16 <= w.size; i++) {
    const h = await w.get(off, 16)
    const v = dv(h)
    let size = v.getUint32(0, false)
    if (size === 1) size = v.getUint32(8, false) * 2 ** 32 + v.getUint32(12, false)
    else if (size === 0) size = w.size - off
    if (size < 8) break
    if (ascii(h, 4, 4) === 'uuid' && size >= 8 + 16 + 24) {
      const body = await w.get(off + 8, 16 + 24)
      if (Array.from(body.subarray(0, 16), (x) => x.toString(16).padStart(2, '0')).join('') === PRVW_UUID) {
        const at = ascii(body, 0, body.length).indexOf('PRVW', 16)
        if (at < 4) return []
        // PRVW: size, 'PRVW', 0, u16 1, u16 width, u16 height, u16 1, u32 JPEG size, JPEG.
        const box = off + 8 + at - 4
        const inner = dv(await w.get(box + 8, 16))
        return [{ offset: box + 24, length: inner.getUint32(12, false), w: inner.getUint16(6, false), h: inner.getUint16(8, false) }]
      }
    }
    off += size
  }
  return []
}

/** Candidates in the order to try: the smallest that is at least 320 px, then the largest of unknown size under 3 MB, then the rest. */
function rank(cands: Cand[], size: number): Cand[] {
  const ok = cands.filter((c) => c.length >= 1000 && c.length <= MAX_JPEG && c.offset + c.length <= size)
  const big = (c: Cand): boolean => !!c.w && !!c.h && Math.max(c.w, c.h) >= MIN_EDGE
  const known = ok.filter(big).sort((a, b) => Math.max(a.w!, a.h!) - Math.max(b.w!, b.h!))
  const unknown = ok.filter((c) => !c.w || !c.h).sort((a, b) => b.length - a.length)
  const rest = ok.filter((c) => !known.includes(c)).sort((a, b) => b.length - a.length)
  return [...new Set([...known, ...unknown.filter((c) => c.length <= SMALL), ...rest])]
}

/** Where the preview JPEG is, best first (at most 3 candidates). Null for an unknown format or when none is found. */
export async function findRawPreviews(read: RangeReader, size: number): Promise<{ previews: { offset: number; length: number }[]; orientation: number } | null> {
  const w = new Window(read, size)
  const head = await w.get(0, Math.min(size, 12)).catch(() => null)
  if (!head || head.length < 12) return null
  let cands: Cand[] = []
  let orientation = 1
  if (ascii(head, 0, 8) === 'FUJIFILM') cands = await rafCandidate(w)
  else if (ascii(head, 4, 4) === 'ftyp' && ascii(head, 8, 4) === 'crx ') cands = await cr3Candidate(w)
  else {
    const t = await tiffCandidates(w)
    if (!t) return null
    cands = t.cands
    orientation = t.orientation
  }
  const previews = rank(cands, size).slice(0, 3)
  return previews.length ? { previews, orientation } : null
}

/**
 * The preview's JPEG bytes and the RAW's EXIF orientation (1-8; the JPEG may carry its own), or null (unknown format, no
 * preview, or the bytes aren't a JPEG). `size` is the file's size, from the listing.
 */
export async function readRawPreview(read: RangeReader, size: number): Promise<{ jpeg: Uint8Array; orientation: number } | null> {
  const found = await findRawPreviews(read, size).catch(() => null)
  if (!found) return null
  for (const p of found.previews) {
    const jpeg = await read(p.offset, p.length)
    if (jpeg.length === p.length && jpeg[0] === 0xff && jpeg[1] === 0xd8) return { jpeg, orientation: found.orientation }
  }
  return null
}
