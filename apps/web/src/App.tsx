import { useCallback, useEffect, useRef, useState } from 'react'
import { ACCEPT, FolderSource, PickedFilesSource, canOpenFolders, type Listing, type PhotoSource } from '@shotlab/sources'
import { Gallery } from './Gallery'
import { Viewer } from './Viewer'
import { EditorScreen } from './EditorScreen'
import { desktop } from './desktop'
import { register, setFlag, shotOf } from './lab/library'
import * as edits from './lab/edits'
import * as labDecode from './lab/decode'
import * as labTiles from './lab/tiles'
import * as labRender from './lab/render'
import * as labLibrary from './lab/library'
import type { Shot, ShotPatch } from './shot'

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

export function App() {
  const [source, setSource] = useState<PhotoSource | null>(null)
  const [listing, setListing] = useState<Listing | null>(null)
  const [shots, setShots] = useState<Shot[]>([])
  const [edited, setEdited] = useState<Set<number>>(new Set())
  const [editing, setEditing] = useState<number | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const mobile = useMobile()

  const toast = useCallback((text: string, tone: 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t.slice(-3), { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 6000 : 3500)
  }, [])

  const show = useCallback(async (src: PhotoSource, dir = '') => {
    setError(null)
    try {
      const l = await src.list(dir)
      setSource((old) => {
        if (old && old !== src) old.close?.()
        return src
      })
      const s = register(src, l.photos)
      setListing(l)
      setShots(s)
      setEditing(null)
      setViewing(null)
      setEdited(new Set())
      edits.forget()
      void edits.edited(s.map((x) => x.id)).then((ids) => setEdited(new Set(ids)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  /** Picked or dropped files join the current loose set, or start one. */
  const addFiles = useCallback(
    (files: Iterable<File>) => {
      const src = source instanceof PickedFilesSource ? source : new PickedFilesSource(newId('picked'))
      const n = src.add(files)
      if (n === 0) return setError('None of those were photos or videos.')
      void show(src)
    },
    [source, show]
  )

  const openFolder = useCallback(async () => {
    try {
      const src = await FolderSource.pick(newId('folder'))
      if (src) await show(src)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [show])

  // Dev only: lets automated checks open a folder handle (e.g. the origin-private file system) without a picker.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as unknown as { __shotlab?: unknown }).__shotlab = {
      openHandle: (h: FileSystemDirectoryHandle) => show(FolderSource.fromHandle(newId('folder'), h)),
      // the app's own module instances (a dynamic import from the console can get a separate copy after hot reloads)
      lab: { decode: labDecode, tiles: labTiles, render: labRender, library: labLibrary }
    }
  }, [show])

  const patch = useCallback((ids: number[], p: ShotPatch) => {
    if (p.flag !== undefined) setFlag(ids, p.flag)
    setShots((s) => s.map((x) => shotOf(x.id) ?? x))
  }, [])

  const onEdited = useCallback((id: number, on: boolean) => {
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
      void (async () => {
        const resolved = await Promise.all(handles.map((h) => h?.catch(() => null) ?? null))
        const dir = resolved.find((h): h is FileSystemDirectoryHandle => h?.kind === 'directory')
        if (dir) return show(FolderSource.fromHandle(newId('folder'), dir))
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
  }, [addFiles, show])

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
        <div className="sl-brand">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
            <circle cx="16" cy="16" r="3" fill="currentColor" />
          </svg>
          <span>
            Shot<b>Lab</b>
          </span>
          {desktop && <span className="sl-tag">Desktop</span>}
        </div>
        <div className="sl-actions">
          <button className="sl-btn" onClick={() => fileInput.current?.click()}>
            Open photos
          </button>
          {canOpenFolders() && (
            <button className="sl-btn sl-ghost" onClick={openFolder}>
              Open folder
            </button>
          )}
        </div>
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
      </header>

      {error && (
        <div className="sl-error" role="alert">
          {error}
          <button className="sl-link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <main className="sl-main">
        {source && listing ? (
          <Gallery source={source} listing={listing} shots={shots} edited={edited} onNavigate={(dir) => show(source, dir)} onOpen={open} />
        ) : (
          <Empty onPick={() => fileInput.current?.click()} onFolder={canOpenFolders() ? openFolder : undefined} />
        )}
      </main>

      {source && editing !== null && (
        <EditorScreen
          source={source}
          shots={shots}
          id={editing}
          edited={edited}
          mobile={mobile}
          onSelect={setEditing}
          onClose={() => setEditing(null)}
          onEdited={onEdited}
          onPatch={patch}
          toast={toast}
        />
      )}

      {source && viewing !== null && photos[viewing] && <Viewer source={source} photos={photos} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />}

      {dragging && (
        <div className="sl-dropzone" aria-hidden="true">
          <div>Drop photos or a folder</div>
        </div>
      )}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone === 'error' ? 'error' : ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}

function Empty({ onPick, onFolder }: { onPick: () => void; onFolder?: () => void }) {
  return (
    <div className="sl-empty">
      <h1>Open something to develop</h1>
      <p>Pick photos from this device (on a phone that includes your photo library and camera), drag them in, or open a whole folder.</p>
      <div className="sl-actions">
        <button className="sl-btn" onClick={onPick}>
          Open photos
        </button>
        {onFolder && (
          <button className="sl-btn sl-ghost" onClick={onFolder}>
            Open folder
          </button>
        )}
      </div>
      <p className="muted">Your photos stay on your device: decoding, editing and export all run here. Google Drive, Dropbox, FTP and a live ShotDrop are on the way.</p>
    </div>
  )
}
