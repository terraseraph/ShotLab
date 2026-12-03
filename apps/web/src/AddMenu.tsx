import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'

// ShotLab: "+ Add" in the library and Recent headers: the same sources as the sidebar, one tap away
// (on phones the sidebar hides in the ☰ drawer, so there was no visible way back to the file picker).

export interface AddSources {
  onPick: () => void
  onFolder?: () => void
  onDrive: () => void
  onShotDrop?: () => void
  onDropbox?: () => void
  onRemote?: () => void
}

const Ico = ({ d }: { d: string }) => (
  <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
)

export function AddMenu(p: AddSources) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', off)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('pointerdown', off)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const item = (label: string, d: string, run?: () => void) =>
    run && (
      <button role="menuitem" onClick={() => (setOpen(false), run())}>
        <Ico d={d} /> {label}
      </button>
    )
  return (
    <div className="sl-add" ref={wrap}>
      <button className={`sl-add-btn ${open ? 'on' : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu">
        <Ico d="M12 5v14M5 12h14" /> Add
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="sl-add-menu" role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}>
            {item('Photos on this device', 'M4 5h16v12H4zM8 21h8M12 17v4', p.onPick)}
            {item('Folder on this device', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', p.onFolder)}
            {item('Google Drive', 'M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 0 0 4.3 12.5 3.5 3.5 0 0 0 6.5 19z', p.onDrive)}
            {item('Dropbox', 'M12 3l5 3-5 3-5-3zM7 12l5 3 5-3M7 17l5 3 5-3', p.onDropbox)}
            {item('ShotDrop live', 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', p.onShotDrop)}
            {item('FTP / SFTP', 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01', p.onRemote)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
