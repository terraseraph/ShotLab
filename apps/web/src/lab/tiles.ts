import { BASE_JPEG, BASE_RAW, fringeReach, lensMap, lensReach, textureReach, prepare, type GeoView, type Prepared, type Recipe } from '@shotlab/grade'
import { GradeGL, nrReach, parseWorking, strokeMask, type Working } from '@shotlab/grade/gl'
import { shrinkLinear, toSdw1, type Linear16 } from './decode'
import { workEdge } from './device'

/**
 * Tiled rendering: the output is developed in tiles small enough for any GPU, then stitched. Used when a photo is
 * bigger than this GPU's limits or its memory budget, or always when asked to (Export > Render in tiles), so it can be
 * tested on photos that would fit anyway.
 *
 * Seams are avoided by: an apron around each source tile for the sharpen blur; the large blur (clarity, glow) taken
 * once from the whole photo at preview size and shared by every tile; radials, spots, dodge & burn and the crop all
 * computed in whole-photo coordinates (GradeGL.setTile).
 */

export interface GpuLimits {
  /** Largest texture / render size this GPU takes. */
  maxSize: number
  /** Bytes of GPU memory a single render may use before we tile instead. */
  budget: number
}

let limits: GpuLimits | null = null
export function gpuLimits(): GpuLimits {
  if (limits) return limits
  const c = document.createElement('canvas')
  const gl = c.getContext('webgl2')
  let maxSize = 4096
  if (gl) {
    const vp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array
    maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number, vp[0]!, vp[1]!)
  }
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  // navigator.deviceMemory (GB, Chromium only, capped at 8): a quarter of it, at most 1.5 GB; 512 MB when unknown.
  const dm = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  const budget = dm ? Math.min(1.5e9, (dm * 1e9) / 4) : 5.12e8
  limits = { maxSize, budget }
  return limits
}

/** GPU bytes for a single-pass render: the RGB16F source, three full-size RGBA8 targets, two RGBA16F noise-filter
 *  targets, the output canvas. */
const passBytes = (sw: number, sh: number, ow: number, oh: number): number => sw * sh * (8 + 12 + 16) + ow * oh * 4

/** `outExtra` = more bytes per output pixel (a float output target for HDR: 8). */
export function needsTiles(sw: number, sh: number, ow: number, oh: number, lim = gpuLimits(), outExtra = 0): boolean {
  return Math.max(sw, sh, ow, oh) > lim.maxSize || passBytes(sw, sh, ow, oh) + ow * oh * outExtra > lim.budget
}

/** Source pixels a tile reads around its own area: the sharpen blur's reach plus the noise filter's, the colour fringe's and the texture's. */
export function apronFor(p: Prepared, long: number): number {
  return APRON + nrReach(p.denoise, long, p.fast) + fringeReach(p, long) + textureReach(p, long) + lensReach(p, long)
}

/** The sharpen blur's reach (3 sigma at the blur shader's cap) plus bilinear slack, in source pixels. */
const APRON = 18

export function crop(img: Linear16, x: number, y: number, w: number, h: number): Linear16 {
  const data = new Uint16Array(w * h * 3)
  for (let r = 0; r < h; r++) data.set(img.data.subarray(((y + r) * img.width + x) * 3, ((y + r) * img.width + x + w) * 3), r * w * 3)
  return { width: w, height: h, raw: img.raw, data, headroom: img.headroom }
}

export const toWorking = (img: Linear16): Working => parseWorking(toSdw1(img))

/** Source pixels (x0, y0, x1, y1) one output tile reads, including the apron and any heal sources it needs. */
export function sourceRect(img: { width: number; height: number }, geo: GeoView | null, recipe: Recipe, apron: number, ox: number, oy: number, tw: number, th: number, ow: number, oh: number): [number, number, number, number] {
  const W = img.width, H = img.height
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  // A homography is not affine, so the tile's source footprint is the box around points sampled along its four edges
  // (the corners alone could miss a bulge). Without geometry or with an affine one the corners already say it all.
  const N = geo ? 9 : 1
  const pts: [number, number][] = []
  for (let i = 0; i <= N; i++) {
    const t = i / N
    pts.push([ox + tw * t, oy], [ox + tw * t, oy + th], [ox, oy + th * t], [ox + tw, oy + th * t])
  }
  for (const [cx, cy] of pts) {
    let u = cx / ow, v = cy / oh
    if (geo) {
      const m = geo.m, z = m[2]! * u + m[5]! * v + m[8]!
      // behind the camera: no sensible footprint, read the whole photo
      if (z <= 1e-6) return [0, 0, W, H]
      ;[u, v] = [(m[0]! * u + m[3]! * v + m[6]!) / z, (m[1]! * u + m[4]! * v + m[7]!) / z]
      // lens distortion moves the sample again (only drawn through a view, as in the shader)
      ;[u, v] = lensMap(recipe.lens, W, H, u, v)
    }
    x0 = Math.min(x0, u * W)
    y0 = Math.min(y0, v * H)
    x1 = Math.max(x1, u * W)
    y1 = Math.max(y1, v * H)
  }
  x0 -= apron
  y0 -= apron
  x1 += apron
  y1 += apron
  // Heal spots copy from elsewhere: include the source (or fill ring) of every spot that reaches this tile.
  const long = Math.max(W, H)
  for (const s of recipe.spots ?? []) {
    if (s.off) continue
    const R = s.r * long * Math.max(1, s.e ?? 1) * 1.2
    const sx = s.x * W, sy = s.y * H
    if (sx + R < x0 || sx - R > x1 || sy + R < y0 || sy - R > y1) continue
    const [cx, cy] = s.mode === 'fill' ? [sx, sy] : [s.sx * W, s.sy * H]
    x0 = Math.min(x0, cx - R - apron)
    y0 = Math.min(y0, cy - R - apron)
    x1 = Math.max(x1, cx + R + apron)
    y1 = Math.max(y1, cy + R + apron)
  }
  return [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(W, Math.ceil(x1)), Math.min(H, Math.ceil(y1))]
}

/**
 * Develops `img` in tiles of at most `tile` output pixels a side and returns the stitched RGBA bytes (top row first), or
 * RGB u16 when `deep` (16-bit TIFF). `space` is the output colour space (OUT_SPACE_ID).
 * `hdrCell` > 0 (gain-map export): each tile also hands back its gain blocks of `hdrCell` output pixels, copied into one small
 * whole-image gain grid (tiles are cut on whole blocks, so the grid has no seams); the SDR pixels stay 8-bit.
 * `onTile` reports progress; tiles yield to the page between them so it stays responsive.
 */
export async function renderTiles(img: Linear16, recipe: Recipe, geo: GeoView | null, tile: number, onTile?: (done: number, total: number) => void, deep = false, space = 0, hdrCell = 0): Promise<{ width: number; height: number; px: Uint8ClampedArray<ArrayBuffer> | Uint16Array<ArrayBuffer>; tiles: number; gain?: { gain: Float32Array<ArrayBuffer>; gw: number; gh: number } }> {
  const lim = gpuLimits()
  const ow = geo?.w ?? img.width, oh = geo?.h ?? img.height
  const p = prepare(recipe, img.raw ? BASE_RAW : BASE_JPEG)
  // The sharpen blur's reach plus the noise filter's and the colour fringe's (all read neighbouring source pixels).
  const long = Math.max(img.width, img.height)
  const apron = apronFor(p, long)
  // A rotated tile reads a larger, tilted area: keep its source inside the GPU's limit too.
  let size = Math.max(256, Math.min(tile, Math.floor((lim.maxSize - 2 * apron) / 1.45)))
  if (hdrCell) size = Math.max(hdrCell, Math.floor(size / hdrCell) * hdrCell)
  const cols = Math.ceil(ow / size), rows = Math.ceil(oh / size)
  const px = deep ? new Uint16Array(ow * oh * 3) : new Uint8ClampedArray(ow * oh * 4)
  const canvas = document.createElement('canvas')
  const gl = new GradeGL(canvas)
  gl.deep = deep || hdrCell > 0
  gl.outSpace = space
  gl.hdr = hdrCell > 0
  const grid = hdrCell ? { gain: new Float32Array(Math.ceil(ow / hdrCell) * Math.ceil(oh / hdrCell)), gw: Math.ceil(ow / hdrCell), gh: Math.ceil(oh / hdrCell) } : undefined
  try {
    gl.setMask(await strokeMask(recipe.strokes, img.width, img.height))
    if (p.detail) gl.captureWholeBlur(toWorking(shrinkLinear(img, workEdge())), p)
    let done = 0
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ox = c * size, oy = r * size
        const tw = Math.min(size, ow - ox), th = Math.min(size, oh - oy)
        const [sx0, sy0, sx1, sy1] = sourceRect(img, geo, recipe, apron, ox, oy, tw, th, ow, oh)
        const sw = sx1 - sx0, sh = sy1 - sy0
        if (sw <= 0 || sh <= 0) {
          done++
          continue // entirely outside the photo (can't happen with a fitted crop)
        }
        gl.setTile({ whole: { w: img.width, h: img.height }, src: [sx0 / img.width, sy0 / img.height, sw / img.width, sh / img.height], out: [ox / ow, oy / oh, tw / ow, th / oh] })
        gl.setImage(toWorking(crop(img, sx0, sy0, sw, sh)))
        gl.draw(p, geo, { w: tw, h: th })
        if (grid) {
          const t = gl.readHdr(hdrCell)
          for (let y = 0; y < th; y++) px.set(t.px.subarray(y * tw * 4, (y + 1) * tw * 4), ((oy + y) * ow + ox) * 4)
          for (let y = 0; y < t.gh; y++) grid.gain.set(t.gain.subarray(y * t.gw, (y + 1) * t.gw), (oy / hdrCell + y) * grid.gw + ox / hdrCell)
        } else if (px instanceof Uint16Array) {
          const t = gl.readPixels16()
          for (let y = 0; y < th; y++) px.set(t.subarray(y * tw * 3, (y + 1) * tw * 3), ((oy + y) * ow + ox) * 3)
        } else {
          const t = gl.readPixels()
          for (let y = 0; y < th; y++) px.set(t.subarray(y * tw * 4, (y + 1) * tw * 4), ((oy + y) * ow + ox) * 4)
        }
        onTile?.(++done, rows * cols)
        await new Promise((res) => setTimeout(res, 0))
      }
    }
  } finally {
    gl.dispose()
    canvas.width = canvas.height = 0
  }
  return { width: ow, height: oh, px, tiles: rows * cols, gain: grid }
}
