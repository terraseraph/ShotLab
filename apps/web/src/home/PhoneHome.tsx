import { useEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion, type TargetAndTransition, type Transition } from 'motion/react'
import './phone-home.css'
import * as recents from '../lab/recents'
import type { RecentFolder, RecentPhoto } from '../lab/recents'
import { idb } from '../lab/idb'
import { factsKey, type Facts } from '../lab/facts'
import type { Marks } from '../lab/marks'
import { filterShots, useCriteria, type Filterable } from '../lab/filters'
import { addToAlbum, createAlbum, removeFromAlbum, useAlbums } from '../lab/albums'
import { Albums, FilterButton } from '../components/filter/Filter'
import { NewAlbumRow } from '../components/filter/NewAlbumRow'

// ShotLab: the phone start screen. Recent photos as a gallery (an empty light table before there are any);
// the gallery picker is a big Add photos button in the thumb zone, with Files (for RAW) beside it. Phones get no folders,
// cloud or ShotDrop here: the system photo picker already reaches the whole gallery.
// The gallery is a square-cell grid over the recents with rating / flag / edited badges, a sort control, the shared
// filter (as a bottom sheet) and an Albums tab.

interface Props {
  onMedia: () => void
  onPick: () => void
  onOpen: (r: RecentFolder | RecentPhoto) => void
}

const PRIVACY = 'Decoding, editing and export all run on this device: your photos are never uploaded to ShotLab.'
const GHOSTS = ['#2f3a4d,#171b24', '#5b4128,#1e1610', '#27403a,#121a18', '#4a3350,#1a1320', '#3b3b3b,#161616', '#5a4a1e,#1a1508', '#243a52,#10161e', '#503030,#1c1111', '#2f4a3a,#121c16']
const press: Transition = { type: 'spring', visualDuration: 0.2, bounce: 0.3 }

/** One recent photo with what the gallery knows about it (rating, flag, camera facts, edited). `id` is its place in the recents list. */
interface Item extends Filterable {
  photo: RecentPhoto
  key: string | undefined
  edited: boolean
}

type Sort = 'recent' | 'captured' | 'rating'

/** The stable key of a recent: stored with it, or (older copies) rebuilt the way a picked file's key is. */
const keyFor = (p: RecentPhoto): string | undefined => p.mkey ?? (p.copy ? `marks:picked:/${p.name}:${p.copy.size}:${p.copy.modified}` : undefined)

const mb = (n: number): string => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.round(n / (1 << 20))} MB`)

export function PhoneHome({ onMedia, onPick, onOpen }: Props) {
  const [list, setList] = useState<{ folders: RecentFolder[]; photos: RecentPhoto[] } | null>(null)
  const reload = (): void => void recents.list().then(setList)
  useEffect(reload, [])
  const reduce = useReducedMotion()
  const [tab, setTab] = useState<'photos' | 'albums'>('photos')
  const [sort, setSort] = useState<Sort>('recent')
  const [crit, setCrit] = useCriteria()
  const albums = useAlbums()
  const [picking, setPicking] = useState(false)
  const [sel, setSel] = useState<Set<number>>(new Set())
  const [naming, setNaming] = useState(false) // the new-album name row is open
  const [known, setKnown] = useState<Map<string, { m?: Marks; f?: Facts; e: boolean }>>(new Map())

  // Ratings, flags, camera facts and edit badges were saved by the editor under each photo's key; read them for the grid.
  useEffect(() => {
    if (!list) return
    let live = true
    void Promise.all(
      list.photos.map(async (p) => {
        const k = keyFor(p)
        if (!k) return null
        const [m, f, e] = await Promise.all([idb.get<Marks>(k), idb.get<Facts>(factsKey(k)), idb.get<boolean>('edited:' + k)])
        return [k, { m, f, e: !!e }] as const
      })
    ).then((r) => live && setKnown(new Map(r.flatMap((x) => (x ? [x] : [])))))
    return () => {
      live = false
    }
  }, [list])

  const items: Item[] = useMemo(
    () =>
      (list?.photos ?? []).map((photo, id) => {
        const key = keyFor(photo)
        const k = key ? known.get(key) : undefined
        return { id, photo, key, edited: !!k?.e, rating: k?.m?.rating ?? 0, flag: k?.m?.flag ?? 0, camera: k?.f?.camera ?? null, lens: k?.f?.lens ?? null, iso: k?.f?.iso ?? null, capturedAt: k?.f?.at ?? photo.at }
      }),
    [list, known]
  )
  const shown = useMemo(() => {
    const albumKeys = crit.album ? new Set(albums.find((a) => a.id === crit.album)?.keys) : null
    const f = filterShots(items, crit, { edited: (s) => items[s.id]!.edited, keyOf: (s) => items[s.id]!.key, albumKeys })
    const by = (g: (i: Item) => number): Item[] => [...f].sort((a, b) => g(b) - g(a) || b.photo.at - a.photo.at)
    return sort === 'captured' ? by((i) => i.capturedAt) : sort === 'rating' ? by((i) => i.rating) : f
  }, [items, crit, sort, albums])
  const present = useMemo(() => new Set(items.flatMap((i) => i.key ?? [])), [items])
  const chosenKeys = [...sel].flatMap((i) => items[i]?.key ?? [])
  const used = (list?.photos ?? []).reduce((n, p) => n + (p.copy?.size ?? 0), 0)

  const rise = (i: number, from: number): { initial: TargetAndTransition; animate: TargetAndTransition; transition: Transition } => ({
    initial: reduce ? { opacity: 0 } : { opacity: 0, transform: `translateY(${from}px)` },
    animate: reduce ? { opacity: 1 } : { opacity: 1, transform: 'translateY(0px)' },
    transition: { duration: reduce ? 0.2 : 0.55, ease: [0.22, 1, 0.36, 1], delay: reduce ? 0 : 0.06 + i * 0.07 }
  })

  if (!list) return null
  const { folders, photos } = list
  const any = folders.length + photos.length > 0
  const toggle = (id: number): void =>
    setSel((s) => {
      const n = new Set(s)
      if (!n.delete(id)) n.add(id)
      return n
    })
  const toAlbum = (v: string): void => {
    if (v === '+') {
      setNaming(true)
      return
    }
    if (v) addToAlbum(v, chosenKeys)
    setSel(new Set())
  }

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
          <div className="ph-tabs" role="tablist" aria-label="Gallery">
            {(['photos', 'albums'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                {t === 'photos' ? 'Photos' : 'Albums'}
              </button>
            ))}
          </div>
          {tab === 'albums' && (
            <div className="ph-albums" data-ph="albums">
              <Albums c={crit} present={present} onPick={(album) => (setCrit({ ...crit, album }), album && setTab('photos'))} />
            </div>
          )}
          {tab === 'photos' && photos.length > 0 && (
            <div className="ph-tools">
              <label className="ph-sort">
                <span>Sort</span>
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort photos">
                  <option value="recent">Recent</option>
                  <option value="captured">Capture date</option>
                  <option value="rating">Rating</option>
                </select>
              </label>
              <FilterButton items={items} present={present} sheet />
              <button
                className={`ph-sel ${picking ? 'on' : ''}`}
                aria-pressed={picking}
                onClick={() => {
                  setPicking(!picking)
                  setSel(new Set())
                }}
              >
                {picking ? 'Done' : 'Select'}
              </button>
            </div>
          )}
          {tab === 'photos' && picking && (
            <div className="ph-bar">
              <strong>{sel.size} selected</strong>
              {naming ? (
                <NewAlbumRow onSave={(name) => (createAlbum(name, chosenKeys), setNaming(false), setSel(new Set()))} onCancel={() => setNaming(false)} />
              ) : (
              <select value="" disabled={!chosenKeys.length} aria-label="Add selection to album" onChange={(e) => toAlbum(e.target.value)}>
                <option value="">Add to album…</option>
                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
                <option value="+">New album…</option>
              </select>
          )}
              {crit.album && (
                <button
                  disabled={!chosenKeys.length}
                  onClick={() => {
                    removeFromAlbum(crit.album!, chosenKeys)
                    setSel(new Set())
                  }}
                >
                  Remove
                </button>
              )}
            </div>
          )}
          {tab === 'photos' && photos.length > 0 && shown.length === 0 && <p className="ph-none">Nothing matches this filter.</p>}
          {tab === 'photos' && shown.length > 0 && (
            <div className="ph-grid" data-ph="grid">
              {shown.map((it, i) => (
                <motion.button
                  key={it.photo.id}
                  className={`ph-gcell ${sel.has(it.id) ? 'chosen' : ''}`}
                  onClick={() => (picking ? toggle(it.id) : onOpen(it.photo))}
                  aria-label={`${picking ? 'Select' : 'Open'} ${it.photo.name}`}
                  aria-pressed={picking ? sel.has(it.id) : undefined}
                  data-clarity-unmask="true"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.9)', filter: 'brightness(2)' }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, transform: 'scale(1)', filter: 'brightness(1)' }}
                  transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1], delay: 0.12 + Math.min(i, 11) * 0.045 }}
                  whileTap={{ scale: 0.96 }}
                >
                  <Thumb photo={it.photo} />
                  {it.flag !== 0 && <i className={`ph-flag ${it.flag === 1 ? 'pick' : 'rej'}`}>{it.flag === 1 ? 'Pick' : 'Reject'}</i>}
                  {it.edited && <i className="ph-ed" role="img" aria-label="Edited" />}
                  {it.rating > 0 && <i className="ph-stars">★{it.rating}</i>}
                </motion.button>
              ))}
            </div>
          )}
          <div className="ph-foot">
            <button className="ph-clear" onClick={() => void recents.clear().then(reload)}>
              Clear recents
            </button>
            {used > 0 && (
              <small data-ph="storage">
                {mb(used)} of {mb(recents.COPY_BUDGET)} kept on this device
              </small>
            )}
          </div>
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
  return url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <b className="ph-kind">{photo.name.split('.').pop()?.toUpperCase()}</b>
}
