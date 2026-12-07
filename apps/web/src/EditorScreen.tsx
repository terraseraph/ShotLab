import { useEffect, useMemo, useRef, useState } from 'react'
import { type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { Edit } from './components/Edit'
import { Stars } from './components/edit/Stars'
import { StripBar, matchesFilter, type StripFilter } from './components/edit/StripBar'
import type { Shot, ShotPatch } from './shot'
import { usePhotoUrl } from './useBlobUrl'
import { maybeEntry, keyOf } from './lab/library'
import { filterShots, useCriteria } from './lab/filters'
import { useAlbums } from './lab/albums'
import { useCamera } from './lab/camera'
import { cameraLine } from './lab/exif'

interface Props {
  source: PhotoSource
  shots: Shot[]
  id: number
  edited: Set<number>
  mobile: boolean
  onSelect: (id: number) => void
  onClose: () => void
  onEdited: (id: number, edited: boolean) => void
  onPatch: (ids: number[], p: ShotPatch) => void
  toast: (text: string, tone?: 'error' | 'info') => void
}

/** Typing in a field or moving a slider keeps its own keys. */
function ownsKeys(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.getAttribute('role') === 'slider'
}

/** The editor around one photo: ShotLab's bar, ShotDrop's shared Edit UI, and the filmstrip to move between photos. */
export function EditorScreen(p: Props) {
  const [filter, setFilter] = useState<StripFilter>('all')
  const [chosen, setChosen] = useState<number[]>([])
  const shot = p.shots.find((s) => s.id === p.id) ?? null
  const [crit] = useCriteria()
  const albumList = useAlbums()
  const visible = useMemo(() => {
    const albumKeys = crit.album ? new Set(albumList.find((a) => a.id === crit.album)?.keys) : null
    const rest = filterShots(p.shots, crit, { edited: (s) => p.edited.has(s.id), keyOf: (s) => keyOf(s.id), albumKeys })
    const keep = new Set(rest.map((s) => s.id))
    return p.shots.filter((s) => (keep.has(s.id) && matchesFilter(filter, s, p.edited)) || s.id === p.id)
  }, [p.shots, p.edited, filter, p.id, crit, albumList])
  const index = visible.findIndex((s) => s.id === p.id)
  const cam = useCamera(p.source, shot ? maybeEntry(shot.id)?.photo ?? null : null)
  const camLine = cam ? cameraLine(cam) : ''

  // ← / → move through the filmstrip; P / X / U pick, reject, unflag (as in ShotDrop).
  const keys = useRef({ visible, index, p })
  keys.current = { visible, index, p }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || ownsKeys(e.target)) return
      const { visible: v, index: i, p: props } = keys.current
      const go = (d: number): void => {
        const n = v[i + d]
        if (n) props.onSelect(n.id)
      }
      if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'p' || e.key === 'P') props.onPatch([props.id], { flag: 1 })
      else if (e.key === 'x' || e.key === 'X') props.onPatch([props.id], { flag: -1 })
      else if (e.key === 'u' || e.key === 'U') props.onPatch([props.id], { flag: 0 })
      else if (/^[0-5]$/.test(e.key)) props.onPatch([props.id], { rating: Number(e.key) })
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="sl-editor">
      {!p.mobile && (
        <header className="sl-bar">
          <button className="sl-btn sl-ghost" onClick={p.onClose} title="Back to the gallery (edits are saved as you go)">
            ‹ Gallery
          </button>
          <div className="sl-title">
            <strong>{(shot && maybeEntry(shot.id)?.photo.name) ?? ''}</strong>
            <span className="muted">
              {index + 1} of {visible.length} · {p.source.capabilities.write ? `edits save to ${[p.source.label, shot ? maybeEntry(shot.id)?.photo.dir : ''].filter(Boolean).join('/')}/_edits` : 'edits are kept in this browser; exports download'}
            </span>
            {camLine && <span className="muted">{camLine}</span>}
          </div>
        </header>
      )}
      <Edit
        shot={shot}
        toast={p.toast}
        onEdited={p.onEdited}
        mobile={p.mobile}
        onClose={p.onClose}
        sessionShots={p.shots}
        chosenShots={p.shots.filter((s) => chosen.includes(s.id))}
        onFlag={(flag) => p.onPatch([p.id], { flag })}
        onRate={(rating) => p.onPatch([p.id], { rating })}
        iso={cam?.iso}
      />
      {!p.mobile && (
        <>
          <StripBar shots={p.shots} edited={p.edited} filter={filter} onFilter={setFilter} chosen={chosen} onChosen={setChosen} shown={visible} onPatch={p.onPatch} />
          <Filmstrip source={p.source} shots={visible} selected={p.id} chosen={chosen} edited={p.edited} onSelect={p.onSelect} onChosen={setChosen} onRate={(id, rating) => p.onPatch([id], { rating })} />
        </>
      )}
    </div>
  )
}

function Filmstrip(p: { source: PhotoSource; shots: Shot[]; selected: number; chosen: number[]; edited: Set<number>; onSelect: (id: number) => void; onChosen: (ids: number[]) => void; onRate: (id: number, n: number) => void }) {
  const last = useRef<number | null>(null)

  const click = (e: React.MouseEvent, id: number): void => {
    if (e.shiftKey && last.current !== null) {
      const a = p.shots.findIndex((s) => s.id === last.current)
      const b = p.shots.findIndex((s) => s.id === id)
      const range = p.shots.slice(Math.min(a, b), Math.max(a, b) + 1).map((s) => s.id)
      p.onChosen([...new Set([...p.chosen, ...range])])
    } else if (e.ctrlKey || e.metaKey) {
      p.onChosen(p.chosen.includes(id) ? p.chosen.filter((x) => x !== id) : [...p.chosen, id])
    } else p.onSelect(id)
    last.current = id
  }

  return (
    <div className="filmstrip sl-strip">
      <div className="film-scroll">
        {p.shots.map((s) => {
          const ph = maybeEntry(s.id)?.photo
          return ph ? (
            <StripThumb key={s.id} source={p.source} photo={ph} shot={s} selected={s.id === p.selected} chosen={p.chosen.includes(s.id)} edited={p.edited.has(s.id)} onClick={(e) => click(e, s.id)} onRate={(n) => p.onRate(s.id, n)} />
          ) : null
        })}
      </div>
      <div className="film-read">
        <span>{p.shots.length} photos</span>
        <span>{p.edited.size} edited</span>
      </div>
    </div>
  )
}

function StripThumb(p: { source: PhotoSource; photo: PhotoEntry; shot: Shot; selected: boolean; chosen: boolean; edited: boolean; onClick: (e: React.MouseEvent) => void; onRate: (n: number) => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setNear(true), { rootMargin: '0px 600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (p.selected) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [p.selected])
  const { url } = usePhotoUrl(p.source, p.photo, near, true)
  const cls = ['thumb', p.selected && 'selected', p.chosen && 'chosen', p.shot.flag === -1 && 'dim'].filter(Boolean).join(' ')
  return (
    <button ref={ref} className={cls} onClick={p.onClick} title={p.photo.name} aria-current={p.selected || undefined} data-clarity-unmask="true">
      {url ? <img src={url} alt="" decoding="async" referrerPolicy="no-referrer" /> : <span className="sl-kind">{p.photo.name.split('.').pop()?.toUpperCase()}</span>}
      {p.edited && <span className="sl-dot" aria-label="Edited" />}
      <Stars value={p.shot.rating} onChange={p.onRate} className={`thumb-stars ${p.shot.rating ? 'rated' : ''}`} />
      {p.shot.flag !== 0 && (
        <span className="b">
          <span className={`badge ${p.shot.flag === 1 ? 'pick' : 'rej'}`}>{p.shot.flag === 1 ? 'Pick' : 'Reject'}</span>
        </span>
      )}
    </button>
  )
}
