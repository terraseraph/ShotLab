import { readRawPreview } from './rawpreview'
import { byName, joinPath, kindOf } from './files'
import { EDITED_DIR, SIDECAR_DIR, parseSidecar, sidecarName, type Sidecar } from './sidecar'
import type { FolderEntry, Listing, PhotoEntry, PhotoSource } from './types'

export interface RemoteEntry {
  name: string
  isDir: boolean
  size?: number
  /** Milliseconds since epoch. */
  modified?: number
}

/**
 * What a RemoteSource needs from an FTP/FTPS/SFTP connection. The desktop app implements it over its IPC bridge
 * (apps/web/src/remote.ts); tests use a fake. Paths are relative to the connection's start folder ('' is the folder itself).
 */
export interface RemoteClient {
  /** null when the folder doesn't exist. */
  list(dir: string): Promise<RemoteEntry[] | null>
  /** null when the file doesn't exist. */
  read(path: string): Promise<ArrayBuffer | Uint8Array | null>
  /** `length` bytes from `offset` (fewer at the end of the file); null when the file doesn't exist. Optional: without it RAW thumbnails download the file. */
  readRange?(path: string, offset: number, length: number): Promise<ArrayBuffer | Uint8Array | null>
  /** Creates missing parent folders. */
  write(path: string, bytes: Uint8Array): Promise<void>
  close?(): void | Promise<void>
}

const HIDDEN = new Set([SIDECAR_DIR])
const KEEP = 4

/**
 * A folder on an FTP, FTPS or SFTP server, through a RemoteClient. Browses like a local folder; writes sidecars to
 * `_edits/` and copies to `Edited/` beside the originals. These servers have no thumbnails: a RAW's gallery thumbnail is its
 * embedded JPEG preview, found and fetched with a few ranged reads (rawPreview; a few hundred KB, not the whole file), and
 * other photos fall back to the file itself, downloaded only when scrolled into view. The last few full downloads are kept
 * so opening one in the editor doesn't fetch it again.
 */
export class RemoteSource implements PhotoSource {
  readonly capabilities = { browse: true, write: true }

  constructor(
    readonly id: string,
    private client: RemoteClient,
    readonly label: string,
    readonly kind: 'ftp' | 'sftp',
    /** The saved connection this came from, so the app can reopen it from recents (undefined if not saved). */
    readonly profileId?: string
  ) {}

  async list(dir = ''): Promise<Listing> {
    const entries = await this.client.list(dir)
    if (!entries) throw new Error(`${dir || 'The folder'} was not found on ${this.label}.`)
    const folders: FolderEntry[] = []
    const photos: PhotoEntry[] = []
    for (const e of entries) {
      if (e.isDir) {
        if (!HIDDEN.has(e.name) && !e.name.startsWith('.')) folders.push({ id: joinPath(dir, e.name), name: e.name, dir })
        continue
      }
      const kind = kindOf(e.name)
      if (kind) photos.push({ id: joinPath(dir, e.name), name: e.name, kind, size: e.size, modified: e.modified, dir })
    }
    return { dir, folders: folders.sort(byName), photos: photos.sort(byName) }
  }

  private blobs = new Map<string, Blob>()
  private downloading = new Map<string, Promise<Blob>>()

  async read(photo: PhotoEntry): Promise<Blob> {
    const hit = this.blobs.get(photo.id)
    if (hit) return hit
    // One download per original, however many parts of the app ask at once (an FTP connection does one at a time anyway).
    let p = this.downloading.get(photo.id)
    if (!p) {
      p = this.client.read(photo.id).then((b) => {
        if (!b) throw new Error(`${photo.name} is no longer on ${this.label}.`)
        return new Blob([b as BlobPart])
      })
      this.downloading.set(photo.id, p)
      p.then(
        (blob) => {
          this.blobs.set(photo.id, blob)
          while (this.blobs.size > KEEP) this.blobs.delete(this.blobs.keys().next().value!)
        },
        () => undefined
      ).finally(() => this.downloading.delete(photo.id))
    }
    return p
  }

  private previews = new Map<string, Promise<{ jpeg: Blob; orientation: number } | null>>()
  private busy = 0
  private waiting: (() => void)[] = []

  /**
   * Thumbnails run at most 2 at a time. An FTP connection does one transfer at a time (the main process queues them), so
   * without a limit a screenful of thumbnails would sit in front of the user's own open/save; with it, those wait for at most
   * two small reads. One connection is kept (a second login per session would trip per-user limits on many servers).
   */
  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    while (this.busy >= 2) await new Promise<void>((r) => this.waiting.push(r))
    this.busy++
    try {
      return await fn()
    } finally {
      this.busy--
      this.waiting.shift()?.()
    }
  }

  rawPreview(photo: PhotoEntry): Promise<{ jpeg: Blob; orientation: number } | null> {
    const readRange = this.client.readRange?.bind(this.client)
    if (photo.kind !== 'raw' || !photo.size || !readRange) return Promise.resolve(null)
    let p = this.previews.get(photo.id)
    if (!p) {
      p = this.slot(async () => {
        const r = await readRawPreview(async (o, l) => {
          const b = await readRange(photo.id, o, l)
          if (!b) throw new Error('gone')
          return b instanceof Uint8Array ? b : new Uint8Array(b)
        }, photo.size!)
        return r && { jpeg: new Blob([r.jpeg as BlobPart], { type: 'image/jpeg' }), orientation: r.orientation }
      })
      this.previews.set(photo.id, p)
      p.catch(() => this.previews.delete(photo.id))
      // Only the in-flight and recent ones: the gallery keeps the finished thumbnails itself.
      while (this.previews.size > 50) this.previews.delete(this.previews.keys().next().value!)
    }
    return p
  }

  /** A folder's sidecar names, listed once (one round trip instead of one per photo); null when it has no `_edits`. */
  private editsIndex = new Map<string, Promise<Set<string> | null>>()
  private sidecars(dir: string): Promise<Set<string> | null> {
    let p = this.editsIndex.get(dir)
    if (!p) {
      p = this.client.list(joinPath(dir, SIDECAR_DIR)).then((l) => (l ? new Set(l.filter((f) => !f.isDir).map((f) => f.name)) : null))
      this.editsIndex.set(dir, p)
      p.catch(() => this.editsIndex.delete(dir))
    }
    return p
  }

  async readSidecar(photo: PhotoEntry): Promise<Sidecar | null> {
    const name = sidecarName(photo.name)
    if (!(await this.sidecars(photo.dir))?.has(name)) return null
    const b = await this.client.read(joinPath(joinPath(photo.dir, SIDECAR_DIR), name))
    return b ? parseSidecar(new TextDecoder().decode(b)) : null
  }

  async writeSidecar(photo: PhotoEntry, sidecar: Sidecar): Promise<void> {
    await this.client.write(joinPath(joinPath(photo.dir, SIDECAR_DIR), sidecarName(photo.name)), new TextEncoder().encode(JSON.stringify(sidecar, null, 2)))
    this.editsIndex.delete(photo.dir)
  }

  async saveCopy(photo: PhotoEntry, fileName: string, data: Blob): Promise<void> {
    await this.client.write(joinPath(joinPath(photo.dir, EDITED_DIR), fileName), new Uint8Array(await data.arrayBuffer()))
  }

  close(): void {
    this.blobs.clear()
    this.previews.clear()
    void this.client.close?.()
  }
}
