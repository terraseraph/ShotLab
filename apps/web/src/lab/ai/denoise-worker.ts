/// <reference lib="webworker" />
// AI Denoise, off the main thread, through ONNX Runtime Web (WebGPU, else WebAssembly on the CPU). Two models:
//  - RawNIND UtNet2 (Bayer RAWs), tiled and assembled by native/shotlab-raw (packing, gain fit, shadow and highlight handling: see its ai.rs);
//  - NAFNet (every other picture), tiled here on an already decoded image.
import * as ort from 'onnxruntime-web/webgpu'
import { sha256hex } from '../sha256'
// ONNX Runtime Web 1.31's WebGPU bundle pairs with the asyncify build (not jsep, as older releases did).
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { MODEL, NAFNET, NAFNET_URL, type AiModelId } from './model'
import { feather, reflect, tileStarts, TILE as STILE, OVERLAP as SOVERLAP } from './plan'

export type AiRequest =
  /** The page's model URL override (workers can't read it themselves). */
  | { id: number; op: 'config'; nafnetUrl: string }
  | { id: number; op: 'status'; model?: AiModelId }
  | { id: number; op: 'download'; model?: AiModelId }
  /** Creates the model's session now (shader compile, ~2 s), so the first run after it doesn't pay for it. */
  | { id: number; op: 'warm'; model: AiModelId }
  /** Stops request `target` at its next tile (it answers with an error). */
  | { id: number; op: 'cancel'; target: number }
  | { id: number; op: 'run'; key: string; file: Blob; headroom?: boolean }
  /** NAFNet on a decoded picture: linear 16-bit RGB (65535 = `headroom`; Rec.2020 when headroom > 1, else sRGB). The buffer is handed over. */
  | { id: number; op: 'runImage'; key: string; width: number; height: number; data: ArrayBuffer; headroom: number }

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

const cancelled = new Set<number>()
const stopIfCancelled = (id: number): void => {
  if (cancelled.delete(id)) throw new Error('Cancelled')
}

const hex = (buf: ArrayBuffer): Promise<string> => sha256hex(buf)

interface ModelFile {
  url: string
  sha256: string
  bytes: number
}

async function cachedFile(f: ModelFile): Promise<Uint8Array | null> {
  try {
    const hit = await (await caches.open(CACHE)).match(f.url)
    if (!hit) return null
    const buf = await hit.arrayBuffer()
    if ((await hex(buf)) === f.sha256) return new Uint8Array(buf)
    await (await caches.open(CACHE)).delete(f.url) // damaged: fetch again
  } catch {
    /* no Cache Storage (private window): download each session */
  }
  return null
}

/** Whether the file is in Cache Storage (not re-checked: the download is, and a bad one is fetched again). */
const has = (f: ModelFile): Promise<boolean> => caches.open(CACHE).then((c) => c.match(f.url)).then((r) => !!r, () => false)

/** One verified model file: from Cache Storage, else downloaded (bytes so far through `on`) and kept. */
async function fetchFile(f: ModelFile, on: (got: number) => void): Promise<Uint8Array> {
  const hit = await cachedFile(f)
  if (hit) return hit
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
    on(got)
  }
  const buf = new Uint8Array(got)
  let o = 0
  for (const p of parts) (buf.set(p, o), (o += p.length))
  if ((await hex(buf.buffer)) !== f.sha256) throw new Error('The AI model download was damaged (checksum mismatch). Try again.')
  try {
    await (await caches.open(CACHE)).put(f.url, new Response(buf, { headers: { 'content-type': 'application/octet-stream' } }))
  } catch {
    /* kept for this session only */
  }
  return buf
}

let memModel: Uint8Array | null = null
const model = async (id: number): Promise<Uint8Array> =>
  (memModel ??= await fetchFile(MODEL, (got) => post({ id, kind: 'progress', stage: 'download', done: got, total: MODEL.bytes })))

let nafnetUrl = NAFNET_URL
const nafnetFile = (): ModelFile => ({ url: nafnetUrl, sha256: NAFNET.sha256, bytes: NAFNET.bytes })
let memNafnet: Uint8Array | null = null
const nafnetBytes = async (id: number): Promise<Uint8Array> =>
  (memNafnet ??= await fetchFile(nafnetFile(), (got) => post({ id, kind: 'progress', stage: 'download', done: got, total: NAFNET.bytes })))

interface Sess {
  s: ort.InferenceSession
  backend: string
}
const sessions: Partial<Record<AiModelId, Promise<Sess>>> = {}
function getSession(id: number, which: AiModelId = 'rawnind'): Promise<Sess> {
  const p = (sessions[which] ??= (async () => {
    const bytes = which === 'nafnet' ? await nafnetBytes(id) : await model(id)
    const opts = (ep: string): ort.InferenceSession.SessionOptions => ({
      executionProviders: [ep],
      graphOptimizationLevel: 'all',
      logSeverityLevel: 3
    })
    const webgpu = !!(navigator as Navigator & { gpu?: unknown }).gpu
    if (webgpu) {
      try {
        return { s: await ort.InferenceSession.create(bytes, opts('webgpu')), backend: 'webgpu' }
      } catch {
        /* no usable adapter: fall back to the CPU */
      }
    }
    return { s: await ort.InferenceSession.create(bytes, opts('wasm')), backend: 'wasm' }
  })())
  p.catch(() => delete sessions[which])
  return p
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
        stopIfCancelled(id)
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

// ---- NAFNet on a decoded picture

const srgbDecode = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
/** Linear 0..1 (to 16-bit resolution) -> sRGB encoded 0..1. */
const ENCODE = new Float32Array(65536).map((_, i) => {
  const v = i / 65535
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055
})
// Rec.2020 <-> sRGB (linear): the same matrices as @shotlab/grade
const TO_SRGB = [1.660491, -0.587641, -0.07285, -0.12455, 1.1329, -0.008349, -0.018151, -0.100579, 1.11873]
const TO_2020 = [0.627404, 0.329283, 0.043313, 0.069097, 0.91954, 0.011362, 0.016391, 0.088013, 0.895595]
/** v = m x v, in place. */
function mul(m: number[], v: number[]): void {
  const a = v[0]!, b = v[1]!, c = v[2]!
  v[0] = m[0]! * a + m[1]! * b + m[2]! * c
  v[1] = m[3]! * a + m[4]! * b + m[5]! * c
  v[2] = m[6]! * a + m[7]! * b + m[8]! * c
}

/**
 * Denoise `width` x `height` linear RGB with NAFNet: 512 px tiles overlapping by 64, feathered. The model sees display sRGB
 * (encoded, clamped to 0..1). What the clamp takes off (highlights above white when the image has headroom, colour outside
 * sRGB) is added back to the denoised pixel afterwards, so those keep the original's values (and its noise: they are only
 * the clipped part). The result is in the input's own space and scale.
 */
async function runImage(id: number, width: number, height: number, buf: ArrayBuffer, headroom: number): Promise<void> {
  const t0 = performance.now()
  const { s, backend } = await getSession(id, 'nafnet')
  const src = new Uint16Array(buf)
  const wide = headroom > 1, k = headroom / 65535
  const out = new Uint16Array(src.length)
  const xs = tileStarts(Math.max(width, STILE), STILE, SOVERLAP), ys = tileStarts(Math.max(height, STILE), STILE, SOVERLAP)
  const tw = xs.size, th = ys.size, plane = tw * th
  const input = new Float32Array(3 * plane)
  const lin = [0, 0, 0]
  const total = xs.starts.length * ys.starts.length
  const load = (i: number): void => {
    lin[0] = src[i]! * k
    lin[1] = src[i + 1]! * k
    lin[2] = src[i + 2]! * k
    if (wide) mul(TO_SRGB, lin)
  }
  let done = 0
  for (let tyI = 0; tyI < ys.starts.length; tyI++) {
    for (let txI = 0; txI < xs.starts.length; txI++) {
      stopIfCancelled(id)
      const x0 = xs.starts[txI]!, y0 = ys.starts[tyI]!
      for (let y = 0; y < th; y++) {
        const row = reflect(y0 + y, height) * width // the model takes exactly 512 x 512: a shorter side is filled by mirroring the photo
        for (let x = 0; x < tw; x++) {
          load((row + reflect(x0 + x, width)) * 3)
          for (let c = 0; c < 3; c++) {
            const v = lin[c]!
            input[c * plane + y * tw + x] = ENCODE[Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 65535)]!
          }
        }
      }
      const res = await s.run({ [s.inputNames[0]!]: new ort.Tensor('float32', input, [1, 3, th, tw]) })
      const t = res[s.outputNames[0]!]!
      const den = (await t.getData()) as Float32Array
      for (let y = 0; y < th && y0 + y < height; y++) {
        const ay = feather(y, tyI > 0)
        for (let x = 0; x < tw && x0 + x < width; x++) {
          const a = feather(x, txI > 0) * ay, i = ((y0 + y) * width + x0 + x) * 3
          load(i)
          for (let c = 0; c < 3; c++) {
            const o = lin[c]!, d = den[c * plane + y * tw + x]!
            // denoised (clamped, back to linear) + what the clamp took off the original
            lin[c] = srgbDecode(d < 0 ? 0 : d > 1 ? 1 : d) + (o - (o < 0 ? 0 : o > 1 ? 1 : o))
          }
          if (wide) mul(TO_2020, lin)
          for (let c = 0; c < 3; c++) {
            const v = Math.min(65535, Math.max(0, Math.round(lin[c]! / k)))
            out[i + c] = a >= 1 ? v : Math.round(out[i + c]! + (v - out[i + c]!) * a)
          }
        }
      }
      t.dispose()
      post({ id, kind: 'progress', stage: 'denoise', done: ++done, total })
    }
  }
  post({ id, kind: 'done', width, height, data: out.buffer, backend, ms: Math.round(performance.now() - t0) }, [out.buffer])
}

self.onmessage = async (e: MessageEvent<AiRequest>) => {
  const r = e.data
  try {
    if (r.op === 'cancel') {
      cancelled.add(r.target)
      return
    }
    if (r.op === 'config') {
      nafnetUrl = r.nafnetUrl
      return
    }
    if (r.op === 'status') {
      const cached =
        r.model === 'nafnet'
          ? !!memNafnet || (await has(nafnetFile()))
          : !!memModel || (await has(MODEL))
      post({ id: r.id, kind: 'status', cached, webgpu: !!(navigator as Navigator & { gpu?: unknown }).gpu })
    } else if (r.op === 'download') {
      await (r.model === 'nafnet' ? nafnetBytes(r.id) : model(r.id))
      post({ id: r.id, kind: 'done' })
    } else if (r.op === 'warm') {
      if (r.model === 'nafnet' ? !!memNafnet || (await has(nafnetFile())) : !!memModel || (await has(MODEL))) await getSession(r.id, r.model)
      post({ id: r.id, kind: 'done' })
    } else if (r.op === 'runImage') {
      await runImage(r.id, r.width, r.height, r.data, r.headroom)
    } else {
      await run(r.id, r.file, !!r.headroom)
    }
  } catch (err) {
    cancelled.delete(r.id)
    post({ id: r.id, kind: 'error', error: (err as Error).message || String(err) })
  }
}
