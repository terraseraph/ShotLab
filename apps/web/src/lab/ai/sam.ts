import { OBJ, objKey, setObjMap, type AreaObj, type ObjMap } from '@shared/grade'
import { shrinkWorking, workingSampler, type Working } from '@shotlab/grade/gl'
import type { SamMessage, SamRequest } from './sam-worker'
import { SAM, SAM_ID } from './sam-model'
import { samLayout } from './sam-geom'
import { cacheName } from './lru'
import { getBytes, putBytes } from './cache'
import { exclusive, type ModelState } from './ai'
import { lowMemory } from '../device'
import { sha256hex } from '../sha256'

/**
 * Select object, from the page's side: one worker, the model's state the UI subscribes to, and syncObjMaps, which keeps
 * the grade's object maps (OBJ) in step with the prompts in the recipe: the photo is encoded once (embeddings kept in
 * OPFS), then each new set of prompts is decoded. Nothing runs, and nothing downloads, until the model is on the device.
 */
type Req = SamRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

let worker: Worker | null = null
let nextId = 1
const handlers = new Map<number, (m: SamMessage) => void>()
/** The photo the worker holds embeddings for (null: none). */
let current: { hash: string; iw: number; ih: number } | null = null

function send(req: Req, on: (m: SamMessage) => void, transfer: Transferable[] = []): void {
  worker ??= (() => {
    const w = new Worker(new URL('./sam-worker.ts', import.meta.url), { type: 'module', name: 'shotlab-sam' })
    w.onmessage = (e: MessageEvent<SamMessage>) => handlers.get(e.data.id)?.(e.data)
    w.onerror = (e) => {
      for (const h of handlers.values()) h({ id: 0, kind: 'error', error: e.message || 'Select object stopped' })
      handlers.clear()
      worker = null
      current = null // a fresh worker has no embeddings
    }
    return w
  })()
  const id = nextId++
  handlers.set(id, (m) => {
    if (m.kind === 'done' || m.kind === 'error' || m.kind === 'status') handlers.delete(id)
    on(m)
  })
  worker.postMessage({ ...req, id } as SamRequest, transfer)
}
const call = <T>(req: Req, pick: (m: Extract<SamMessage, { kind: 'done' }>) => T, transfer: Transferable[] = []): Promise<T> =>
  new Promise((resolve, reject) =>
    send(
      req,
      (m) => {
        if (m.kind === 'done') resolve(pick(m))
        else if (m.kind === 'error') reject(new Error(m.error))
      },
      transfer
    )
  )

// ---- the model and what the page is doing (subscribed to by the UI)
export interface SamState extends ModelState {
  /** Prompt sets waiting for or being decoded (and the photo being encoded). */
  busy: number
  /** The last thing that went wrong while selecting (not while downloading). */
  failed: string | null
}
const state: SamState = { cached: false, webgpu: !!(navigator as Navigator & { gpu?: unknown }).gpu, downloading: null, error: null, busy: 0, failed: null }
const listeners = new Set<() => void>()
export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const emit = (): void => listeners.forEach((f) => f())
let checked = false
export function samState(): SamState {
  if (!checked) {
    checked = true
    send({ op: 'status', model: SAM_ID }, (m) => {
      if (m.kind === 'status') {
        state.cached = m.cached
        state.webgpu = m.webgpu
        emit()
      }
    })
  }
  return state
}

/** First use of Select object: fetch the model if this device doesn't have it (no prompt; the SHA check stays in the worker). */
export function ensureSam(): void {
  if (state.cached || state.downloading !== null || state.error) return
  send({ op: 'status', model: SAM_ID }, (m) => {
    if (m.kind !== 'status') return
    state.cached = m.cached
    state.webgpu = m.webgpu
    emit()
    if (!m.cached && state.downloading === null && !state.error) void downloadSam().catch(() => undefined)
  })
}

export function downloadSam(): Promise<void> {
  state.error = null
  state.downloading = 0
  emit()
  return new Promise((resolve, reject) =>
    send({ op: 'download', model: SAM_ID }, (m) => {
      if (m.kind === 'progress') {
        state.downloading = m.done / m.total
        emit()
      } else if (m.kind === 'done') {
        state.downloading = null
        state.cached = true
        emit()
        resolve()
      } else if (m.kind === 'error') {
        state.downloading = null
        state.error = m.error
        emit()
        reject(new Error(m.error))
      }
    })
  )
}

// ---- the photo
/** The photo at the model's size as sRGB bytes (what the model was trained on). */
function pixelsOf(work: Working): { pixels: Uint8Array; iw: number; ih: number } {
  const small = shrinkWorking(work, 1024), sample = workingSampler(small), { iw, ih } = samLayout(work.width, work.height)
  const px = new Uint8Array(iw * ih * 3), t = new Float32Array(3)
  const enc = (v: number): number => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.4) - 0.055)
  for (let y = 0; y < ih; y++)
    for (let x = 0; x < iw; x++) {
      sample(((x + 0.5) / iw) * small.width, ((y + 0.5) / ih) * small.height, t)
      px[(y * iw + x) * 3] = enc(t[0]!)
      px[(y * iw + x) * 3 + 1] = enc(t[1]!)
      px[(y * iw + x) * 3 + 2] = enc(t[2]!)
    }
  return { pixels: px, iw, ih }
}

async function embed(work: Working): Promise<{ hash: string; iw: number; ih: number }> {
  const { pixels, iw, ih } = pixelsOf(work)
  const hash = await sha256hex(pixels)
  if (current?.hash === hash) return current
  const name = await cacheName(['sam', SAM_ID, SAM.format, hash])
  const stored = await getBytes(name)
  if (stored) await call({ op: 'load', model: SAM_ID, embeddings: stored }, () => undefined)
  else {
    const bytes = await call({ op: 'encode', model: SAM_ID, pixels, iw, ih }, (m) => m.embeddings!)
    void putBytes(name, bytes)
  }
  return (current = { hash, iw, ih })
}

// ---- keeping OBJ in step with the recipe
let chain: Promise<unknown> = Promise.resolve()
const inflight = new Set<string>()

/**
 * Makes sure every prompt set in `objs` has its map, decoding the missing ones one after another, and drops maps no
 * prompt set uses any more. `changed` is called after each new map (the editor redraws). Does nothing until the model is
 * on the device. Safe to call on every recipe change.
 */
export function syncObjMaps(work: Working, objs: AreaObj[], changed: () => void): void {
  const want = new Map(objs.map((o) => [objKey(o), o]))
  for (const k of [...OBJ.maps.keys()]) if (!want.has(k)) OBJ.maps.delete(k)
  if (!state.cached) return
  for (const [key, obj] of want) {
    if (OBJ.maps.has(key) || inflight.has(key)) continue
    inflight.add(key)
    state.busy++
    state.failed = null
    emit()
    const job = async (): Promise<void> => {
      const lay = await embed(work)
      const map: ObjMap = await call({ op: 'decode', model: obj.m, obj, iw: lay.iw, ih: lay.ih }, (m) => m.map!)
      if (want.has(key)) (setObjMap(key, map), changed())
    }
    const run = (): Promise<void> => (lowMemory() ? exclusive(job) : job())
    const p = chain.then(run, run)
    chain = p.catch(() => undefined)
    p.catch((e: Error) => {
      state.failed = e.message
    }).finally(() => {
      inflight.delete(key)
      state.busy--
      emit()
    })
  }
}
