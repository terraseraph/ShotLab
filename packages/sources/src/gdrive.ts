import { byName, joinPath, kindOf } from './files'
import { EDITED_DIR, SIDECAR_DIR, parseSidecar, sidecarName, type Sidecar } from './sidecar'
import type { FolderEntry, Listing, PhotoEntry, PhotoSource } from './types'

/**
 * Google Drive, through the Drive REST API v3 straight from the browser (CORS, bearer token). Browses folders like a
 * local folder; writes sidecars to `_edits/` and copies to `Edited/` beside the originals, in Drive.
 *
 * Paths: the gallery navigates by `dir` strings, so a folder's `dir` is its name path from the root
 * ("Photos/2026-11-27"); the Drive ids behind each path are learned as folders are listed.
 */
const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER = 'application/vnd.google-apps.folder'
const HIDDEN = new Set([SIDECAR_DIR])

interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  modifiedTime?: string
  thumbnailLink?: string
}

export class GoogleDriveSource implements PhotoSource {
  readonly kind = 'gdrive' as const
  readonly capabilities = { browse: true, write: true }
  /** name path -> folder id ('' = the root this source was opened at) */
  private folders = new Map<string, string>()
  /** photo id -> its Drive record (thumbnail link, parent) */
  private files = new Map<string, DriveFile & { parent: string }>()
  /** Downloads of the last few originals (RAWs are tens of MB; the gallery, editor and export each read them). */
  private blobs = new Map<string, Blob>()
  /** folder id -> id of its `_edits` / `Edited` subfolder */
  private sub = new Map<string, string>()

  constructor(
    readonly id: string,
    private token: (interactive?: boolean) => Promise<string>,
    rootId = 'root',
    readonly label = 'Google Drive'
  ) {
    this.folders.set('', rootId)
  }

  private async api(url: string, init: RequestInit = {}): Promise<Response> {
    const t = await this.token(false)
    const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } })
    if (res.status === 401) throw new Error('Google Drive: sign-in expired. Open Google Drive again to reconnect.')
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText}`
      try {
        msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg
      } catch {
        /* not JSON */
      }
      throw new Error(`Google Drive: ${msg}`)
    }
    return res
  }

  private async children(folderId: string, extra = ''): Promise<DriveFile[]> {
    const out: DriveFile[] = []
    let page: string | undefined
    do {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed = false${extra}`)
      const fields = encodeURIComponent('nextPageToken, files(id, name, mimeType, size, modifiedTime, thumbnailLink)')
      const url = `${API}/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${page ? `&pageToken=${page}` : ''}`
      const r = (await (await this.api(url)).json()) as { files: DriveFile[]; nextPageToken?: string }
      out.push(...r.files)
      page = r.nextPageToken
    } while (page)
    return out
  }

  private folderId(dir: string): string {
    const id = this.folders.get(dir)
    if (!id) throw new Error(`Google Drive: open ${dir || 'the folder'} from its parent first`)
    return id
  }

  async list(dir = ''): Promise<Listing> {
    const parent = this.folderId(dir)
    const folders: FolderEntry[] = []
    const photos: PhotoEntry[] = []
    for (const f of await this.children(parent)) {
      if (f.mimeType === FOLDER) {
        if (HIDDEN.has(f.name) || f.name.startsWith('.')) continue
        const path = joinPath(dir, f.name)
        this.folders.set(path, f.id)
        folders.push({ id: path, name: f.name, dir })
        continue
      }
      const kind = kindOf(f.name, f.mimeType)
      if (!kind) continue
      this.files.set(f.id, { ...f, parent })
      photos.push({ id: f.id, name: f.name, kind, size: f.size ? Number(f.size) : undefined, modified: f.modifiedTime ? Date.parse(f.modifiedTime) : undefined, dir })
    }
    return { dir, folders: folders.sort(byName), photos: photos.sort(byName) }
  }

  async read(photo: PhotoEntry): Promise<Blob> {
    const hit = this.blobs.get(photo.id)
    if (hit) return hit
    const blob = await (await this.api(`${API}/files/${photo.id}?alt=media&supportsAllDrives=true`)).blob()
    this.blobs.set(photo.id, blob)
    while (this.blobs.size > 3) this.blobs.delete(this.blobs.keys().next().value!)
    return blob
  }

  /** Drive's own thumbnail (made for most images and many RAWs), so the gallery doesn't download every original. */
  async thumbnail(photo: PhotoEntry): Promise<Blob | null> {
    const link = this.files.get(photo.id)?.thumbnailLink
    if (!link) return null
    try {
      // the link ends in a size (=s220): ask for a bigger one
      const res = await fetch(link.replace(/=s\d+$/, '=s480'), { referrerPolicy: 'no-referrer' })
      return res.ok ? await res.blob() : null
    } catch {
      return null // the thumbnail host refused this page (CORS): fall back to the original
    }
  }

  /** The id of `name` (a folder) inside `parent`, made if missing when `create`. */
  private async subfolder(parent: string, name: string, create: boolean): Promise<string | null> {
    const key = `${parent}/${name}`
    const known = this.sub.get(key)
    if (known) return known
    const q = ` and name = '${name.replace(/'/g, "\\'")}' and mimeType = '${FOLDER}'`
    const found = (await this.children(parent, q))[0]
    if (found) {
      this.sub.set(key, found.id)
      return found.id
    }
    if (!create) return null
    const made = (await (
      await this.api(`${API}/files?supportsAllDrives=true&fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) })
    ).json()) as { id: string }
    this.sub.set(key, made.id)
    return made.id
  }

  private async fileIn(folder: string, name: string): Promise<DriveFile | undefined> {
    return (await this.children(folder, ` and name = '${name.replace(/'/g, "\\'")}' and mimeType != '${FOLDER}'`))[0]
  }

  /** Create or replace `name` in `folder` with `data` (multipart upload: metadata + content in one request). */
  private async put(folder: string, name: string, data: Blob): Promise<void> {
    const existing = await this.fileIn(folder, name)
    if (existing) {
      await this.api(`${UPLOAD}/files/${existing.id}?uploadType=media&supportsAllDrives=true`, { method: 'PATCH', headers: { 'Content-Type': data.type || 'application/octet-stream' }, body: data })
      return
    }
    const boundary = `shotlab${Math.random().toString(36).slice(2)}`
    const meta = JSON.stringify({ name, parents: [folder] })
    const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${data.type || 'application/octet-stream'}\r\n\r\n`, data, `\r\n--${boundary}--`])
    await this.api(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })
  }

  private parentOf(photo: PhotoEntry): string {
    return this.files.get(photo.id)?.parent ?? this.folderId(photo.dir)
  }

  async readSidecar(photo: PhotoEntry): Promise<Sidecar | null> {
    const edits = await this.subfolder(this.parentOf(photo), SIDECAR_DIR, false)
    if (!edits) return null
    const f = await this.fileIn(edits, sidecarName(photo.name))
    if (!f) return null
    return parseSidecar(await (await this.api(`${API}/files/${f.id}?alt=media&supportsAllDrives=true`)).text())
  }

  async writeSidecar(photo: PhotoEntry, sidecar: Sidecar): Promise<void> {
    const edits = (await this.subfolder(this.parentOf(photo), SIDECAR_DIR, true))!
    await this.put(edits, sidecarName(photo.name), new Blob([JSON.stringify(sidecar, null, 2)], { type: 'application/json' }))
  }

  async saveCopy(photo: PhotoEntry, fileName: string, data: Blob): Promise<void> {
    const out = (await this.subfolder(this.parentOf(photo), EDITED_DIR, true))!
    await this.put(out, fileName, data)
  }

  close(): void {
    this.blobs.clear()
  }
}
