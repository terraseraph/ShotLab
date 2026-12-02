import { BASE_JPEG, BASE_RAW, geoView, prepare, type Recipe } from '@shotlab/grade'
import { GradeGL, parseWorking, strokeMask, type Working } from '@shotlab/grade/gl'
import { aiFullImage, decodeLinear, toSdw1, type Linear16 } from './decode'
import { encodeInWorker } from './encode-client'
import type { Encoder } from './encode'
import { gpuLimits, needsTiles, renderTiles } from './tiles'

export type ExportFormat = 'jpeg' | 'tiff'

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
export let lastRender: { tiled: boolean; tiles: number; width: number; height: number; ms: number; encoder: Encoder; bits: 8 | 16 } | null = null

/** Same conversion the live preview uses (16-bit linear -> half floats). */
const toWorking = (img: Linear16): Working => parseWorking(toSdw1(img))

/** TIFF bit depth (16-bit reads float pixels back from the GPU). Saved like the tile options. */
const DEPTH_KEY = 'shotlab.export.tiffBits'
export function tiffBits(): 8 | 16 {
  try {
    return localStorage.getItem(DEPTH_KEY) === '16' ? 16 : 8
  } catch {
    return 8
  }
}
export function setTiffBits(b: 8 | 16): void {
  try {
    localStorage.setItem(DEPTH_KEY, String(b))
  } catch {
    /* not remembered */
  }
}

/**
 * Develops a photo at full size on the GPU (the same shaders as the live preview) and encodes it. One pass when it
 * fits this GPU; in tiles when it doesn't, or when tiling is forced in `opts`.
 */
export async function renderPhoto(id: number, recipe: Recipe, format: ExportFormat, quality = 0.9, opts = renderOptions(), onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const t0 = performance.now()
  const bits = format === 'tiff' ? tiffBits() : 8
  const deep = bits === 16
  let img = await decodeLinear(id, Infinity)
  // AI Denoise replaces the develop before anything else (computed now if this photo has no result yet).
  if (img.raw && recipe.denoise?.ai) img = await aiFullImage(id, img, recipe.denoise.ai)
  const geo = geoView(recipe.geometry, img.width, img.height, 'final')
  const ow = geo?.w ?? img.width, oh = geo?.h ?? img.height

  if (opts.tiles === 'always' || needsTiles(img.width, img.height, ow, oh)) {
    const t = await renderTiles(img, recipe, geo, opts.tileSize, onProgress, deep)
    const { blob, encoder } = await encodeInWorker({ kind: format, w: t.width, h: t.height, px: t.px, quality })
    lastRender = { tiled: true, tiles: t.tiles, width: t.width, height: t.height, ms: Math.round(performance.now() - t0), encoder, bits }
    return blob
  }

  const canvas = document.createElement('canvas')
  const gl = new GradeGL(canvas)
  gl.deep = deep
  try {
    const work = toWorking(img)
    gl.setImage(work)
    gl.setMask(await strokeMask(recipe.strokes, work.width, work.height))
    gl.draw(prepare(recipe, img.raw ? BASE_RAW : BASE_JPEG), geo)
    const w = canvas.width, h = canvas.height
    // The GPU render stays here; only the pixels go to the encoder (transferred, so no copy of a 100 MB buffer).
    const px = deep ? gl.readPixels16() : new Uint8ClampedArray(gl.readPixels().buffer as ArrayBuffer)
    const { blob, encoder } = await encodeInWorker({ kind: format, w, h, px, quality })
    lastRender = { tiled: false, tiles: 1, width: w, height: h, ms: Math.round(performance.now() - t0), encoder, bits }
    return blob
  } finally {
    gl.dispose()
    canvas.width = canvas.height = 0
  }
}

export { gpuLimits }
