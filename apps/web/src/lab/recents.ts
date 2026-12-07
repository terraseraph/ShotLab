import { idb } from './idb'

/**
 * Recently opened folders and photos, for the home screen. Browsers that support the File System Access API
 * (Chrome, Edge, the desktop app) let a page keep a folder's or file's handle in IndexedDB and reopen it later with one
 * permission click; nothing is copied. Elsewhere (Safari, Firefox, phones) there are no handles, so a photo opened in the
 * editor is kept as a copy in IndexedDB instead (`copy`), within COPY_BUDGET, so it can still be reopened.
 * Google Drive entries keep the folder's path and Drive ids instead, so they work in every browser.
 */

/**
 * A Drive folder: its name path from the root it was opened at and the Drive id of each folder along it (the root
 * itself as ''). The root is My Drive in full-Drive mode, or the folder picked in the Google Picker (`label`).
 * A photo picked on its own in the Picker keeps its Drive file (`file`) instead.
 */
export interface DriveRef {
  path: string
  ids: [string, string][]
  label?: string
  /** ShotLab: Dropbox instead of Drive (its `path` is the real Dropbox path, `ids` is empty), or a saved FTP/SFTP connection
   *  (desktop app: `profileId` names it, `label` is its name; passwords are never stored here). */
  provider?: 'dropbox' | 'remote'
  profileId?: string
  file?: { id: string; name: string; mimeType: string; size?: number; modified?: number }
}
/** ShotLab: the cloud a DriveRef is in. */
export const cloudName = (d: DriveRef): string => (d.provider === 'dropbox' ? 'Dropbox' : d.provider === 'remote' ? 'FTP / SFTP' : 'Google Drive')
const driveKey = (d: DriveRef): string => (d.provider ?? '') + (d.profileId ?? '') + (d.file ? 'file:' + d.file.id : (d.ids.find(([p]) => p === '')?.[1] ?? 'root') + '/' + d.path)
export interface RecentFolder {
  kind: 'folder'
  id: string
  name: string
  /** A local folder (File System Access handle). */
  handle?: FileSystemDirectoryHandle
  /** A Google Drive folder. */
  drive?: DriveRef
  at: number
}

export interface RecentPhoto {
  kind: 'photo'
  id: string
  name: string
  at: number
  /** A small JPEG for the home screen. */
  thumb?: Blob
  /** The photo's stable key (marksKey), so the phone gallery finds its rating, flag, camera facts and edit badge. */
  mkey?: string
  /** Opened from a folder: that folder, and the photo's place in it. */
  folder?: FileSystemDirectoryHandle
  dir?: string
  /** Opened as a single file. */
  file?: FileSystemFileHandle
  /** Opened from Google Drive (`dir` is the folder's path). */
  drive?: DriveRef
  /** No handle in this browser: a copy of the file is kept under copyKey(id). */
  copy?: { size: number; modified: number }
}

const KEY = 'recents'
const MAX_FOLDERS = 8
const MAX_PHOTOS = 60
/** Copies kept for browsers without file handles: the newest ones up to this many bytes, and none bigger than COPY_MAX. */
export const COPY_BUDGET = 1 << 30
const COPY_MAX = 200 << 20
const copyKey = (id: string): string => 'recent-copy:' + id

interface Store {
  folders: RecentFolder[]
  photos: RecentPhoto[]
}

export const canRemember = (): boolean => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'

async function read(): Promise<Store> {
  const s = await idb.get<Store>(KEY)
  return { folders: s?.folders ?? [], photos: s?.photos ?? [] }
}

const same = async (a: FileSystemHandle | undefined, b: FileSystemHandle | undefined): Promise<boolean> => {
  if (!a || !b) return a === b
  try {
    return await a.isSameEntry(b)
  } catch {
    return false
  }
}

const uid = (): string => Math.random().toString(36).slice(2) + Date.now().toString(36)

export async function list(): Promise<Store> {
  return read()
}

export async function addFolder(handle: FileSystemDirectoryHandle): Promise<void> {
  if (!canRemember()) return
  const s = await read()
  const keep: RecentFolder[] = []
  for (const f of s.folders) if (!f.handle || !(await same(f.handle, handle))) keep.push(f)
  s.folders = [{ kind: 'folder' as const, id: uid(), name: handle.name, handle, at: Date.now() }, ...keep].slice(0, MAX_FOLDERS)
  await idb.set(KEY, s)
}

export async function addDriveFolder(drive: DriveRef): Promise<void> {
  const s = await read()
  const name = drive.path.split('/').pop() || drive.label || (drive.provider === 'dropbox' ? 'Dropbox' : 'My Drive')
  s.folders = [{ kind: 'folder' as const, id: uid(), name, drive, at: Date.now() }, ...s.folders.filter((f) => !f.drive || driveKey(f.drive) !== driveKey(drive))].slice(0, MAX_FOLDERS)
  await idb.set(KEY, s)
}

export async function addPhoto(p: Omit<RecentPhoto, 'kind' | 'id' | 'at'>): Promise<void> {
  if (p.drive) {
    const s = await read()
    const all = [{ ...p, kind: 'photo' as const, id: uid(), at: Date.now() }, ...s.photos.filter((x) => !(x.drive && x.name === p.name && driveKey(x.drive) === driveKey(p.drive!)))]
    s.photos = all.slice(0, MAX_PHOTOS)
    await idb.set(KEY, s)
    return dropCopies(s.photos, all)
  }
  if (!canRemember() || (!p.folder && !p.file)) return
  const s = await read()
  const keep: RecentPhoto[] = []
  for (const x of s.photos) {
    const dup = p.file ? await same(x.file, p.file) : x.name === p.name && x.dir === p.dir && (await same(x.folder, p.folder))
    if (!dup) keep.push(x)
  }
  const all = [{ ...p, kind: 'photo' as const, id: uid(), at: Date.now() }, ...keep]
  s.photos = all.slice(0, MAX_PHOTOS)
  await idb.set(KEY, s)
  await dropCopies(s.photos, all)
}

/** Keep a copy of a photo that has no handle (opened from the file input or dropped, in a browser without handles). */
export async function addCopy(file: File, thumb?: Blob, mkey?: string): Promise<void> {
  if (file.size > COPY_MAX) return
  const s = await read()
  const dup = (x: RecentPhoto): boolean => !!x.copy && x.name === file.name && x.copy.size === file.size && x.copy.modified === file.lastModified
  const entry: RecentPhoto = { kind: 'photo', id: uid(), name: file.name, at: Date.now(), thumb, mkey, copy: { size: file.size, modified: file.lastModified } }
  const old = s.photos.find(dup)
  if (old) entry.id = old.id // same file again: keep its copy, just move it to the top
  else await idb.set(copyKey(entry.id), file)
  if (!old && !(await idb.get(copyKey(entry.id)))) return // storage full or unavailable
  const all = [entry, ...s.photos.filter((x) => !dup(x))]
  let bytes = 0
  s.photos = all.slice(0, MAX_PHOTOS).filter((x) => !x.copy || (bytes += x.copy.size) <= COPY_BUDGET)
  await idb.set(KEY, s)
  await dropCopies(s.photos, all)
}

/** The kept copy of a recent photo, with its original name and date (so its saved edits are found again). */
export async function readCopy(p: RecentPhoto): Promise<File | undefined> {
  const b = await idb.get<Blob>(copyKey(p.id))
  return b && p.copy ? new File([b], p.name, { type: b.type, lastModified: p.copy.modified }) : undefined
}

async function dropCopies(kept: RecentPhoto[], all: RecentPhoto[]): Promise<void> {
  const ids = new Set(kept.map((p) => p.id))
  for (const p of all) if (p.copy && !ids.has(p.id)) await idb.del(copyKey(p.id))
}

export async function remove(id: string): Promise<void> {
  const s = await read()
  const photos = s.photos.filter((p) => p.id !== id)
  await idb.set(KEY, { folders: s.folders.filter((f) => f.id !== id), photos })
  await dropCopies(photos, s.photos)
}

export async function clear(): Promise<void> {
  const s = await read()
  await idb.set(KEY, { folders: [], photos: [] })
  await dropCopies([], s.photos)
}

/** Ask again for access (needs a click); true if granted. Read-write, so edits and exports can be saved there. */
export async function permit(h: FileSystemHandle): Promise<boolean> {
  const opts = { mode: 'readwrite' as const }
  try {
    if ((await h.queryPermission?.(opts)) === 'granted') return true
    return (await h.requestPermission?.(opts)) === 'granted'
  } catch {
    return false
  }
}

/** A small JPEG of an image blob, for the list. */
export async function smallThumb(img: Blob, edge = 320): Promise<Blob | undefined> {
  try {
    const bmp = await createImageBitmap(img, { imageOrientation: 'from-image' })
    const k = Math.min(1, edge / Math.max(bmp.width, bmp.height))
    const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)))
    const g = c.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.drawImage(bmp, 0, 0, c.width, c.height)
    bmp.close()
    return await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })
  } catch {
    return undefined
  }
}

export function ago(at: number): string {
  const s = (Date.now() - at) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  const d = Math.round(s / 86400)
  return d < 30 ? `${d} d ago` : new Date(at).toLocaleDateString()
}
