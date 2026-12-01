import { useEffect } from 'react'
import { type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { usePhotoUrl } from './useBlobUrl'

interface Props {
  source: PhotoSource
  photos: PhotoEntry[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}

/** Full-size view with previous/next. The editor (packages/grade + gl.ts) mounts here in phase 1. */
export function Viewer({ source, photos, index, onIndex, onClose }: Props) {
  const photo = photos[index]!
  const { url, failed } = usePhotoUrl(source, photo)
  const prev = index > 0 ? () => onIndex(index - 1) : undefined
  const next = index < photos.length - 1 ? () => onIndex(index + 1) : undefined

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') prev?.()
      else if (e.key === 'ArrowRight') next?.()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, prev, next])

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={photo.name}>
      <header className="bar">
        <button className="btn ghost" onClick={onClose}>
          Back
        </button>
        <div className="title">
          <strong>{photo.name}</strong>
          <span className="muted">
            {index + 1} of {photos.length}
            {photo.size ? ` · ${(photo.size / 1e6).toFixed(1)} MB` : ''}
          </span>
        </div>
        <div className="actions">
          <button className="btn ghost" onClick={prev} disabled={!prev} aria-label="Previous photo">
            ‹
          </button>
          <button className="btn ghost" onClick={next} disabled={!next} aria-label="Next photo">
            ›
          </button>
        </div>
      </header>
      <div className="stage">
        {url ? (
          <img src={url} alt={photo.name} />
        ) : (
          <p className="muted">{failed ? 'Could not read this file.' : photo.kind === 'raw' ? 'RAW files open once the WASM decoder lands (roadmap phase 2).' : photo.kind === 'video' ? 'Video arrives in a later phase.' : 'Loading…'}</p>
        )}
      </div>
    </div>
  )
}
