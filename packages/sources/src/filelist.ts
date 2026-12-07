import { byName, joinPath, kindOf } from './files'
import { HIDDEN } from './folder'
import { download } from './picked'
import { EDITED_DIR, SIDECAR_DIR, parseSidecar, type Sidecar } from './sidecar'
import type { FolderEntry, Listing, PhotoEntry, PhotoSource } from './types'

/** True where `<input type="file" webkitdirectory>` really picks a folder (desktop Chrome, Edge, Firefox, Safari).
 *  Phones show a photo picker instead, so they are left out. */
export function canPickFolderInput(): boolean {
  if (typeof document === 'undefined' || !('webkitdirectory' in document.createElement('input'))) return false
  const ua = navigator.userAgent
  return !(/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
}

const HIDDEN_DIRS = new Set([...HIDDEN, EDITED_DIR])
const hiddenDir = (n: string): boolean => HIDDEN_DIRS.has(n) || n.startsWith('.')

/** Files from a folder picked with the webkitdirectory input; paths come from `webkitRelativePath`. */
export function pathsOfFileList(files: Iterable<File>): [string, File][] {
  return [...files].map((f) => [f.webkitRelativePath || f.name, f])
}

/** Walk a dropped folder (DataTransferItem.webkitGetAsEntry: Firefox, Safari, Chromium) into [path, file] pairs. */
export async function pathsOfEntry(entry: FileSystemEntry, prefix = ''): Promise<[string, File][]> {
  const path = joinPath(prefix, entry.name)
  if (entry.isFile) return [[path, await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej))]]
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const out: [string, File][] = []
  // readEntries returns batches (Chromium caps at 100) until it hands back an empty one
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
    if (!batch.length) return out
    for (const e of batch) out.push(...(await pathsOfEntry(e, path)))
  }
}

/**
 * A whole folder handed over as a flat file list (browsers without the File System Access API: Firefox, Safari,
 * embedded Chromium). Read-only and browsable. Nothing is read at listing time, only names and sizes. Sidecars live in
 * this browser (IndexedDB, same keys as picked files); sidecars already in the folder's `_edits/` are read from the
 * list so edits made elsewhere show up. `kind` is 'picked' so the app keys local sidecars the same way as picked files.
 */
export class FileListFolderSource implements PhotoSource {
  readonly kind = 'picked' as const
  readonly capabilities = { browse: true, write: false }
  readonly label: string
  private files = new Map<string, File>()
  private photos = new Map<string, PhotoEntry[]>() // dir -> photos
  private folders = new Map<string, Set<string>>() // dir -> child folder names
  private sidecars = new Map<string, File>() // photo id -> its _edits/<name>.json

  /** `entries`: [path starting with the picked folder's name, file], e.g. ['Trip/day1/a.jpg', file]. */
  constructor(
    readonly id: string,
    entries: Iterable<[string, File]>
  ) {
    const all = [...entries].map(([p, f]) => [p.split('/').filter(Boolean), f] as const).filter(([s]) => s.length)
    // Every path starts with the picked folder's own name; a flat list (no folder part) has none.
    const rooted = all.some(([s]) => s.length > 1)
    this.label = (rooted && all[0]?.[0][0]) || 'Folder'
    const found = new Map<string, File>() // 'dir/photo name' -> its sidecar file
    for (const [segs, f] of all) {
      const parts = rooted ? segs.slice(1) : segs
      const name = parts.pop()
      if (!name) continue
      if (parts.at(-1) === SIDECAR_DIR && name.endsWith('.json') && !parts.slice(0, -1).some(hiddenDir)) {
        found.set(joinPath(parts.slice(0, -1).join('/'), name.slice(0, -5)), f)
        continue
      }
      const kind = kindOf(name, f.type)
      if (!kind || parts.some(hiddenDir)) continue
      const dir = parts.join('/')
      const id = joinPath(dir, name)
      this.files.set(id, f)
      const list = this.photos.get(dir) ?? []
      list.push({ id, name, kind, size: f.size, modified: f.lastModified, dir })
      this.photos.set(dir, list)
      // register ancestors, so folders that only hold subfolders can be walked
      for (let i = 0; i < parts.length; i++) {
        const parent = parts.slice(0, i).join('/')
        this.folders.set(parent, (this.folders.get(parent) ?? new Set()).add(parts[i]!))
      }
    }
    for (const [id, f] of found) if (this.files.has(id)) this.sidecars.set(id, f)
  }

  /** How many photos and videos the folder holds (all levels). */
  get size(): number {
    return this.files.size
  }

  async list(dir = ''): Promise<Listing> {
    const folders: FolderEntry[] = [...(this.folders.get(dir) ?? [])].map((name) => ({ id: joinPath(dir, name), name, dir }))
    return { dir, folders: folders.sort(byName), photos: [...(this.photos.get(dir) ?? [])].sort(byName) }
  }

  async read(photo: PhotoEntry): Promise<Blob> {
    const f = this.files.get(photo.id)
    if (!f) throw new Error(`${photo.name} is no longer open`)
    return f
  }

  /** The sidecar that came with the folder; the app prefers a newer one it saved in this browser. */
  async readSidecar(photo: PhotoEntry): Promise<Sidecar | null> {
    const f = this.sidecars.get(photo.id)
    return f ? parseSidecar(await f.text()) : null
  }

  async writeSidecar(): Promise<void> {
    // kept in IndexedDB by the app, since the source is read-only
  }

  async saveCopy(_photo: PhotoEntry, fileName: string, data: Blob): Promise<void | 'downloaded'> {
    download(data, fileName)
    return 'downloaded'
  }

  close(): void {
    this.files.clear()
    this.photos.clear()
    this.folders.clear()
    this.sidecars.clear()
  }
}
