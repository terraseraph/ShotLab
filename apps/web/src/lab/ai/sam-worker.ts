/// <reference lib="webworker" />
// Select object, off the main thread: SlimSAM through ONNX Runtime Web. The image encoder (once per photo) uses WebGPU
// when there is one, else WebAssembly; the decoder (per tap, ~0.2 s either way) always uses WebAssembly.
import * as ort from 'onnxruntime-web/webgpu'
import { sha256hex } from '../sha256'
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { SAM_MODELS } from './sam-model'
import { SAM_EDGE, lowToMap, promptOf } from './sam-geom'
import type { AreaObj, ObjMap } from '@shared/grade'

export type SamRequest =
  | { id: number; op: 'status'; model: string }
  | { id: number; op: 'download'; model: string }
  /** pixels: the photo resized to the model's size (iw x ih, long edge 1024), RGB bytes. */
  | { id: number; op: 'encode'; model: string; pixels: Uint8Array; iw: number; ih: number }
  /** Use embeddings found in the OPFS cache instead of encoding. */
  | { id: number; op: 'load'; model: string; embeddings: Uint8Array }
  | { id: number; op: 'decode'; model: string; obj: AreaObj; iw: number; ih: number }

export type SamMessage =
  | { id: number; kind: 'progress'; done: number; total: number }
  | { id: number; kind: 'status'; cached: boolean; webgpu: boolean }
  | { id: number; kind: 'done'; embeddings?: Uint8Array; map?: ObjMap; backend?: string; ms?: number }
  | { id: number; kind: 'error'; error: string }

const post = (m: SamMessage, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer)

ort.env.wasm.wasmPaths = { wasm: ortWasm }
ort.env.wasm.numThreads = 1 // threads need cross-origin isolation
ort.env.logLevel = 'error'

const CACHE = 'shotlab-models-v1'
const EMB = 256 * 64 * 64 // floats in one embedding tensor

type Part = { url: string; sha256: string; bytes: number }

async function cachedFile(f: Part): Promise<ArrayBuffer | null> {
  try {
    const hit = await (await caches.open(CACHE)).match(f.url)
    if (!hit) return null
    const buf = await hit.arrayBuffer()
    if ((await sha256hex(buf)) === f.sha256) return buf
    await (await caches.open(CACHE)).delete(f.url) // damaged: fetch again
  } catch {
    /* no Cache Storage: download each session */
  }
  return null
}

const mem = new Map<string, ArrayBuffer>()
/** One model file: from memory, the browser's cache, or downloaded (reporting `base + bytes so far` of `total`). */
async function file(f: Part, id: number, base: number, total: number): Promise<ArrayBuffer> {
  const m = mem.get(f.url)
  if (m) return m
  const hit = await cachedFile(f)
  if (hit) return (mem.set(f.url, hit), hit)
  const res = await fetch(f.url)
  if (!res.ok || !res.body) throw new Error(`Couldn't download the AI model (${res.status})`)
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    post({ id, kind: 'progress', done: base + got, total })
  }
  const buf = new Uint8Array(got)
  let o = 0
  for (const p of parts) (buf.set(p, o), (o += p.length))
  if ((await sha256hex(buf.buffer)) !== f.sha256) throw new Error('The AI model download was damaged (checksum mismatch). Try again.')
  try {
    await (await caches.open(CACHE)).put(f.url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }))
  } catch {
    /* kept for this session only */
  }
  return (mem.set(f.url, buf.buffer), buf.buffer)
}
async function files(model: string, id: number): Promise<{ enc: ArrayBuffer; dec: ArrayBuffer }> {
  const m = SAM_MODELS[model]
  if (!m) throw new Error(`Unknown model ${model}`)
  const total = m.encoder.bytes + m.decoder.bytes
  return { enc: await file(m.encoder, id, 0, total), dec: await file(m.decoder, id, m.encoder.bytes, total) }
}

const hasGpu = (): boolean => !!(navigator as Navigator & { gpu?: unknown }).gpu
type Sess = { s: ort.InferenceSession; backend: string }
const sessions = new Map<string, Promise<Sess>>()
function session(key: string, bytes: ArrayBuffer, gpu: boolean): Promise<Sess> {
  let p = sessions.get(key)
  if (!p) {
    p = (async (): Promise<Sess> => {
      if (gpu && hasGpu()) {
        try {
          return { s: await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }), backend: 'webgpu' }
        } catch {
          /* no usable adapter: the CPU */
        }
      }
      return { s: await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }), backend: 'wasm' }
    })()
    p.catch(() => sessions.delete(key))
    sessions.set(key, p)
  }
  return p
}

/** The photo's embeddings (both tensors), kept for the decoder. */
let emb: { image: Float32Array; pos: Float32Array } | null = null

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225]

async function encode(r: Extract<SamRequest, { op: 'encode' }>): Promise<void> {
  const t0 = performance.now()
  const { enc } = await files(r.model, r.id)
  const { s, backend } = await session(`${r.model}:enc`, enc, true)
  const px = new Float32Array(3 * SAM_EDGE * SAM_EDGE) // zeros past the photo = the padding, as the model expects
  const plane = SAM_EDGE * SAM_EDGE
  for (let y = 0; y < r.ih; y++)
    for (let x = 0; x < r.iw; x++) for (let c = 0; c < 3; c++) px[c * plane + y * SAM_EDGE + x] = (r.pixels[(y * r.iw + x) * 3 + c]! / 255 - MEAN[c]!) / STD[c]!
  const out = await s.run({ pixel_values: new ort.Tensor('float32', px, [1, 3, SAM_EDGE, SAM_EDGE]) })
  const bytes = new Uint8Array(2 * EMB * 4)
  bytes.set(new Uint8Array(((await out.image_embeddings!.getData()) as Float32Array).slice().buffer), 0)
  bytes.set(new Uint8Array(((await out.image_positional_embeddings!.getData()) as Float32Array).slice().buffer), EMB * 4)
  out.image_embeddings!.dispose()
  out.image_positional_embeddings!.dispose()
  keep(bytes)
  post({ id: r.id, kind: 'done', embeddings: bytes, ms: Math.round(performance.now() - t0), backend }, [bytes.buffer])
}

/** Keep a copy of the embeddings for decoding (the original goes back to the page for the cache). */
function keep(bytes: Uint8Array): void {
  const b = bytes.slice().buffer
  emb = { image: new Float32Array(b, 0, EMB), pos: new Float32Array(b, EMB * 4, EMB) }
}

async function decode(r: Extract<SamRequest, { op: 'decode' }>): Promise<void> {
  if (!emb) throw new Error('No photo is ready for selection')
  const t0 = performance.now()
  const { dec } = await files(r.model, r.id)
  const { s } = await session(`${r.model}:dec`, dec, false)
  const lay = { iw: r.iw, ih: r.ih }
  const { xy, labels } = promptOf(r.obj, lay)
  const out = await s.run({
    input_points: new ort.Tensor('float32', Float32Array.from(xy), [1, 1, labels.length, 2]),
    input_labels: new ort.Tensor('int64', BigInt64Array.from(labels.map(BigInt)), [1, 1, labels.length]),
    image_embeddings: new ort.Tensor('float32', emb.image, [1, 256, 64, 64]),
    image_positional_embeddings: new ort.Tensor('float32', emb.pos, [1, 256, 64, 64])
  })
  const iou = (await out.iou_scores!.getData()) as Float32Array, masks = (await out.pred_masks!.getData()) as Float32Array
  let best = 0
  for (let k = 1; k < iou.length; k++) if (iou[k]! > iou[best]!) best = k
  const map = lowToMap(masks.subarray(best * 65536, (best + 1) * 65536), lay, r.obj.box)
  post({ id: r.id, kind: 'done', map, ms: Math.round(performance.now() - t0) }, [map.data.buffer])
}

self.onmessage = async (e: MessageEvent<SamRequest>) => {
  const r = e.data
  try {
    if (r.op === 'status') {
      const m = SAM_MODELS[r.model]
      const cached = !!m && (mem.has(m.encoder.url) || !!(await cachedFile(m.encoder))) && (mem.has(m.decoder.url) || !!(await cachedFile(m.decoder)))
      post({ id: r.id, kind: 'status', cached, webgpu: hasGpu() })
    } else if (r.op === 'download') {
      await files(r.model, r.id)
      post({ id: r.id, kind: 'done' })
    } else if (r.op === 'load') {
      if (r.embeddings.byteLength !== 2 * EMB * 4) throw new Error('damaged embeddings')
      keep(r.embeddings)
      post({ id: r.id, kind: 'done' })
    } else if (r.op === 'encode') await encode(r)
    else await decode(r)
  } catch (err) {
    post({ id: r.id, kind: 'error', error: (err as Error).message || String(err) })
  }
}
