import { BASE_JPEG, BASE_RAW, geoView, prepare, type Recipe } from '@shotlab/grade'
import { GradeGL, parseWorking, strokeMask, type Working } from '@shotlab/grade/gl'
import { aiFullImage, decodeLinear, toSdw1, type Linear16 } from './decode'
import { encodeJpeg } from './jpeg'
import { gpuLimits, needsTiles, renderTiles } from './tiles'
import { encodeTiff } from './tiff'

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
export let lastRender: { tiled: boolean; tiles: number; width: number; height: number; ms: number; encoder: 'canvas' | 'js' | 'tiff' } | null = null

/** Same conversion the live preview uses (16-bit linear -> half floats). */
const toWorking = (img: Linear16): Working => parseWorking(toSdw1(img))

/** A canvas this browser will actually make at this size (phones cap the area; desktops ~268 MP). */
function canvasFor(w: number, h: number): OffscreenCanvasRenderingContext2D | null {
  try {
    const c = new OffscreenCanvas(w, h)
    const g = c.getContext('2d')
    if (!g) return null
    g.fillRect(w - 1, h - 1, 1, 1) // a canvas over the limit fails here (or silently draws nothing)
    return g.getImageData(w - 1, h - 1, 1, 1).data[3] === 255 ? g : null
  } catch {
    return null
  }
}

async function encode(rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, format: ExportFormat, quality: number): Promise<{ blob: Blob; encoder: 'canvas' | 'js' | 'tiff' }> {
  if (format === 'tiff') return { blob: encodeTiff(new ImageData(rgba, w, h)), encoder: 'tiff' }
  const g = canvasFor(w, h)
  if (g) {
    g.putImageData(new ImageData(rgba, w, h), 0, 0)
    return { blob: await (g.canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality }), encoder: 'canvas' }
  }
  return { blob: await encodeJpeg(w, h, (y, n) => rgba.subarray(y * w * 4, (y + n) * w * 4), quality * 100), encoder: 'js' }
}

/**
 * Develops a photo at full size on the GPU (the same shaders as the live preview) and encodes it. One pass when it
 * fits this GPU; in tiles when it doesn't, or when tiling is forced in `opts`.
 */
export async function renderPhoto(id: number, recipe: Recipe, format: ExportFormat, quality = 0.9, opts = renderOptions(), onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const t0 = performance.now()
  let img = await decodeLinear(id, Infinity)
  // AI Denoise replaces the develop before anything else (computed now if this photo has no result yet).
  if (img.raw && recipe.denoise?.ai) img = await aiFullImage(id, img, recipe.denoise.ai)
  const geo = geoView(recipe.geometry, img.width, img.height, 'final')
  const ow = geo?.w ?? img.width, oh = geo?.h ?? img.height

  if (opts.tiles === 'always' || needsTiles(img.width, img.height, ow, oh)) {
    const t = await renderTiles(img, recipe, geo, opts.tileSize, onProgress)
    const { blob, encoder } = await encode(t.rgba, t.width, t.height, format, quality)
    lastRender = { tiled: true, tiles: t.tiles, width: t.width, height: t.height, ms: Math.round(performance.now() - t0), encoder }
    return blob
  }

  const canvas = document.createElement('canvas')
  const gl = new GradeGL(canvas)
  try {
    const work = toWorking(img)
    gl.setImage(work)
    gl.setMask(await strokeMask(recipe.strokes, work.width, work.height))
    gl.draw(prepare(recipe, img.raw ? BASE_RAW : BASE_JPEG), geo)
    let blob: Blob
    let encoder: 'canvas' | 'tiff' = 'canvas'
    if (format === 'jpeg') {
      const b = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality))
      if (!b) throw new Error('Could not encode the JPEG')
      blob = b
    } else {
      blob = encodeTiff(new ImageData(new Uint8ClampedArray(gl.readPixels().buffer as ArrayBuffer), canvas.width, canvas.height))
      encoder = 'tiff'
    }
    lastRender = { tiled: false, tiles: 1, width: canvas.width, height: canvas.height, ms: Math.round(performance.now() - t0), encoder }
    return blob
  } finally {
    gl.dispose()
    canvas.width = canvas.height = 0
  }
}

export { gpuLimits }
