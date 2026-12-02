import { encodePixels, type EncodeJob, type Encoder } from './encode'
import type { EncodeRequest, EncodeResponse } from './encode-worker'

/** One shared encode worker (batch exports reuse it); the pixel buffer is transferred, not copied. Falls back to the page. */
let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve: (r: { blob: Blob; encoder: Encoder }) => void; reject: (e: Error) => void }>()

function spawn(): Worker {
  const w = new Worker(new URL('./encode-worker.ts', import.meta.url), { type: 'module', name: 'shotlab-encode' })
  w.onmessage = (e: MessageEvent<EncodeResponse>) => {
    const p = pending.get(e.data.id)
    pending.delete(e.data.id)
    if (e.data.ok) p?.resolve(e.data)
    else p?.reject(new Error(e.data.error))
  }
  w.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'The encoder stopped'))
    pending.clear()
    worker = null
  }
  return w
}

export function encodeInWorker(job: EncodeJob): Promise<{ blob: Blob; encoder: Encoder }> {
  if (typeof Worker === 'undefined') return encodePixels(job)
  try {
    worker ??= spawn()
  } catch {
    return encodePixels(job) // no module workers here: encode on the page
  }
  const w = worker
  return new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    w.postMessage({ ...job, id } satisfies EncodeRequest, [job.px.buffer])
  })
}
