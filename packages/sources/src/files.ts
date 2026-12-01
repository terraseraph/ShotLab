import type { PhotoKind } from './types'

export const RAW_EXTENSIONS = ['nef', 'nrw', 'cr2', 'cr3', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', '3fr', 'iiq', 'erf', 'kdc', 'mos', 'rwl', 'x3f'] as const
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'heic', 'heif', 'tif', 'tiff', 'gif', 'bmp'] as const
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv'] as const

/** For <input type="file" accept>: image/* lets phones offer the photo library and camera; RAW needs its extensions. */
export const ACCEPT = ['image/*', 'video/*', ...RAW_EXTENSIONS.map((e) => `.${e}`)].join(',')

export function extensionOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i + 1).toLowerCase()
}

export function kindOf(name: string, mime = ''): PhotoKind | null {
  const ext = extensionOf(name)
  if ((RAW_EXTENSIONS as readonly string[]).includes(ext)) return 'raw'
  if ((IMAGE_EXTENSIONS as readonly string[]).includes(ext) || mime.startsWith('image/')) return 'image'
  if ((VIDEO_EXTENSIONS as readonly string[]).includes(ext) || mime.startsWith('video/')) return 'video'
  return null
}

/** Formats a browser can draw directly in an <img>. RAW and (outside Safari) HEIC need a decoder first. */
export function browserCanShow(name: string): boolean {
  return ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp'].includes(extensionOf(name))
}

export function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

export function byName<T extends { name: string }>(a: T, b: T): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
}
