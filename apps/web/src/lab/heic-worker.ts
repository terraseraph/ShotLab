/// <reference lib="webworker" />
// HEIC/HEIF -> JPEG. The browser's own decoder first (Safari, Chrome with OS codecs); else libheif (WebAssembly).

export interface HeicRequest { id: number; file: Blob }
export type HeicResponse = { id: number; ok: true; jpeg: Blob } | { id: number; ok: false; error: string }

interface HeifImage {
  get_width(): number
  get_height(): number
  display(into: { data: Uint8ClampedArray; width: number; height: number }, cb: (r: { data: Uint8ClampedArray } | null) => void): void
}
type Libheif = { HeifDecoder: new () => { decode(b: ArrayBuffer): HeifImage[] } }

const toJpeg = (c: OffscreenCanvas) => c.convertToBlob({ type: 'image/jpeg', quality: 0.95 })

async function native(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const c = new OffscreenCanvas(bmp.width, bmp.height)
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  bmp.close()
  return toJpeg(c)
}

async function wasm(file: Blob): Promise<Blob> {
  // @ts-expect-error libheif-js ships typings for the non-bundled build only
  const lib = (await import('libheif-js/libheif-wasm/libheif-bundle.mjs')).default
  const heif = (await lib()) as Libheif
  const image = new heif.HeifDecoder().decode(await file.arrayBuffer())[0]
  if (!image) throw new Error('No image in this HEIC file.')
  const width = image.get_width(), height = image.get_height()
  const out = await new Promise<{ data: Uint8ClampedArray }>((resolve, reject) =>
    image.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (r) => (r ? resolve(r) : reject(new Error('HEIC decode failed')))),
  )
  const c = new OffscreenCanvas(width, height)
  c.getContext('2d')!.putImageData(new ImageData(out.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
  return toJpeg(c)
}

self.onmessage = async (e: MessageEvent<HeicRequest>) => {
  const { id, file } = e.data
  const post = (m: HeicResponse) => (self as DedicatedWorkerGlobalScope).postMessage(m)
  try {
    post({ id, ok: true, jpeg: await native(file).catch(() => wasm(file)) })
  } catch (err) {
    post({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
