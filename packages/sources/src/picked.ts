import { byName, kindOf } from './files'
import type { Sidecar } from './sidecar'
import type { Listing, PhotoEntry, PhotoSource } from './types'

/** Trigger a browser download. Used by read-only sources for "save a copy". */
export function download(data: Blob, fileName: string): void {
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/**
 * Loose files the user picked (file dialog, a phone's photo library or camera) or dropped onto the window.
 * Read-only: there is no folder to write into, so copies download and sidecars stay in memory for now
 * (IndexedDB persistence is on the roadmap).
 */
export class PickedFilesSource implements PhotoSource {
  readonly kind = 'picked' as const
  readonly capabilities = { browse: false, write: false }
  private files = new Map<string, File>()
  private handles = new Map<string, FileSystemFileHandle>()
  private sidecars = new Map<string, Sidecar>()

  constructor(
    readonly id: string,
    readonly label = 'Opened photos'
  ) {}

  /** Add files; returns how many were photos (others are ignored). Same name + size + mtime counts as the same file.
   *  `handles` (from the system file picker or a drop, where the browser gives them) let the app reopen them later. */
  add(files: Iterable<File>, handles?: Map<File, FileSystemFileHandle>): number {
    let n = 0
    for (const f of files) {
      if (!kindOf(f.name, f.type)) continue
      const id = `${f.name}:${f.size}:${f.lastModified}`
      this.files.set(id, f)
      const h = handles?.get(f)
      if (h) this.handles.set(id, h)
      n++
    }
    return n
  }

  /** The file's handle, when it was opened in a way that gives one. */
  handleOf(photo: PhotoEntry): FileSystemFileHandle | undefined {
    return this.handles.get(photo.id)
  }

  get size(): number {
    return this.files.size
  }

  async list(): Promise<Listing> {
    const photos: PhotoEntry[] = [...this.files].map(([id, f]) => ({ id, name: f.name, kind: kindOf(f.name, f.type)!, size: f.size, modified: f.lastModified, dir: '' }))
    return { dir: '', folders: [], photos: photos.sort(byName) }
  }

  async read(photo: PhotoEntry): Promise<Blob> {
    const f = this.files.get(photo.id)
    if (!f) throw new Error(`${photo.name} is no longer open`)
    return f
  }

  async readSidecar(photo: PhotoEntry): Promise<Sidecar | null> {
    return this.sidecars.get(photo.id) ?? null
  }

  async writeSidecar(photo: PhotoEntry, sidecar: Sidecar): Promise<void> {
    this.sidecars.set(photo.id, sidecar)
  }

  async saveCopy(_photo: PhotoEntry, fileName: string, data: Blob): Promise<void | 'downloaded'> {
    download(data, fileName)
    return 'downloaded'
  }

  close(): void {
    this.files.clear()
    this.sidecars.clear()
  }
}
