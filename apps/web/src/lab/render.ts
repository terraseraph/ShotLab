import { BASE_JPEG, BASE_RAW, geoView, prepare, type Recipe } from '@shotlab/grade'
import { GradeGL, parseWorking, strokeMask, type Working } from '@shotlab/grade/gl'
import { decodeLinear, toSdw1, type Linear16 } from './decode'
import { encodeTiff } from './tiff'

export type ExportFormat = 'jpeg' | 'tiff'

/** Same conversion the live preview uses (16-bit linear -> half floats). */
const toWorking = (img: Linear16): Working => parseWorking(toSdw1(img))

/** The largest texture this device's GPU takes (the export is scaled to fit; tiling is on the roadmap). */
let maxTex = 0
function maxTexture(): number {
  if (maxTex) return maxTex
  const c = document.createElement('canvas')
  const gl = c.getContext('webgl2')
  maxTex = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 4096
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return maxTex
}

/**
 * Develops a photo at full size on the GPU (the same shaders as the live preview) and encodes it.
 * Runs on a detached canvas whose GL context is released afterwards.
 */
export async function renderPhoto(id: number, recipe: Recipe, format: ExportFormat, quality = 0.9): Promise<Blob> {
  const img = await decodeLinear(id, maxTexture())
  const canvas = document.createElement('canvas')
  const gl = new GradeGL(canvas)
  try {
    const work = toWorking(img)
    gl.setImage(work)
    gl.setMask(await strokeMask(recipe.strokes, work.width, work.height))
    gl.draw(prepare(recipe, img.raw ? BASE_RAW : BASE_JPEG), geoView(recipe.geometry, work.width, work.height, 'final'))
    if (format === 'jpeg') {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality))
      if (!blob) throw new Error('Could not encode the JPEG')
      return blob
    }
    // TIFF: read the developed pixels back through a 2D canvas (8-bit for now; 16-bit comes with RAW).
    const c2 = new OffscreenCanvas(canvas.width, canvas.height)
    const g2 = c2.getContext('2d', { willReadFrequently: true })!
    g2.drawImage(canvas, 0, 0)
    return encodeTiff(g2.getImageData(0, 0, c2.width, c2.height))
  } finally {
    gl.dispose()
    canvas.width = canvas.height = 0
  }
}
