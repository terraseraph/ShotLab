import type { RawInfo, RawJob, RawRect, RawRequest, RawResponse } from './raw-worker'

export type { RawInfo } from './raw-worker'

/**
 * The RAW decoder worker, one request at a time (it keeps one file open, so a half-size develop then a full-size one
 * decode the sensor data once). WebAssembly memory only grows, so after a full-size develop the worker is replaced:
 * a 45MP photo leaves about a gigabyte behind otherwise.
 */
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve: (r: RawResponse & { ok: true }) => void; reject: (e: Error) => void }>()
let queue: Promise<unknown> = Promise.resolve()

function spawn(): Worker {
  const w = new Worker(new URL('./raw-worker.ts', import.meta.url), { type: 'module', name: 'shotlab-raw' })
  w.onmessage = (e: MessageEvent<RawResponse>) => {
    const p = pending.get(e.data.id)
    if (!p) return
    pending.delete(e.data.id)
    if (e.data.ok) p.resolve(e.data)
    else p.reject(new Error(e.data.error))
  }
  w.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'The RAW decoder stopped'))
    pending.clear()
    worker = null
  }
  return w
}

function call(req: RawJob): Promise<RawResponse & { ok: true }> {
  const run = () =>
    new Promise<RawResponse & { ok: true }>((resolve, reject) => {
      worker ??= spawn()
      const id = nextId++
      pending.set(id, { resolve, reject })
      worker.postMessage({ ...req, id } as RawRequest)
    })
  const p = queue.then(run, run)
  queue = p.catch(() => undefined)
  return p
}

function recycle(): void {
  queue = queue.then(() => {
    worker?.terminate()
    worker = null
  })
}

export async function rawInfo(key: string, file: Blob): Promise<RawInfo> {
  return (await call({ op: 'info', key, file })).info!
}

/** The camera's embedded JPEG (usually full size). */
export async function rawPreview(key: string, file: Blob): Promise<Blob> {
  return new Blob([(await call({ op: 'preview', key, file })).jpeg!], { type: 'image/jpeg' })
}

/** Linear sRGB, 16-bit RGB: half size (binned, fast) or full size (demosaiced). `recover` (default on) neutralises blown highlights; off clips like LibRaw -H 0. `headroom` (default off) keeps values up to 4x white, rebuilds clipped channels and stores value / 4. */
export async function rawDevelop(key: string, file: Blob, half: boolean, recover = true, headroom = false): Promise<{ width: number; height: number; data: Uint16Array }> {
  const r = await call({ op: 'develop', key, file, half, recover, headroom })
  if (!half) recycle()
  return { width: r.width!, height: r.height!, data: new Uint16Array(r.data!) }
}

/**
 * A full-resolution crop of the developed image (linear sRGB, 16-bit RGB), `rect` in the oriented full-size image's pixels
 * (clamped to it). Same pixels as the crop of rawDevelop(key, file, false). Small, so the worker is not recycled.
 */
export async function rawRegion(key: string, file: Blob, rect: RawRect, recover = true, headroom = false): Promise<{ width: number; height: number; data: Uint16Array }> {
  const r = await call({ op: 'region', key, file, rect, recover, headroom })
  return { width: r.width!, height: r.height!, data: new Uint16Array(r.data!) }
}

// Small thumbnails from the embedded previews, for the gallery and filmstrip (a few hundred KB each would add up).
const thumbs = new Map<string, Promise<Blob>>()
export function rawThumb(key: string, file: Blob, edge = 480): Promise<Blob> {
  let p = thumbs.get(key)
  if (!p) {
    p = orientedPreview(key, file, edge)
    thumbs.set(key, p)
    p.catch(() => thumbs.delete(key))
    while (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value!)
  }
  return p
}

/** ShotLab: the RAW's embedded preview at full size (usually the camera's full-resolution JPEG), upright. Not cached. */
export function rawFull(key: string, file: Blob): Promise<Blob> {
  return orientedPreview(key, file, Infinity, 0.92)
}

/**
 * A thumbnail from a preview JPEG fetched on its own (a remote RAW, see PhotoSource.rawPreview), turned like rawThumb's:
 * `orientation` is the RAW's EXIF orientation. There is no decoder info here, so a landscape preview of a RAW that is
 * stored sideways (6 or 8) is turned; one that already carries its own orientation arrives upright and is left alone.
 */
export function rawThumbFromJpeg(key: string, jpeg: Blob, orientation: number, edge = 480): Promise<Blob> {
  let p = thumbs.get(key)
  if (!p) {
    p = shrinkTurned(jpeg, edge, 0.82, (bmp) => (bmp.width > bmp.height ? (orientation === 6 ? 6 : orientation === 8 ? 5 : 0) : 0))
    thumbs.set(key, p)
    p.catch(() => thumbs.delete(key))
    while (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value!)
  }
  return p
}

function orientedPreview(key: string, file: Blob, edge: number, quality = 0.82): Promise<Blob> {
  return Promise.all([rawPreview(key, file), rawInfo(key, file)]).then(([jpeg, info]) =>
    // Embedded previews often carry no orientation of their own: turn them to match the RAW's when the shapes disagree.
    shrinkTurned(jpeg, edge, quality, (bmp) => ((bmp.width > bmp.height) !== (info.width > info.height) && (info.flip === 5 || info.flip === 6) ? info.flip : 0))
  )
}

/** `turnFor` gives 0 (none), 6 (90 degrees clockwise) or 5 (counter-clockwise) for the decoded preview. */
function shrinkTurned(jpeg: Blob, edge: number, quality: number, turnFor: (bmp: ImageBitmap) => number): Promise<Blob> {
    return Promise.resolve(jpeg).then(async (jpeg) => {
      const bmp = await createImageBitmap(jpeg, { imageOrientation: 'from-image' })
      const turn = turnFor(bmp)
      const k = Math.min(1, edge / Math.max(bmp.width, bmp.height))
      const bw = Math.max(1, Math.round(bmp.width * k)), bh = Math.max(1, Math.round(bmp.height * k))
      const c = turn ? new OffscreenCanvas(bh, bw) : new OffscreenCanvas(bw, bh)
      const g = c.getContext('2d')!
      g.imageSmoothingQuality = 'high'
      if (turn) {
        g.translate(c.width / 2, c.height / 2)
        g.rotate(turn === 6 ? Math.PI / 2 : -Math.PI / 2)
        g.drawImage(bmp, -bw / 2, -bh / 2, bw, bh)
      } else g.drawImage(bmp, 0, 0, bw, bh)
      bmp.close()
      // Untouched when no turn or shrink is needed (keeps the camera's JPEG as it is).
      if (!turn && k === 1) return jpeg
      return c.convertToBlob({ type: 'image/jpeg', quality })
    })
}
