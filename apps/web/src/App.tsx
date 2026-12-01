import { useCallback, useEffect, useRef, useState } from 'react'
import { ACCEPT, FolderSource, PickedFilesSource, canOpenFolders, type Listing, type PhotoSource } from '@shotlab/sources'
import { Gallery } from './Gallery'
import { Viewer } from './Viewer'
import { desktop } from './desktop'

let nextId = 1
const newId = (p: string) => `${p}-${nextId++}`

export function App() {
  const [source, setSource] = useState<PhotoSource | null>(null)
  const [listing, setListing] = useState<Listing | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const show = useCallback(async (src: PhotoSource, dir = '') => {
    setError(null)
    try {
      const l = await src.list(dir)
      setSource((old) => {
        if (old && old !== src) old.close?.()
        return src
      })
      setListing(l)
      setOpen(null)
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

  return (
    <div className="app">
      <header className="bar">
        <div className="brand">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.5" />
            <circle cx="16" cy="16" r="3" fill="currentColor" />
          </svg>
          <span>ShotLab</span>
          {desktop && <span className="tag">Desktop</span>}
        </div>
        <div className="actions">
          <button className="btn" onClick={() => fileInput.current?.click()}>
            Open photos
          </button>
          {canOpenFolders() && (
            <button className="btn ghost" onClick={openFolder}>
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
        <div className="error" role="alert">
          {error}
          <button className="link" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {source && listing ? (
        <Gallery source={source} listing={listing} onNavigate={(dir) => show(source, dir)} onOpen={setOpen} />
      ) : (
        <Empty onPick={() => fileInput.current?.click()} onFolder={canOpenFolders() ? openFolder : undefined} />
      )}

      {source && open !== null && photos[open] && (
        <Viewer source={source} photos={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />
      )}

      {dragging && (
        <div className="dropzone" aria-hidden="true">
          <div>Drop photos or a folder</div>
        </div>
      )}
    </div>
  )
}

function Empty({ onPick, onFolder }: { onPick: () => void; onFolder?: () => void }) {
  return (
    <main className="empty">
      <h1>Open something to edit</h1>
      <p>Pick photos from this device (on a phone that includes your photo library and camera), drag them in, or open a whole folder.</p>
      <div className="actions">
        <button className="btn" onClick={onPick}>
          Open photos
        </button>
        {onFolder && (
          <button className="btn ghost" onClick={onFolder}>
            Open folder
          </button>
        )}
      </div>
      <p className="muted">Google Drive, Dropbox, FTP and a live ShotDrop are on the way. Your photos stay on your device: nothing is uploaded.</p>
    </main>
  )
}
