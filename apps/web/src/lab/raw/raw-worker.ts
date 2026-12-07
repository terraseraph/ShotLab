/// <reference lib="webworker" />
// Runs native/shotlab-raw (RAWmakase's decoders + a linear develop, compiled to WebAssembly) off the main thread.
// One file is kept open, so a half-size develop followed by a full-size one decodes the sensor data once.

export type RawJob = { op: 'info'; key: string; file: Blob } | { op: 'preview'; key: string; file: Blob } | { op: 'develop'; key: string; file: Blob; half: boolean; recover?: boolean; headroom?: boolean }
  | { op: 'region'; key: string; file: Blob; rect: RawRect; recover?: boolean; headroom?: boolean }
/** A region of the oriented full-size image, in its pixels. */
export interface RawRect {
  x: number
  y: number
  w: number
  h: number
}
export type RawRequest = RawJob & { id: number }

export interface RawInfo {
  make: string
  model: string
  lens: string
  width: number
  height: number
  flip: number
  iso: number
  shutter: number
  aperture: number
  focal: number
  cfa: 'bayer' | 'xtrans' | 'other' | null
  matrix: boolean
}

export type RawResponse =
  | { id: number; ok: true; info?: RawInfo; jpeg?: ArrayBuffer; width?: number; height?: number; data?: ArrayBuffer }
  | { id: number; ok: false; error: string }

interface Exports {
  memory: WebAssembly.Memory
  alloc(len: number): number
  open(ptr: number, len: number): number
  close(): void
  info(): number
  preview(): number
  develop(half: number): number
  develop_region(x: number, y: number, w: number, h: number): number
  set_recover(on: number): void
  set_headroom(on: number): void
  set_space(space: number): void
  out_ptr(): number
  out_len(): number
  out_w(): number
  out_h(): number
  err_ptr(): number
  err_len(): number
}

let wasm: Promise<Exports> | null = null
function load(): Promise<Exports> {
  wasm ??= WebAssembly.instantiateStreaming(fetch(new URL('./shotlab_raw.wasm', import.meta.url)), {}).then((r) => r.instance.exports as unknown as Exports)
  return wasm
}

let openKey: string | null = null

const text = (x: Exports, p: number, n: number): string => new TextDecoder().decode(new Uint8Array(x.memory.buffer, p, n))
const check = (x: Exports, code: number): void => {
  if (code !== 0) throw new Error(text(x, x.err_ptr(), x.err_len()) || 'RAW decoder error')
}
/** Copies the decoder's output out of WebAssembly memory (it is reused by the next call). */
const output = (x: Exports): ArrayBuffer => new Uint8Array(x.memory.buffer, x.out_ptr(), x.out_len()).slice().buffer

async function ensureOpen(x: Exports, key: string, file: Blob): Promise<void> {
  if (openKey === key) return
  openKey = null
  x.close()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const p = x.alloc(bytes.length)
  new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes)
  check(x, x.open(p, bytes.length))
  openKey = key
}

self.onmessage = async (e: MessageEvent<RawRequest>) => {
  const req = e.data
  try {
    const x = await load()
    await ensureOpen(x, req.key, req.file)
    if (req.op === 'info') {
      check(x, x.info())
      const info = JSON.parse(new TextDecoder().decode(output(x))) as RawInfo
      ;(self as unknown as Worker).postMessage({ id: req.id, ok: true, info } satisfies RawResponse)
    } else if (req.op === 'preview') {
      check(x, x.preview())
      const jpeg = output(x)
      ;(self as unknown as Worker).postMessage({ id: req.id, ok: true, jpeg } satisfies RawResponse, [jpeg])
    } else if (req.op === 'develop') {
      x.set_recover(req.recover === false ? 0 : 1)
      x.set_headroom(req.headroom ? 1 : 0)
      x.set_space(req.headroom ? 1 : 0) // headroom and Rec.2020 go together (decode.spaceOf)
      check(x, x.develop(req.half ? 1 : 0))
      const width = x.out_w(), height = x.out_h()
      const data = output(x)
      ;(self as unknown as Worker).postMessage({ id: req.id, ok: true, width, height, data } satisfies RawResponse, [data])
    } else if (req.op === 'region') {
      x.set_recover(req.recover === false ? 0 : 1)
      x.set_headroom(req.headroom ? 1 : 0)
      x.set_space(req.headroom ? 1 : 0) // headroom and Rec.2020 go together (decode.spaceOf)
      const { x: rx, y: ry, w: rw, h: rh } = req.rect
      check(x, x.develop_region(Math.round(rx), Math.round(ry), Math.round(rw), Math.round(rh)))
      const width = x.out_w(), height = x.out_h()
      const data = output(x)
      ;(self as unknown as Worker).postMessage({ id: req.id, ok: true, width, height, data } satisfies RawResponse, [data])
    }
  } catch (err) {
    // A trap (the decoder aborted) leaves the instance unusable: start a fresh one next time.
    if (err instanceof WebAssembly.RuntimeError) {
      wasm = null
      openKey = null
    }
    ;(self as unknown as Worker).postMessage({ id: req.id, ok: false, error: (err as Error).message } satisfies RawResponse)
  }
}
