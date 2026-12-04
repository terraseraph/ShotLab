import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'

// ShotLab: "+ Add" in the library and Recent headers: the same sources as the sidebar, one tap away
// (on phones the sidebar hides in the ☰ drawer, so there was no visible way back to the file picker).
// On phones it's a floating "New photos" button instead, and lists only what's on the phone: its own picker
// already reaches Drive, Dropbox and the rest.

export interface AddSources {
  /** ShotLab: phones only: the system photo picker (photos and videos, no RAW). */
  onMedia?: () => void
  onPick: () => void
  onFolder?: () => void
  onDrive?: () => void
  onShotDrop?: () => void
  onDropbox?: () => void
  onRemote?: () => void
}

const Ico = ({ d }: { d: string }) => (
  <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
)

export function AddMenu({ mobile, ...p }: AddSources & { mobile?: boolean }) {
  const [open, setOpen] = useState(false)
  const reduce = useReducedMotion()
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
      <motion.button key={label} role="menuitem" variants={mobile && !reduce ? ITEM : undefined} onClick={() => (setOpen(false), run())}>
        <Ico d={d} /> {label}
      </motion.button>
    )
  const items = [
    item('Photo library', 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01', p.onMedia),
    item(p.onMedia ? 'Files (incl. RAW)' : 'Photos on this device', p.onMedia ? 'M6 3h8l4 4v14H6zM14 3v4h4' : 'M4 5h16v12H4zM8 21h8M12 17v4', p.onPick),
    item('Folder on this device', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', p.onFolder),
    !mobile && item('Google Drive', 'M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 0 0 4.3 12.5 3.5 3.5 0 0 0 6.5 19z', p.onDrive),
    !mobile && item('Dropbox', 'M12 3l5 3-5 3-5-3zM7 12l5 3 5-3M7 17l5 3 5-3', p.onDropbox),
    item('ShotDrop live', 'M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', p.onShotDrop),
    !mobile && item('FTP / SFTP', 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01', p.onRemote)
  ]

  if (mobile)
    return (
      <div className="sl-fab-wrap" ref={wrap}>
        <AnimatePresence>
          {open && (
            <motion.div
              className="sl-add-menu sl-fab-menu"
              role="menu"
              style={{ transformOrigin: 'bottom right' }}
              initial={reduce ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.9) translateY(8px)' }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, transform: 'scale(1) translateY(0px)', transition: { type: 'spring', bounce: 0.25, visualDuration: 0.28 } }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
            >
              <motion.div initial="hidden" animate="show" style={{ display: 'grid', gap: 2 }} transition={{ staggerChildren: 0.045, delayChildren: 0.05 }}>
                {items}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
        <motion.button
          className={`sl-fab ${open ? 'on' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="Open new photos"
          initial={reduce ? false : { opacity: 0, transform: 'translateY(24px) scale(0.8)' }}
          animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
          transition={{ type: 'spring', bounce: 0.35, visualDuration: 0.45, delay: 0.15 }}
          whileTap={reduce ? undefined : { scale: 0.94 }}
        >
          {/* A soft halo that ripples out a few times after the button lands, so it's noticed without nagging. */}
          {!reduce && !open && (
            <motion.span
              className="sl-fab-halo"
              aria-hidden="true"
              initial={{ opacity: 0.55, transform: 'scale(1)' }}
              animate={{ opacity: 0, transform: 'scale(1.45)' }}
              transition={{ duration: 1.4, ease: 'easeOut', delay: 0.7, repeat: 2, repeatDelay: 0.9 }}
            />
          )}
          <motion.span className="sl-fab-plus" animate={{ rotate: open ? 45 : 0 }} transition={{ type: 'spring', bounce: 0.3, visualDuration: 0.25 }}>
            <Ico d="M12 5v14M5 12h14" />
          </motion.span>
          <span>New photos</span>
        </motion.button>
      </div>
    )

  return (
    <div className="sl-add" ref={wrap}>
      <button className={`sl-add-btn ${open ? 'on' : ''}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu">
        <Ico d="M12 5v14M5 12h14" /> Add
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="sl-add-menu" role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}>
            {items}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Menu rows on phones: each slides up into place, one after another. */
const ITEM = {
  hidden: { opacity: 0, transform: 'translateY(6px)' },
  show: { opacity: 1, transform: 'translateY(0px)', transition: { type: 'spring' as const, bounce: 0.2, visualDuration: 0.25 } }
}
