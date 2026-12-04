// ShotLab: subject selection. Google's MediaPipe selfie-multiclass segmenter, run on the device: it labels each pixel
// background, hair, body skin, face skin, clothes or other, which areas can then use (AreaMask.seg). The runtime (~15 MB)
// and the model (~16 MB) download once, when the editor opens, and are cached by the browser; the photo never leaves.
import type { ImageSegmenter } from '@mediapipe/tasks-vision'
import { shrinkWorking, workingSampler, type Working } from '@shotlab/grade/gl'
import type { SegMap } from '@shotlab/grade'

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite'
/** The photo is labelled at this size on its long edge (the model works at 256; a little more keeps edges a touch finer). */
const EDGE = 512

let ready: Promise<ImageSegmenter> | null = null

/** Loads the segmenter (once; a failed load can be tried again). The GPU first, the CPU if that's not available. */
export function loadSegmenter(): Promise<ImageSegmenter> {
  ready ??= (async () => {
    const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision')
    const files = await FilesetResolver.forVisionTasks(WASM)
    const make = (delegate: 'GPU' | 'CPU') =>
      ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: false })
    try {
      return await make('GPU')
    } catch {
      return await make('CPU')
    }
  })()
  ready.catch(() => (ready = null))
  return ready
}

/** The photo (its working image, before any edit) labelled by part. */
export async function segmentPhoto(work: Working): Promise<SegMap> {
  const seg = await loadSegmenter()
  const small = shrinkWorking(work, EDGE), sample = workingSampler(small), t = new Float32Array(3)
  const c = document.createElement('canvas')
  c.width = small.width
  c.height = small.height
  const g = c.getContext('2d')!, im = g.createImageData(c.width, c.height)
  const enc = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.4) - 0.055)
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      sample(x + 0.5, y + 0.5, t)
      im.data.set([enc(t[0]), enc(t[1]), enc(t[2]), 255], (y * c.width + x) * 4)
    }
  g.putImageData(im, 0, 0)
  const r = seg.segment(c)
  const m = r.categoryMask!
  const out: SegMap = { w: m.width, h: m.height, data: m.getAsUint8Array().slice() }
  r.close()
  return out
}
