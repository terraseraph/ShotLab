import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EDITED_DIR, SIDECAR_DIR, extensionOf, sidecarName, type FolderEntry, type Listing, type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import type { Shot, ShotPatch } from './shot'
import { usePhotoUrl } from './useBlobUrl'
import * as recents from './lab/recents'
import type { RecentFolder, RecentPhoto } from './lab/recents'
import { useCamera } from './lab/camera'
import { AddMenu } from './AddMenu'
import { FilterButton } from './components/filter/Filter'
import { matches, useCriteria, type Filterable } from './lab/filters'
import { useAlbums } from './lab/albums'
import { keyOf } from './lab/library'
import { cameraName, exposureText } from './lab/exif'

/**
 * The library: sources, folder tree and recents on the left; the folder's photos as large icons or a sortable details
 * list; an inspector for the selected photo on the right. On a phone the sidebar is a drawer and the inspector a
 * bottom sheet. Opening a photo goes to the editor; "View" shows it full size first.
 */
interface Props {
  source: PhotoSource
  listing: Listing
  shots: Shot[]
  edited: Set<number>
  mobile: boolean
  onNavigate: (dir: string) => void
  onEdit: (id: number) => void
  onView: (id: number) => void
  onPatch: (ids: number[], p: ShotPatch) => void
  /** ShotLab: phones only: the system photo picker. */
  onMedia?: () => void
  onPick: () => void
  onFolder?: () => void
  onDrive: () => void
  onShotDrop?: () => void
  onDropbox?: () => void
  /** ShotLab: set in the desktop app only (browsers can't open FTP/SFTP connections). */
  onRemote?: () => void
  onOpenRecent: (r: RecentFolder | RecentPhoto) => void
  /** Back to the Recent view (nothing open). */
  onHome?: () => void
}

type Filter = 'all' | 'raw' | 'jpeg' | 'video' | 'edited' | 'picks' | 'rejects'
type SortKey = 'name' | 'modified' | 'size' | 'kind'
interface Prefs { view: 'icons' | 'details'; size: number; sort: SortKey; desc: boolean; info: boolean }
interface Item { photo: PhotoEntry; shot: Shot; edited: boolean }

const PREFS = 'shotlab.library'
const DEFAULTS: Prefs = { view: 'icons', size: 150, sort: 'name', desc: false, info: true }
function loadPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<Prefs>) }
  } catch {
    return DEFAULTS
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const fmtSize = (b?: number): string => (b === undefined ? '' : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)
const fmtDate = (t?: number): string => (t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const kindLabel = (p: PhotoEntry): string => (p.kind === 'raw' ? 'RAW' : p.kind === 'video' ? 'VID' : extensionOf(p.name).toUpperCase() === 'PNG' ? 'PNG' : 'JPG')

export function Library(p: Props) {
  const [prefs, setPrefsState] = useState(loadPrefs)
  const setPrefs = (patch: Partial<Prefs>): void =>
    setPrefsState((old) => {
      const next = { ...old, ...patch }
      try {
        localStorage.setItem(PREFS, JSON.stringify(next))
      } catch {
        /* not remembered */
      }
      return next
    })
  const [filter, setFilter] = useState<Filter>('all')
  const [crit] = useCriteria() // the filter popover's criteria (shared with the editor strip)
  const albumList = useAlbums()
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [focus, setFocus] = useState<number | null>(null)
  const anchor = useRef<number | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [sheet, setSheet] = useState(false)
  const [picking, setPicking] = useState(false) // phone multi-select mode

  // A new folder: fresh selection, filters kept.
  useEffect(() => {
    setSel(new Set())
    setFocus(null)
    setSheet(false)
    setPicking(false)
    setDrawer(false)
  }, [p.listing])

  const items: Item[] = useMemo(() => p.listing.photos.flatMap((photo, i) => (p.shots[i] ? [{ photo, shot: p.shots[i]!, edited: p.edited.has(p.shots[i]!.id) }] : [])), [p.listing, p.shots, p.edited])
  const counts = useMemo(() => {
    const c = { all: items.length, raw: 0, jpeg: 0, video: 0, edited: 0, picks: 0, rejects: 0 }
    for (const it of items) {
      if (it.photo.kind === 'raw') c.raw++
      else if (it.photo.kind === 'video') c.video++
      else c.jpeg++
      if (it.edited) c.edited++
      if (it.shot.flag === 1) c.picks++
      if (it.shot.flag === -1) c.rejects++
    }
    return c
  }, [items])

  const present = useMemo(() => new Set(p.shots.flatMap((s) => keyOf(s.id) ?? [])), [p.shots])
  const q = query.trim().toLowerCase()
  const shown: Item[] = useMemo(() => {
    const keep = (it: Item): boolean => {
      if (q && !it.photo.name.toLowerCase().includes(q)) return false
      switch (filter) {
        case 'raw': return it.photo.kind === 'raw'
        case 'jpeg': return it.photo.kind === 'image'
        case 'video': return it.photo.kind === 'video'
        case 'edited': return it.edited
        case 'picks': return it.shot.flag === 1
        case 'rejects': return it.shot.flag === -1
        default: return true
      }
    }
    const cmp = (a: Item, b: Item): number => {
      const by = prefs.sort
      const v = by === 'modified' ? (a.photo.modified ?? 0) - (b.photo.modified ?? 0) : by === 'size' ? (a.photo.size ?? 0) - (b.photo.size ?? 0) : by === 'kind' ? collator.compare(kindLabel(a.photo), kindLabel(b.photo)) : 0
      return (v || collator.compare(a.photo.name, b.photo.name)) * (prefs.desc ? -1 : 1)
    }
    const albumKeys = crit.album ? new Set(albumList.find((a) => a.id === crit.album)?.keys) : null
    const ctx = { edited: (s: Filterable) => p.edited.has(s.id), keyOf: (s: Filterable) => keyOf(s.id), albumKeys }
    return items.filter((it) => keep(it) && matches(it.shot, crit, ctx)).sort(cmp)
  }, [items, filter, q, prefs.sort, prefs.desc, crit, albumList, p.edited])
  const folders = useMemo(() => (filter === 'all' ? p.listing.folders.filter((f) => !q || f.name.toLowerCase().includes(q)) : []), [p.listing.folders, filter, q])

  const focused = focus !== null ? items.find((it) => it.shot.id === focus) ?? null : null
  const many = sel.size > 1

  /** Click / tap on a photo: select it (Ctrl toggles, Shift selects a range); on a phone, open its sheet. */
  const choose = (id: number, e: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): void => {
    if (p.mobile && !picking) {
      setSel(new Set([id]))
      setFocus(id)
      setSheet(true)
      return
    }
    if (p.mobile || e.ctrlKey || e.metaKey) {
      const n = new Set(sel)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      setSel(n)
      setFocus(id)
      anchor.current = id
      if (p.mobile && n.size === 0) setPicking(false)
      return
    }
    if (e.shiftKey && anchor.current !== null) {
      const ids = shown.map((it) => it.shot.id)
      const a = ids.indexOf(anchor.current), b = ids.indexOf(id)
      if (a >= 0 && b >= 0) {
        setSel(new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)))
        setFocus(id)
        return
      }
    }
    setSel(new Set([id]))
    setFocus(id)
    anchor.current = id
  }
  const startPicking = (id: number): void => {
    setPicking(true)
    setSheet(false)
    setSel(new Set([id]))
    setFocus(id)
  }
  // Opening a photo (editor or viewer) closes the phone's sheet and drawer, so they aren't left over it.
  const openItem = useCallback((it: Item): void => {
    setSheet(false)
    setDrawer(false)
    if (it.photo.kind === 'video') p.onView(it.shot.id)
    else p.onEdit(it.shot.id)
  }, [p])
  const viewItem = (id: number): void => {
    setSheet(false)
    p.onView(id)
  }
  const flag = (ids: number[], f: Shot['flag']): void => p.onPatch(ids, { flag: f })

  // Keyboard (desktop): arrows move, Enter edits, Space views full size, P / X / U flag, Ctrl+A, Esc, I inspector.
  const keys = useRef({ shown, focus, sel, openItem, viewItem, flag, prefs })
  keys.current = { shown, focus, sel, openItem, viewItem, flag, prefs }
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]') || document.querySelector('.sl-editor, .sl-viewer')) return
      const k = keys.current
      const ids = k.shown.map((it) => it.shot.id)
      const at = k.focus !== null ? ids.indexOf(k.focus) : -1
      const move = (d: number): void => {
        const id = ids[Math.max(0, Math.min(ids.length - 1, (at < 0 ? 0 : at) + d))]
        if (id === undefined) return
        setFocus(id)
        setSel(new Set([id]))
        anchor.current = id
        document.querySelector(`[data-shot="${id}"]`)?.scrollIntoView({ block: 'nearest' })
      }
      const cols = (): number => {
        const g = document.querySelector('.sl-lib-icons')
        if (!g || k.prefs.view !== 'icons') return 1
        return Math.max(1, getComputedStyle(g).gridTemplateColumns.split(' ').length)
      }
      const cur = at >= 0 ? k.shown[at] : undefined
      const picked = k.sel.size ? [...k.sel] : cur ? [cur.shot.id] : []
      if (e.key === 'ArrowRight') move(1)
      else if (e.key === 'ArrowLeft') move(-1)
      else if (e.key === 'ArrowDown') move(cols())
      else if (e.key === 'ArrowUp') move(-cols())
      else if (e.key === 'Enter' && cur) k.openItem(cur)
      else if (e.key === ' ' && cur) k.viewItem(cur.shot.id)
      else if ((e.key === 'p' || e.key === 'P') && picked.length) k.flag(picked, 1)
      else if ((e.key === 'x' || e.key === 'X') && picked.length) k.flag(picked, -1)
      else if ((e.key === 'u' || e.key === 'U') && picked.length) k.flag(picked, 0)
      else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) setSel(new Set(ids))
      else if (e.key === 'Escape') setSel(new Set())
      else if (e.key === 'i' || e.key === 'I') setPrefs({ info: !k.prefs.info })
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const parts = p.listing.dir.split('/').filter(Boolean)
  const chips: [Filter, string, number][] = [
    ['all', 'All', counts.all],
    ['raw', 'RAW', counts.raw],
    ['jpeg', 'JPEG', counts.jpeg],
    ['video', 'Video', counts.video],
    ['edited', 'Edited', counts.edited],
    ['picks', 'Picks', counts.picks],
    ['rejects', 'Rejects', counts.rejects]
  ]
  const showInfo = !p.mobile && prefs.info
  // Sort and view: in the toolbar on desktop; on phones up in the title row, so they don't take a row of their own.
  const right = (
            <div className="sl-lib-right">
              <AddMenu onMedia={p.onMedia} onPick={p.onPick} onFolder={p.onFolder} onDrive={p.onDrive} onShotDrop={p.onShotDrop} onDropbox={p.onDropbox} onRemote={p.onRemote} mobile={p.mobile} />
              <select className="sl-select" value={prefs.sort} onChange={(e) => setPrefs({ sort: e.target.value as SortKey })} aria-label="Sort by">
                <option value="name">Name</option>
                <option value="modified">Date</option>
                <option value="size">Size</option>
                <option value="kind">Type</option>
              </select>
              <button className="sl-ib" onClick={() => setPrefs({ desc: !prefs.desc })} title={prefs.desc ? 'Descending' : 'Ascending'} aria-label={prefs.desc ? 'Sort descending' : 'Sort ascending'}>
                <Svg d={prefs.desc ? 'M12 5v14M6 13l6 6 6-6' : 'M12 19V5M6 11l6-6 6 6'} />
              </button>
              {prefs.view === 'icons' && !p.mobile && (
                <input className="sl-size" type="range" min={96} max={320} step={8} value={prefs.size} onChange={(e) => setPrefs({ size: Number(e.target.value) })} aria-label="Thumbnail size" title="Thumbnail size" />
              )}
              <div className="sl-seg" role="radiogroup" aria-label="View">
                <button role="radio" aria-checked={prefs.view === 'icons'} className={prefs.view === 'icons' ? 'on' : ''} onClick={() => setPrefs({ view: 'icons' })} title="Large icons" aria-label="Large icons">
                  <Svg d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
                </button>
                <button role="radio" aria-checked={prefs.view === 'details'} className={prefs.view === 'details' ? 'on' : ''} onClick={() => setPrefs({ view: 'details' })} title="Details" aria-label="Details">
                  <Svg d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
                </button>
              </div>
            </div>
  )

  return (
    <div className={`sl-lib ${showInfo ? 'with-info' : ''} ${drawer ? 'drawer' : ''} ${sheet ? 'sheet' : ''}`}>
      <Sidebar {...p} onRecent={p.onHome} close={() => setDrawer(false)} />
      {(drawer || sheet) && <div className="sl-lib-scrim" onClick={() => (setDrawer(false), setSheet(false))} />}

      <section className="sl-lib-main">
        <div className="sl-lib-crumbs">
          {/* ShotLab (phones): a visible way home (Recent and the sources) without opening the drawer */}
          {p.mobile && p.onHome && (
            <button className="sl-ib sl-home" onClick={p.onHome} aria-label="Home" title="Home: recent photos and sources">
              <Svg d="M3 11.5 12 4l9 7.5M5.5 9.5V20h5v-6h3v6h5V9.5" />
            </button>
          )}
          {p.mobile && (
            <button className="sl-ib" onClick={() => setDrawer(true)} aria-label="Sources and folders" title="Sources and folders">
              <Svg d="M4 6h16M4 12h16M4 18h16" />
            </button>
          )}
          <nav aria-label="Folder">
            <button className="sl-link" onClick={() => p.onNavigate('')} disabled={!p.source.capabilities.browse || parts.length === 0}>
              {p.source.label}
            </button>
            {parts.map((x, i) => (
              <span key={i}>
                <span className="sl-sep">/</span>
                <button className="sl-link" onClick={() => p.onNavigate(parts.slice(0, i + 1).join('/'))} disabled={i === parts.length - 1}>
                  {x}
                </button>
              </span>
            ))}
          </nav>
          <span className="sl-lib-meta">
            {counts.all} {counts.all === 1 ? 'photo' : 'photos'}
            {counts.edited > 0 && ` · ${counts.edited} edited`}
          </span>
          {!p.source.capabilities.write && <span className="sl-pill" title="Edits are kept in this browser; exports download">read-only</span>}
          {p.mobile && right}
          {!p.mobile && (
            <button className={`sl-ib ${prefs.info ? 'on' : ''}`} onClick={() => setPrefs({ info: !prefs.info })} aria-pressed={prefs.info} title="Inspector (I)" aria-label="Inspector">
              <Svg d="M4 5h16v14H4zM15 5v14" />
            </button>
          )}
        </div>

        <div className="sl-lib-tools">
          <label className="sl-search">
            <Svg d="M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zM20 20l-4-4" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search names" aria-label="Search photo names" />
          </label>
          <div className="sl-chips" role="radiogroup" aria-label="Show">
            {chips
              .filter(([f, , n]) => f === 'all' || n > 0 || filter === f)
              .map(([f, label, n]) => (
                <button key={f} role="radio" aria-checked={filter === f} className={`sl-chip ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>
                  {label} <span>{n}</span>
                </button>
              ))}
          </div>
          <FilterButton items={p.shots} present={present} sheet={p.mobile} />
          {!p.mobile && right}
        </div>

        <div className="sl-lib-body" onClick={(e) => e.target === e.currentTarget && setSel(new Set())}>
          {folders.length === 0 && shown.length === 0 ? (
            <p className="sl-lib-empty">{items.length ? 'Nothing matches.' : 'No photos in this folder.'}</p>
          ) : prefs.view === 'icons' ? (
            <div className="sl-lib-icons" style={{ ['--ts' as string]: `${p.mobile ? 104 : prefs.size}px` }}>
              {folders.map((f) => (
                <FolderCard key={f.id} folder={f} onOpen={() => p.onNavigate(f.id)} />
              ))}
              {shown.map((it) => (
                <PhotoCard key={it.shot.id} source={p.source} item={it} selected={sel.has(it.shot.id)} focused={focus === it.shot.id} selecting={many || picking} mobile={p.mobile} onChoose={(e) => choose(it.shot.id, e)} onOpen={() => openItem(it)} onLongPress={() => startPicking(it.shot.id)} />
              ))}
            </div>
          ) : (
            <Details source={p.source} folders={folders} items={shown} sel={sel} focus={focus} sort={prefs.sort} desc={prefs.desc} mobile={p.mobile} onSort={(s) => setPrefs(s === prefs.sort ? { desc: !prefs.desc } : { sort: s, desc: false })} onNavigate={p.onNavigate} onChoose={choose} onOpen={openItem} onLongPress={startPicking} onSelectAll={(on) => setSel(on ? new Set(shown.map((it) => it.shot.id)) : new Set())} />
          )}
        </div>

        {(many || picking) && (
          <div className="sl-bulk" role="toolbar" aria-label="Selected photos">
            <b>{sel.size} selected</b>
            <button onClick={() => flag([...sel], 1)} title="Pick (P)"><Svg d="M5 21V4h11l-2 4 2 4H5" /><span>Pick</span></button>
            <button onClick={() => flag([...sel], -1)} title="Reject (X)"><Svg d="M6 6l12 12M18 6L6 18" /><span>Reject</span></button>
            <button onClick={() => flag([...sel], 0)} title="Clear flag (U)"><Svg d="M4 12h16" /><span>Unflag</span></button>
            {sel.size > 0 && (
              <button className="primary" onClick={() => p.onEdit(shown.find((it) => sel.has(it.shot.id))?.shot.id ?? [...sel][0]!)} title="Open the first selected photo in the editor (its filmstrip has the rest)">
                <span>Edit</span>
              </button>
            )}
            <button className="x" onClick={() => (setSel(new Set()), setPicking(false))} aria-label="Clear selection" title="Clear selection (Esc)"><Svg d="M6 6l12 12M18 6L6 18" /></button>
          </div>
        )}
      </section>

      {(showInfo || p.mobile) && (
        <Inspector source={p.source} item={focused} count={sel.size} mobile={p.mobile} onEdit={() => focused && openItem(focused)} onView={() => focused && viewItem(focused.shot.id)} onFlag={(f) => focused && flag([focused.shot.id], f)} onClose={() => setSheet(false)} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------- sidebar

/** The sidebar's own props: with nothing open (the home screen) there's no source or listing yet. */
interface SidebarProps {
  source?: PhotoSource
  listing?: Listing
  onNavigate?: (dir: string) => void
  /** ShotLab: phones only: the system photo picker. Set, the sources are just Photo library and Files. */
  onMedia?: () => void
  onPick: () => void
  onFolder?: () => void
  onDrive: () => void
  onShotDrop?: () => void
  /** ShotLab: shown only when the build has a Dropbox app key. */
  onDropbox?: () => void
  /** ShotLab: set in the desktop app only. */
  onRemote?: () => void
  onOpenRecent: (r: RecentFolder | RecentPhoto) => void
  /** The Recent view: shown, and how to get to it. */
  recentActive?: boolean
  onRecent?: () => void
  close: () => void
}

/** Sources, the open source's folder tree, and recent folders grouped by place. Also shown on the home screen. */
export function Sidebar(p: SidebarProps) {
  const [list, setList] = useState<{ folders: RecentFolder[]; photos: RecentPhoto[] } | null>(null)
  useEffect(() => void recents.list().then(setList), [p.listing, p.source])
  // Folder tree: every listing seen in this source, so the path stays expandable as you move around.
  const tree = useRef(new Map<string, FolderEntry[]>())
  const seenSource = useRef(p.source)
  if (seenSource.current !== p.source) {
    seenSource.current = p.source
    tree.current = new Map()
  }
  if (p.listing && tree.current.get(p.listing.dir) !== p.listing.folders) tree.current.set(p.listing.dir, p.listing.folders)
  // Folders opened by hand, and ones collapsed by hand (which wins, even over the path to the open folder).
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [closed, setClosed] = useState<Set<string>>(new Set())
  // Going to a folder shows the way to it again.
  const here = p.listing?.dir ?? ''
  useEffect(() => setClosed((c) => (c.size ? new Set([...c].filter((d) => !(here === d || here.startsWith(d ? d + '/' : '')))) : c)), [here])
  const go = (dir: string): void => {
    p.onNavigate?.(dir)
    p.close()
  }

  // Recent folders grouped by where they are: this device, then each Drive root.
  const groups = useMemo(() => {
    const g = new Map<string, RecentFolder[]>()
    for (const f of list?.folders ?? []) {
      const key = f.drive ? (f.drive.label ? `${recents.cloudName(f.drive)} · ${f.drive.label}` : recents.cloudName(f.drive)) : 'This device'
      g.set(key, [...(g.get(key) ?? []), f])
    }
    return [...g.entries()].sort(([a], [b]) => (a === 'This device' ? -1 : b === 'This device' ? 1 : a.localeCompare(b)))
  }, [list])

  const kind = p.source?.kind
  const current = p.listing?.dir ?? ''
  const node = (dir: string, name: string, depth: number): React.ReactNode => {
    const kids = tree.current.get(dir)
    const onPath = current === dir || current.startsWith(dir ? dir + '/' : '')
    const expanded = !!kids && !closed.has(dir) && (open.has(dir) || onPath)
    return (
      <li key={dir || '/'}>
        <button className={`sl-tree-row ${current === dir ? 'on' : ''}`} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => go(dir)} title={dir || name}>
          {kids && kids.length ? (
            <span
              className={`sl-car ${expanded ? 'open' : ''}`}
              role="button"
              aria-label={expanded ? 'Collapse' : 'Expand'}
              onClick={(e) => {
                e.stopPropagation()
                const toggle = (s: Set<string>, on: boolean): Set<string> => {
                  const n = new Set(s)
                  if (on) n.add(dir)
                  else n.delete(dir)
                  return n
                }
                setOpen((s) => toggle(s, !expanded))
                setClosed((s) => toggle(s, expanded))
              }}
            >
              <Svg d="M9 6l6 6-6 6" />
            </span>
          ) : (
            <span className="sl-car none" />
          )}
          <Svg d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          <span className="sl-tree-name">{name}</span>
        </button>
        {expanded && kids && kids.length > 0 && <ul>{kids.map((k) => node(k.id, k.name, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <aside className="sl-side" aria-label="Sources and folders">
      {p.onRecent && (
        <>
          <div className="sl-side-h">Library</div>
          <button className={`sl-src ${p.recentActive ? 'on' : ''}`} onClick={() => (p.onRecent!(), p.close())}>
            <Svg d="M12 7v5l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z" /> Recent
          </button>
        </>
      )}
      <div className="sl-side-h">Sources</div>
      {p.onMedia ? (
        <>
          <button className={`sl-src ${kind === 'picked' ? 'on' : ''}`} onClick={() => (p.onMedia!(), p.close())}>
            <Svg d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01" /> Photo library
          </button>
          <button className="sl-src" onClick={() => (p.onPick(), p.close())}>
            <Svg d="M6 3h8l4 4v14H6zM14 3v4h4" /> Files <em>RAW</em>
          </button>
        </>
      ) : (
        <button className={`sl-src ${kind === 'picked' ? 'on' : ''}`} onClick={() => (p.onPick(), p.close())}>
          <Svg d="M4 5h16v12H4zM8 21h8M12 17v4" /> Photos on this device
        </button>
      )}
      {p.onFolder && (
        <button className={`sl-src ${kind === 'folder' ? 'on' : ''}`} onClick={() => (p.onFolder!(), p.close())}>
          <Svg d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /> Folder on this device
        </button>
      )}
      {/* ShotLab: phones reach Drive (and the rest) through their own photo picker */}
      {!p.onMedia && (
        <button className={`sl-src ${kind === 'gdrive' ? 'on' : ''}`} onClick={() => (p.onDrive(), p.close())}>
          <Svg d="M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 0 0 4.3 12.5 3.5 3.5 0 0 0 6.5 19z" /> Google Drive
        </button>
      )}
      {p.onShotDrop && (
        <button className={`sl-src ${kind === 'shotdrop' ? 'on' : ''}`} onClick={() => (p.onShotDrop!(), p.close())}>
          <Svg d="M4 8h3l2-3h6l2 3h3v11H4zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z" /> ShotDrop live
        </button>
      )}
      {p.onDropbox && !p.onMedia ? (
        <button className={`sl-src ${kind === 'dropbox' ? 'on' : ''}`} onClick={() => (p.onDropbox!(), p.close())}>
          <Svg d="M12 3l5 3-5 3-5-3zM7 12l5 3 5-3M7 17l5 3 5-3" /> Dropbox
        </button>
      ) : null}
      {/* ShotLab: FTP / FTPS / SFTP need raw TCP, so they work in the desktop app only */}
      {p.onRemote ? (
        <button className={`sl-src ${kind === 'ftp' || kind === 'sftp' ? 'on' : ''}`} onClick={() => (p.onRemote!(), p.close())}>
          <Svg d="M4 6h16v5H4zM4 13h16v5H4zM7 8.5h.01M7 15.5h.01" /> FTP / SFTP
        </button>
      ) : p.onMedia ? null : (
        <button className="sl-src" disabled title="FTP and SFTP need the ShotLab desktop app: browsers can't open those connections">
          <Svg d="M4 6h16v5H4zM4 13h16v5H4zM7 8.5h.01M7 15.5h.01" /> FTP / SFTP <em>desktop app</em>
        </button>
      )}

      {p.source?.capabilities.browse && (
        <>
          <div className="sl-side-h">Folders</div>
          <ul className="sl-tree">{node('', p.source.label, 0)}</ul>
        </>
      )}

      {groups.length > 0 && (
        <>
          <div className="sl-side-h">Recent</div>
          {groups.map(([title, fs]) => (
            <div key={title} className="sl-rec-group">
              <div className="sl-rec-gh">{title}</div>
              {fs.slice(0, 6).map((f) => (
                <button key={f.id} className="sl-rec-row" onClick={() => (p.onOpenRecent(f), p.close())} title={f.drive?.path || f.name}>
                  <span className="sl-rec-row-name">{f.name}</span>
                  <i>{recents.ago(f.at)}</i>
                  {f.drive?.path && f.drive.path.includes('/') && <small>{f.drive.path.split('/').slice(0, -1).join(' / ')}</small>}
                </button>
              ))}
            </div>
          ))}
        </>
      )}
    </aside>
  )
}

// ---------------------------------------------------------------------------------------------------- icons view

function useVisible<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setVisible(true), { rootMargin: '400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return [ref, visible]
}

/** Long-press (phones): enters selection mode. Returns pointer handlers; a long press cancels the click after it. */
function useLongPress(on: () => void) {
  const t = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fired = useRef(false)
  const start = (e: React.PointerEvent): void => {
    if (e.pointerType === 'mouse') return
    fired.current = false
    t.current = setTimeout(() => {
      fired.current = true
      navigator.vibrate?.(15)
      on()
    }, 450)
  }
  const stop = (): void => {
    if (t.current) clearTimeout(t.current)
    t.current = null
  }
  return { onPointerDown: start, onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop, onContextMenu: (e: React.MouseEvent) => fired.current && e.preventDefault(), fired }
}

function FolderCard({ folder, onOpen }: { folder: FolderEntry; onOpen: () => void }) {
  return (
    <button className="sl-card sl-card-folder" onClick={onOpen} onDoubleClick={onOpen} title={folder.name}>
      <span className="sl-card-th">
        <Svg d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </span>
      <span className="sl-card-name">{folder.name}</span>
    </button>
  )
}

function Badges({ item }: { item: Item }) {
  return (
    <>
      <span className="sl-badges tl">
        <span className={`sl-badge ${item.photo.kind}`}>{kindLabel(item.photo)}</span>
      </span>
      <span className="sl-badges br">
        {item.edited && (
          <span className="sl-badge ed" title="Edited">
            <Svg d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />
          </span>
        )}
        {item.shot.flag === 1 && <span className="sl-badge pick" title="Pick">P</span>}
        {item.shot.flag === -1 && <span className="sl-badge rej" title="Reject">X</span>}
      </span>
    </>
  )
}

function PhotoCard(p: { source: PhotoSource; item: Item; selected: boolean; focused: boolean; selecting: boolean; mobile: boolean; onChoose: (e: React.MouseEvent) => void; onOpen: () => void; onLongPress: () => void }) {
  const [ref, visible] = useVisible<HTMLDivElement>()
  const { url, failed } = usePhotoUrl(p.source, p.item.photo, visible, true)
  const lp = useLongPress(p.onLongPress)
  const { photo, shot } = p.item
  return (
    <div
      ref={ref}
      data-shot={shot.id}
      className={`sl-card ${p.selected ? 'sel' : ''} ${p.focused ? 'focus' : ''} ${shot.flag === -1 ? 'dim' : ''} ${p.selecting ? 'selecting' : ''}`}
      role="button"
      tabIndex={0}
      aria-pressed={p.selected}
      aria-label={photo.name}
      onClick={(e) => !lp.fired.current && p.onChoose(e)}
      onDoubleClick={p.onOpen}
      onPointerDown={lp.onPointerDown}
      onPointerUp={lp.onPointerUp}
      onPointerLeave={lp.onPointerLeave}
      onPointerCancel={lp.onPointerCancel}
      onContextMenu={lp.onContextMenu}
      title={p.mobile ? undefined : `${photo.name} · double-click to edit`}
    >
      <span className="sl-card-th" data-clarity-unmask="true">
        {url ? <img src={url} alt="" decoding="async" referrerPolicy="no-referrer" draggable={false} /> : <span className="sl-kind">{failed ? '!' : extensionOf(photo.name).toUpperCase() || photo.kind}</span>}
        <Badges item={p.item} />
        {!p.mobile || p.selecting ? (
          <span
            className="sl-check"
            role="checkbox"
            aria-checked={p.selected}
            aria-label={`Select ${photo.name}`}
            onClick={(e) => {
              e.stopPropagation()
              p.onChoose({ ...e, ctrlKey: true } as React.MouseEvent)
            }}
          >
            <Svg d="M5 12l4 4 10-10" />
          </span>
        ) : null}
      </span>
      <span className="sl-card-name">
        <span>{photo.name}</span>
        <em>{fmtSize(photo.size)}</em>
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------- details view

function Details(p: {
  source: PhotoSource
  folders: FolderEntry[]
  items: Item[]
  sel: Set<number>
  focus: number | null
  sort: SortKey
  desc: boolean
  mobile: boolean
  onSort: (s: SortKey) => void
  onNavigate: (dir: string) => void
  onChoose: (id: number, e: React.MouseEvent) => void
  onOpen: (it: Item) => void
  onLongPress: (id: number) => void
  onSelectAll: (on: boolean) => void
}) {
  const all = p.items.length > 0 && p.items.every((it) => p.sel.has(it.shot.id))
  const head = (k: SortKey, label: string, cls = ''): React.ReactNode => (
    <button className={`sl-th ${cls} ${p.sort === k ? 'on' : ''}`} onClick={() => p.onSort(k)} aria-sort={p.sort === k ? (p.desc ? 'descending' : 'ascending') : 'none'}>
      {label}
      {p.sort === k && <Svg d={p.desc ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'} />}
    </button>
  )
  return (
    <div className="sl-details" role="table" aria-label="Photos">
      <div className="sl-dt-row sl-dt-head" role="row">
        <span className="sl-dt-ck">{!p.mobile && <input type="checkbox" checked={all} onChange={(e) => p.onSelectAll(e.target.checked)} aria-label="Select all" />}</span>
        <span />
        {head('name', 'Name')}
        {head('kind', 'Type', 'c-kind')}
        {head('modified', 'Modified', 'c-date')}
        {head('size', 'Size', 'c-size')}
        <span className="sl-th c-ed">Status</span>
      </div>
      {p.folders.map((f) => (
        <button key={f.id} className="sl-dt-row folder" role="row" onClick={() => p.onNavigate(f.id)}>
          <span className="sl-dt-ck" />
          <span className="sl-dt-th folder">
            <Svg d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </span>
          <span className="sl-dt-name">{f.name}</span>
          <span className="c-kind">Folder</span>
          <span className="c-date" />
          <span className="c-size" />
          <span className="c-ed" />
        </button>
      ))}
      {p.items.map((it) => (
        <DetailRow key={it.shot.id} {...p} it={it} />
      ))}
    </div>
  )
}

function DetailRow(p: Parameters<typeof Details>[0] & { it: Item }) {
  const [ref, visible] = useVisible<HTMLDivElement>()
  const { url } = usePhotoUrl(p.source, p.it.photo, visible, true)
  const lp = useLongPress(() => p.onLongPress(p.it.shot.id))
  const { photo, shot } = p.it
  const on = p.sel.has(shot.id)
  return (
    <div
      ref={ref}
      data-shot={shot.id}
      role="row"
      tabIndex={0}
      aria-selected={on}
      className={`sl-dt-row ${on ? 'sel' : ''} ${p.focus === shot.id ? 'focus' : ''} ${shot.flag === -1 ? 'dim' : ''}`}
      onClick={(e) => !lp.fired.current && p.onChoose(shot.id, e)}
      onDoubleClick={() => p.onOpen(p.it)}
      onPointerDown={lp.onPointerDown}
      onPointerUp={lp.onPointerUp}
      onPointerLeave={lp.onPointerLeave}
      onPointerCancel={lp.onPointerCancel}
      onContextMenu={lp.onContextMenu}
    >
      <span className="sl-dt-ck" onClick={(e) => e.stopPropagation()}>
        {!p.mobile && <input type="checkbox" checked={on} onChange={(e) => p.onChoose(shot.id, { ...e, ctrlKey: true } as unknown as React.MouseEvent)} aria-label={`Select ${photo.name}`} />}
      </span>
      <span className="sl-dt-th" data-clarity-unmask="true">{url && <img src={url} alt="" decoding="async" referrerPolicy="no-referrer" draggable={false} />}</span>
      <span className="sl-dt-name">
        {photo.name}
        {p.mobile && <small>{[kindLabel(photo), fmtSize(photo.size), fmtDate(photo.modified)].filter(Boolean).join(' · ')}</small>}
      </span>
      <span className="c-kind">
        <span className={`sl-badge ${photo.kind}`}>{kindLabel(photo)}</span>
      </span>
      <span className="c-date">{fmtDate(photo.modified)}</span>
      <span className="c-size">{fmtSize(photo.size)}</span>
      <span className="c-ed">
        {p.it.edited && <span className="sl-status ed">Edited</span>}
        {shot.flag === 1 && <span className="sl-status pick">Pick</span>}
        {shot.flag === -1 && <span className="sl-status rej">Reject</span>}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------- inspector

function Inspector(p: { source: PhotoSource; item: Item | null; count: number; mobile: boolean; onEdit: () => void; onView: () => void; onFlag: (f: Shot['flag']) => void; onClose: () => void }) {
  const it = p.item
  return (
    <aside className="sl-info" aria-label="Photo details">
      {p.mobile && <button className="sl-grabber" onClick={p.onClose} aria-label="Close details" />}
      {it ? <InspectorBody key={it.shot.id} {...p} it={it} /> : <p className="sl-lib-empty">{p.count > 1 ? `${p.count} photos selected` : 'Select a photo to see its details.'}</p>}
    </aside>
  )
}

function InspectorBody(p: { source: PhotoSource; it: Item; onEdit: () => void; onView: () => void; onFlag: (f: Shot['flag']) => void }) {
  const { photo, shot, edited } = p.it
  const { url } = usePhotoUrl(p.source, photo, true)
  const write = p.source.capabilities.write
  const where = [p.source.label, photo.dir].filter(Boolean).join(' / ')
  const cam = useCamera(p.source, photo)
  const camRows = (cam ? [['Camera', cameraName(cam)], ['Lens', cam.lens], ['Exposure', exposureText(cam)], ['Captured', cam.date]] : []).filter(
    (r): r is [string, string] => Boolean(r[1])
  )
  return (
    <div className="sl-info-pad">
      <button className="sl-info-pre" onClick={p.onView} title="View full size (Space)" data-clarity-unmask="true">
        {url ? <img src={url} alt="" referrerPolicy="no-referrer" /> : <span className="sl-kind">{kindLabel(photo)}</span>}
      </button>
      <div className="sl-info-title">
        <span className={`sl-badge ${photo.kind}`}>{kindLabel(photo)}</span>
        <b>{photo.name}</b>
      </div>
      <div className="sl-info-sub">{[fmtSize(photo.size), fmtDate(photo.modified)].filter(Boolean).join(' · ')}</div>
      <div className="sl-info-actions">
        <button className="sl-btn" onClick={p.onEdit}>
          {photo.kind === 'video' ? 'Play' : 'Edit'}
        </button>
        {photo.kind !== 'video' && (
          <button className="sl-btn sl-ghost" onClick={p.onView} title="See it full size before editing (Space)">
            View full size
          </button>
        )}
      </div>
      <div className="sl-flags" role="group" aria-label="Flag">
        <button className={shot.flag === 1 ? 'on p' : ''} onClick={() => p.onFlag(shot.flag === 1 ? 0 : 1)} aria-pressed={shot.flag === 1}>
          Pick <span className="key">P</span>
        </button>
        <button className={shot.flag === -1 ? 'on r' : ''} onClick={() => p.onFlag(shot.flag === -1 ? 0 : -1)} aria-pressed={shot.flag === -1}>
          Reject <span className="key">X</span>
        </button>
      </div>
      <div className="sl-info-h">File</div>
      <dl>
        <dt>Type</dt>
        <dd>{photo.kind === 'raw' ? `RAW · ${extensionOf(photo.name).toUpperCase()}` : extensionOf(photo.name).toUpperCase()}</dd>
        <dt>Size</dt>
        <dd>{fmtSize(photo.size) || '—'}</dd>
        <dt>Modified</dt>
        <dd>{fmtDate(photo.modified) || '—'}</dd>
        <dt>Folder</dt>
        <dd title={where}>{where || '—'}</dd>
      </dl>
      {camRows.length > 0 && (
        <>
          <div className="sl-info-h">Camera</div>
          <dl>
            {camRows.map(([k, v]) => (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd title={v}>{v}</dd>
              </Fragment>
            ))}
          </dl>
        </>
      )}
      <div className="sl-info-h">Edits</div>
      <dl>
        <dt>Status</dt>
        <dd>{edited ? 'Edited' : 'Not edited'}</dd>
        <dt>Saved in</dt>
        <dd title={write ? `${where}/${SIDECAR_DIR}` : undefined}>{write ? `${SIDECAR_DIR}/${sidecarName(photo.name)}` : 'this browser'}</dd>
        <dt>Exports</dt>
        <dd>{write ? `${EDITED_DIR}/` : 'downloads'}</dd>
      </dl>
    </div>
  )
}

function Svg({ d }: { d: string }) {
  return (
    <svg className="sl-svg" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}
