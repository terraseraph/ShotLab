import { BASE_JPEG, BASE_RAW, geoView, prepare, type GeoView, type Recipe } from '@shotlab/grade'
import { GradeGL, strokeMask } from '@shotlab/grade/gl'
import { headerSize } from './imagesize'
import { bitmapLinear, aiKey, aiModelOf, aiWorkingImage, shrinkLinear, workingImage, type Linear16 } from './decode'
import { detailBudget } from './device'
import { entry, fileKey, source } from './library'
import { rawInfo, rawRegion } from './raw/raw'
import * as ai from './ai/ai'
import { heicToJpeg, isHeic } from './heic'
import { blocksFor, MAX_REGION_BLOCKS, type Rect } from './ai/plan'
import { ensureSeg, recipeNeedsSeg } from './segment'
import { apronFor, crop, gpuLimits, sourceRect, toWorking } from './tiles'

/**
 * Full-detail zoom. The editor grades a 2048 px working image; zoomed past that it would only magnify pixels. This
 * develops just the visible part of the photo from the full-size file, with the same machinery as tiled export
 * (GradeGL.setTile: spots, radials, areas, vignette and crop stay in whole-photo coordinates; clarity and glow sample the
 * shared whole-photo blur), and hands back a canvas to lay over the preview.
 */

// ---- the maths (pure, tested in detail.test.ts)

export interface Zoom {
  s: number
  x: number
  y: number
}
/** x0, y0, x1, y1 in the output's normalised coordinates (0..1, y down). */
export type Rect4 = [number, number, number, number]

/** Where the photo sits in an unzoomed stage of `box`: the largest `aspect` (w / h) rectangle that fits (object-fit: contain). */
export function fitSize(box: { w: number; h: number }, aspect: number): { w: number; h: number } {
  return box.w / box.h > aspect ? { w: box.h * aspect, h: box.h } : { w: box.w, h: box.w / aspect }
}

/**
 * The part of the output the stage shows, normalised to the output. The zoomed layer is drawn with
 * translate(x, y) scale(s) about its centre, so a stage point p (from the centre) shows the layer point (p - (x, y)) / s.
 */
export function visibleRect(box: { w: number; h: number }, fit: { w: number; h: number }, z: Zoom): Rect4 {
  const cl = (v: number): number => Math.min(1, Math.max(0, v))
  return [
    cl(((-box.w / 2 - z.x) / z.s + fit.w / 2) / fit.w),
    cl(((-box.h / 2 - z.y) / z.s + fit.h / 2) / fit.h),
    cl(((box.w / 2 - z.x) / z.s + fit.w / 2) / fit.w),
    cl(((box.h / 2 - z.y) / z.s + fit.h / 2) / fit.h)
  ]
}

/** Layer-box (left, top, width, height in unzoomed stage pixels) of a normalised output rect, to lay a canvas over the preview. */
export function layerBox(box: { w: number; h: number }, fit: { w: number; h: number }, r: Rect4): [number, number, number, number] {
  return [(box.w - fit.w) / 2 + r[0] * fit.w, (box.h - fit.h) / 2 + r[1] * fit.h, (r[2] - r[0]) * fit.w, (r[3] - r[1]) * fit.h]
}

/**
 * Whether a full-detail region would show anything new: the screen is magnifying the working image (more device pixels
 * across the photo than it has) and the photo's full size is bigger than the working image.
 */
export function wantsDetail(a: { fitW: number; s: number; dpr: number; workW: number; fullW: number }): boolean {
  return a.fitW * a.s * a.dpr > a.workW * 1.02 && a.fullW > a.workW * 1.05
}

/** A RAW's size once turned upright: the decoder reports the sensor's, the working image is upright. */
export function uprightSize(info: { width: number; height: number }, work: { width: number; height: number }): { w: number; h: number } {
  return info.width > info.height !== work.width > work.height ? { w: info.height, h: info.width } : { w: info.width, h: info.height }
}

export interface DetailPlan {
  /** The output rect in full-size output pixels (whole numbers), and the same normalised to the output. */
  out: [number, number, number, number]
  norm: Rect4
  /** Pixels per full-size pixel of what is rendered (1 = full resolution; less when the region is bigger than the budget). */
  k: number
  /** Rendered canvas size. */
  tw: number
  th: number
  /** Source pixels (x0, y0, x1, y1, full size) read, apron and heal sources included. */
  src: [number, number, number, number]
  /** Size of the rendered source texture. */
  sw: number
  sh: number
}

/**
 * Plans a region: which output pixels, how much to reduce them to fit `budget` (longest edge) and which source pixels
 * (with the apron) the grade needs. `apron(long)` is the grade's reach in source pixels for a photo of that long edge.
 * Null when the region is empty or its source would not fit the GPU.
 */
export function planDetail(a: { fullW: number; fullH: number; geo: GeoView | null; recipe: Recipe; vis: Rect4; budget: number; apron: (long: number) => number; maxSize: number }): DetailPlan | null {
  const { fullW, fullH, geo, vis, budget } = a
  const ow = geo?.w ?? fullW, oh = geo?.h ?? fullH
  const ox = Math.floor(vis[0] * ow), oy = Math.floor(vis[1] * oh)
  const tw0 = Math.min(ow, Math.ceil(vis[2] * ow)) - ox, th0 = Math.min(oh, Math.ceil(vis[3] * oh)) - oy
  if (tw0 < 1 || th0 < 1) return null
  const k = Math.min(1, budget / Math.max(tw0, th0))
  const long = Math.max(fullW, fullH)
  // the apron is measured in rendered pixels, so a reduced region reads proportionally more source pixels
  const apron = a.apron(long * k) / k
  const src = sourceRect({ width: fullW, height: fullH }, geo, a.recipe, apron, ox, oy, tw0, th0, ow, oh)
  const sw = Math.max(1, Math.round((src[2] - src[0]) * k)), sh = Math.max(1, Math.round((src[3] - src[1]) * k))
  if (src[2] <= src[0] || src[3] <= src[1] || Math.max(sw, sh) > a.maxSize) return null
  return { out: [ox, oy, tw0, th0], norm: [ox / ow, oy / oh, (ox + tw0) / ow, (oy + th0) / oh], k, tw: Math.max(1, Math.round(tw0 * k)), th: Math.max(1, Math.round(th0 * k)), src, sw, sh }
}

// ---- getting the pixels

const sizes = new Map<number, Promise<{ w: number; h: number }>>()
/** The upright full size of a photo (cached per photo). RAW: the decoder's; others: a one-off decode of the bitmap, closed at once. */
export function fullSizeOf(id: number, work: { width: number; height: number }): Promise<{ w: number; h: number }> {
  let p = sizes.get(id)
  if (!p) {
    p = (async () => {
      const { photo } = entry(id)
      const blob = await source().read(photo)
      if (photo.kind === 'raw') return uprightSize(await rawInfo(fileKey(source(), photo), blob), work)
      // Read the size from the file header; only decode when the header isn't understood (or for HEIC, whose JPEG is made on demand)
      if (!isHeic(photo.name)) {
        const hs = headerSize(new Uint8Array(await blob.slice(0, 1 << 19).arrayBuffer()))
        if (hs) return hs
      }
      const bmp = await createImageBitmap(isHeic(photo.name) ? await heicBlob(id) : blob, { imageOrientation: 'from-image' })
      const r = { w: bmp.width, h: bmp.height }
      bmp.close()
      return r
    })()
    sizes.set(id, p)
    p.catch(() => sizes.delete(id))
    while (sizes.size > 16) sizes.delete(sizes.keys().next().value!)
  }
  return p
}

// A HEIC's JPEG conversion is slow: keep the current photo's.
let heic: { id: number; blob: Promise<Blob> } | null = null
async function heicBlob(id: number): Promise<Blob> {
  if (heic?.id !== id) {
    const blob = source().read(entry(id).photo).then(heicToJpeg)
    heic = { id, blob }
    blob.catch(() => (heic = heic?.blob === blob ? null : heic))
  }
  return heic.blob
}

/** `img` (the region `rect` of the photo, possibly reduced) blended with the same part of the photo's AI Denoise result, when it has one. */
async function withAi(id: number, img: Linear16, rect: Rect, recipe: Recipe, headroom: number, size: { w: number; h: number }, signal: AbortSignal): Promise<Linear16 | null> {
  const amount = recipe.denoise?.ai
  const model = amount ? await aiModelOf(id) : null
  if (!amount || !model) return img
  const key = aiKey(id)
  const full = ai.resultOf(key, headroom)
  let part: Linear16
  if (full) {
    const cx = Math.min(full.width - 1, rect.x), cy = Math.min(full.height - 1, rect.y)
    part = crop(full, cx, cy, Math.min(rect.w, full.width - cx), Math.min(rect.h, full.height - cy))
  } else if (model === 'nafnet') {
    // No full-size result: denoise only the blocks this region touches (cached, so panning and zooming back are free). A region
    // of more blocks than that keeps the working-size preview (null), which already shows the denoised picture at that scale.
    const want = blocksFor(rect, size.w, size.h)
    if (want.length > MAX_REGION_BLOCKS) return null
    if (!(await ai.denoiseRegion(key, headroom, size, want, (r) => readRect(id, r, headroom), signal))) return null
    part = ai.regionOf(key, headroom, rect, want)
  } else return img
  if (part.width !== img.width || part.height !== img.height) part = shrinkLinear(part, Math.max(img.width, img.height))
  return ai.blend(img, part, amount, true)
}

/** The photo's pixels of `r` at full size, linear (a RAW developed there, anything else decoded as a crop). */
async function readRect(id: number, r: Rect, headroom: number): Promise<Linear16> {
  const { photo } = entry(id)
  if (photo.kind === 'raw') {
    const x = await rawRegion(fileKey(source(), photo), await source().read(photo), r, true, headroom > 1)
    return { width: x.width, height: x.height, raw: true, data: x.data, headroom }
  }
  const bmp = await createImageBitmap(isHeic(photo.name) ? await heicBlob(id) : await source().read(photo), r.x, r.y, r.w, r.h, { imageOrientation: 'from-image' })
  try {
    return { width: bmp.width, height: bmp.height, raw: false, data: bitmapLinear(bmp, bmp.width, bmp.height), headroom: 1 }
  } finally {
    bmp.close()
  }
}

/**
 * The plan's source pixels at the plan's reduction `k`. RAW: the decoder's region (full size, then box-reduced when k < 1).
 * JPEG / PNG / WebP / HEIC: the browser decodes only the crop (and reduces it itself when k < 1); nothing full-size is kept.
 */
async function regionPixels(id: number, plan: DetailPlan, recipe: Recipe, signal: AbortSignal, headroom: number, size: { w: number; h: number }): Promise<Linear16 | null> {
  const [x0, y0, x1, y1] = plan.src
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  const { photo } = entry(id)
  const stop = (): void => {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  }
  if (photo.kind === 'raw') {
    // a RAW region is developed at full size first: bound it (twice the budget a side) so a phone is never asked for the lot
    if (Math.max(rect.w, rect.h) > 2 * detailBudget()) return null
    const key = fileKey(source(), photo)
    const r = await rawRegion(key, await source().read(photo), rect, true, headroom > 1)
    stop()
    let img: Linear16 = { width: r.width, height: r.height, raw: true, data: r.data, headroom }
    // AI Denoise: the same rectangle of the photo's full AI result, blended like the full-size image is
    const withed = await withAi(id, img, rect, recipe, headroom, size, signal)
    if (!withed) return null
    img = withed
    return plan.k < 1 ? shrinkLinear(img, Math.max(plan.sw, plan.sh)) : img
  }
  const blob = isHeic(photo.name) ? await heicBlob(id) : await source().read(photo)
  const reduced = plan.k < 1 ? { resizeWidth: plan.sw, resizeHeight: plan.sh, resizeQuality: 'high' as const } : {}
  const bmp = await createImageBitmap(blob, rect.x, rect.y, rect.w, rect.h, { imageOrientation: 'from-image', ...reduced })
  try {
    stop()
    const img: Linear16 = { width: bmp.width, height: bmp.height, raw: false, data: bitmapLinear(bmp, bmp.width, bmp.height), headroom: 1 }
    // AI Denoise (photo model): the same rectangle of its full-size result, shrunk like the region when that is reduced
    return withAi(id, img, rect, recipe, 1, size, signal)
  } finally {
    bmp.close()
  }
}

// ---- rendering

let gl: GradeGL | null = null
let glCanvas: HTMLCanvasElement | null = null

/** Frees the second GradeGL (its blur targets and source texture) once no region is shown. */
export function closeDetail(): void {
  gl?.dispose()
  gl = null
  if (glCanvas) glCanvas.width = glCanvas.height = 0
  glCanvas = null
}

export interface DetailResult {
  canvas: HTMLCanvasElement
  /** The output rect it covers, normalised. */
  rect: Rect4
}

/**
 * Develops the visible part `vis` (normalised output coordinates) of photo `id` from its full-size file. Resolves null
 * when a region isn't worth it or can't be made here (too large for this device); rejects with AbortError when `signal`
 * fires. Only the latest region is kept by the caller: the result is a plain canvas, so older ones are just dropped.
 */
export async function renderDetail(id: number, recipe: Recipe, vis: Rect4, viewport: { w: number; h: number }, signal: AbortSignal): Promise<DetailResult | null> {
  if (recipeNeedsSeg(recipe)) await ensureSeg().catch(() => undefined)
  const work = await workingImage(id)
  const full = await fullSizeOf(id, work)
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  if (full.w < work.width * 1.05) return null
  const raw = work.raw
  const p = prepare(recipe, raw ? BASE_RAW : BASE_JPEG)
  const geo = geoView(recipe.geometry, full.w, full.h, 'final', recipe.lens)
  const plan = planDetail({ fullW: full.w, fullH: full.h, geo, recipe, vis, budget: detailBudget(viewport.w, viewport.h), apron: (long) => apronFor(p, long), maxSize: gpuLimits().maxSize })
  if (!plan) return null
  // the region must carry the headroom the working image (and so the preview and the export) was developed with
  const img = await regionPixels(id, plan, recipe, signal, work.headroom ?? 1, full)
  if (!img || signal.aborted) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    return null
  }
  // the blur clarity and glow share comes from the working image as the preview shows it (AI Denoise blended in)
  const amount = recipe.denoise?.ai
  const blurSrc = (amount ? await aiWorkingImage(id, amount, false) : null) ?? work
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  if (!glCanvas) {
    glCanvas = document.createElement('canvas')
    gl = new GradeGL(glCanvas)
  }
  const g = gl!
  g.setMask(await strokeMask(recipe.strokes, work.width, work.height))
  if (p.detail) g.captureWholeBlur(toWorking(blurSrc), p)
  const [x0, y0, x1, y1] = plan.src, [ox, oy, tw0, th0] = plan.out
  const ow = geo?.w ?? full.w, oh = geo?.h ?? full.h
  g.setTile({
    whole: { w: full.w * plan.k, h: full.h * plan.k },
    src: [x0 / full.w, y0 / full.h, (x1 - x0) / full.w, (y1 - y0) / full.h],
    out: [ox / ow, oy / oh, tw0 / ow, th0 / oh]
  })
  g.setImage(toWorking(img))
  g.draw(p, geo, { w: plan.tw, h: plan.th })
  const canvas = document.createElement('canvas')
  canvas.width = plan.tw
  canvas.height = plan.th
  canvas.getContext('2d')!.drawImage(glCanvas, 0, 0)
  return { canvas, rect: plan.norm }
}
