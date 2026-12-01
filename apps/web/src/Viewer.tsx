import { useEffect, useRef, useState } from 'react'
import { type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { usePhotoUrl } from './useBlobUrl'

interface Props {
  source: PhotoSource
  photos: PhotoEntry[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}

/** Plain viewer for what the editor can't open yet (video). */
export function Viewer({ source, photos, index, onIndex, onClose }: Props) {
  const photo = photos[index]!
  const { url, failed } = usePhotoUrl(source, photo)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const prev = index > 0 ? () => onIndex(index - 1) : undefined
  const next = index < photos.length - 1 ? () => onIndex(index + 1) : undefined

  useEffect(() => {
    if (photo.kind !== 'video') return
    let made: string | null = null
    let live = true
    void source.read(photo).then((b) => {
      if (!live) return
      made = URL.createObjectURL(b)
      setVideoUrl(made)
    })
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
      setVideoUrl(null)
    }
  }, [source, photo])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') prev?.()
      else if (e.key === 'ArrowRight') next?.()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, prev, next])

  const swipe = useRef<{ x: number; y: number } | null>(null)

  return (
    <div className="sl-viewer" role="dialog" aria-modal="true" aria-label={photo.name}>
      <header className="sl-bar">
        <button className="sl-btn sl-ghost" onClick={onClose}>
          ‹ Gallery
        </button>
        <div className="sl-title">
          <strong>{photo.name}</strong>
          <span className="muted">
            {index + 1} of {photos.length}
            {photo.size ? ` · ${(photo.size / 1e6).toFixed(1)} MB` : ''}
          </span>
        </div>
        <div className="sl-actions">
          <button className="sl-btn sl-ghost" onClick={prev} disabled={!prev} aria-label="Previous">
            ‹
          </button>
          <button className="sl-btn sl-ghost" onClick={next} disabled={!next} aria-label="Next">
            ›
          </button>
        </div>
      </header>
      {/* Phones: swipe left / right for the next / previous item (video controls still get their own touches). */}
      <div
        className="sl-stage"
        onPointerDown={(e) => {
          if (e.pointerType !== 'mouse') swipe.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerUp={(e) => {
          const s0 = swipe.current
          swipe.current = null
          if (!s0) return
          const dx = e.clientX - s0.x, dy = e.clientY - s0.y
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? next : prev)?.()
        }}
      >
        {photo.kind === 'video' ? (
          videoUrl ? <video src={videoUrl} controls playsInline /> : <p>Loading…</p>
        ) : url ? (
          <img src={url} alt={photo.name} />
        ) : (
          <p>{failed ? 'Could not read this file.' : 'Loading…'}</p>
        )}
      </div>
    </div>
  )
}
