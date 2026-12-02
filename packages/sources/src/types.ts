import type { Sidecar } from './sidecar'

/** Which backend a source talks to. Browser-capable sources work on the hosted site; the rest need the desktop app or a relay. */
export type SourceKind =
  | 'picked' // files the user picked or dropped (phone gallery, file dialog, drag and drop)
  | 'folder' // a local folder via the File System Access API (Chromium) or the desktop app
  | 'gdrive' // Google Drive REST API, from the browser
  | 'dropbox' // Dropbox HTTP API, from the browser
  | 'shotdrop' // a running ShotDrop over its HTTP API
  | 'ftp' // desktop app (Node) or relay: browsers cannot open raw TCP sockets
  | 'sftp' // desktop app (Node) or relay
  | 'rclone' // desktop app only

export type PhotoKind = 'image' | 'raw' | 'video'

export interface PhotoEntry {
  /** Stable within its source: a relative path, a Drive file id, etc. */
  id: string
  name: string
  kind: PhotoKind
  size?: number
  /** Milliseconds since epoch. */
  modified?: number
  /** The folder (source-relative) this photo lives in. */
  dir: string
}

export interface FolderEntry {
  id: string
  name: string
  dir: string
}

export interface Listing {
  dir: string
  folders: FolderEntry[]
  photos: PhotoEntry[]
}

export interface SourceCapabilities {
  /** Has folders to walk (false for a loose set of picked files). */
  browse: boolean
  /** Can write sidecars and copies back into the source. False means edits stay in browser storage and copies download. */
  write: boolean
}

/**
 * Everything the editor and gallery know about where photos live. The editor never touches a backend directly,
 * so the same UI works on picked files, a local folder, Drive, Dropbox, FTP or a live ShotDrop.
 *
 * Layout written back into a writable source, next to the originals (which are never modified):
 *   <dir>/_edits/<photo name>.json   the recipe sidecar (see sidecar.ts)
 *   <dir>/Edited/<photo name>.jpg    exported copies
 */
export interface PhotoSource {
  readonly id: string
  readonly kind: SourceKind
  readonly label: string
  readonly capabilities: SourceCapabilities

  list(dir?: string): Promise<Listing>
  /** The original file's bytes. */
  read(photo: PhotoEntry): Promise<Blob>
  /** A small preview if the backend has one cheaply (Drive thumbnails, embedded RAW previews); null to fall back. */
  thumbnail?(photo: PhotoEntry): Promise<Blob | null>
  /** A RAW's embedded JPEG preview, fetched without downloading the whole file, with the RAW's EXIF orientation (1-8);
   *  null to fall back to `read`. */
  rawPreview?(photo: PhotoEntry): Promise<{ jpeg: Blob; orientation: number } | null>
  /** A preview URL to show directly in an <img> (no fetch, so it works where the host doesn't allow reading the
   *  image's bytes, as with Google Drive's thumbnails); null to fall back. */
  thumbnailUrl?(photo: PhotoEntry, edge?: number): string | null

  readSidecar(photo: PhotoEntry): Promise<Sidecar | null>
  writeSidecar(photo: PhotoEntry, sidecar: Sidecar): Promise<void>

  /** Save an exported copy into <dir>/Edited/ (or download it when the source is read-only). */
  saveCopy(photo: PhotoEntry, fileName: string, data: Blob): Promise<void>

  /** Release object URLs, tokens held in memory, etc. */
  close?(): void
}
