// AI Denoise: the choices that need no browser (which model a file uses; how NAFNet's 512 px tiles lie on a photo), so tests can run them.
import type { AiModelId } from './model'

/** RawNIND takes Bayer RAWs; NAFNet takes every other picture (RAWs RawNIND can't: X-Trans, linear DNG, small RAWs). Video: none. */
export function aiModelFor(kind: 'raw' | 'image' | 'video', cfa: 'bayer' | 'xtrans' | 'other' | null = null): AiModelId | null {
  if (kind === 'video') return null
  return kind === 'raw' && cfa === 'bayer' ? 'rawnind' : 'nafnet'
}

/** The model takes exactly this size: a side shorter than TILE is mirrored out to it (see reflect). */
export const TILE = 512
export const OVERLAP = 64

/** Index `i` mirrored back into 0..n-1 (edge pixel not repeated), for filling a tile that reaches past the photo; n = 1 gives 0. */
export function reflect(i: number, n: number): number {
  if (n <= 1) return 0
  const m = 2 * (n - 1)
  const k = ((i % m) + m) % m
  return k < n ? k : m - k
}

/**
 * Where tiles of `tile` px start along a side of `len` px (the caller passes at least `tile`): every
 * `tile - overlap`, the last pulled back so it ends exactly at `len` (so every tile is full size).
 */
export function tileStarts(len: number, tile = TILE, overlap = OVERLAP): { starts: number[]; size: number } {
  const size = Math.min(tile, len)
  const starts: number[] = []
  for (let s = 0; ; s += tile - overlap) {
    if (s + size >= len) {
      starts.push(len - size)
      break
    }
    starts.push(s)
  }
  return { starts: starts.filter((s, i) => i === 0 || s !== starts[i - 1]), size }
}

/**
 * How much of a tile's value replaces what is already in the output at offset `i` along its side: it fades in across the
 * `overlap` px after an inner edge (a tile before it exists), so seams are feathered. 1 from there on; 0 at the very edge of the overlap.
 */
export const feather = (i: number, hasPrev: boolean, overlap = OVERLAP): number => (hasPrev ? Math.min(1, (i + 0.5) / overlap) : 1)

// ---- zoomed regions: NAFNet on a fixed grid of blocks, so a region only runs the blocks it touches and panning reuses them

/** A block's core is 384 px; with OVERLAP of context on each side the model sees at most 512 (one tile). */
export const BLOCK = 384
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Block extends Rect {
  bx: number
  by: number
}

/** The grid blocks of a `width` x `height` photo that `r` touches (clipped to the photo), row by row. */
export function blocksFor(r: Rect, width: number, height: number, size = BLOCK): Block[] {
  const x1 = Math.min(width, r.x + r.w), y1 = Math.min(height, r.y + r.h)
  const out: Block[] = []
  if (r.w <= 0 || r.h <= 0) return out
  for (let by = Math.floor(Math.max(0, r.y) / size); by * size < y1; by++)
    for (let bx = Math.floor(Math.max(0, r.x) / size); bx * size < x1; bx++)
      out.push({ bx, by, x: bx * size, y: by * size, w: Math.min(size, width - bx * size), h: Math.min(size, height - by * size) })
  return out
}

/** What the model reads for a block: its core grown by `ctx` on every side, kept inside the photo. */
export function inputOf(b: Rect, width: number, height: number, ctx = OVERLAP): Rect {
  const x = Math.max(0, b.x - ctx), y = Math.max(0, b.y - ctx)
  return { x, y, w: Math.min(width, b.x + b.w + ctx) - x, h: Math.min(height, b.y + b.h + ctx) - y }
}

/** The smallest rect holding every rect in `rs` (non-empty). */
export function unionOf(rs: Rect[]): Rect {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y))
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }
}

/** More blocks than this (~1.4 s each on a desktop GPU) and a zoomed region keeps the preview instead. */
export const MAX_REGION_BLOCKS = 16
