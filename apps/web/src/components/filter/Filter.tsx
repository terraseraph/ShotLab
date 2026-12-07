import { useEffect, useRef, useState } from 'react'
import './filter.css'
import { NONE, chips, facets, isActive, useCriteria, type Criteria, type Filterable } from '../../lab/filters'
import { createAlbum, deleteAlbum, missing, renameAlbum, useAlbums } from '../../lab/albums'

/**
 * Library filters: rating, flag, camera, lens, ISO, date, edited, album. One button; its panel is a popover on
 * desktop and a bottom sheet on phones (`sheet`). The criteria live in lab/filters.ts, shared by the editor strip, the
 * library grid and the phone gallery. Active criteria show as removable chips beside the button.
 */
interface Props {
  /** The photos the filter applies to (its camera / lens / ISO choices come from these). */
  items: Filterable[]
  /** Stable keys of the photos currently open, to count an album's missing photos. */
  present: Set<string>
  /** Phone: open as a bottom sheet instead of a popover. */
  sheet?: boolean
}

export function FilterButton({ items, present, sheet = false }: Props) {
  const [c, setC] = useCriteria()
  const albums = useAlbums()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent): void => {
      if (!sheet && root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => void (e.key === 'Escape' && setOpen(false))
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [open, sheet])

  const active = chips(c, (id) => albums.find((a) => a.id === id)?.name ?? 'Deleted album')
  const panel = <FilterPanel items={items} present={present} c={c} onChange={setC} />
  return (
    <div className="fl" ref={root}>
      <button className={`fl-btn ${active.length ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" data-filter="button">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 5h16l-6 8v6l-4-2v-4z" />
        </svg>
        Filter{active.length > 0 && <b>{active.length}</b>}
      </button>
      {active.map((a) => (
        <button key={a.label} className="fl-chip" onClick={() => setC(a.clear)} aria-label={`Remove filter ${a.label}`} data-filter="chip">
          {a.label} <span aria-hidden="true">×</span>
        </button>
      ))}
      {open && !sheet && (
        <div className="fl-pop" role="dialog" aria-label="Filter photos" data-filter="panel">
          {panel}
        </div>
      )}
      {open && sheet && (
        <div className="fl-back" onClick={() => setOpen(false)}>
          <div className="fl-sheet" role="dialog" aria-label="Filter photos" data-filter="panel" onClick={(e) => e.stopPropagation()}>
            <div className="fl-grab" aria-hidden="true" />
            {panel}
            <button className="fl-done" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

const STARS = [0, 1, 2, 3, 4, 5]

function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="fl-row">
      <span className="fl-label">{label}</span>
      <div className="fl-seg" role="radiogroup" aria-label={label}>
        {options.map(([v, t]) => (
          <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {t}
          </button>
        ))}
      </div>
    </div>
  )
}

function Multi({ label, values, picked, onChange }: { label: string; values: string[]; picked: string[]; onChange: (v: string[]) => void }) {
  if (!values.length) return null
  return (
    <div className="fl-row">
      <span className="fl-label">{label}</span>
      <div className="fl-wrap">
        {values.map((v) => (
          <button key={v} className={`fl-opt ${picked.includes(v) ? 'on' : ''}`} aria-pressed={picked.includes(v)} onClick={() => onChange(picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v])}>
            {v}
          </button>
        ))}
      </div>
    </div>
  )
}

const num = (s: string): number | null => (s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : null)

function FilterPanel({ items, present, c, onChange }: { items: Filterable[]; present: Set<string>; c: Criteria; onChange: (c: Criteria) => void }) {
  const f = facets(items)
  const set = (p: Partial<Criteria>): void => onChange({ ...c, ...p })
  return (
    <div className="fl-panel">
      <Seg label="Rating" value={c.minRating} options={STARS.map((n) => [n, n === 0 ? 'Any' : n === 5 ? '★5' : `★${n}+`] as [number, string])} onChange={(minRating) => set({ minRating })} />
      <Seg label="Flag" value={c.flag} options={[['any', 'Any'], ['picks', 'Picks'], ['rejects', 'Rejects'], ['unflagged', 'None']]} onChange={(flag) => set({ flag })} />
      <Seg label="Edits" value={c.edited} options={[['any', 'Any'], ['edited', 'Edited'], ['unedited', 'Not edited']]} onChange={(edited) => set({ edited })} />
      <Multi label="Camera" values={f.cameras} picked={c.cameras} onChange={(cameras) => set({ cameras })} />
      <Multi label="Lens" values={f.lenses} picked={c.lenses} onChange={(lenses) => set({ lenses })} />
      <div className="fl-row">
        <span className="fl-label">ISO</span>
        <div className="fl-pair">
          <input type="number" inputMode="numeric" min={0} placeholder={f.iso ? String(f.iso[0]) : 'from'} aria-label="ISO from" value={c.isoMin ?? ''} onChange={(e) => set({ isoMin: num(e.target.value) })} />
          <span aria-hidden="true">–</span>
          <input type="number" inputMode="numeric" min={0} placeholder={f.iso ? String(f.iso[1]) : 'to'} aria-label="ISO to" value={c.isoMax ?? ''} onChange={(e) => set({ isoMax: num(e.target.value) })} />
        </div>
      </div>
      <div className="fl-row">
        <span className="fl-label">Date</span>
        <div className="fl-pair">
          <input type="date" aria-label="Date from" value={c.from} onChange={(e) => set({ from: e.target.value })} />
          <span aria-hidden="true">–</span>
          <input type="date" aria-label="Date to" value={c.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
      </div>
      <Albums c={c} present={present} onPick={(album) => set({ album })} />
      <button className="fl-reset" onClick={() => onChange(NONE)} disabled={!isActive(c)}>
        Reset
      </button>
    </div>
  )
}

/** The albums: tap one to show only its photos; rename, delete (references only, no photo is touched), create. */
export function Albums({ c, present, onPick }: { c: Criteria; present: Set<string>; onPick: (id: string | null) => void }) {
  const albums = useAlbums()
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [asking, setAsking] = useState<string | null>(null) // album waiting for a delete confirm
  const done = (): void => {
    if (editing === '') {
      if (draft.trim()) onPick(createAlbum(draft).id)
    } else if (editing) renameAlbum(editing, draft)
    setEditing(null)
  }
  const field = (
    <input
      className="fl-name"
      autoFocus
      value={draft}
      placeholder="Album name"
      aria-label="Album name"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => (e.key === 'Enter' ? done() : e.key === 'Escape' && (setEditing(null), e.stopPropagation()))}
    />
  )
  return (
    <div className="fl-row" data-filter="albums">
      <span className="fl-label">Albums</span>
      <div className="fl-albums">
        {albums.map((a) => {
          const gone = missing(a, present)
          return editing === a.id ? (
            <div key={a.id} className="fl-album">{field}</div>
          ) : (
            <div key={a.id} className={`fl-album ${c.album === a.id ? 'on' : ''}`}>
              <button className="fl-pick" aria-pressed={c.album === a.id} onClick={() => onPick(c.album === a.id ? null : a.id)}>
                <span>{a.name}</span>
                <small>
                  {a.keys.length - gone}
                  {gone > 0 && ` · ${gone} missing`}
                </small>
              </button>
              <button className="fl-ic" aria-label={`Rename ${a.name}`} title="Rename" onClick={() => (setDraft(a.name), setEditing(a.id))}>✎</button>
              {asking === a.id ? (
                <button className="fl-ic warn" onClick={() => (deleteAlbum(a.id), setAsking(null), c.album === a.id && onPick(null))} onBlur={() => setAsking(null)} autoFocus>Delete?</button>
              ) : (
                <button className="fl-ic" aria-label={`Delete ${a.name}`} title="Delete the album (photos stay)" onClick={() => setAsking(a.id)}>×</button>
              )}
            </div>
          )
        })}
        {editing === '' ? (
          <div className="fl-album">{field}</div>
        ) : (
          <button className="fl-opt" onClick={() => (setDraft(''), setEditing(''))} data-filter="new-album">
            + New album
          </button>
        )}
        {albums.length === 0 && editing !== '' && <small className="fl-none">No albums yet.</small>}
      </div>
    </div>
  )
}
