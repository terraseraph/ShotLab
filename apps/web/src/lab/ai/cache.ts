// ShotLab: AI Denoise results kept in OPFS so reopening a photo doesn't rerun the model (~13 s per 21 MP). Every
// failure (no OPFS, private mode, quota, damaged file) just means "not cached": callers carry on as before.
import type { Linear16 } from '../decode'
import { MODEL } from './model'
import { cacheName, evictFor, type CacheIndex } from './lru'

const DIR = 'shotlab-ai-v1'
/** Bump when the assembly in native/shotlab-raw/src/ai.rs changes the output. */
const FORMAT = 2 // 2: highlight recovery in the assembly
const MAX = 2e9
const EDGE = 65536

let dirP: Promise<FileSystemDirectoryHandle | null> | null = null
const dir = (): Promise<FileSystemDirectoryHandle | null> =>
  (dirP ??= (async () => {
    try {
      return await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true })
    } catch {
      return null
    }
  })())

let chain: Promise<unknown> = Promise.resolve()
const serial = <T>(f: () => Promise<T>): Promise<T> => {
  const p = chain.then(f, f)
  chain = p.catch(() => undefined)
  return p
}

async function readIndex(d: FileSystemDirectoryHandle): Promise<CacheIndex> {
  try {
    return JSON.parse(await (await (await d.getFileHandle('index.json')).getFile()).text()) as CacheIndex
  } catch {
    return {}
  }
}
async function writeIndex(d: FileSystemDirectoryHandle, index: CacheIndex): Promise<void> {
  const w = await (await d.getFileHandle('index.json', { create: true })).createWritable()
  await w.write(JSON.stringify(index))
  await w.close()
}
const drop = (d: FileSystemDirectoryHandle, name: string): Promise<void> => d.removeEntry(name).catch(() => undefined)

async function cap(): Promise<number> {
  try {
    const { quota } = await navigator.storage.estimate()
    return quota ? Math.min(MAX, quota * 0.25) : MAX
  } catch {
    return MAX
  }
}

/** Same file => same name; a different file or model never matches. Reads only the head and tail of the photo. */
async function nameOf(key: string, file: Blob): Promise<string> {
  const edge = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer())
  const mod = (file as File).lastModified ?? ''
  return cacheName([MODEL.sha256, FORMAT, key, file.size, mod, await edge(file.slice(0, EDGE)), await edge(file.slice(Math.max(0, file.size - EDGE)))])
}

export async function getCached(key: string, file: Blob): Promise<Linear16 | null> {
  try {
    const d = await dir()
    if (!d) return null
    const name = await nameOf(key, file)
    return await serial(async () => {
      const index = await readIndex(d)
      const e = index[name]
      if (!e) return null
      try {
        const buf = await (await (await d.getFileHandle(name)).getFile()).arrayBuffer()
        if (buf.byteLength !== e.w * e.h * 6) throw new Error('size')
        index[name] = { ...e, used: Date.now() }
        await writeIndex(d, index).catch(() => undefined)
        return { width: e.w, height: e.h, raw: true, data: new Uint16Array(buf) }
      } catch {
        delete index[name] // missing or damaged
        await drop(d, name)
        await writeIndex(d, index).catch(() => undefined)
        return null
      }
    })
  } catch {
    return null
  }
}

export async function putCached(key: string, file: Blob, img: Linear16): Promise<void> {
  try {
    const d = await dir()
    if (!d) return
    const name = await nameOf(key, file)
    await serial(async () => {
      const index = await readIndex(d)
      const size = img.data.byteLength
      const victims = evictFor(index, size, await cap())
      if (!victims) return // bigger than the whole cap
      for (const v of victims) (delete index[v], await drop(d, v))
      try {
        const w = await (await d.getFileHandle(name, { create: true })).createWritable()
        await w.write(img.data as Uint16Array<ArrayBuffer>)
        await w.close()
        index[name] = { size, used: Date.now(), w: img.width, h: img.height }
      } catch {
        await drop(d, name) // quota or no createWritable: not cached
      }
      await writeIndex(d, index).catch(() => undefined)
    })
  } catch {
    /* not cached */
  }
}

// Plain byte blobs under a name the caller chose (Select object's image embeddings): same folder, index, size cap and
// least-recently-used eviction as the Denoise results, so cacheSize / clearAiCache cover them too.
export async function getBytes(name: string): Promise<Uint8Array | null> {
  try {
    const d = await dir()
    if (!d) return null
    return await serial(async () => {
      const index = await readIndex(d)
      const e = index[name]
      if (!e) return null
      try {
        const buf = new Uint8Array(await (await (await d.getFileHandle(name)).getFile()).arrayBuffer())
        if (buf.byteLength !== e.size) throw new Error('size')
        index[name] = { ...e, used: Date.now() }
        await writeIndex(d, index).catch(() => undefined)
        return buf
      } catch {
        delete index[name]
        await drop(d, name)
        await writeIndex(d, index).catch(() => undefined)
        return null
      }
    })
  } catch {
    return null
  }
}

export async function putBytes(name: string, bytes: Uint8Array): Promise<void> {
  try {
    const d = await dir()
    if (!d) return
    await serial(async () => {
      const index = await readIndex(d)
      const victims = evictFor(index, bytes.byteLength, await cap())
      if (!victims) return
      for (const v of victims) (delete index[v], await drop(d, v))
      try {
        const w = await (await d.getFileHandle(name, { create: true })).createWritable()
        await w.write(bytes as Uint8Array<ArrayBuffer>)
        await w.close()
        index[name] = { size: bytes.byteLength, used: Date.now(), w: 0, h: 0 }
      } catch {
        await drop(d, name)
      }
      await writeIndex(d, index).catch(() => undefined)
    })
  } catch {
    /* not cached */
  }
}

/** Bytes the cached AI results take up on disk (0 if there's no OPFS or nothing is cached). */
export async function cacheSize(): Promise<number> {
  try {
    const d = await dir()
    if (!d) return 0
    let total = 0
    for await (const h of d.values()) if (h.kind === 'file') total += (await (h as FileSystemFileHandle).getFile()).size
    return total
  } catch {
    return 0
  }
}

/** Forget every cached AI result. */
export async function clearAiCache(): Promise<void> {
  try {
    const d = await dir()
    if (!d) return
    await serial(async () => {
      for await (const n of d.keys()) await drop(d, n)
    })
  } catch {
    /* nothing to clear */
  }
}
