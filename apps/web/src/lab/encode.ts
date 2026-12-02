import { encodeJpeg } from './jpeg'
import { encodeTiff } from './tiff'

/** One encode job. `px` is RGBA bytes (jpeg, 8-bit tiff) or RGB u16 (16-bit tiff). It runs in encode-worker.ts, or on the page when workers can't. */
export interface EncodeJob {
  kind: 'jpeg' | 'tiff'
  w: number
  h: number
  px: Uint8ClampedArray<ArrayBuffer> | Uint16Array<ArrayBuffer>
  quality: number
}
export type Encoder = 'canvas' | 'js' | 'tiff'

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

export async function encodePixels(j: EncodeJob): Promise<{ blob: Blob; encoder: Encoder }> {
  const { w, h, px } = j
  if (j.kind === 'tiff') return { blob: encodeTiff(w, h, px), encoder: 'tiff' }
  const rgba = px as Uint8ClampedArray<ArrayBuffer>
  const g = canvasFor(w, h)
  if (g) {
    g.putImageData(new ImageData(rgba, w, h), 0, 0)
    return { blob: await (g.canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality: j.quality }), encoder: 'canvas' }
  }
  return { blob: await encodeJpeg(w, h, (y, n) => rgba.subarray(y * w * 4, (y + n) * w * 4), j.quality * 100), encoder: 'js' }
}
