// AI Denoise: the choices that need no browser (which model a file uses; how SCUNet's tiles lie on a photo), so tests can run them.
import type { AiModelId } from './model'

/** RawNIND takes Bayer RAWs; SCUNet takes every other picture (RAWs RawNIND can't: X-Trans, linear DNG, small RAWs). Video: none. */
export function aiModelFor(kind: 'raw' | 'image' | 'video', cfa: 'bayer' | 'xtrans' | 'other' | null = null): AiModelId | null {
  if (kind === 'video') return null
  return kind === 'raw' && cfa === 'bayer' ? 'rawnind' : 'scunet'
}

export const TILE = 512
export const OVERLAP = 64

/** Round up to a multiple of 8 (the model's constraint); the photo's edge pixels are repeated to fill the difference. */
export const pad8 = (n: number): number => Math.ceil(n / 8) * 8

/**
 * Where tiles of `tile` px (or the whole side when it is shorter) start along a side of `len` px (a multiple of 8): every
 * `tile - overlap`, the last pulled back so it ends exactly at `len` (so every tile is full size and a multiple of 8).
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
