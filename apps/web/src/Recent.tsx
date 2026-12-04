import { useEffect, useMemo, useState } from 'react'
import * as recents from './lab/recents'
import { AddMenu, type AddSources } from './AddMenu'
import type { RecentFolder, RecentPhoto } from './lab/recents'

/**
 * The library's Recent view: what you last edited, as large icons or a details list (the same switch as a folder).
 * Shown when nothing is open; until anything has been opened at all, `fallback` (the start screen) shows instead.
 */
interface Props {
  mobile: boolean
  onOpen: (r: RecentFolder | RecentPhoto) => void
  onMenu?: () => void
  fallback: React.ReactNode
  /** ShotLab: where "+ Add" can open photos from (the sidebar's sources). */
  sources?: AddSources
}

const PREFS = 'shotlab.library'
function readPrefs(): { view: 'icons' | 'details'; size: number } {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as { view?: 'icons' | 'details'; size?: number }
    return { view: p.view ?? 'icons', size: p.size ?? 150 }
  } catch {
    return { view: 'icons', size: 150 }
  }
}
function writePrefs(patch: { view?: 'icons' | 'details'; size?: number }): void {
  try {
    const old = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as object
    localStorage.setItem(PREFS, JSON.stringify({ ...old, ...patch }))
  } catch {
    /* not remembered */
  }
}

/** Where a recent photo lives, for its subtitle. */
const placeOf = (p: RecentPhoto): string =>
  p.drive ? [recents.cloudName(p.drive), p.drive.label, p.dir].filter(Boolean).join(' / ') : p.folder ? [p.folder.name, p.dir].filter(Boolean).join(' / ') : 'This device'

export function RecentView({ mobile, onOpen, onMenu, fallback, sources }: Props) {
  const [list, setList] = useState<{ folders: RecentFolder[]; photos: RecentPhoto[] } | null>(null)
  const [prefs, setPrefs] = useState(readPrefs)
  const [query, setQuery] = useState('')
  const reload = (): void => void recents.list().then(setList)
  useEffect(reload, [])
  const set = (patch: { view?: 'icons' | 'details'; size?: number }): void => {
    setPrefs((p) => ({ ...p, ...patch }))
    writePrefs(patch)
  }
  const q = query.trim().toLowerCase()
  const photos = useMemo(() => (list?.photos ?? []).filter((p) => !q || p.name.toLowerCase().includes(q) || placeOf(p).toLowerCase().includes(q)), [list, q])

  if (!list) return null
  // Nothing opened yet: the start screen. Phones always get it: their start screen shows recents itself.
  if (mobile || (!list.folders.length && !list.photos.length)) return <>{fallback}</>

  return (
    <section className="sl-lib-main">
      <div className="sl-lib-crumbs">
        {mobile && onMenu && (
          <button className="sl-ib" onClick={onMenu} aria-label="Sources and folders" title="Sources and folders">
            <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
        )}
        <nav aria-label="Folder">
          <b>Recent</b>
        </nav>
        <span className="sl-lib-meta">{list.photos.length} {list.photos.length === 1 ? 'photo' : 'photos'}</span>
        <div className="sl-lib-right">
          {sources && <AddMenu {...sources} mobile={mobile} />}
          {list.photos.length > 0 && (
            <button className="sl-link sl-rec-clear-top" onClick={() => void recents.clear().then(reload)} title="Forget recent photos and folders (nothing is deleted)">
              Clear
            </button>
          )}
          {prefs.view === 'icons' && !mobile && (
            <input className="sl-size" type="range" min={96} max={320} step={8} value={prefs.size} onChange={(e) => set({ size: Number(e.target.value) })} aria-label="Thumbnail size" title="Thumbnail size" />
          )}
          <div className="sl-seg" role="radiogroup" aria-label="View">
            <button role="radio" aria-checked={prefs.view === 'icons'} className={prefs.view === 'icons' ? 'on' : ''} onClick={() => set({ view: 'icons' })} title="Large icons" aria-label="Large icons">
              <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" /></svg>
            </button>
            <button role="radio" aria-checked={prefs.view === 'details'} className={prefs.view === 'details' ? 'on' : ''} onClick={() => set({ view: 'details' })} title="Details" aria-label="Details">
              <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>
            </button>
          </div>
        </div>
      </div>
      <div className="sl-lib-tools">
        <label className="sl-search">
          <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4" /></svg>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search names and places" aria-label="Search recent photos" />
        </label>
      </div>
      <div className="sl-lib-body">
        {photos.length === 0 ? (
          <p className="sl-lib-empty">{list.photos.length ? 'Nothing matches.' : 'Photos you open show up here. Add some with + Add.'}</p>
        ) : prefs.view === 'icons' ? (
          <div className="sl-lib-icons" style={{ ['--ts' as string]: `${mobile ? 104 : prefs.size}px` }}>
            {photos.map((p) => (
              <RecentCard key={p.id} photo={p} onOpen={() => onOpen(p)} onRemove={() => void recents.remove(p.id).then(reload)} />
            ))}
          </div>
        ) : (
          <div className="sl-details" role="table" aria-label="Recent photos">
            <div className="sl-dt-row sl-dt-head sl-dt-recent" role="row">
              <span />
              <span className="sl-th">Name</span>
              <span className="sl-th c-place">Where</span>
              <span className="sl-th c-ago">Edited</span>
              <span />
            </div>
            {photos.map((p) => (
              <RecentRow key={p.id} photo={p} onOpen={() => onOpen(p)} onRemove={() => void recents.remove(p.id).then(reload)} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

function useThumb(blob?: Blob): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url
}

function RecentCard({ photo, onOpen, onRemove }: { photo: RecentPhoto; onOpen: () => void; onRemove: () => void }) {
  const url = useThumb(photo.thumb)
  return (
    <div className="sl-card sl-card-recent" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()} title={`${photo.name} · ${placeOf(photo)}`}>
      <span className="sl-card-th" data-clarity-unmask="true">
        {url ? <img src={url} alt="" draggable={false} /> : <span className="sl-kind">{photo.name.split('.').pop()?.toUpperCase()}</span>}
        {photo.drive && (
          <span className="sl-badges tl">
            <span className="sl-badge" title={recents.cloudName(photo.drive)}>
              <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 0 0 4.3 12.5 3.5 3.5 0 0 0 6.5 19z" /></svg>
            </span>
          </span>
        )}
        <button
          className="sl-rec-x"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          aria-label={`Remove ${photo.name} from recents`}
          title="Remove from recents"
        >
          ×
        </button>
      </span>
      <span className="sl-card-name">
        <span>{photo.name}</span>
        <em>{recents.ago(photo.at)}</em>
      </span>
      <span className="sl-card-sub">{placeOf(photo)}</span>
    </div>
  )
}

function RecentRow({ photo, onOpen, onRemove }: { photo: RecentPhoto; onOpen: () => void; onRemove: () => void }) {
  const url = useThumb(photo.thumb)
  return (
    <div className="sl-dt-row sl-dt-recent" role="row" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <span className="sl-dt-th" data-clarity-unmask="true">{url && <img src={url} alt="" draggable={false} />}</span>
      <span className="sl-dt-name">
        {photo.name}
        <small className="sl-dt-place-sm">{placeOf(photo)}</small>
      </span>
      <span className="c-place">{placeOf(photo)}</span>
      <span className="c-ago">{recents.ago(photo.at)}</span>
      <button
        className="sl-ib sl-dt-x"
        onClick={(e) => {
          e.stopPropagation()
          onRemove()
        }}
        aria-label={`Remove ${photo.name} from recents`}
        title="Remove from recents"
      >
        ×
      </button>
    </div>
  )
}
