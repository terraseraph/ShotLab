import { idb } from './idb'

/**
 * Recently opened folders and photos, for the home screen. Browsers that support the File System Access API
 * (Chrome, Edge, the desktop app) let a page keep a folder's or file's handle in IndexedDB and reopen it later with one
 * permission click; nothing is copied. Elsewhere (Safari, Firefox, phones) there are no handles, so local ones aren't kept.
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
  /** ShotLab: Dropbox instead of Drive (its `path` is the real Dropbox path, `ids` is empty). */
  provider?: 'dropbox'
  file?: { id: string; name: string; mimeType: string; size?: number; modified?: number }
}
/** ShotLab: the cloud a DriveRef is in. */
export const cloudName = (d: DriveRef): string => (d.provider === 'dropbox' ? 'Dropbox' : 'Google Drive')
const driveKey = (d: DriveRef): string => (d.provider ?? '') + (d.file ? 'file:' + d.file.id : (d.ids.find(([p]) => p === '')?.[1] ?? 'root') + '/' + d.path)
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
  /** Opened from a folder: that folder, and the photo's place in it. */
  folder?: FileSystemDirectoryHandle
  dir?: string
  /** Opened as a single file. */
  file?: FileSystemFileHandle
  /** Opened from Google Drive (`dir` is the folder's path). */
  drive?: DriveRef
}

const KEY = 'recents'
const MAX_FOLDERS = 8
const MAX_PHOTOS = 24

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
    s.photos = [{ ...p, kind: 'photo' as const, id: uid(), at: Date.now() }, ...s.photos.filter((x) => !(x.drive && x.name === p.name && driveKey(x.drive) === driveKey(p.drive!)))].slice(0, MAX_PHOTOS)
    return idb.set(KEY, s)
  }
  if (!canRemember() || (!p.folder && !p.file)) return
  const s = await read()
  const keep: RecentPhoto[] = []
  for (const x of s.photos) {
    const dup = p.file ? await same(x.file, p.file) : x.name === p.name && x.dir === p.dir && (await same(x.folder, p.folder))
    if (!dup) keep.push(x)
  }
  s.photos = [{ ...p, kind: 'photo' as const, id: uid(), at: Date.now() }, ...keep].slice(0, MAX_PHOTOS)
  await idb.set(KEY, s)
}

export async function remove(id: string): Promise<void> {
  const s = await read()
  await idb.set(KEY, { folders: s.folders.filter((f) => f.id !== id), photos: s.photos.filter((p) => p.id !== id) })
}

export async function clear(): Promise<void> {
  await idb.set(KEY, { folders: [], photos: [] })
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
