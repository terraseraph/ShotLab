import type { HeicRequest, HeicResponse } from './heic-worker'

/**
 * A HEIC/HEIF photo as a JPEG blob the rest of the app can treat like any other (orientation applied, 8-bit sRGB:
 * iPhone HDR / 10-bit is flattened for now). One lazily-started worker, one file at a time; it's dropped when idle
 * because WebAssembly memory only grows. The libheif chunk loads only inside the worker, when a HEIC needs it.
 */
let worker: Worker | null = null
let idle: ReturnType<typeof setTimeout> | undefined
let nextId = 1
let queue: Promise<unknown> = Promise.resolve()

function convert(file: Blob): Promise<Blob> {
  return new Promise((resolve, reject) => {
    clearTimeout(idle)
    const w = (worker ??= new Worker(new URL('./heic-worker.ts', import.meta.url), { type: 'module', name: 'shotlab-heic' }))
    const id = nextId++
    const done = () => {
      w.removeEventListener('message', onMsg)
      w.removeEventListener('error', onErr)
    }
    const onMsg = (e: MessageEvent<HeicResponse>) => {
      if (e.data.id !== id) return
      done()
      idle = setTimeout(() => {
        w.terminate()
        if (worker === w) worker = null
      }, 15000)
      if (e.data.ok) resolve(e.data.jpeg)
      else reject(new Error(e.data.error))
    }
    const onErr = (e: ErrorEvent) => {
      done()
      w.terminate()
      if (worker === w) worker = null
      reject(new Error(e.message || 'The HEIC decoder stopped'))
    }
    w.addEventListener('message', onMsg)
    w.addEventListener('error', onErr)
    w.postMessage({ id, file } satisfies HeicRequest)
  })
}

export function heicToJpeg(file: Blob): Promise<Blob> {
  const p = queue.then(() => convert(file))
  queue = p.catch(() => undefined)
  return p
}

export const isHeic = (name: string): boolean => /\.hei[cf]$/i.test(name)
