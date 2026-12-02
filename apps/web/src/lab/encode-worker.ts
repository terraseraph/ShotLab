import { encodePixels, type EncodeJob, type Encoder } from './encode'

export type EncodeRequest = EncodeJob & { id: number }
export type EncodeResponse = { id: number; ok: true; blob: Blob; encoder: Encoder } | { id: number; ok: false; error: string }

self.onmessage = (e: MessageEvent<EncodeRequest>) => {
  const { id, ...job } = e.data
  encodePixels(job).then(
    (r) => (self as unknown as Worker).postMessage({ id, ok: true, ...r } satisfies EncodeResponse),
    (err: unknown) => (self as unknown as Worker).postMessage({ id, ok: false, error: (err as Error).message } satisfies EncodeResponse)
  )
}
