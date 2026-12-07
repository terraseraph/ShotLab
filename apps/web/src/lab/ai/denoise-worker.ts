/// <reference lib="webworker" />
// AI Denoise, off the main thread: RawNIND UtNet2 (Bayer) through ONNX Runtime Web (WebGPU, else WebAssembly on the
// CPU), tiled and assembled by native/shotlab-raw (packing, gain fit, shadow and highlight handling: see its ai.rs).
import * as ort from 'onnxruntime-web/webgpu'
import { sha256hex } from '../sha256'
// ONNX Runtime Web 1.31's WebGPU bundle pairs with the asyncify build (not jsep, as older releases did).
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { MODEL } from './model'

export type AiRequest = { id: number; op: 'status' } | { id: number; op: 'download' } | { id: number; op: 'run'; key: string; file: Blob; headroom?: boolean }

export type AiMessage =
  | { id: number; kind: 'progress'; done: number; total: number; stage: 'download' | 'denoise' }
  | { id: number; kind: 'status'; cached: boolean; webgpu: boolean }
  | { id: number; kind: 'done'; width?: number; height?: number; data?: ArrayBuffer; backend?: string; ms?: number; peakMB?: number }
  | { id: number; kind: 'error'; error: string }

const post = (m: AiMessage, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(m, transfer)

ort.env.wasm.wasmPaths = { wasm: ortWasm }
ort.env.wasm.numThreads = 1 // threads need cross-origin isolation; WebGPU doesn't use them anyway
ort.env.logLevel = 'error'

const CACHE = 'shotlab-models-v1'

const hex = (buf: ArrayBuffer): Promise<string> => sha256hex(buf)

async function cachedModel(): Promise<ArrayBuffer | null> {
  try {
    const hit = await (await caches.open(CACHE)).match(MODEL.url)
    if (!hit) return null
    const buf = await hit.arrayBuffer()
    if ((await hex(buf)) === MODEL.sha256) return buf
    await (await caches.open(CACHE)).delete(MODEL.url) // damaged: fetch again
  } catch {
    /* no Cache Storage (private window): download each session */
  }
  return null
}

let memModel: ArrayBuffer | null = null
async function model(id: number): Promise<ArrayBuffer> {
  if (memModel) return memModel
  const hit = await cachedModel()
  if (hit) return (memModel = hit)
  const res = await fetch(MODEL.url)
  if (!res.ok || !res.body) throw new Error(`Couldn't download the AI model (${res.status})`)
  const total = Number(res.headers.get('content-length')) || MODEL.bytes
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    post({ id, kind: 'progress', stage: 'download', done: got, total })
  }
  const buf = new Uint8Array(got)
  let o = 0
  for (const p of parts) (buf.set(p, o), (o += p.length))
  if ((await hex(buf.buffer)) !== MODEL.sha256) throw new Error('The AI model download was damaged (checksum mismatch). Try again.')
  try {
    await (await caches.open(CACHE)).put(MODEL.url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }))
  } catch {
    /* kept for this session only */
  }
  return (memModel = buf.buffer)
}

let session: Promise<{ s: ort.InferenceSession; backend: string }> | null = null
function getSession(id: number): Promise<{ s: ort.InferenceSession; backend: string }> {
  session ??= (async () => {
    const bytes = await model(id)
    const webgpu = !!(navigator as Navigator & { gpu?: unknown }).gpu
    if (webgpu) {
      try {
        return { s: await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }), backend: 'webgpu' }
      } catch {
        /* no usable adapter: fall back to the CPU */
      }
    }
    return { s: await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }), backend: 'wasm' }
  })()
  session.catch(() => (session = null))
  return session
}

interface Raw {
  memory: WebAssembly.Memory
  alloc(len: number): number
  open(ptr: number, len: number): number
  close(): void
  pack_tile(px: number, py: number, size: number): number
  ai_begin(): number
  ai_scratch(): number
  ai_put(tx: number, ty: number): number
  ai_finish(): number
  set_headroom(on: number): void
  set_space(space: number): void
  out_ptr(): number
  out_len(): number
  out_w(): number
  out_h(): number
  err_ptr(): number
  err_len(): number
}
let raw: Promise<Raw> | null = null
const loadRaw = (): Promise<Raw> =>
  (raw ??= WebAssembly.instantiateStreaming(fetch(new URL('../raw/shotlab_raw.wasm', import.meta.url)), {}).then((r) => r.instance.exports as unknown as Raw))

const check = (x: Raw, code: number): void => {
  if (code !== 0) throw new Error(new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.err_ptr(), x.err_len())) || 'RAW decoder error')
}

const TILE = 512, CORE = 384, OVERLAP = 64

async function run(id: number, file: Blob, headroom: boolean): Promise<void> {
  const t0 = performance.now()
  const { s, backend } = await getSession(id)
  const x = await loadRaw()
  x.close()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const p = x.alloc(bytes.length)
  new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes)
  check(x, x.open(p, bytes.length))
  try {
    check(x, x.ai_begin())
    const cols = x.out_w(), rows = x.out_h(), total = cols * rows
    const scratch = x.ai_scratch()
    let done = 0
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        check(x, x.pack_tile(tx * CORE - OVERLAP, ty * CORE - OVERLAP, TILE))
        const input = new Float32Array(new Uint8Array(x.memory.buffer, x.out_ptr(), x.out_len()).slice().buffer)
        const out = await s.run({ [s.inputNames[0]!]: new ort.Tensor('float32', input, [1, 4, TILE, TILE]) })
        const t = out[s.outputNames[0]!]!
        const data = (await t.getData()) as Float32Array
        new Float32Array(x.memory.buffer, scratch, data.length).set(data)
        t.dispose()
        check(x, x.ai_put(tx, ty))
        post({ id, kind: 'progress', stage: 'denoise', done: ++done, total })
      }
    }
    x.set_space(headroom ? 1 : 0) // headroom and Rec.2020 go together (decode.spaceOf)
    x.set_headroom(headroom ? 1 : 0) // the result is written as value / 4 (no highlight rebuild on this path)
    check(x, x.ai_finish())
    const width = x.out_w(), height = x.out_h()
    const data = new Uint8Array(x.memory.buffer, x.out_ptr(), x.out_len()).slice().buffer
    // the decoder's memory high-water mark (WebAssembly memory only grows), for checking phone budgets
    const peakMB = Math.round(x.memory.buffer.byteLength / 1e6)
    post({ id, kind: 'done', width, height, data, backend, ms: Math.round(performance.now() - t0), peakMB }, [data])
  } finally {
    x.close()
    // WebAssembly memory only grows: start the decoder afresh next time (a full-size assembly is several hundred MB).
    raw = null
  }
}

self.onmessage = async (e: MessageEvent<AiRequest>) => {
  const r = e.data
  try {
    if (r.op === 'status') {
      post({ id: r.id, kind: 'status', cached: !!memModel || !!(await cachedModel()), webgpu: !!(navigator as Navigator & { gpu?: unknown }).gpu })
    } else if (r.op === 'download') {
      await model(r.id)
      post({ id: r.id, kind: 'done' })
    } else {
      await run(r.id, r.file, !!r.headroom)
    }
  } catch (err) {
    post({ id: r.id, kind: 'error', error: (err as Error).message || String(err) })
  }
}
