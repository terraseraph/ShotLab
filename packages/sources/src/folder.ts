import { byName, joinPath, kindOf } from './files'
import { xmpName } from './xmp'
import { EDITED_DIR, SIDECAR_DIR, parseSidecar, sidecarName, type Sidecar } from './sidecar'
import type { FolderEntry, Listing, PhotoEntry, PhotoSource } from './types'

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<FileSystemDirectoryHandle>
    showOpenFilePicker?: (options?: { id?: string; multiple?: boolean; types?: { description?: string; accept: Record<string, string[]> }[]; excludeAcceptAllOption?: boolean }) => Promise<FileSystemFileHandle[]>
  }
  interface FileSystemHandle {
    queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
    requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  }
}

/** True where a web page can open a real folder and write into it (Chromium browsers, and the desktop app). */
export function canOpenFolders(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

/** Folders the gallery never shows: our own output and the usual system clutter. */
export const HIDDEN = new Set([SIDECAR_DIR, '.git', 'node_modules', '$RECYCLE.BIN', 'System Volume Information'])

/**
 * A local folder opened with the File System Access API. Reads the tree, writes sidecars to `_edits/` and copies to
 * `Edited/` beside the originals. Works in Chrome/Edge (desktop and Android) and in the Electron app.
 */
export class FolderSource implements PhotoSource {
  readonly kind = 'folder' as const
  readonly capabilities = { browse: true, write: true }

  private constructor(
    readonly id: string,
    readonly label: string,
    private root: FileSystemDirectoryHandle
  ) {}

  /** Ask the user for a folder. Returns null if they cancel. */
  static async pick(id: string): Promise<FolderSource | null> {
    if (!canOpenFolders()) throw new Error('This browser cannot open folders. Use Chrome or Edge, or the desktop app.')
    try {
      const root = await window.showDirectoryPicker!({ id: 'shotlab', mode: 'readwrite' })
      return new FolderSource(id, root.name, root)
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return null
      throw e
    }
  }

  /** The opened folder (kept by the app's recents to reopen it later). */
  get handle(): FileSystemDirectoryHandle {
    return this.root
  }

  /** From a folder dropped onto the page (DataTransferItem.getAsFileSystemHandle, Chromium). */
  static fromHandle(id: string, root: FileSystemDirectoryHandle): FolderSource {
    return new FolderSource(id, root.name, root)
  }

  private async dirHandle(dir: string, create = false): Promise<FileSystemDirectoryHandle> {
    let h = this.root
    for (const part of dir.split('/').filter(Boolean)) h = await h.getDirectoryHandle(part, { create })
    return h
  }

  private async ensureWritable(): Promise<void> {
    const opts = { mode: 'readwrite' as const }
    if ((await this.root.queryPermission?.(opts)) === 'granted') return
    if ((await this.root.requestPermission?.(opts)) !== 'granted') throw new Error(`No permission to save into ${this.label}`)
  }

  async list(dir = ''): Promise<Listing> {
    const h = await this.dirHandle(dir)
    const folders: FolderEntry[] = []
    const photos: PhotoEntry[] = []
    const files: [FileSystemFileHandle, NonNullable<ReturnType<typeof kindOf>>][] = []
    for await (const entry of h.values()) {
      if (entry.kind === 'directory') {
        if (!HIDDEN.has(entry.name) && !entry.name.startsWith('.')) folders.push({ id: joinPath(dir, entry.name), name: entry.name, dir })
        continue
      }
      const kind = kindOf(entry.name)
      if (kind) files.push([entry as FileSystemFileHandle, kind])
    }
    // ShotLab: each getFile() is a slow round trip on Android (its storage framework), so many at once, not one by one.
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < files.length) {
        const [fh, kind] = files[next++]
        const file = await fh.getFile()
        photos.push({ id: joinPath(dir, fh.name), name: fh.name, kind, size: file.size, modified: file.lastModified, dir })
      }
    }
    await Promise.all(Array.from({ length: Math.min(16, files.length) }, worker))
    return { dir, folders: folders.sort(byName), photos: photos.sort(byName) }
  }

  /**
   * ShotLab: a listing of just one photo, for reopening a recent: on Android every file in a folder is a slow
   * storage-framework call, so listing (and thumbnailing) a whole camera folder to open one photo stalls it.
   */
  async one(dir: string, name: string): Promise<Listing> {
    const kind = kindOf(name)
    if (!kind) return { dir, folders: [], photos: [] }
    const file = await (await (await this.dirHandle(dir)).getFileHandle(name)).getFile()
    return { dir, folders: [], photos: [{ id: joinPath(dir, name), name, kind, size: file.size, modified: file.lastModified, dir }] }
  }

  async read(photo: PhotoEntry): Promise<Blob> {
    const h = await this.dirHandle(photo.dir)
    return (await h.getFileHandle(photo.name)).getFile()
  }

  async readSidecar(photo: PhotoEntry): Promise<Sidecar | null> {
    try {
      const edits = await (await this.dirHandle(photo.dir)).getDirectoryHandle(SIDECAR_DIR)
      const file = await (await edits.getFileHandle(sidecarName(photo.name))).getFile()
      return parseSidecar(await file.text())
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return null
      throw e
    }
  }

  async writeSidecar(photo: PhotoEntry, sidecar: Sidecar): Promise<void> {
    await this.ensureWritable()
    await this.write(joinPath(photo.dir, SIDECAR_DIR), sidecarName(photo.name), new Blob([JSON.stringify(sidecar, null, 2)], { type: 'application/json' }))
  }

  async readXmp(photo: PhotoEntry): Promise<string | null> {
    try {
      const h = await (await this.dirHandle(photo.dir)).getFileHandle(xmpName(photo.name))
      return await (await h.getFile()).text()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return null
      throw e
    }
  }

  async writeXmp(photo: PhotoEntry, text: string): Promise<void> {
    await this.ensureWritable()
    await this.write(photo.dir, xmpName(photo.name), new Blob([text], { type: 'application/rdf+xml' }))
  }

  async saveCopy(photo: PhotoEntry, fileName: string, data: Blob): Promise<void> {
    await this.ensureWritable()
    await this.write(joinPath(photo.dir, EDITED_DIR), fileName, data)
  }

  /** createWritable writes to a temp file and swaps it in on close, so a crash never leaves a half-written sidecar. */
  private async write(dir: string, name: string, data: Blob): Promise<void> {
    const h = await (await this.dirHandle(dir, true)).getFileHandle(name, { create: true })
    const w = await h.createWritable()
    try {
      await w.write(data)
      await w.close()
    } catch (e) {
      await w.abort().catch(() => {})
      throw e
    }
  }
}
