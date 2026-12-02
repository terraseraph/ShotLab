import { byName, extensionOf, joinPath, kindOf } from './files'
import { EDITED_DIR, SIDECAR_DIR, parseSidecar, sidecarName, type Sidecar } from './sidecar'
import type { FolderEntry, Listing, PhotoEntry, PhotoSource } from './types'

/**
 * Dropbox, through the HTTP API v2 straight from the browser (CORS, bearer token). Browses folders like a local
 * folder; writes sidecars to `_edits/` and copies to `Edited/` beside the originals. Unlike Drive, Dropbox addresses
 * files by path, so a folder's `dir` is its real path (without the leading slash) and nothing has to be learned first.
 * `files/upload` creates missing parent folders, so `_edits` and `Edited` need no separate "make folder" call.
 */
const API = 'https://api.dropboxapi.com/2'
const CONTENT = 'https://content.dropboxapi.com/2'
const HIDDEN = new Set([SIDECAR_DIR])
/** Formats files/get_thumbnail_batch can make (no RAW: those fall back to the original's embedded preview). */
const THUMBABLE = new Set(['jpg', 'jpeg', 'png', 'tif', 'tiff', 'gif', 'webp', 'bmp', 'ppm'])

interface Entry {
  '.tag': 'file' | 'folder' | 'deleted'
  name: string
  size?: number
  server_modified?: string
}

/** The Dropbox-API-Arg header is HTTP, so JSON in it must be ASCII: non-ASCII characters become \uXXXX. */
export const dropboxArg = (arg: unknown): string => JSON.stringify(arg).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))

const abs = (dir: string): string => (dir ? '/' + dir : '')

export class DropboxSource implements PhotoSource {
  readonly kind = 'dropbox' as const
  readonly capabilities = { browse: true, write: true }

  constructor(
    readonly id: string,
    private token: (interactive?: boolean) => Promise<string>,
    readonly label = 'Dropbox'
  ) {}

  private async call(url: string, init: { json?: unknown; arg?: unknown; body?: Blob }): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.token(false)}` }
    if (init.json !== undefined) headers['Content-Type'] = 'application/json'
    if (init.arg !== undefined) headers['Dropbox-API-Arg'] = dropboxArg(init.arg)
    if (init.body) headers['Content-Type'] = 'application/octet-stream'
    const res = await fetch(url, { method: 'POST', headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body })
    if (res.status === 401) throw new Error('Dropbox: sign-in expired. Open Dropbox again to reconnect.')
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText}`
      try {
        msg = ((await res.json()) as { error_summary?: string }).error_summary ?? msg
      } catch {
        /* not JSON */
      }
      throw Object.assign(new Error(`Dropbox: ${msg}`), { notFound: res.status === 409 && msg.includes('not_found') })
    }
    return res
  }

  /** A folder's entries, or null when the folder doesn't exist. */
  private async children(dir: string): Promise<Entry[] | null> {
    const out: Entry[] = []
    try {
      let r = (await (await this.call(`${API}/files/list_folder`, { json: { path: abs(dir), limit: 2000 } })).json()) as { entries: Entry[]; cursor: string; has_more: boolean }
      out.push(...r.entries)
      while (r.has_more) {
        r = (await (await this.call(`${API}/files/list_folder/continue`, { json: { cursor: r.cursor } })).json()) as typeof r
        out.push(...r.entries)
      }
    } catch (e) {
      if ((e as { notFound?: boolean }).notFound) return null
      throw e
    }
    return out
  }

  async list(dir = ''): Promise<Listing> {
    const folders: FolderEntry[] = []
    const photos: PhotoEntry[] = []
    for (const f of (await this.children(dir)) ?? []) {
      if (f['.tag'] === 'folder') {
        if (!HIDDEN.has(f.name) && !f.name.startsWith('.')) folders.push({ id: joinPath(dir, f.name), name: f.name, dir })
      } else if (f['.tag'] === 'file') {
        const kind = kindOf(f.name)
        if (kind) photos.push({ id: joinPath(dir, f.name), name: f.name, kind, size: f.size, modified: f.server_modified ? Date.parse(f.server_modified) : undefined, dir })
      }
    }
    return { dir, folders: folders.sort(byName), photos: photos.sort(byName) }
  }

  private blobs = new Map<string, Blob>()
  private downloading = new Map<string, Promise<Blob>>()

  async read(photo: PhotoEntry): Promise<Blob> {
    const hit = this.blobs.get(photo.id)
    if (hit) return hit
    // One download per original, however many parts of the app ask at once; the last three are kept.
    let p = this.downloading.get(photo.id)
    if (!p) {
      p = this.call(`${CONTENT}/files/download`, { arg: { path: abs(photo.id) } }).then((r) => r.blob())
      this.downloading.set(photo.id, p)
      p.then(
        (blob) => {
          this.blobs.set(photo.id, blob)
          while (this.blobs.size > 3) this.blobs.delete(this.blobs.keys().next().value!)
        },
        () => undefined
      ).finally(() => this.downloading.delete(photo.id))
    }
    return p
  }

  /** Thumbnails are requested 25 at a time (the batch limit) from whatever the gallery asks for within a moment. */
  private thumbQueue: { path: string; done: (b: Blob | null) => void }[] = []
  private thumbTimer: ReturnType<typeof setTimeout> | null = null

  thumbnail(photo: PhotoEntry): Promise<Blob | null> {
    if (!THUMBABLE.has(extensionOf(photo.name))) return Promise.resolve(null)
    return new Promise((done) => {
      this.thumbQueue.push({ path: abs(photo.id), done })
      this.thumbTimer ??= setTimeout(() => {
        this.thumbTimer = null
        const all = this.thumbQueue.splice(0)
        for (let i = 0; i < all.length; i += 25) void this.thumbBatch(all.slice(i, i + 25))
      }, 15)
    })
  }

  private async thumbBatch(batch: { path: string; done: (b: Blob | null) => void }[]): Promise<void> {
    try {
      const entries = batch.map((b) => ({ path: b.path, format: 'jpeg', size: 'w480h320', mode: 'bestfit' }))
      const r = (await (await this.call(`${CONTENT}/files/get_thumbnail_batch`, { json: { entries } })).json()) as { entries: { '.tag': string; thumbnail?: string }[] }
      batch.forEach((b, i) => {
        const t = r.entries[i]
        if (t?.['.tag'] !== 'success' || !t.thumbnail) return b.done(null)
        b.done(new Blob([Uint8Array.from(atob(t.thumbnail), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }))
      })
    } catch {
      for (const b of batch) b.done(null) // the caller falls back to the original
    }
  }

  private async put(dir: string, name: string, data: Blob): Promise<void> {
    await this.call(`${CONTENT}/files/upload`, { arg: { path: `${abs(dir)}/${name}`, mode: 'overwrite', autorename: false, mute: true }, body: data })
  }

  /** A folder's sidecar names, listed once (one request instead of one per photo); null when it has no `_edits`. */
  private editsIndex = new Map<string, Promise<Set<string> | null>>()
  private sidecars(dir: string): Promise<Set<string> | null> {
    let p = this.editsIndex.get(dir)
    if (!p) {
      p = this.children(joinPath(dir, SIDECAR_DIR)).then((l) => (l ? new Set(l.filter((f) => f['.tag'] === 'file').map((f) => f.name)) : null))
      this.editsIndex.set(dir, p)
      p.catch(() => this.editsIndex.delete(dir))
    }
    return p
  }

  async readSidecar(photo: PhotoEntry): Promise<Sidecar | null> {
    const name = sidecarName(photo.name)
    if (!(await this.sidecars(photo.dir))?.has(name)) return null
    return parseSidecar(await (await this.call(`${CONTENT}/files/download`, { arg: { path: `${abs(photo.dir)}/${SIDECAR_DIR}/${name}` } })).text())
  }

  async writeSidecar(photo: PhotoEntry, sidecar: Sidecar): Promise<void> {
    await this.put(joinPath(photo.dir, SIDECAR_DIR), sidecarName(photo.name), new Blob([JSON.stringify(sidecar, null, 2)], { type: 'application/json' }))
    this.editsIndex.delete(photo.dir)
  }

  async saveCopy(photo: PhotoEntry, fileName: string, data: Blob): Promise<void> {
    // ponytail: a single-request upload, which Dropbox caps at 150 MB; exports are far smaller
    await this.put(joinPath(photo.dir, EDITED_DIR), fileName, data)
  }

  close(): void {
    this.blobs.clear()
  }
}
