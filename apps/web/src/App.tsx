import { InstallPrompt, UpdatePrompt } from './InstallPrompt'
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ACCEPT, DropboxSource, FileListFolderSource, FolderSource, canPickFolderInput, pathsOfEntry, pathsOfFileList, GoogleDriveSource, PickedFilesSource, RemoteSource, ShotDropSource, canOpenFolders, type Listing, type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { Library, Sidebar } from './Library'
import { RecentView } from './Recent'
import { FullscreenButton } from './Fullscreen'
import { Viewer } from './Viewer'
import { desktop } from './desktop'
import { maybeEntry, register, setMarks, shotOf, watchMarks } from './lab/library'
import * as recents from './lab/recents'
import { marksKey } from './lab/marks'
import type { RecentFolder, RecentPhoto } from './lab/recents'
import { Home } from './Home'
import { ShotDropDialog } from './ShotDropDialog'
import { RemoteDialog } from './RemoteDialog'
import { connectRemote } from './remote'
import type { RemoteConnectRequest } from './desktop'
import { dropboxConfigured, dropboxToken } from './lab/cloud/dropbox'
import { driveMode, googleToken, pickFromDrive } from './lab/cloud/google'
import { photoImage } from './useBlobUrl'
import * as edits from './lab/edits'
import * as labDecode from './lab/decode'
import * as labTiles from './lab/tiles'
import * as labRender from './lab/render'
import * as labLibrary from './lab/library'
import type { Shot, ShotPatch } from './shot'

// The editor (and the AI assist code it pulls in) loads on first edit, not on the library screen.
const EditorScreen = lazy(() => import('./EditorScreen').then((m) => ({ default: m.EditorScreen })))

let nextId = 1
const newId = (p: string) => `${p}-${nextId++}`

function useMobile(): boolean {
  const [m, setM] = useState(() => window.matchMedia('(max-width: 640px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)')
    const on = () => setM(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return m
}

interface Toast {
  id: number
  text: string
  tone: 'error' | 'info'
}

/** Where a Drive folder is, to reopen it from recents (a Picker-chosen root keeps its name). */
function driveRef(src: GoogleDriveSource, dir: string): recents.DriveRef {
  return { path: dir, ids: src.chain(dir), label: src.label === 'Google Drive' ? undefined : src.label }
}

/** Adds a photo to the recent list, with a small thumbnail, in whatever way it can be reopened later. */
async function rememberPhoto(source: PhotoSource, photo: PhotoEntry): Promise<void> {
  let where: { folder: FileSystemDirectoryHandle; dir: string } | { file: FileSystemFileHandle } | { drive: recents.DriveRef; dir: string } | null = null
  if (source instanceof FolderSource) where = { folder: source.handle, dir: photo.dir }
  else if (source instanceof GoogleDriveSource) {
    const file = source.pickedFiles?.find((f) => f.id === photo.id)
    where = { drive: file ? { path: '', ids: [], file } : driveRef(source, photo.dir), dir: photo.dir }
  }
  else if (source instanceof DropboxSource) where = { drive: { path: photo.dir, ids: [], provider: 'dropbox' }, dir: photo.dir }
  // ShotLab: only a saved connection can be reopened later
  else if (source instanceof RemoteSource) {
    if (source.profileId) where = { drive: { path: photo.dir, ids: [], provider: 'remote', profileId: source.profileId, label: source.label }, dir: photo.dir }
  }
  else if (source instanceof PickedFilesSource || source instanceof FileListFolderSource) {
    const file = source instanceof PickedFilesSource ? source.handleOf(photo) : undefined
    if (file) where = { file }
    // No handle (file input or drop without File System Access): keep a copy instead, so it can be reopened.
    else {
      try {
        const b = await source.read(photo)
        const thumb = await photoImage(source, photo).then((i) => (i ? recents.smallThumb(i) : undefined)).catch(() => undefined)
        await recents.addCopy(new File([b], photo.name, { type: b.type, lastModified: photo.modified }), thumb, marksKey(source, photo))
      } catch {
        /* not kept */
      }
      return
    }
  }
  if (!where) return
  const thumb = await photoImage(source, photo).then((b) => (b ? recents.smallThumb(b) : undefined)).catch(() => undefined)
  await recents.addPhoto({ name: photo.name, thumb, mkey: marksKey(source, photo), ...where })
}

/** ShotLab: one photo at a time, so picking many doesn't decode them all at once. */
let rememberQueue: Promise<void> = Promise.resolve()
const rememberLater = (source: PhotoSource, photo: PhotoEntry): void => {
  rememberQueue = rememberQueue.then(() => rememberPhoto(source, photo)).catch(() => undefined)
}

export function App() {
  const [source, setSource] = useState<PhotoSource | null>(null)
  const [listing, setListing] = useState<Listing | null>(null)
  const [shots, setShots] = useState<Shot[]>([])
  const [edited, setEdited] = useState<Set<number>>(new Set())
  const [editing, setEditing] = useState<number | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  /** Phones: the sidebar drawer on the start screen (in a folder, the library has its own). */
  const [homeDrawer, setHomeDrawer] = useState(false)
  const [sdOpen, setSdOpen] = useState(false)
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [opening, setOpening] = useState(false)
  const showSeq = useRef(0)
  /** ShotLab: the open photo came from Recent, so Back goes home. */
  const [backHome, setBackHome] = useState(false)
  const openSeq = useRef(0)
  const listingRef = useRef(listing)
  listingRef.current = listing
  const [toasts, setToasts] = useState<Toast[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  /** ShotLab: photos and videos only, so phones open their own media picker (Android's Photo Picker, iOS Photos) rather than Files. */
  const mediaInput = useRef<HTMLInputElement>(null)
  const mobile = useMobile()
  const folderInput = useRef<HTMLInputElement>(null)
  // ShotLab: where there's no folder picker, a webkitdirectory input opens a folder read-only.
  // Not on phones: the photo library already reaches the whole gallery, and phone folder access is slow and clumsy.
  const folderOk = !mobile && (canOpenFolders() || canPickFolderInput())

  const toast = useCallback((text: string, tone: 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t.slice(-3), { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 3500)
  }, [])

  const show = useCallback(async (src: PhotoSource, dir = '', only?: string): Promise<Shot[]> => {
    setError(null)
    // ShotLab: a big folder (above all on a phone) can take a while to list: say so rather than look stuck.
    // Only the latest open may change the screen: tapping another photo while one is still loading must not
    // let the earlier one land on top of it afterwards.
    const my = ++showSeq.current
    const slow = setTimeout(() => setOpening(true), 250)
    try {
      const l = await (only && src instanceof FolderSource ? src.one(dir, only) : src.list(dir)).finally(() => my === showSeq.current && (clearTimeout(slow), setOpening(false)))
      if (my !== showSeq.current) {
        clearTimeout(slow)
        return []
      }
      setSource((old) => {
        if (old && old !== src) old.close?.()
        return src
      })
      const s = register(src, l.photos)
      setListing(l)
      setShots(s)
      setEditing(null)
      setBackHome(false)
      setViewing(null)
      setEdited(new Set())
      edits.forget()
      void edits.edited(s.map((x) => x.id)).then((ids) => setEdited(new Set(ids)))
      if (src instanceof FolderSource && !dir) void recents.addFolder(src.handle)
      // Drive: remember folders that hold photos (not every folder passed through on the way).
      if (src instanceof GoogleDriveSource && !src.pickedFiles && l.photos.length) void recents.addDriveFolder(driveRef(src, dir))
      // ShotLab: the same for Dropbox (its paths are real, so the ref is just the path)
      if (src instanceof DropboxSource && l.photos.length) void recents.addDriveFolder({ path: dir, ids: [], provider: 'dropbox' })
      // ShotLab: FTP/SFTP folders of a saved connection (the profile id and path only; the password stays in the main process)
      if (src instanceof RemoteSource && src.profileId && l.photos.length) void recents.addDriveFolder({ path: dir, ids: [], provider: 'remote', profileId: src.profileId, label: src.label })
      return s
    } catch (e) {
      clearTimeout(slow)
      if (my === showSeq.current) setError(e instanceof Error ? e.message : String(e))
      return []
    }
  }, [])

  /** Picked or dropped files join the current loose set, or start one. */
  const addFiles = useCallback(
    (files: Iterable<File>, handles?: Map<File, FileSystemFileHandle>) => {
      const src = source instanceof PickedFilesSource ? source : new PickedFilesSource(newId('picked'))
      const list = [...files]
      const n = src.add(list, handles)
      if (n === 0) return setError('None of those were photos or videos.')
      const ids = new Set(list.map((f) => `${f.name}:${f.size}:${f.lastModified}`))
      // ShotLab: straight into the editor (the rest in its filmstrip) on phones, and for a single photo anywhere,
      // rather than stopping at a list of what was just picked. On phones Back then returns to the start screen.
      void show(src).then((shots) => {
        if (!mobile && n !== 1) return
        // the first one picked, not the first by name
        const order = list.map((f) => `${f.name}:${f.size}:${f.lastModified}`)
        const first = order.map((k) => shots.find((s) => maybeEntry(s.id)?.photo.id === k)).find(Boolean)
        if (!first) return
        setBackHome(mobile)
        setEditing(first.id)
      })
      // ShotLab: picked photos go into Recent straight away (not only once edited), so they can be found again after
      // the page is closed: a phone's browser can't reopen a picked file by itself.
      void src.list().then((l) => l.photos.filter((ph) => ids.has(ph.id)).slice(0, 60).forEach((ph) => rememberLater(src, ph)))
    },
    [source, show, mobile]
  )

  /**
   * Google Drive: sign in (a Google popup, so this must run from a click). Full-Drive mode then browses My Drive like a
   * folder; Picker mode (drive.file, the public one) opens Google's Picker, where photos are picked (read-only).
   */
  const openDrive = useCallback(async () => {
    try {
      if (driveMode() === 'full') {
        await googleToken(true)
        await show(new GoogleDriveSource(newId('gdrive'), googleToken))
        return
      }
      const pick = await pickFromDrive()
      if (!pick) return
      if ('folder' in pick) await show(new GoogleDriveSource(newId('gdrive'), googleToken, pick.folder.id, pick.folder.name))
      else {
        const list = await show(GoogleDriveSource.fromPicked(newId('gdrive'), googleToken, pick.files))
        if (list.length === 1) setEditing(list[0].id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [show])

  // ShotLab: ShotDrop live. Connect by address (+ PIN), then new frames are picked up as ShotDrop reports them.
  const connectShotDrop = useCallback(
    async (address: string, pin: string) => {
      const src = await ShotDropSource.connect(newId('shotdrop'), address, pin)
      setSdOpen(false)
      await show(src)
    },
    [show]
  )
  useEffect(() => {
    if (!(source instanceof ShotDropSource)) return
    return source.watch(() => {
      const dir = listingRef.current?.dir ?? ''
      void source.list(dir).then((l) => {
        setShots(register(source, l.photos))
        setListing(l)
      }, () => undefined)
    })
  }, [source])
  /** ShotLab: FTP / FTPS / SFTP (desktop app): the main process connects; a bad start folder or password fails inside the dialog. */
  const openRemote = useCallback(
    async (req: RemoteConnectRequest) => {
      const src = await connectRemote(newId('remote'), req)
      try {
        await src.list('')
      } catch (e) {
        src.close()
        throw e
      }
      setRemoteOpen(false)
      await show(src)
    },
    [show]
  )
  /** ShotLab: Dropbox: sign in (a popup, so this runs from a click), then browse the whole app folder / Dropbox. */
  const openDropbox = useCallback(async () => {
    try {
      await dropboxToken(true)
      await show(new DropboxSource(newId('dropbox'), dropboxToken))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [show])

  /** A folder from the input or a drop, as a read-only source. */
  const openFileList = useCallback(
    (entries: [string, File][]) => {
      const src = new FileListFolderSource(newId('folder'), entries)
      if (!src.size) return setError('No photos or videos in that folder.')
      void show(src)
    },
    [show]
  )

  const openFolder = useCallback(async () => {
    if (!canOpenFolders()) return folderInput.current?.click()
    try {
      const t0 = performance.now()
      const src = await FolderSource.pick(newId('folder'))
      if (src) await show(src)
      // A "cancel" this fast means no picker was shown at all: some embedded browsers (like an app's built-in
      // browser pane) don't support it. Say so rather than doing nothing.
      else if (performance.now() - t0 < 400) setError("This browser didn't open a folder picker. Open ShotLab in Chrome or Edge to open folders, or drag a folder onto the page.")
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [show])

  /** Open photos: the system file picker where it gives handles (so they can be reopened from recents), else the input. */
  const pickPhotos = useCallback(async () => {
    if (!window.showOpenFilePicker) return fileInput.current?.click()
    const t0 = performance.now()
    try {
      const exts = ACCEPT.split(',').filter((a) => a.startsWith('.'))
      const hs = await window.showOpenFilePicker({ id: 'shotlab-photos', multiple: true, types: [{ description: 'Photos and RAW files', accept: { 'image/*': exts, 'video/*': [] } }] })
      const map = new Map<File, FileSystemFileHandle>()
      for (const h of hs) map.set(await h.getFile(), h)
      addFiles([...map.keys()], map)
    } catch (e) {
      // Not an AbortError, or "cancelled" before a picker could have been seen (an embedded browser without it):
      // fall back to the plain file input.
      if (!(e instanceof DOMException && e.name === 'AbortError') || performance.now() - t0 < 400) fileInput.current?.click()
    }
  }, [addFiles])

  const goHome = useCallback(() => {
    setSource((old) => {
      old?.close?.()
      return null
    })
    setListing(null)
    setShots([])
    setEditing(null)
    setViewing(null)
  }, [])

  /** Reopen a recent folder or photo (asks the browser for access again, which needs this click). */
  const openRecent = useCallback(
    async (r: RecentFolder | RecentPhoto) => {
      // ShotLab: a later tap wins: an earlier open that finishes after it neither opens its photo nor shows an error.
      const my = ++openSeq.current
      const live = (): boolean => my === openSeq.current
      // Back from a photo opened here returns to Recent, not to the folder it was loaded from.
      const edit = (id: number): void => void (live() && (setBackHome(true), setEditing(id)))
      const fail = (m: string): void => void (live() && setError(m))
      // ShotLab: a saved FTP/SFTP connection: reconnect with what the app kept; if no password is kept, ask for it in the dialog.
      if (r.drive?.provider === 'remote') {
        try {
          const prof = (await desktop?.profiles.list())?.find((p) => p.id === r.drive!.profileId)
          if (!prof) return fail(`The saved connection for ${r.name} was removed.`)
          if (!prof.hasPassword && !prof.keyPath) return setRemoteOpen(true)
          const src = await connectRemote(newId('remote'), { profileId: prof.id })
          const list = await show(src, r.drive.path)
          if (r.kind === 'photo') {
            const hit = list.find((s) => maybeEntry(s.id)?.photo.name === r.name)
            if (hit) edit(hit.id)
            else fail(`${r.name} is no longer on ${src.label}${r.drive.path ? '/' + r.drive.path : ''}.`)
          }
        } catch (e) {
          fail(e instanceof Error ? e.message : String(e))
        }
        return
      }
      // ShotLab: Dropbox recents: the refresh token usually signs in silently; else this click allows the popup.
      if (r.drive?.provider === 'dropbox') {
        try {
          await dropboxToken(true)
          const list = await show(new DropboxSource(newId('dropbox'), dropboxToken), r.drive.path)
          if (r.kind === 'photo') {
            const hit = list.find((s) => maybeEntry(s.id)?.photo.name === r.name)
            if (hit) edit(hit.id)
            else fail(`${r.name} is no longer in Dropbox${r.drive.path ? '/' + r.drive.path : ''}.`)
          }
        } catch (e) {
          fail(e instanceof Error ? e.message : String(e))
        }
        return
      }
      // Google Drive: sign in if the saved session has expired (this click allows the popup), then go straight there.
      if (r.drive) {
        try {
          await googleToken(true)
          const d = r.drive
          const src = d.file
            ? GoogleDriveSource.fromPicked(newId('gdrive'), googleToken, [d.file])
            : new GoogleDriveSource(newId('gdrive'), googleToken, d.ids.find(([p]) => p === '')?.[1] ?? 'root', d.label ?? 'Google Drive', d.ids)
          const list = await show(src, d.file ? '' : d.path)
          if (r.kind === 'photo') {
            const hit = list.find((s) => maybeEntry(s.id)?.photo.name === r.name)
            if (hit) edit(hit.id)
            else fail(`${r.name} is no longer in ${d.label ?? 'Google Drive'}${d.path ? '/' + d.path : ''}.`)
          }
        } catch (e) {
          fail(e instanceof Error ? e.message : String(e))
        }
        return
      }
      // A copy kept by a browser without file handles: open it as a picked file (its saved edits are found by name and date).
      if (r.kind === 'photo' && r.copy) {
        const f = await recents.readCopy(r)
        if (!f) return fail(`${r.name} is no longer kept in this browser. Open it again from your files.`)
        const src = new PickedFilesSource(newId('picked'))
        src.add([f])
        const list = await show(src)
        if (list[0]) edit(list[0].id)
        return
      }
      const h = r.kind === 'folder' ? r.handle : (r.folder ?? r.file)
      if (!h || !(await recents.permit(h))) return fail(`No access to ${r.name}. Open it again with the picker.`)
      try {
        if (r.kind === 'folder') {
          await show(FolderSource.fromHandle(newId('folder'), r.handle!))
          return
        }
        if (r.folder) {
          const list = await show(FolderSource.fromHandle(newId('folder'), r.folder), r.dir ?? '', r.name)
          const hit = list.find((s) => maybeEntry(s.id)?.photo.name === r.name)
          if (hit) edit(hit.id)
          else fail(`${r.name} is no longer in ${r.folder.name}${r.dir ? '/' + r.dir : ''}.`)
          return
        }
        const f = await r.file!.getFile()
        const src = new PickedFilesSource(newId('picked'))
        src.add([f], new Map([[f, r.file!]]))
        const list = await show(src)
        if (list[0]) edit(list[0].id)
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e))
      }
    },
    [show]
  )

  // Remember photos as they're opened in the editor (with a small thumbnail), when they can be reopened later.
  useEffect(() => {
    if (editing === null || !source) return
    const e = maybeEntry(editing)
    if (e) void rememberPhoto(source, e.photo)
  }, [editing, source])

  // Dev only: lets automated checks open a folder handle (e.g. the origin-private file system) without a picker.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    void Promise.all([import('./lab/ai/ai'), import('./lab/assist/assist')]).then(([labAi, labAssist]) => {
    ;(window as unknown as { __shotlab?: unknown }).__shotlab = {
      openHandle: (h: FileSystemDirectoryHandle) => show(FolderSource.fromHandle(newId('folder'), h)),
      openSource: (src: PhotoSource) => show(src),
      sources: { GoogleDriveSource, DropboxSource },
      // the app's own module instances (a dynamic import from the console can get a separate copy after hot reloads)
      lab: { decode: labDecode, tiles: labTiles, render: labRender, library: labLibrary, ai: labAi, assist: labAssist }
    }
    })
  }, [show])

  const patch = useCallback((ids: number[], p: ShotPatch) => {
    if (p.flag !== undefined || p.rating !== undefined) setMarks(ids, p)
    setShots((s) => s.map((x) => shotOf(x.id) ?? x))
  }, [])

  // saved ratings / flags load after the first paint
  useEffect(() => watchMarks(() => setShots((s) => s.map((x) => shotOf(x.id) ?? x))), [])

  const onEdited = useCallback((id: number, on: boolean) => {
    labLibrary.markEdited(id, on)
    setEdited((s) => {
      if (s.has(id) === on) return s
      const n = new Set(s)
      if (on) n.add(id)
      else n.delete(id)
      return n
    })
  }, [])

  // Drag and drop anywhere: files (all browsers, Electron) or a whole folder (Chromium, Electron).
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const leave = () => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || !e.dataTransfer) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file')
      const files = [...e.dataTransfer.files]
      // getAsFileSystemHandle has to be called synchronously inside the drop event, for every item, before any await.
      const handles = items.map((i) => (i as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.())
      // Firefox/Safari: no handles, but webkitGetAsEntry walks a dropped folder (also sync, inside the event).
      const entries = items.map((i) => i.webkitGetAsEntry?.() ?? null)
      void (async () => {
        const resolved = await Promise.all(handles.map((h) => h?.catch(() => null) ?? null))
        const dir = resolved.find((h): h is FileSystemDirectoryHandle => h?.kind === 'directory')
        if (dir) return void show(FolderSource.fromHandle(newId('folder'), dir))
        const folder = entries.find((x) => x?.isDirectory)
        if (folder) {
          try {
            return openFileList(await pathsOfEntry(folder))
          } catch (err) {
            return setError(err instanceof Error ? err.message : String(err))
          }
        }
        // Dropped files with handles (Chromium) can be reopened from recents later.
        const fh = resolved.filter((h): h is FileSystemFileHandle => h?.kind === 'file')
        if (fh.length && fh.length === files.length) {
          const map = new Map<File, FileSystemFileHandle>()
          for (const h of fh) map.set(await h.getFile(), h)
          return addFiles([...map.keys()], map)
        }
        addFiles(files)
      })()
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [addFiles, show, openFileList])

  const photos = listing?.photos ?? []
  const open = (i: number) => {
    const p = photos[i]
    const s = shots[i]
    if (!p || !s) return
    if (p.kind === 'video') setViewing(i)
    else setEditing(s.id)
  }

  return (
    <div className="sl-app">
      <header className="sl-bar">
        {mobile && !source && (
          <button className="sl-ib" onClick={() => setHomeDrawer(true)} aria-label="Sources and recents" title="Sources and recents">
            <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        )}
        <div className="sl-brand" role="button" tabIndex={0} title="Home" onClick={goHome} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && goHome()}>
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
            <circle cx="16" cy="16" r="3" fill="currentColor" />
          </svg>
          <span>
            Shot<b>Lab</b>
          </span>
          {desktop && <span className="sl-tag">Desktop</span>}
        </div>
        {/* Opening things lives on the home screen and in the library's Sources list. */}
        <FullscreenButton />
        <input
          ref={mediaInput}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files)
            e.target.value = ''
          }}
        />
        {/* ShotLab: folder fallback for browsers without showDirectoryPicker (read-only) */}
        <input
          ref={folderInput}
          type="file"
          multiple
          hidden
          {...{ webkitdirectory: '' }}
          onChange={(e) => {
            if (e.target.files?.length) openFileList(pathsOfFileList(e.target.files))
            e.target.value = ''
          }}
        />
      </header>

      <AnimatePresence>
        {opening && (
          <motion.div key="opening" className="sl-opening" role="status" initial={{ opacity: 0, transform: 'translate(-50%, 8px)' }} animate={{ opacity: 1, transform: 'translate(-50%, 0px)' }} exit={{ opacity: 0 }} transition={{ type: 'spring', bounce: 0.2, visualDuration: 0.3 }}>
            <span className="sl-opening-spin" aria-hidden="true" /> Opening…
          </motion.div>
        )}
      </AnimatePresence>
      {error && (
        <div className="sl-error" role="alert">
          {error}
          <button className="sl-link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* ShotLab: while the editor or viewer covers the library, the browser skips drawing it and can drop its
          decoded thumbnails; React keeps it (and its scroll position), so Back is instant. */}
      <main className={`sl-main ${editing !== null || viewing !== null ? 'covered' : ''}`}>
        {source && listing ? (
          <Library
            source={source}
            listing={listing}
            shots={shots}
            edited={edited}
            mobile={mobile}
            onNavigate={(dir) => void show(source, dir)}
            onEdit={(id) => open(shots.findIndex((s) => s.id === id))}
            onView={(id) => setViewing(shots.findIndex((s) => s.id === id))}
            onPatch={patch}
            onMedia={mobile ? () => mediaInput.current?.click() : undefined}
            onPick={() => void pickPhotos()}
            onFolder={folderOk ? openFolder : undefined}
            onDrive={() => void openDrive()}
            onShotDrop={mobile ? undefined : () => setSdOpen(true)}
            onDropbox={dropboxConfigured() ? () => void openDropbox() : undefined}
            onRemote={desktop ? () => setRemoteOpen(true) : undefined}
            onOpenRecent={(r) => void openRecent(r)}
            onHome={goHome}
          />
        ) : (
          // Nothing open yet: the library with its sidebar (sources, recents) and the start screen in the middle.
          // On phones the sidebar is a drawer, from the ☰ in the top bar.
          <div className={`sl-lib sl-lib-home ${homeDrawer ? 'drawer' : ''}`}>
            <Sidebar onMedia={mobile ? () => mediaInput.current?.click() : undefined} onPick={() => void pickPhotos()} onFolder={folderOk ? openFolder : undefined} onDrive={() => void openDrive()} onDropbox={dropboxConfigured() ? () => void openDropbox() : undefined} onRemote={desktop ? () => setRemoteOpen(true) : undefined} onShotDrop={mobile ? undefined : () => setSdOpen(true)} onOpenRecent={(r) => void openRecent(r)} recentActive onRecent={() => undefined} close={() => setHomeDrawer(false)} />
            {homeDrawer && <div className="sl-lib-scrim" onClick={() => setHomeDrawer(false)} />}
            {/* Once anything has been opened: the Recent view. Before that: the start screen. */}
            <RecentView
              mobile={mobile}
              onOpen={(r) => void openRecent(r)}
              sources={{ onMedia: mobile ? () => mediaInput.current?.click() : undefined, onPick: () => void pickPhotos(), onFolder: folderOk ? openFolder : undefined, onDrive: () => void openDrive(), onDropbox: dropboxConfigured() ? () => void openDropbox() : undefined, onRemote: desktop ? () => setRemoteOpen(true) : undefined, onShotDrop: mobile ? undefined : () => setSdOpen(true) }}
              fallback={
                <section className="sl-lib-main sl-lib-start">
                  <Home onMedia={mobile ? () => mediaInput.current?.click() : undefined} onPick={() => void pickPhotos()} onFolder={folderOk ? openFolder : undefined} onDrive={mobile ? undefined : () => void openDrive()} onDropbox={!mobile && dropboxConfigured() ? () => void openDropbox() : undefined} onRemote={!mobile && desktop ? () => setRemoteOpen(true) : undefined} onShotDrop={mobile ? undefined : () => setSdOpen(true)} onOpen={(r) => void openRecent(r)} showFolders={mobile} />
                </section>
              }
            />
          </div>
        )}
      </main>

      {remoteOpen && desktop && <RemoteDialog onConnect={openRemote} onClose={() => setRemoteOpen(false)} />}
      {sdOpen && <ShotDropDialog onConnect={connectShotDrop} onClose={() => setSdOpen(false)} />}

      {source && editing !== null && (
        <Suspense fallback={<div className="sl-editor" aria-busy="true" />}>
        <EditorScreen
          source={source}
          shots={shots}
          id={editing}
          edited={edited}
          mobile={mobile}
          onSelect={setEditing}
          onClose={() => (backHome ? (setBackHome(false), goHome()) : setEditing(null))}
          onEdited={onEdited}
          onPatch={patch}
          toast={toast}
        />
        </Suspense>
      )}

      {source && viewing !== null && photos[viewing] && <Viewer source={source} photos={photos} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} onEdit={(i) => (setViewing(null), open(i))} />}

      {dragging && (
        <div className="sl-dropzone" aria-hidden="true">
          <div>Drop photos or a folder</div>
        </div>
      )}

      <InstallPrompt />
      <UpdatePrompt />

      <div className={`toasts ${mobile ? 'mobile' : ''}`} aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone === 'error' ? 'error' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}
