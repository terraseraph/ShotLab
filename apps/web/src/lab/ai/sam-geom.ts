// ShotLab: tap-an-object's coordinate maths, free of browser APIs so it can be tested. SAM resizes the photo so its long
// edge is 1024, puts it in the top-left of a 1024 x 1024 square (zero padding right and below), and answers 256 x 256
// logits for that whole square (4 model pixels a cell).
import type { AreaObj, ObjMap } from '@shared/grade'

export const SAM_EDGE = 1024
export const SAM_LOW = 256
/** One map step is a twelfth of a logit (see ObjMap). */
export const LOGIT_STEP = 12
/** The map handed to the grade has this many pixels on its long edge. */
export const MAP_EDGE = 512

export interface SamLayout { iw: number; ih: number }
/** The photo's size inside the model's square. */
export function samLayout(w: number, h: number): SamLayout {
  const s = SAM_EDGE / Math.max(w, h)
  return { iw: Math.max(1, Math.round(w * s)), ih: Math.max(1, Math.round(h * s)) }
}

/** A normalised photo point (0..1) in model pixels (x right, y down, from the square's top-left). */
export const toModelPoint = (nx: number, ny: number, l: SamLayout): [number, number] => [nx * l.iw, ny * l.ih]

/**
 * The decoder's points and labels (1 = inside, 0 = outside) for an AreaObj. This decoder takes no box, so a box becomes
 * one inside point at its centre (when no inside point is already in it) and cuts the answer afterwards (see lowToMap).
 */
export function promptOf(o: AreaObj, l: SamLayout): { xy: number[]; labels: number[] } {
  const pts = o.pts.slice()
  if (o.box) {
    const [x0, y0, x1, y1] = o.box
    if (!pts.some(([x, y, v]) => v === 1 && x >= x0 && x <= x1 && y >= y0 && y <= y1)) pts.push([(x0 + x1) / 2, (y0 + y1) / 2, 1])
  }
  return { xy: pts.flatMap(([x, y]) => toModelPoint(x, y, l)), labels: pts.map((p) => p[2]) }
}

/**
 * The decoder's 256 x 256 logits as an ObjMap over just the photo (the padding dropped), `edge` pixels on its long edge,
 * logits sampled bilinearly at each pixel's own place. Outside `box` (0..1) it's "outside".
 */
export function lowToMap(logits: ArrayLike<number>, l: SamLayout, box?: [number, number, number, number], edge = MAP_EDGE): ObjMap {
  const k = edge / Math.max(l.iw, l.ih), w = Math.max(1, Math.round(l.iw * k)), h = Math.max(1, Math.round(l.ih * k))
  const cell = SAM_EDGE / SAM_LOW, data = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const fy = Math.min(SAM_LOW - 1, Math.max(0, (((y + 0.5) / h) * l.ih) / cell - 0.5)), y0 = Math.floor(fy), y1 = Math.min(SAM_LOW - 1, y0 + 1), ty = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.min(SAM_LOW - 1, Math.max(0, (((x + 0.5) / w) * l.iw) / cell - 0.5)), x0 = Math.floor(fx), x1 = Math.min(SAM_LOW - 1, x0 + 1), tx = fx - x0
      const a = logits[y0 * SAM_LOW + x0]! * (1 - tx) + logits[y0 * SAM_LOW + x1]! * tx, b = logits[y1 * SAM_LOW + x0]! * (1 - tx) + logits[y1 * SAM_LOW + x1]! * tx
      const nx = (x + 0.5) / w, ny = (y + 0.5) / h
      const inBox = !box || (nx >= box[0] && nx <= box[2] && ny >= box[1] && ny <= box[3])
      data[y * w + x] = inBox ? Math.max(0, Math.min(255, Math.round(128 + (a * (1 - ty) + b * ty) * LOGIT_STEP))) : 0
    }
  }
  return { w, h, data }
}
