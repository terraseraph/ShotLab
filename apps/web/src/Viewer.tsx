import { useEffect, useRef, useState } from 'react'
import { type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { fullImage, usePhotoUrl } from './useBlobUrl'

interface Props {
  source: PhotoSource
  photos: PhotoEntry[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
  /** Open this photo in the editor. */
  onEdit?: (i: number) => void
}

/**
 * Full-size viewer, to look at a photo before editing it (and the player for video, which the editor can't open yet).
 * Shows the quick thumbnail at once, then the full image: the file itself, or for a RAW its embedded full-size preview
 * (the camera's own rendering). Click or Z toggles Fit / 100%; drag to pan; arrows or swipe for the next photo.
 */
export function Viewer({ source, photos, index, onIndex, onClose, onEdit }: Props) {
  const photo = photos[index]!
  const quick = usePhotoUrl(source, photo)
  const [full, setFull] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [zoom, setZoom] = useState(false)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const prev = index > 0 ? () => onIndex(index - 1) : undefined
  const next = index < photos.length - 1 ? () => onIndex(index + 1) : undefined

  useEffect(() => {
    setZoom(false)
    setNatural(null)
    setFailed(false)
    let made: string | null = null
    let live = true
    const load = photo.kind === 'video' ? source.read(photo) : fullImage(source, photo)
    void load.then(
      (b) => {
        if (!live || !b) return
        made = URL.createObjectURL(b)
        if (photo.kind === 'video') setVideoUrl(made)
        else setFull(made)
      },
      () => live && setFailed(true)
    )
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
      setFull(null)
      setVideoUrl(null)
    }
  }, [source, photo])

  const toggleZoom = (e?: { clientX: number; clientY: number }): void => {
    const el = stage.current
    setZoom((z) => {
      const nz = !z
      // Zoom in around the point clicked.
      if (nz && el && e) {
        const r = el.getBoundingClientRect()
        const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height
        requestAnimationFrame(() => {
          el.scrollLeft = fx * el.scrollWidth - r.width / 2
          el.scrollTop = fy * el.scrollHeight - r.height / 2
        })
      }
      return nz
    })
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') prev?.()
      else if (e.key === 'ArrowRight') next?.()
      else if ((e.key === 'z' || e.key === 'Z') && photo.kind !== 'video') setZoom((z) => !z)
      else if ((e.key === 'Enter' || e.key === 'e' || e.key === 'E') && onEdit && photo.kind !== 'video') onEdit(index)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, prev, next, onEdit, index, photo.kind])

  // Drag to pan when zoomed (mouse); touch scrolls natively. A drag doesn't count as a click.
  const drag = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean } | null>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const src = full ?? quick.url

  return (
    <div className="sl-viewer" role="dialog" aria-modal="true" aria-label={photo.name}>
      <header className="sl-bar">
        <button className="sl-btn sl-ghost" onClick={onClose} title="Back (Esc)">
          ‹ Back
        </button>
        <div className="sl-title">
          <strong>{photo.name}</strong>
          <span className="muted">
            {index + 1} of {photos.length}
            {natural ? ` · ${natural.w} × ${natural.h}` : ''}
            {photo.kind === 'raw' && full ? ' · camera preview' : ''}
            {photo.kind !== 'video' && !full && !failed ? ' · loading full size…' : ''}
          </span>
        </div>
        <div className="sl-actions">
          {photo.kind !== 'video' && (
            <button className="sl-btn sl-ghost sl-hide-sm" onClick={() => setZoom((z) => !z)} disabled={!full} title="Fit / 100% (Z)">
              {zoom ? 'Fit' : '100%'}
            </button>
          )}
          <button className="sl-btn sl-ghost" onClick={prev} disabled={!prev} aria-label="Previous">
            ‹
          </button>
          <button className="sl-btn sl-ghost" onClick={next} disabled={!next} aria-label="Next">
            ›
          </button>
          {onEdit && photo.kind !== 'video' && (
            <button className="sl-btn" onClick={() => onEdit(index)} title="Edit this photo (E)">
              Edit
            </button>
          )}
        </div>
      </header>
      <div
        ref={stage}
        className={`sl-stage ${zoom ? 'zoomed' : ''}`}
        data-clarity-unmask="true"
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') {
            const el = stage.current!
            drag.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, moved: false }
          } else if (!zoom) swipe.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !zoom) return
          const dx = e.clientX - d.x, dy = e.clientY - d.y
          if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true
          stage.current!.scrollLeft = d.sl - dx
          stage.current!.scrollTop = d.st - dy
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          const s0 = swipe.current
          swipe.current = null
          if (s0) {
            const dx = e.clientX - s0.x, dy = e.clientY - s0.y
            // Phones: swipe left / right for the next / previous photo.
            if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) return void (dx < 0 ? next : prev)?.()
          }
          if (photo.kind !== 'video' && full && !(d && d.moved) && (e.target as HTMLElement).tagName === 'IMG') toggleZoom(e)
        }}
      >
        {photo.kind === 'video' ? (
          videoUrl ? <video src={videoUrl} controls playsInline /> : <p>{failed ? 'Could not read this file.' : 'Loading…'}</p>
        ) : src ? (
          <img
            src={src}
            alt={photo.name}
            referrerPolicy="no-referrer"
            draggable={false}
            onLoad={(e) => full && setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={zoom && natural ? { width: natural.w, height: natural.h, maxWidth: 'none', maxHeight: 'none' } : undefined}
          />
        ) : (
          <p>{failed || quick.failed ? 'Could not read this file.' : 'Loading…'}</p>
        )}
      </div>
    </div>
  )
}
