import { useEffect, useRef, useState } from 'react'
import { extensionOf, type Listing, type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import type { Shot } from './shot'
import { usePhotoUrl } from './useBlobUrl'

interface Props {
  source: PhotoSource
  listing: Listing
  shots: Shot[]
  edited: Set<number>
  onNavigate: (dir: string) => void
  onOpen: (index: number) => void
}

export function Gallery({ source, listing, shots, edited, onNavigate, onOpen }: Props) {
  const parts = listing.dir.split('/').filter(Boolean)
  const empty = listing.folders.length === 0 && listing.photos.length === 0

  return (
    <div className="sl-gallery">
      <nav className="sl-crumbs" aria-label="Folder">
        <button className="sl-link" onClick={() => onNavigate('')} disabled={!source.capabilities.browse || parts.length === 0}>
          {source.label}
        </button>
        {parts.map((p, i) => (
          <span key={i}>
            <span className="sl-sep">/</span>
            <button className="sl-link" onClick={() => onNavigate(parts.slice(0, i + 1).join('/'))} disabled={i === parts.length - 1}>
              {p}
            </button>
          </span>
        ))}
        <span className="sl-count">
          {listing.photos.length} {listing.photos.length === 1 ? 'photo' : 'photos'}
          {edited.size > 0 && ` · ${edited.size} edited`}
          {!source.capabilities.write && ' · exports download'}
        </span>
      </nav>

      {empty ? (
        <p className="muted">No photos in this folder.</p>
      ) : (
        <div className="sl-grid">
          {listing.folders.map((f) => (
            <button key={f.id} className="sl-tile sl-folder" onClick={() => onNavigate(f.id)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" />
              </svg>
              <span className="sl-name">{f.name}</span>
            </button>
          ))}
          {listing.photos.map((p, i) => (
            <Thumb key={p.id} source={source} photo={p} edited={!!shots[i] && edited.has(shots[i]!.id)} onClick={() => onOpen(i)} />
          ))}
        </div>
      )}
    </div>
  )
}

function Thumb({ source, photo, edited, onClick }: { source: PhotoSource; photo: PhotoEntry; edited: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setVisible(true), { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const { url, failed } = usePhotoUrl(source, photo, visible)

  return (
    <button ref={ref} className="sl-tile" onClick={onClick} title={photo.name}>
      {url ? <img src={url} alt="" decoding="async" referrerPolicy="no-referrer" /> : <span className="sl-kind">{failed ? '!' : extensionOf(photo.name).toUpperCase() || photo.kind}</span>}
      {edited && <span className="sl-dot" aria-label="Edited" />}
      <span className="sl-name">{photo.name}</span>
    </button>
  )
}
