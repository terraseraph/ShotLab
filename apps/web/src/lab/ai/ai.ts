import type { Linear16 } from '../decode'
import type { AiMessage, AiRequest } from './denoise-worker'
import { lowMemory } from '../device'
import { getCached, putCached } from './cache' // ShotLab: OPFS persistence
import { nafnetUrl, type AiModelId } from './model'
import { inputOf, unionOf, type Block, type Rect } from './plan'

/**
 * AI Denoise, from the page's side: one worker, one job at a time; per-photo state the UI subscribes to; results kept
 * at full size for the last few photos (a full-size result is 6 bytes a pixel).
 */
export type AiState =
  | { phase: 'idle' }
  | { phase: 'queued' }
  | { phase: 'running'; done: number; total: number }
  | { phase: 'ready'; backend: string; ms: number; peakMB?: number }
  | { phase: 'error'; error: string }

export interface ModelState {
  cached: boolean
  webgpu: boolean
  /** 0..1 while downloading, null otherwise. */
  downloading: number | null
  error: string | null
}

let worker: Worker | null = null
let nextId = 1
const handlers = new Map<number, (m: AiMessage) => void>()
type Req = AiRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never
function send(req: Req, on: (m: AiMessage) => void, transfer: Transferable[] = []): number {
  worker ??= (() => {
    const w = new Worker(new URL('./denoise-worker.ts', import.meta.url), { type: 'module', name: 'shotlab-ai' })
    w.onmessage = (e: MessageEvent<AiMessage>) => handlers.get(e.data.id)?.(e.data)
    w.onerror = (e) => {
      for (const h of handlers.values()) h({ id: 0, kind: 'error', error: e.message || 'AI Denoise stopped' })
      handlers.clear()
      worker = null
    }
    w.postMessage({ id: 0, op: 'config', nafnetUrl: nafnetUrl() } satisfies AiRequest)
    return w
  })()
  const id = nextId++
  handlers.set(id, (m) => {
    if (m.kind === 'done' || m.kind === 'error' || m.kind === 'status') handlers.delete(id)
    on(m)
  })
  worker.postMessage({ ...req, id } as AiRequest, transfer)
  return id
}

// ---- subscribers (the Detail panel and the editor's working image)
const listeners = new Set<() => void>()
export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const emit = (): void => listeners.forEach((f) => f())

// ---- the model
const gpu = !!(navigator as Navigator & { gpu?: unknown }).gpu
const models: Record<AiModelId, ModelState> = {
  rawnind: { cached: false, webgpu: gpu, downloading: null, error: null },
  nafnet: { cached: false, webgpu: gpu, downloading: null, error: null }
}
const checked: Partial<Record<AiModelId, true>> = {}
export function modelState(which: AiModelId = 'rawnind'): ModelState {
  const model = models[which]
  if (!checked[which]) {
    checked[which] = true
    send({ op: 'status', model: which }, (m) => {
      if (m.kind === 'status') {
        model.cached = m.cached
        model.webgpu = m.webgpu
        emit()
      }
    })
  }
  return model
}

export function downloadModel(which: AiModelId = 'rawnind'): Promise<void> {
  const model = models[which]
  model.error = null
  model.downloading = 0
  emit()
  return new Promise((resolve, reject) =>
    send({ op: 'download', model: which }, (m) => {
      if (m.kind === 'progress') {
        model.downloading = m.done / m.total
        emit()
      } else if (m.kind === 'done') {
        model.downloading = null
        model.cached = true
        emit()
        resolve()
      } else if (m.kind === 'error') {
        model.downloading = null
        model.error = m.error
        emit()
        reject(new Error(m.error))
      }
    })
  )
}

/** Starts the model's session ahead of the first run (the worker only does it when the file is already on the device), for a photo whose result came from the cache: zooming would otherwise pay ~2 s for it. */
export function warmModel(which: AiModelId): void {
  if (lowMemory() || warmed[which]) return
  warmed[which] = true
  send({ op: 'warm', model: which }, () => undefined)
}
const warmed: Partial<Record<AiModelId, true>> = {}

// ---- results
const states = new Map<string, AiState>()
const results = new Map<string, Linear16>()
const pending = new Map<string, Promise<Linear16>>()
/** Full-size results kept (6 bytes a pixel each): one on phones. */
const KEEP = lowMemory() ? 1 : 2
/** Photos the user chose to run although they looked too big for this device. */
const allowed = new Set<string>()
export const allowLarge = (key: string): void => (allowed.add(key), emit())
export const isAllowed = (key: string): boolean => allowed.has(key)

/** Results, pending jobs and the OPFS cache are kept per photo AND headroom (a result is scaled by it, and a headroom result is Rec.2020: the `w`
 *  also keeps results cached before wide gamut, which are sRGB, from being read as Rec.2020); states per photo. */
const rk = (key: string, headroom: number): string => (headroom > 1 ? `${key}#${headroom}w` : key)

/** Results are kept apart: full-size ones (KEEP) and the working-size previews (their key holds an `@`), so one never pushes out the other. */
function remember(k: string, img: Linear16): void {
  results.set(k, img)
  const preview = k.includes('@'), limit = preview ? 4 : KEEP
  const same = [...results.keys()].filter((x) => x.includes('@') === preview)
  for (const x of same.slice(0, Math.max(0, same.length - limit))) results.delete(x)
}

/** The state of a photo's job `slot`: the preview (or the one RawNIND run) is under the photo's key, the full-size run under `key:full`, a zoomed region under `key:region`. */
export const fullSlot = (key: string): string => `${key}:full`
export const regionSlot = (key: string): string => `${key}:region`
export const slotState = (slot: string): AiState => states.get(slot) ?? { phase: 'idle' }

const controllers = new Map<string, AbortController>()
/** Stops the job running under `slot` (a photo key or one of the slots above); its promise rejects with AbortError. */
export const cancel = (slot: string): void => controllers.get(slot)?.abort()

export function stateOf(key: string): AiState {
  return states.get(key) ?? (results.has(key) || results.has(rk(key, 4)) ? { phase: 'ready', backend: '', ms: 0 } : { phase: 'idle' })
}

export function resultOf(key: string, headroom = 1): Linear16 | null {
  const k = rk(key, headroom), r = results.get(k)
  if (r) {
    results.delete(k)
    results.set(k, r) // most recently used
  }
  return r ?? null
}

/** Drop the results kept in memory (after the OPFS cache is cleared), so no photo still shows a cached result. */
export function forgetResults(): void {
  results.clear()
  blocks.clear()
  for (const [k, s] of states) if (s.phase === 'ready') states.delete(k)
  emit()
}

let queue: Promise<unknown> = Promise.resolve()
/** Runs `f` after the AI jobs queued so far (Select object uses it on low-memory devices, so it never overlaps a Denoise run). */
export function exclusive<T>(f: () => Promise<T>): Promise<T> {
  const p = queue.then(f, f)
  queue = p.catch(() => undefined)
  return p
}

/**
 * The photo's AI Denoise at full size (linear sRGB, like a full-size develop): cached, else computed. `load` is given for the
 * photo model (NAFNet), which denoises the decoded picture instead of the file: it returns the full-size image to work on,
 * which is handed to the worker (so it must be one nobody else is still using).
 */
export function denoise(key: string, file: Blob, headroom = 1, load?: () => Promise<Linear16>, slot = key): Promise<Linear16> {
  const hit = resultOf(key, headroom), k = rk(key, headroom)
  if (hit) return Promise.resolve(hit)
  let p = pending.get(k)
  if (p) return p
  states.set(slot, { phase: 'queued' })
  emit()
  const ac = new AbortController()
  controllers.set(slot, ac)
  const which: AiModelId = load ? 'nafnet' : 'rawnind'
  const job = async (): Promise<Linear16> => {
    if (ac.signal.aborted) {
      states.delete(slot)
      emit()
      throw new DOMException('Cancelled', 'AbortError')
    }
    // ShotLab: a result kept in OPFS from an earlier session or photo skips the model
    const stored = await getCached(k, file)
    if (stored) {
      stored.headroom = headroom
      remember(k, stored)
      states.set(slot, { phase: 'ready', backend: 'cache', ms: 0 })
      if (load) warmModel('nafnet')
      emit()
      return stored
    }
    const input = load ? await load() : null
    const model = models[which]
    return new Promise((resolve, reject) => {
      const wid = send(
        input
          ? { op: 'runImage', key, width: input.width, height: input.height, data: input.data.buffer as ArrayBuffer, headroom }
          : { op: 'run', key, file, headroom: headroom > 1 },
        (m) => {
          if (m.kind === 'progress' && m.stage === 'denoise') {
            states.set(slot, { phase: 'running', done: m.done, total: m.total })
            emit()
          } else if (m.kind === 'progress' && m.stage === 'download') {
            model.downloading = m.done / m.total
            emit()
          } else if (m.kind === 'done' && m.data) {
            const img: Linear16 = { width: m.width!, height: m.height!, raw: true, data: new Uint16Array(m.data), headroom }
            remember(k, img)
            model.downloading = null
            model.cached = true
            states.set(slot, { phase: 'ready', backend: m.backend ?? '', ms: m.ms ?? 0, peakMB: m.peakMB })
            emit()
            void putCached(k, file, img)
            resolve(img)
          } else if (m.kind === 'error') {
            model.downloading = null
            if (ac.signal.aborted) states.delete(slot)
            else states.set(slot, { phase: 'error', error: m.error })
            emit()
            reject(ac.signal.aborted ? new DOMException('Cancelled', 'AbortError') : new Error(m.error))
          }
        },
        input ? [input.data.buffer] : []
      )
      ac.signal.addEventListener('abort', () => send({ op: 'cancel', target: wid }, () => undefined))
    })
  }
  p = queue.then(job, job)
  queue = p.catch(() => undefined)
  pending.set(k, p)
  p.finally(() => {
    pending.delete(k)
    if (controllers.get(slot) === ac) controllers.delete(slot)
  }).catch(() => undefined)
  return p
}

// ---- zoomed regions: the blocks of a photo's full-size NAFNet result computed so far (a block is 384 px, see plan.ts), per photo

interface Done extends Block {
  data: Uint16Array
}
const blocks = new Map<string, Done>()
const bk = (key: string, headroom: number, b: Block): string => `${rk(key, headroom)}|${b.bx},${b.by}`
const cropOf = (img: Linear16, r: Rect): Linear16 => {
  const data = new Uint16Array(r.w * r.h * 3)
  for (let y = 0; y < r.h; y++) data.set(img.data.subarray(((r.y + y) * img.width + r.x) * 3, ((r.y + y) * img.width + r.x + r.w) * 3), y * r.w * 3)
  return { width: r.w, height: r.h, raw: img.raw, data, headroom: img.headroom }
}

/**
 * Denoises the blocks of `want` that aren't computed yet, one model run each on the block plus 64 px of context, and keeps them
 * (so zooming or panning over the same ground costs nothing). `read` gives the photo's pixels of a rect at full size (the union
 * of the missing blocks' inputs, read once). Resolves false when `signal` aborted (blocks done by then stay).
 * Runs through the same queue as the other jobs and reports under `regionSlot(key)`.
 */
export function denoiseRegion(key: string, headroom: number, size: { w: number; h: number }, want: Block[], read: (r: Rect) => Promise<Linear16>, signal: AbortSignal): Promise<boolean> {
  const slot = regionSlot(key)
  const job = async (): Promise<boolean> => {
    const todo = want.filter((b) => !blocks.has(bk(key, headroom, b)))
    if (!todo.length) return true
    const win = unionOf(todo.map((b) => inputOf(b, size.w, size.h)))
    states.set(slot, { phase: 'running', done: 0, total: todo.length })
    emit()
    try {
      if (signal.aborted) return false
      const img = await read(win)
      let done = 0
      for (const b of todo) {
        if (signal.aborted) return false
        const inp = inputOf(b, size.w, size.h), part = cropOf(img, { ...inp, x: inp.x - win.x, y: inp.y - win.y })
        const out = await new Promise<Uint16Array>((resolve, reject) =>
          send(
            { op: 'runImage', key, width: part.width, height: part.height, data: part.data.buffer as ArrayBuffer, headroom },
            (m) => (m.kind === 'done' && m.data ? resolve(new Uint16Array(m.data)) : m.kind === 'error' ? reject(new Error(m.error)) : undefined),
            [part.data.buffer]
          )
        )
        const core = cropOf({ width: part.width, height: part.height, raw: true, data: out }, { x: b.x - inp.x, y: b.y - inp.y, w: b.w, h: b.h })
        blocks.set(bk(key, headroom, b), { ...b, data: core.data })
        while (blocks.size > 64) blocks.delete(blocks.keys().next().value!)
        states.set(slot, { phase: 'running', done: ++done, total: todo.length })
        emit()
      }
      states.set(slot, { phase: 'ready', backend: '', ms: 0 })
      return true
    } catch (e) {
      states.set(slot, { phase: 'error', error: (e as Error).message })
      throw e
    } finally {
      if (signal.aborted) states.delete(slot)
      emit()
    }
  }
  const p = queue.then(job, job)
  queue = p.catch(() => undefined)
  return p
}

/** The computed blocks of `want` laid out as the photo's region `r` (every block of `want` must be computed). */
export function regionOf(key: string, headroom: number, r: Rect, want: Block[]): Linear16 {
  const data = new Uint16Array(r.w * r.h * 3)
  for (const w of want) {
    const b = blocks.get(bk(key, headroom, w))!
    const x0 = Math.max(r.x, b.x), x1 = Math.min(r.x + r.w, b.x + b.w)
    for (let y = Math.max(r.y, b.y); y < Math.min(r.y + r.h, b.y + b.h); y++)
      data.set(b.data.subarray(((y - b.y) * b.w + x0 - b.x) * 3, ((y - b.y) * b.w + x1 - b.x) * 3), ((y - r.y) * r.w + x0 - r.x) * 3)
  }
  return { width: r.w, height: r.h, raw: true, data, headroom }
}

/**
 * Amount: Camera Raw 18.7's Denoise blend, as RAWmakase reads it: each pixel keeps the AI image's colour and takes a
 * luminance (mean of the channels) blended from the plain and AI images by a weight of 0.4375 at 25, 0.70 at 50, 1 at
 * 100, linear between (0 at 0).
 */
export function amountWeight(amount: number): number {
  const a = Math.max(0, Math.min(100, amount))
  const pts: [number, number][] = [[0, 0], [25, 0.4375], [50, 0.7], [100, 1]]
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!
    if (a <= x1) return y0 + ((a - x0) / (x1 - x0)) * (y1 - y0)
  }
  return 1
}

/** Blend `plain` toward `ai` by Amount (same size expected; `ai` is sampled to `plain`'s size if they differ).
 *  `inPlace` writes into `plain` (exports: saves a full-size copy). */
export function blend(plain: Linear16, ai: Linear16, amount: number, inPlace = false): Linear16 {
  const w = amountWeight(amount)
  const out = inPlace ? plain.data : new Uint16Array(plain.data.length)
  const sx = ai.width / plain.width, sy = ai.height / plain.height
  const same = ai.width === plain.width && ai.height === plain.height
  for (let y = 0; y < plain.height; y++) {
    const ay = same ? y : Math.min(ai.height - 1, Math.floor((y + 0.5) * sy))
    for (let x = 0; x < plain.width; x++) {
      const ax = same ? x : Math.min(ai.width - 1, Math.floor((x + 0.5) * sx))
      const i = (y * plain.width + x) * 3, j = (ay * ai.width + ax) * 3
      const pr = plain.data[i]!, pg = plain.data[i + 1]!, pb = plain.data[i + 2]!
      const ar = ai.data[j]!, ag = ai.data[j + 1]!, ab = ai.data[j + 2]!
      const lp = (pr + pg + pb) / 3, la = (ar + ag + ab) / 3
      if (la < 1) {
        out[i] = pr + (ar - pr) * w
        out[i + 1] = pg + (ag - pg) * w
        out[i + 2] = pb + (ab - pb) * w
        continue
      }
      const k = (lp + (la - lp) * w) / la
      out[i] = Math.min(65535, ar * k)
      out[i + 1] = Math.min(65535, ag * k)
      out[i + 2] = Math.min(65535, ab * k)
    }
  }
  return { width: plain.width, height: plain.height, raw: plain.raw, data: out, headroom: plain.headroom }
}
