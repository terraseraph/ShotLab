import { analyse, rec2020ToSrgb, srgbToLinear, type GradeStats, type Sampler } from '@shotlab/grade'
import { browserCanShow } from '@shotlab/sources'
import { entry, fileKey, source } from './library'
import { rawDevelop, rawInfo } from './raw/raw'
import * as ai from './ai/ai'
import { aiModelFor } from './ai/plan'
import { SCUNET, type AiModelId } from './ai/model'
import { heicToJpeg, isHeic } from './heic'
import { aiMemoryNeeded, memoryBudget, photoMemoryNeeded, setSlowFull, workEdge } from './device'

/** 8-bit sRGB code value -> 16-bit linear, the same linearisation ShotDrop applies to JPEGs. */
const LIN16 = new Uint16Array(256).map((_, i) => Math.round(Math.min(1, srgbToLinear(i / 255)) * 65535))

export interface Linear16 {
  width: number
  height: number
  raw: boolean
  /** Linear RGB, 3 values per pixel, 0..65535, which stand for 0..headroom (see below). */
  data: Uint16Array
  /** What 65535 stands for: 1 (default, nothing above white; JPEGs and old RAW edits) or HEADROOM for a RAW's new edits. */
  headroom?: number
}

/**
 * The colour space of a working image: 1 (linear Rec.2020) when it has headroom, i.e. a RAW on the new pipeline (the decoder is
 * told both with one flag), else 0 (linear sRGB). Everything that handles a Linear16 keeps headroom already, so space follows it.
 */
export const spaceOf = (img: { headroom?: number }): 0 | 1 => ((img.headroom ?? 1) > 1 ? 1 : 0)

/**
 * The headroom this photo develops at: HEADROOM for a RAW whose edits all came with the headroom pipeline (or that has
 * none yet), else 1 (see edits.headroomOf). JPEG, PNG and HEIC are always 1, so they stay pixel-identical.
 */
export async function headroomFor(id: number): Promise<number> {
  // (edits is loaded on demand: it reads window / build globals when imported)
  return entry(id).photo.kind === 'raw' ? (await import('./edits')).headroomOf(id) : 1
}

/** Display-ish linear sRGB, clamped to 0..1, at image pixels of a Linear16 (for the spot / match readers): headroom applied, Rec.2020 converted. */
export function linearSampler(img: Linear16): Sampler {
  const k = (img.headroom ?? 1) / 65535, wide = spaceOf(img), t = new Float32Array(3)
  return (x, y, o) => {
    const i = (Math.min(img.height - 1, Math.max(0, Math.floor(y))) * img.width + Math.min(img.width - 1, Math.max(0, Math.floor(x)))) * 3
    t[0] = img.data[i]! * k
    t[1] = img.data[i + 1]! * k
    t[2] = img.data[i + 2]! * k
    if (wide) rec2020ToSrgb(t[0], t[1], t[2], t)
    for (let c = 0; c < 3; c++) o[c] = Math.min(1, Math.max(0, t[c]!))
  }
}

async function bitmap(id: number): Promise<ImageBitmap> {
  const { photo } = entry(id)
  if (photo.kind === 'video') throw new Error('Video editing comes in a later phase.')
  if (isHeic(photo.name)) return createImageBitmap(await heicToJpeg(await source().read(photo)), { imageOrientation: 'from-image' })
  if (!browserCanShow(photo.name)) throw new Error(`This browser can't decode ${photo.name.split('.').pop()?.toUpperCase()} yet.`)
  const blob = await source().read(photo)
  return createImageBitmap(blob, { imageOrientation: 'from-image' })
}

/** A RAW, developed in the worker: half size (binned) when that reaches `edge`, else full size (demosaiced). */
async function decodeRaw(id: number, edge: number, headroom: number): Promise<Linear16> {
  const src = source()
  const { photo } = entry(id)
  const blob = await src.read(photo)
  const key = fileKey(src, photo)
  const info = await rawInfo(key, blob)
  const halfLong = Math.max(info.width, info.height) / (info.cfa === 'xtrans' ? 3 : 2)
  const half = edge <= halfLong
  const t0 = performance.now()
  const img = await rawDevelop(key, blob, half, true, headroom > 1)
  // A full develop slower than 2.5 s (measured: ~1.8-3.6 s for 21 MP here) sends later photos back to binning at 2048.
  if (!half && edge !== Infinity) setSlowFull(performance.now() - t0 > 2500)
  return shrinkLinear({ ...img, raw: true, headroom }, edge)
}

/** Box-filter downscale of linear 16-bit RGB so the long edge is at most `edge` (averaging in linear light). */
export function shrinkLinear(img: Linear16, edge: number): Linear16 {
  const k = Math.max(img.width, img.height) / edge
  if (!(k > 1)) return img
  const width = Math.max(1, Math.round(img.width / k)), height = Math.max(1, Math.round(img.height / k))
  const sx = img.width / width, sy = img.height / height
  const data = new Uint16Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy))
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx))
      let r = 0, g = 0, b = 0
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * img.width + x0) * 3
        for (let xx = x0; xx < x1; xx++, i += 3) {
          r += img.data[i]!
          g += img.data[i + 1]!
          b += img.data[i + 2]!
        }
      }
      const n = (y1 - y0) * (x1 - x0), o = (y * width + x) * 3
      data[o] = r / n
      data[o + 1] = g / n
      data[o + 2] = b / n
    }
  }
  return { width, height, raw: img.raw, data, headroom: img.headroom }
}

/** Bilinear enlargement of linear 16-bit RGB to `width` x `height` (the AI preview is computed smaller than a 3072 px working image). */
export function upscaleLinear(img: Linear16, width: number, height: number): Linear16 {
  if (img.width === width && img.height === height) return img
  const data = new Uint16Array(width * height * 3), sx = img.width / width, sy = img.height / height
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(img.height - 1, (y + 0.5) * sy - 0.5)), y0 = Math.floor(fy), y1 = Math.min(img.height - 1, y0 + 1), ty = fy - y0
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(img.width - 1, (x + 0.5) * sx - 0.5)), x0 = Math.floor(fx), x1 = Math.min(img.width - 1, x0 + 1), tx = fx - x0
      for (let c = 0; c < 3; c++) {
        const a = img.data[(y0 * img.width + x0) * 3 + c]!, b = img.data[(y0 * img.width + x1) * 3 + c]!
        const d = img.data[(y1 * img.width + x0) * 3 + c]!, e = img.data[(y1 * img.width + x1) * 3 + c]!
        data[(y * width + x) * 3 + c] = a + (b - a) * tx + (d - a) * ty + (a - b - d + e) * tx * ty
      }
    }
  }
  return { ...img, width, height, data }
}

/** A bitmap drawn at `width` x `height` (smoothed) as 16-bit linear RGB; the JPEG / PNG / WebP side of decodeLinear. */
export function bitmapLinear(bmp: ImageBitmap, width: number, height: number): Uint16Array {
  const c = new OffscreenCanvas(width, height)
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('Canvas 2D is not available')
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'high'
  g.drawImage(bmp, 0, 0, width, height)
  const px = g.getImageData(0, 0, width, height).data
  const data = new Uint16Array(width * height * 3)
  for (let i = 0, o = 0; i < px.length; i += 4, o += 3) {
    data[o] = LIN16[px[i]!]!
    data[o + 1] = LIN16[px[i + 1]!]!
    data[o + 2] = LIN16[px[i + 2]!]!
  }
  return data
}

/** Decode a photo to linear 16-bit RGB, scaled so its long edge is at most `edge` (Infinity = full size). */
export async function decodeLinear(id: number, edge = Infinity, signal?: AbortSignal, headroom?: number): Promise<Linear16> {
  if (entry(id).photo.kind === 'raw') return decodeRaw(id, edge, headroom ?? (await headroomFor(id)))
  const bmp = await bitmap(id)
  try {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const k = Math.min(1, edge / Math.max(bmp.width, bmp.height))
    const width = Math.max(1, Math.round(bmp.width * k))
    const height = Math.max(1, Math.round(bmp.height * k))
    const data = bitmapLinear(bmp, width, height)
    return { width, height, raw: false, data, headroom: 1 }
  } finally {
    bmp.close()
  }
}

/**
 * The binary working image for parseWorking: 'SDW2' = u32 width, u32 height, u32 raw, f32 headroom, u32 space (0 = sRGB,
 * 1 = Rec.2020, see spaceOf), then u16 LE linear RGB (65535 = headroom). The old 'SDW1' (16-byte header, headroom 1)
 * still parses.
 */
export function toSdw2(img: Linear16): ArrayBuffer {
  const buf = new ArrayBuffer(24 + img.data.length * 2)
  const dv = new DataView(buf)
  ;[83, 68, 87, 50].forEach((c, i) => dv.setUint8(i, c))
  dv.setUint32(4, img.width, true)
  dv.setUint32(8, img.height, true)
  dv.setUint32(12, img.raw ? 1 : 0, true)
  dv.setFloat32(16, img.headroom ?? 1, true)
  dv.setUint32(20, spaceOf(img), true)
  new Uint16Array(buf, 24).set(img.data) // little-endian on every platform browsers run on
  return buf
}
/** The old name, kept for callers that still say SDW1: it now writes SDW2. */
export const toSdw1 = toSdw2

// The working image of the last few photos, so flipping back and forth and auto/match don't decode again.
// (keyed by photo and headroom: the same photo can be developed both ways, e.g. an old edit and a new one)
const working = new Map<string, Promise<Linear16>>()
// (3072 px is ~38-57 MB each, so desktops keep 4, not 6)
const KEEP = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 3 : 4
const stats = new Map<number, GradeStats>()

/** The fast first working image of a RAW: binned and shrunk to this size, on every device (desktops upgrade later). */
export const WORK_BASE = 2048

export async function workingImage(id: number): Promise<Linear16> {
  const h = await headroomFor(id), k = `${id}:${h}`
  let p = working.get(k)
  if (!p) {
    // A RAW opens at the quick size; upgradeWorking swaps in the bigger one on desktops. Other files decode at once.
    p = decodeLinear(id, entry(id).photo.kind === 'raw' ? WORK_BASE : workEdge(), undefined, h)
    working.set(k, p)
    p.catch(() => working.delete(k))
    // Each is ~19 MB at 2048 px (16-bit RGB): phones keep fewer.
    while (working.size > KEEP) working.delete(working.keys().next().value!)
  }
  return p
}

/**
 * Whether a working image of long edge `have` should be replaced by a `want` px one: only when the wanted size is
 * bigger and the photo itself has more pixels than what we have (a small RAW or a phone never upgrades).
 */
export function wantsUpgrade(have: number, want: number, photoLong: number): boolean {
  return want > have * 1.05 && photoLong > have * 1.05
}

/**
 * Desktop only: develops a RAW fully (no binning) and shrinks it to workEdge(), then puts it in the cache in place of the
 * quick one. Resolves true when the cache now holds the bigger image; false when there was nothing to do, it was aborted
 * (photo changed) or the photo went elsewhere meanwhile. The develop time also feeds the slow-machine fallback.
 */
export async function upgradeWorking(id: number, signal?: AbortSignal): Promise<boolean> {
  if (entry(id).photo.kind !== 'raw') return false
  const h = await headroomFor(id), k = `${id}:${h}`
  const cur = await workingImage(id)
  const want = workEdge(), have = Math.max(cur.width, cur.height)
  if (signal?.aborted || want <= WORK_BASE) return false
  const info = await rawInfo(fileKey(source(), entry(id).photo), await source().read(entry(id).photo))
  if (!wantsUpgrade(have, want, Math.max(info.width, info.height))) return false
  const bigger = await decodeLinear(id, want, signal, h)
  // still the cached one (not evicted), and the user hasn't moved on
  if (signal?.aborted || !working.has(k)) return false
  working.set(k, Promise.resolve(bigger))
  return true
}

export async function statsOf(id: number): Promise<GradeStats> {
  let s = stats.get(id)
  if (!s) {
    const w = await workingImage(id)
    // display stats: values above white (a headroom image) count as white
    const lin = new Float32Array(w.data.length), k = (w.headroom ?? 1) / 65535
    const wide = spaceOf(w), o = new Float32Array(3)
    for (let i = 0; i < lin.length; i += 3) {
      let r = w.data[i]! * k, g = w.data[i + 1]! * k, b = w.data[i + 2]! * k
      if (wide) {
        // Rec.2020 -> sRGB (the stats describe what is shown); negatives, outside sRGB, count as 0
        rec2020ToSrgb(r, g, b, o)
        ;[r, g, b] = [o[0]!, o[1]!, o[2]!]
      }
      lin[i] = Math.min(1, Math.max(0, r))
      lin[i + 1] = Math.min(1, Math.max(0, g))
      lin[i + 2] = Math.min(1, Math.max(0, b))
    }
    s = analyse(lin)
    stats.set(id, s)
  }
  return s
}

// ---- AI Denoise (lab/ai): the photo's AI result blended with its plain develop by Amount

/** Which model AI Denoise uses for this photo (see ai/plan.aiModelFor), or null when it can't run (video, unreadable file). */
const models = new Map<string, AiModelId | null>()
export async function aiModelOf(id: number): Promise<AiModelId | null> {
  const src = source()
  const { photo } = entry(id)
  const fk = fileKey(src, photo)
  if (models.has(fk)) return models.get(fk)!
  let m: AiModelId | null
  try {
    m = aiModelFor(photo.kind === 'raw' ? 'raw' : photo.kind === 'video' ? 'video' : 'image', photo.kind === 'raw' ? (await rawInfo(fk, await src.read(photo))).cfa : null)
  } catch {
    return null // a RAW that can't be read: not remembered, it may be fine next time
  }
  models.set(fk, m)
  return m
}

/** Whether AI Denoise can run on this photo (Bayer RAWs: RawNIND; JPEG, PNG, WebP, HEIC and other RAWs: SCUNet). */
export async function aiSupported(id: number): Promise<boolean> {
  return (await aiModelOf(id)) !== null
}

/** Whether AI Denoise on this photo looks like it fits this device's memory (phones: large photos may not). */
export async function aiFits(id: number): Promise<{ fits: boolean; needed: number; budget: number }> {
  const src = source()
  const { photo } = entry(id)
  const size = photo.kind === 'raw' ? await rawInfo(fileKey(src, photo), await src.read(photo)) : await (await import('./detail')).fullSizeOf(id, await workingImage(id)).then((s) => ({ width: s.w, height: s.h }))
  const needed = (await aiModelOf(id)) === 'scunet' ? photoMemoryNeeded(size.width, size.height) : aiMemoryNeeded(size.width, size.height), budget = memoryBudget()
  return { fits: needed <= budget, needed, budget }
}

/** The key results, state and the OPFS cache are filed under: the file, plus the model when it isn't RawNIND (call aiModelOf first). */
export function aiKey(id: number): string {
  const fk = fileKey(source(), entry(id).photo)
  return models.get(fk) === 'scunet' ? `${fk}~scunet${SCUNET.format}` : fk
}

/** Starts AI Denoise for a photo (a no-op if its result exists or is coming): RAWs go to the model as files, other pictures as the full-size decode. */
function startAi(id: number, headroom: number, plain?: Linear16): Promise<Linear16> {
  const key = aiKey(id), scunet = models.get(fileKey(source(), entry(id).photo)) === 'scunet'
  return source().read(entry(id).photo).then((f) =>
    ai.denoise(key, f, headroom, scunet
      ? () => (plain ? Promise.resolve({ ...plain, data: plain.data.slice() }) : decodeLinear(id, Infinity, undefined, headroom))
      : undefined, scunet ? ai.fullSlot(key) : key)
  )
}

/**
 * The photo model's result at working size (SCUNet sees the working image, not the 20 MP photo: seconds, not minutes). Kept under
 * its own key, which holds the size; the state is shown under the photo's key. RawNIND keeps its one full-size run (see aiWorkingImage).
 */
function startPreview(id: number, plain: Linear16): Promise<Linear16> {
  const key = aiKey(id), pk = previewKey(key, plain)
  return source().read(entry(id).photo).then((f) => ai.denoise(pk, f, plain.headroom ?? 1, () => Promise.resolve(previewInput(plain)), key))
}
/** The model's preview input: the working image, at most PREVIEW_EDGE (tiles cost ~1.4 s each on a desktop GPU: 35 at 3072, 15 at 2048). */
export const PREVIEW_EDGE = 2048
const previewInput = (plain: Linear16): Linear16 => {
  const s = shrinkLinear(plain, PREVIEW_EDGE)
  return s === plain ? { ...plain, data: plain.data.slice() } : s
}
const previewKey = (key: string, plain: Linear16): string => `${key}@${Math.min(PREVIEW_EDGE, Math.max(plain.width, plain.height))}`

// The AI result shrunk to working size, per photo, so an Amount change only re-blends working-size pixels.
const aiWork = new Map<string, Linear16>()
const hk = (key: string, h: number): string => (h > 1 ? `${key}#${h}w` : key)

/** The working image with AI Denoise at `amount`, or null while its result isn't ready (then it's started). */
export async function aiWorkingImage(id: number, amount: number, start = true): Promise<Linear16 | null> {
  const plain = await workingImage(id)
  const model = await aiModelOf(id)
  if (!model) return null
  // keyed by size too: the plain image can be the quick one or the upgraded one, and blend needs equal sizes
  const key = aiKey(id), h = plain.headroom ?? 1, edge = Math.max(plain.width, plain.height), wk = `${hk(key, h)}@${edge}`
  if (model === 'scunet') {
    const hit = ai.resultOf(previewKey(key, plain), h)
    if (!hit) {
      if (start) void startPreview(id, plain).catch(() => undefined)
      return null
    }
    return ai.blend(plain, upscaleLinear(hit, plain.width, plain.height), amount)
  }
  let small = aiWork.get(wk)
  if (!small) {
    const full = ai.resultOf(key, h)
    if (!full) {
      // Started automatically only when it fits this device (or the user said to try anyway).
      if (start && (ai.isAllowed(key) || (await aiFits(id)).fits)) void startAi(id, h).catch(() => undefined)
      return null
    }
    small = shrinkLinear(full, edge)
    aiWork.set(wk, small)
    while (aiWork.size > 8) aiWork.delete(aiWork.keys().next().value!)
  }
  return ai.blend(plain, small, amount)
}

/** Full size, for export and the full-size zoom: the AI result (computed now if it isn't cached; progress under `ai.fullSlot`, stoppable with `ai.cancel`) blended into `plain` by `amount`. */
export async function aiFullImage(id: number, plain: Linear16, amount: number): Promise<Linear16> {
  if (!(await aiModelOf(id))) return plain
  const full = await startAi(id, plain.headroom ?? 1, plain)
  return ai.blend(plain, full, amount, true)
}
