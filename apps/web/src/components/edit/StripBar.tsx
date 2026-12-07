import { useMemo, useState } from 'react'
import type { Shot, ShotPatch } from '@shared/types'
import { FilterButton } from '../filter/Filter'
import { NewAlbumRow } from '../filter/NewAlbumRow'
import { useCriteria } from '../../lab/filters'
import { addToAlbum, createAlbum, removeFromAlbum, useAlbums } from '../../lab/albums'
import { keyOf } from '../../lab/library'

export type StripFilter = 'all' | 'picks' | 'edited' | 'unedited' | 'r1' | 'r3' | 'r5'

export const FILTERS: { id: StripFilter; label: string; match: (s: Shot, edited: Set<number>) => boolean }[] = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'picks', label: 'Picks', match: (s) => s.flag === 1 },
  { id: 'edited', label: 'Edited', match: (s, e) => e.has(s.id) },
  { id: 'unedited', label: 'Not edited', match: (s, e) => !e.has(s.id) },
  { id: 'r1', label: '★1+', match: (s) => s.rating >= 1 },
  { id: 'r3', label: '★3+', match: (s) => s.rating >= 3 },
  { id: 'r5', label: '★5', match: (s) => s.rating >= 5 }
]

/** Does this photo show under the filter? */
export const matchesFilter = (id: StripFilter, s: Shot, edited: Set<number>): boolean => FILTERS.find((f) => f.id === id)!.match(s, edited)

interface Props {
  /** The session's photos before this filter (what the counts are out of). */
  shots: Shot[]
  edited: Set<number>
  filter: string
  onFilter: (f: StripFilter) => void
  /** Photos ticked in the filmstrip (shared with Grid). */
  chosen: number[]
  onChosen: (ids: number[]) => void
  /** The filmstrip as shown, for "Select all". */
  shown: Shot[]
  onPatch: (ids: number[], p: ShotPatch) => void
}

/**
 * Above the Edit filmstrip: filter the strip like a pipeline (All → Picks → Edited), and act on the photos ticked
 * in it (Ctrl/Shift+click or the corner box): pick, reject, clear. Batch in Export can then apply the look to them.
 */
export function StripBar(p: Props) {
  const n = p.chosen.length
  const albums = useAlbums()
  const [naming, setNaming] = useState(false) // the new-album name row is open
  const [crit] = useCriteria()
  // keys of every open photo (to count an album's missing ones) and of the ticked ones (to add / remove)
  const present = useMemo(() => new Set(p.shots.flatMap((s) => keyOf(s.id) ?? [])), [p.shots])
  const chosenKeys = p.chosen.flatMap((id) => keyOf(id) ?? [])
  const toAlbum = (v: string): void => {
    if (v === '+') {
      setNaming(true)
    } else if (v) addToAlbum(v, chosenKeys)
  }
  return (
    <div className="sb">
      <div className="seg sb-filters" role="radiogroup" aria-label="Show in filmstrip">
        {FILTERS.map((f) => (
          <button key={f.id} role="radio" aria-checked={p.filter === f.id} className={p.filter === f.id ? 'on' : ''} onClick={() => p.onFilter(f.id)}>
            {f.label} <span className="sb-n">{p.shots.filter((s) => f.match(s, p.edited)).length}</span>
          </button>
        ))}
      </div>
      <FilterButton items={p.shots} present={present} />
      {n > 0 ? (
        <div className="sb-sel">
          <strong>{n} selected</strong>
          {n < p.shown.length && <button className="tb" onClick={() => p.onChosen([...new Set([...p.chosen, ...p.shown.map((s) => s.id)])])}>Select all {p.shown.length}</button>}
          <button className="tb" onClick={() => p.onPatch(p.chosen, { flag: 1 })} title="Mark them as picks">Pick</button>
          <button className="tb sb-rej" onClick={() => p.onPatch(p.chosen, { flag: -1 })}>Reject</button>
          <button className="tb" onClick={() => p.onPatch(p.chosen, { flag: 0 })} title="Clear pick / reject">Unflag</button>
          {naming ? (
            <NewAlbumRow onSave={(name) => (createAlbum(name, chosenKeys), setNaming(false))} onCancel={() => setNaming(false)} />
          ) : (
          <select className="tb sb-album" value="" onChange={(e) => toAlbum(e.target.value)} aria-label="Add selection to album" title="Add the selected photos to an album (references only)">
            <option value="">Add to album…</option>
            {albums.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            <option value="+">New album…</option>
          </select>
          )}
          {crit.album && <button className="tb" onClick={() => removeFromAlbum(crit.album!, chosenKeys)} title="Take the selected photos out of this album (they are not deleted)">Remove from album</button>}
          <button className="tb" onClick={() => p.onChosen([])}>Clear</button>
        </div>
      ) : (
        <span className="sb-hint">
          <span className="key">Ctrl</span>/<span className="key">Shift</span>+click or tick to select several · <span className="key">P</span> pick · <span className="key">X</span> reject · Batch in Export applies the look to the selection
        </span>
      )}
    </div>
  )
}
