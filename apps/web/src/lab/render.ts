import { BASE_JPEG, BASE_RAW, geoView, prepare, type GeoView, type Recipe } from '@shotlab/grade'
import { OUT_SPACE_ID } from '@shotlab/grade'
import { GradeGL, parseWorking, strokeMask, type Working } from '@shotlab/grade/gl'
import { aiFullImage, decodeLinear, toSdw1, type Linear16 } from './decode'
import { encodeInWorker } from './encode-client'
import type { Encoder } from './encode'
import type { Camera } from './exif'
import { spacesFor, targetSize, type ExportFormat, type ExportOptions } from './export-options'
import { gpuLimits, needsTiles, renderTiles } from './tiles'
import { ensureSeg, recipeNeedsSeg } from './segment'

export type { ExportFormat }

/** How exports render. 'auto' tiles only when the photo is too big for this GPU; 'always' tiles everything (testing). */
export interface RenderOptions {
  tiles: 'auto' | 'always'
  /** Output tile size in pixels (small values make many seams to inspect). */
  tileSize: number
}

const KEY = 'shotlab.export.tiles'

/** Saved choice; `?tiles=on` or `?tiles=<size>` in the address forces tiling for a session of testing. */
export function renderOptions(): RenderOptions {
  const q = new URLSearchParams(location.search).get('tiles')
  if (q) return { tiles: q === 'off' ? 'auto' : 'always', tileSize: Number(q) > 0 ? Number(q) : 1024 }
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<RenderOptions> | null
    if (o) return { tiles: o.tiles === 'always' ? 'always' : 'auto', tileSize: Math.max(256, Number(o.tileSize) || 2048) }
  } catch {
    /* not saved */
  }
  return { tiles: 'auto', tileSize: 2048 }
}

export function setRenderOptions(o: RenderOptions): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(o))
  } catch {
    /* not remembered */
  }
}

/** What the last export did, for the UI and for tests. */
export let lastRender: { tiled: boolean; tiles: number; width: number; height: number; ms: number; encoder: Encoder; bits: 8 | 16; hdr: boolean } | null = null

/** Same conversion the live preview uses (16-bit linear -> half floats). */
const toWorking = (img: Linear16): Working => parseWorking(toSdw1(img))

export interface Rendered {
  blob: Blob
  /** The format written: JPEG when the chosen one couldn't be made at this size. */
  format: ExportFormat
  width: number
  height: number
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])

/**
 * Develops a photo at full size on the GPU (the same shaders as the live preview) and encodes it. One pass when it
 * fits this GPU; in tiles when it doesn't, or when tiling is forced in `opts`.
 *
 * Resize renders straight at the target size: the geometry view is told the output size (its matrix is in normalised
 * coordinates, so it needs no change). A shrink of 2x or more renders at a whole multiple of the target and the worker
 * averages k x k blocks, because the GPU's two-tap sampling alone would alias. Never upscales.
 */
export async function renderPhoto(id: number, recipe: Recipe, o: ExportOptions, camera: Camera | null, opts = renderOptions(), onProgress?: (done: number, total: number) => void): Promise<Rendered> {
  const t0 = performance.now()
  const bits = o.format === 'tiff' ? o.bits : 8
  const deep = bits === 16
  // Only a space this format can carry (sanitizeExport enforces it for saved options; this guards a stale choice)
  const space = spacesFor(o.format, o.bits).includes(o.space) ? o.space : 'srgb'
  // an area that uses the subject parts needs them before anything is drawn (the editor loads them on demand)
  if (recipeNeedsSeg(recipe)) await ensureSeg().catch(() => undefined)
  let img = await decodeLinear(id, Infinity)
  // AI Denoise replaces the develop before anything else (computed now if this photo has no result yet).
  if (recipe.denoise?.ai) img = await aiFullImage(id, img, recipe.denoise.ai)
  let geo = geoView(recipe.geometry, img.width, img.height, 'final', recipe.lens)
  const fw = geo?.w ?? img.width, fh = geo?.h ?? img.height
  const t = targetSize(fw, fh, o.resize)
  const box = t.scale < 0.5 ? Math.floor(1 / t.scale) : 1
  if (t.scale < 1) geo = { m: geo?.m ?? IDENTITY, w: t.w * box, h: t.h * box } satisfies GeoView
  const ow = geo?.w ?? img.width, oh = geo?.h ?? img.height
  // Gain-map JPEG: only a photo with headroom (a RAW on the new pipeline) has highlights worth recovering. The HDR picture is
  // never rendered as a second image: the grade records, per pixel, how much its highlight shoulder dimmed the SDR picture
  // (the gain), the render keeps float targets, and the gain is averaged into one value per 4 x 4 output pixels as it is read.
  const hdr = o.hdr && o.format === 'jpeg' && space !== 'gray' && (img.headroom ?? 1) > 1
  const cell = 4 * box
  const job = {
    kind: o.format, quality: o.quality, box,
    sharpen: o.sharpen.target === 'off' ? null : { target: o.sharpen.target, amount: o.sharpen.amount },
    watermark: o.watermark, camera, icc: o.icc || space !== 'srgb', space
  }
  const finish = (r: { blob: Blob; encoder: Encoder; format: ExportFormat; width: number; height: number; hdr?: boolean }, tiled: boolean, tiles: number): Rendered => {
    lastRender = { tiled, tiles, width: r.width, height: r.height, ms: Math.round(performance.now() - t0), encoder: r.encoder, bits, hdr: !!r.hdr }
    return { blob: r.blob, format: r.format, width: r.width, height: r.height }
  }

  if (opts.tiles === 'always' || needsTiles(img.width, img.height, ow, oh, undefined, hdr ? 8 : 0)) {
    const tl = await renderTiles(img, recipe, geo, opts.tileSize, onProgress, deep, OUT_SPACE_ID[space], hdr ? cell : 0)
    return finish(await encodeInWorker({ ...job, w: tl.width, h: tl.height, px: tl.px, hdr: tl.gain }), true, tl.tiles)
  }

  const canvas = document.createElement('canvas')
  const gl = new GradeGL(canvas)
  gl.deep = deep || hdr
  gl.outSpace = OUT_SPACE_ID[space]
  gl.hdr = hdr
  try {
    const work = toWorking(img)
    gl.setImage(work)
    gl.setMask(await strokeMask(recipe.strokes, work.width, work.height))
    gl.draw(prepare(recipe, img.raw ? BASE_RAW : BASE_JPEG), geo)
    const w = canvas.width, h = canvas.height
    // The GPU render stays here; only the pixels go to the encoder (transferred, so no copy of a 100 MB buffer).
    if (hdr) {
      const r = gl.readHdr(cell)
      return finish(await encodeInWorker({ ...job, w, h, px: r.px, hdr: { gain: r.gain, gw: r.gw, gh: r.gh } }), false, 1)
    }
    const px = deep ? gl.readPixels16() : new Uint8ClampedArray(gl.readPixels().buffer as ArrayBuffer)
    return finish(await encodeInWorker({ ...job, w, h, px }), false, 1)
  } finally {
    gl.dispose()
    canvas.width = canvas.height = 0
  }
}

export { gpuLimits }
