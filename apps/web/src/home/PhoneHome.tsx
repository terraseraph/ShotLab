import { useEffect, useState } from 'react'
import { motion, useReducedMotion, type TargetAndTransition, type Transition } from 'motion/react'
import './phone-home.css'
import * as recents from '../lab/recents'
import type { RecentFolder, RecentPhoto } from '../lab/recents'

// ShotLab: the phone start screen. Recent photos as a gallery (an empty light table before there are any);
// the gallery picker is a big Add photos button in the thumb zone, with Files (for RAW) beside it. Phones get no folders,
// cloud or ShotDrop here: the system photo picker already reaches the whole gallery.

interface Props {
  onMedia: () => void
  onPick: () => void
  onOpen: (r: RecentFolder | RecentPhoto) => void
}

const PRIVACY = 'Decoding, editing and export all run on this device: your photos are never uploaded to ShotLab.'
const GHOSTS = ['#2f3a4d,#171b24', '#5b4128,#1e1610', '#27403a,#121a18', '#4a3350,#1a1320', '#3b3b3b,#161616', '#5a4a1e,#1a1508', '#243a52,#10161e', '#503030,#1c1111', '#2f4a3a,#121c16']
const press: Transition = { type: 'spring', visualDuration: 0.2, bounce: 0.3 }

export function PhoneHome({ onMedia, onPick, onOpen }: Props) {
  const [list, setList] = useState<{ folders: RecentFolder[]; photos: RecentPhoto[] } | null>(null)
  const reload = (): void => void recents.list().then(setList)
  useEffect(reload, [])
  const reduce = useReducedMotion()
  const rise = (i: number, from: number): { initial: TargetAndTransition; animate: TargetAndTransition; transition: Transition } => ({
    initial: reduce ? { opacity: 0 } : { opacity: 0, transform: `translateY(${from}px)` },
    animate: reduce ? { opacity: 1 } : { opacity: 1, transform: 'translateY(0px)' },
    transition: { duration: reduce ? 0.2 : 0.55, ease: [0.22, 1, 0.36, 1], delay: reduce ? 0 : 0.06 + i * 0.07 }
  })

  if (!list) return null
  const { folders, photos } = list
  const any = folders.length + photos.length > 0

  return (
    <div className="ph">
      <motion.header {...rise(0, 8)}>
        <h1>{any ? 'Pick up where you left off' : 'Empty light table'}</h1>
        <p>{any ? 'Tap a photo to keep editing, or load something new.' : 'Load photos to start developing.'}</p>
      </motion.header>

      {any ? (
        <section className="ph-recents" aria-label="Recent">
          {folders.length > 0 && (
            <motion.div {...rise(1, 8)} className="ph-folders">
              {folders.map((f) => (
                <button key={f.id} onClick={() => onOpen(f)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" />
                  </svg>
                  <span>{f.name}</span>
                  <small>{recents.ago(f.at)}</small>
                </button>
              ))}
            </motion.div>
          )}
          {photos.length > 0 && (
            <div className="ph-photos">
              {photos.map((p, i) => (
                <motion.button
                  key={p.id}
                  className="ph-photo"
                  onClick={() => onOpen(p)}
                  aria-label={`Open ${p.name}`}
                  data-clarity-unmask="true"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.9)', filter: 'brightness(2)' }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, transform: 'scale(1)', filter: 'brightness(1)' }}
                  transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 0.12 + Math.min(i, 11) * 0.045 }}
                  whileTap={{ scale: 0.96 }}
                >
                  <Thumb photo={p} />
                  <small>{p.name}</small>
                </motion.button>
              ))}
            </div>
          )}
          <button className="ph-clear" onClick={() => void recents.clear().then(reload)}>
            Clear recents
          </button>
        </section>
      ) : (
        <div className="ph-sheet" aria-hidden="true">
          {GHOSTS.map((g, i) => (
            <motion.div
              key={i}
              className="ph-cell"
              initial={reduce ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.88)', filter: 'brightness(2.2)' }}
              animate={reduce ? { opacity: 0.7 } : { opacity: 0.7, transform: 'scale(1)', filter: 'brightness(1)' }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.15 + i * 0.05 }}
            >
              <i style={{ background: `linear-gradient(160deg,${g})` }} />
              <span>{String(i + 1).padStart(2, '0')}</span>
            </motion.div>
          ))}
        </div>
      )}

      <motion.div className="ph-dock" {...rise(5, 16)}>
        <motion.button className="ph-add" onClick={onMedia} whileTap={{ scale: 0.97 }} transition={press}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span>
            Add photos
            <small>From your gallery</small>
          </span>
          {/* one light sweep once it's in place, so the eye lands on it; then it stays still */}
          {!reduce && <motion.i className="ph-sheen" initial={{ transform: 'translateX(-120%)' }} animate={{ transform: 'translateX(520%)' }} transition={{ duration: 0.9, ease: 'easeInOut', delay: 1.2 }} />}
        </motion.button>
        <motion.button className="ph-files" onClick={onPick} whileTap={{ scale: 0.95 }} transition={press} aria-label="Files, includes RAW">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3h8l4 4v14H6z" />
            <path d="M14 3v4h4" />
          </svg>
          <span>
            Files
            <small>RAW</small>
          </span>
        </motion.button>
      </motion.div>
      <p className="ph-priv">{PRIVACY}</p>
    </div>
  )
}

function Thumb({ photo }: { photo: RecentPhoto }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!photo.thumb) return
    const u = URL.createObjectURL(photo.thumb)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [photo.thumb])
  return url ? <img src={url} alt="" /> : <b className="ph-kind">{photo.name.split('.').pop()?.toUpperCase()}</b>
}
