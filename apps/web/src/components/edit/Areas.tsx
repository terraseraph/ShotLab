import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { SEG, edgeMask, gridOf, hasShape, maskUsesSeg, partShape, prepare, radialMask, type AreaMask, type Base, type MaskComponent, type MaskOp, type Radial, type Recipe, type Sampler } from '@shared/grade'
import { GradeGL, shrinkWorking, type Working } from '../../grade/gl'
import { Icon } from '../Icon'
import { LOOKS, LOOK_GROUPS } from '@shared/looks'
import { HScroll } from './HScroll'
import { Slider } from './Slider'
import { PART_UI, TOOL } from './MaskUi'

// ShotLab: Areas in the new phone editor: what kind each is, its name, a small picture of its mask, and the sheet that
// lists them and starts new ones.

export type AreaKind = 'Radial' | 'Selection' | 'Brush' | 'Gradient' | 'Subject' | 'Combined' | 'Sky' | 'Range' | 'Object'
export const areaKind = (l: Radial): AreaKind => {
  const m = l.mask
  return !m ? 'Radial' : m.parts?.length && !m.parts.every((p) => partShape(p)) ? 'Combined' : hasShape(m, 'grad') ? 'Gradient' : m.seg?.length ? 'Subject' : m.obj && !m.taps?.length && !m.paint?.length ? 'Object' : m.sky && !m.taps?.length && !m.paint?.length ? 'Sky' : (m.lum || m.col) && !m.taps?.length && !m.paint?.length && !hasShape(m, 'rad') ? 'Range' : m.taps?.length ? 'Selection' : m.paint?.length || !hasShape(m, 'rad') ? 'Brush' : 'Radial'
}
/** "Brush 2": the next free number for that kind. */
export const nextAreaName = (kind: AreaKind, locals: Radial[]): string => `${kind} ${locals.filter((l) => areaKind(l) === kind).length + 1}`
export const areaName = (l: Radial, i: number): string => l.label || `${areaKind(l)} ${i + 1}`
const EDIT_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'temp', 'tint', 'saturation', 'clarity', 'blur', 'colour'] as const
export const areaEdits = (l: Radial): number =>
  EDIT_KEYS.filter((k) => l[k]).length + (l.look ? 1 : 0) + (l.adj ? Object.keys(l.adj).length : 0)

/** Small pictures of each area's mask (amber over the photo in grey), redrawn only when an area's shape changes. */
export function useMaskThumbs(locals: Radial[], sampler: { sample: Sampler; w: number; h: number } | null): string[] {
  const grid = useMemo(() => (sampler ? gridOf(sampler.sample, sampler.w, sampler.h, 72) : null), [sampler])
  const store = useRef<{ grid: typeof grid; map: Map<string, string> }>({ grid, map: new Map() })
  if (store.current.grid !== grid) store.current = { grid, map: new Map() }
  const cache = store.current.map
  return locals.map((l) => {
    if (!grid || typeof document === 'undefined') return ''
    const shape = { x: l.x, y: l.y, r: l.r, feather: l.feather, invert: l.invert, e: l.e, a: l.a, mask: l.mask, edges: l.edges, match: l.match, mc: l.mc }
    const key = JSON.stringify(shape) + (maskUsesSeg(l.mask) ? `:seg${SEG.ver}` : '')
    const hit = cache.get(key)
    if (hit) return hit
    const p = prepare({ local: [{ ...shape, exposure: 1 } as Radial] })
    const layer = p.locals[23] > 0.5 ? edgeMask(p, 0, grid) : null
    const c = document.createElement('canvas')
    c.width = grid.w
    c.height = grid.h
    const g = c.getContext('2d')!
    const im = g.createImageData(grid.w, grid.h)
    for (let j = 0; j < grid.w * grid.h; j++) {
      const x = j % grid.w, y = Math.floor(j / grid.w)
      const k = radialMask(p, 0, (x + 0.5) * (grid.W / grid.w), (y + 0.5) * (grid.H / grid.h), grid.W, grid.H) * (layer ? layer[j] / 255 : 1)
      const lum = Math.sqrt(Math.max(0, 0.3 * grid.rgb[j * 3] + 0.6 * grid.rgb[j * 3 + 1] + 0.1 * grid.rgb[j * 3 + 2])) * 150
      im.data.set([lum + (240 - lum) * k * 0.85, lum + (180 - lum) * k * 0.85, lum + (58 - lum) * k * 0.85, 255], j * 4)
    }
    g.putImageData(im, 0, 0)
    const url = c.toDataURL()
    if (cache.size > 200) cache.clear()
    cache.set(key, url)
    return url
  })
}

const KIND_ICON: Record<AreaKind, string> = {
  Radial: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z',
  Selection: 'M5 3l14 8-6 2-2 6z',
  Brush: 'M18 3l3 3-9 9-3-3zM9 15c-3 0-5 2-5 6 3 0 6-1 6-4',
  Gradient: 'M4 4h16v16H4zM4 9h16M4 14h16',
  Subject: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 21v-2a6 6 0 0 1 12 0v2',
  Combined: 'M9 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM15 10a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
  Sky: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  Range: 'M4 12h16M8 7v10M16 7v10',
  Object: 'M5 5h4M15 5h4M5 19h4M15 19h4M5 9v6M19 9v6M10 12h4'
}
const Svg = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)

/** How a new area is made: the nine tiles of the New area sheet, in the order they are shown. */
export type NewArea = 'subject' | 'smart' | 'brush' | 'select' | 'radial' | 'gradient' | 'sky' | 'object' | 'lum' | 'col'
export const NEW: { id: NewArea; title: string; text: string; c: string; d: string }[] = [
  { id: 'select', title: 'Tap', text: 'touch something and it fills out to its edges', c: TOOL.select.c, d: TOOL.select.d },
  { id: 'object', title: 'Object', text: 'AI outlines the thing you tap', c: TOOL.object.c, d: TOOL.object.d },
  { id: 'subject', title: 'Parts', text: 'person, face, skin, hair, clothes, background', c: TOOL.mseg.c, d: TOOL.mseg.d },
  { id: 'sky', title: 'Sky', text: 'finds a clear sky at the top', c: PART_UI.sky.c, d: PART_UI.sky.d },
  { id: 'smart', title: 'Smart brush', text: 'paint roughly, it keeps to one colour', c: TOOL.smart.c, d: TOOL.smart.d },
  { id: 'brush', title: 'Brush', text: 'paint the area exactly by hand', c: TOOL.paint.c, d: TOOL.paint.d },
  { id: 'radial', title: 'Radial', text: 'a soft circle or oval you move and resize', c: TOOL.mrad.c, d: TOOL.mrad.d },
  { id: 'gradient', title: 'Gradient', text: 'a straight fade (a sky, a floor)', c: TOOL.mgrad.c, d: TOOL.mgrad.d },
  { id: 'lum', title: 'Range', text: 'every dark, light or one-colour part', c: TOOL.mrange.c, d: TOOL.mrange.d }
]

/** The parts Select subject offers (SEG_GROUPS names). */
export const SEG_PART_CHOICES: { id: string; title: string; text: string }[] = [
  { id: 'person', title: 'Person', text: 'Everything but the background' },
  { id: 'skin', title: 'Skin', text: 'Face and body' },
  { id: 'body', title: 'Body skin', text: 'Arms, back, legs' },
  { id: 'face', title: 'Face', text: 'Face skin only' },
  { id: 'hair', title: 'Hair', text: 'Hair and beard' },
  { id: 'clothes', title: 'Clothes', text: 'What they wear' },
  { id: 'background', title: 'Background', text: 'Everything behind them' }
]

/** The Areas sheet: every area (pick, hide, rename) and a way to start a new one. */
export function AreaPicker(o: {
  locals: Radial[]
  sel: number | null
  thumbs: string[]
  newOnly: boolean
  full: boolean
  onPick: (i: number) => void
  onToggle: (i: number) => void
  onRename: (i: number, name: string) => void
  onEditMask: (i: number) => void
  /** Flips the area to its Outside (everything but it). */
  onInvert?: (i: number) => void
  /** The row whose ⋯ actions start open. */
  menuAt?: number | null
  onDuplicate: (i: number) => void
  onDelete: (i: number) => void
  onNew: (how: NewArea) => void
  /** Merges these areas (in the order picked) into one: the first keeps its adjustments, the masks are unioned. */
  onCombine: (picked: number[]) => void
  /** The subject segmenter: still loading, ready, or not available on this device / connection. */
  subject: 'loading' | 'ready' | 'failed'
}) {
  const [view, setView] = useState<'list' | 'new'>(o.newOnly ? 'new' : 'list')
  const [renaming, setRenaming] = useState<number | null>(null)
  // the tile touched in the New area sheet: a second tap on it (or Start) makes the area
  const [pick, setPick] = useState<NewArea>('select')
  // the row whose actions are open (⋯)
  const [menu, setMenu] = useState<number | null>(o.menuAt ?? null)
  // Combine: the areas ticked so far, in the order they were ticked (null: not combining)
  const [combining, setCombining] = useState<number[] | null>(null)
  if (view === 'new' || o.newOnly) {
    const cur = NEW.find((n) => n.id === pick)!
    const go = (n: NewArea): void => o.onNew(n)
    return (
      <div className="ap na">
        {!o.newOnly && (
          <button className="ap-back" onClick={() => setView('list')}>
            <Icon name="prev" size={13} /> Areas
          </button>
        )}
        <p className="na-say" role="status" key={pick}>
          <b>{cur.title}</b> · {pick === 'subject' && o.subject === 'loading' ? 'getting the AI model ready for the people parts…' : cur.text}
        </p>
        <div className="na-grid" role="radiogroup" aria-label="How to mark the area">
          {NEW.map((n, k) => (
            <motion.button key={n.id} className={`ap-tile ${pick === n.id ? 'on' : ''}`} role="radio" aria-checked={pick === n.id} onClick={() => (pick === n.id ? go(n.id) : setPick(n.id))} initial={{ opacity: 0, transform: 'translateY(8px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ delay: k * 0.03, duration: 0.2 }}>
              <span className="bub" style={{ background: `color-mix(in srgb, ${n.c} 17%, transparent)`, color: n.c }}>
                <Svg d={n.d} size={22} />
              </span>
              {n.title}
            </motion.button>
          ))}
        </div>
        <button className="na-go" onClick={() => go(pick)}>
          Start {cur.title.toLowerCase()}
        </button>
      </div>
    )
  }
  if (combining) {
    const first = combining[0]
    return (
      <div className="ap">
        <p className="ap-lead">
          Pick the areas to combine into one. {first !== undefined ? <><b>{areaName(o.locals[first], first)}</b> keeps its adjustments; the others' are dropped.</> : 'The first one you pick keeps its adjustments.'}
        </p>
        {o.locals.map((l, i) => {
          const at = combining.indexOf(i)
          return (
            <div key={i} className={`ap-row ${at >= 0 ? 'on' : ''}`}>
              <button className="ap-main" role="checkbox" aria-checked={at >= 0} aria-label={`Combine ${areaName(l, i)}`} onClick={() => setCombining(at >= 0 ? combining.filter((x) => x !== i) : [...combining, i])} data-clarity-unmask="true">
                {o.thumbs[i] ? <img src={o.thumbs[i]} alt="" /> : <span className="ap-noimg" />}
                <span className="ap-t">
                  <b>{areaName(l, i)}</b>
                  <small>
                    <Svg d={KIND_ICON[areaKind(l)]} size={11} /> {areaKind(l)}
                    {at === 0 ? ' · keeps its edits' : at > 0 ? ' · mask only' : ''}
                  </small>
                </span>
                <span className={`ap-check ${at >= 0 ? 'on' : ''}`} aria-hidden>{at >= 0 ? at + 1 : ''}</span>
              </button>
            </div>
          )
        })}
        <div className="ap-combine-b">
          <button className="ap-new" onClick={() => setCombining(null)}>Cancel</button>
          <button className="ap-new ap-go" disabled={combining.length < 2} onClick={() => (o.onCombine(combining), setCombining(null))}>
            Combine {combining.length >= 2 ? combining.length : ''}
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="ap">
      {o.locals.map((l, i) => {
        const k = areaEdits(l)
        return (
          <div key={i} className={`ap-row ${o.sel === i ? 'on' : ''} ${l.off ? 'off' : ''}`}>
            <button className="ap-main" onClick={() => o.onPick(i)} aria-label={`Edit ${areaName(l, i)}`} data-clarity-unmask="true">
              {o.thumbs[i] ? <img src={o.thumbs[i]} alt="" /> : <span className="ap-noimg" />}
              <span className="ap-t">
                {renaming === i ? null : <b>{areaName(l, i)}</b>}
                <small>
                  <Svg d={KIND_ICON[areaKind(l)]} size={11} /> {areaKind(l)} · {k ? `${k} ${k === 1 ? 'edit' : 'edits'}` : 'no edits yet'}
                </small>
              </span>
            </button>
            {renaming === i && (
              <form
                className="ap-rename"
                onSubmit={(e) => {
                  e.preventDefault()
                  const v = new FormData(e.currentTarget).get('n')
                  if (typeof v === 'string' && v.trim()) o.onRename(i, v.trim().slice(0, 40))
                  setRenaming(null)
                }}
              >
                <input name="n" defaultValue={areaName(l, i)} ref={(el) => el?.focus({ preventScroll: true })} onBlur={(e) => e.currentTarget.form?.requestSubmit()} aria-label="Area name" />
              </form>
            )}
            <button className={`ap-ic ${menu === i ? 'is-on' : ''}`} onClick={() => setMenu(menu === i ? null : i)} aria-expanded={menu === i} aria-label={`More for ${areaName(l, i)}`}>
              <Svg d="M5 12h.01M12 12h.01M19 12h.01" size={18} />
            </button>
            <button className={`ap-ic ${l.off ? 'is-off' : ''}`} onClick={() => o.onToggle(i)} aria-pressed={!l.off} aria-label={l.off ? `Show ${areaName(l, i)}` : `Hide ${areaName(l, i)}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                <circle cx="12" cy="12" r="3" />
                {l.off && <path d="M4 20 20 4" />}
              </svg>
            </button>
            {menu === i && (
              <motion.div className="ap-acts" initial={{ opacity: 0, transform: 'translateY(-4px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ duration: 0.16 }}>
                <button onClick={() => (setMenu(null), o.onEditMask(i))}>Edit mask</button>
                {o.onInvert && <button aria-pressed={!!l.invert} className={l.invert ? 'on' : ''} onClick={() => (setMenu(null), o.onInvert!(i))}>Outside</button>}
                <button onClick={() => (setMenu(null), setRenaming(i))}>Rename</button>
                <button disabled={o.full} onClick={() => (setMenu(null), o.onDuplicate(i))}>Duplicate</button>
                <button className="bad" onClick={() => (setMenu(null), o.onDelete(i))}>Delete</button>
              </motion.div>
            )}
          </div>
        )
      })}
      <button className="ap-new" disabled={o.full} onClick={() => setView('new')}>
        <Icon name="plus" size={13} /> New area
      </button>
      {o.locals.length >= 2 && (
        <button className="ap-new ap-combine" onClick={() => (setMenu(null), setCombining(o.sel !== null ? [o.sel] : []))}>
          <Svg d={KIND_ICON.Combined} size={14} /> Combine areas…
        </button>
      )}
    </div>
  )
}

/** Building a mask: the bottom bar becomes Cancel / undo / redo / Done (nothing else can be picked meanwhile). */
export function MaskBar(o: { onCancel: () => void; onDone: () => void; onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean }) {
  return (
    <motion.div className="imb-maskbar" initial={{ opacity: 0, transform: 'translateY(12px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ type: 'spring', visualDuration: 0.25, bounce: 0.1 }}>
      <button onClick={o.onCancel}>Cancel</button>
      <span className="mid">
        <button className="ic" onClick={o.onUndo} disabled={!o.canUndo} aria-label="Undo the last mask step">
          <Svg d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" size={18} />
        </button>
        <button className="ic" onClick={o.onRedo} disabled={!o.canRedo} aria-label="Redo the mask step">
          <Svg d="m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" size={18} />
        </button>
      </span>
      <button className="done" onClick={o.onDone}>
        <Icon name="check" size={14} /> Done
      </button>
    </motion.div>
  )
}

/** Building a mask: what's being built, where the Whole photo / Areas switch was. */
export const MaskTitle = ({ name, away }: { name: string; away?: boolean }) => (
  <motion.div className={`im-masktitle ${away ? 'away' : ''}`} initial={{ opacity: 0, transform: 'translate(-50%, -6px)' }} animate={{ opacity: 1, transform: 'translate(-50%, 0px)' }} transition={{ duration: 0.2 }}>
    <b>{name}</b> · mask
  </motion.div>
)

/** The mask's tools in one row, and (sub) the active tool's modes in one more. */
export const MaskTools = ({ children, sub, card }: { children: ReactNode; sub?: ReactNode; card?: ReactNode }) => (
  <div className="imb-rt">
    <div className="imb-rt-row">{children}</div>
    {sub && <div className="imb-rt-row imb-rt-sub">{sub}</div>}
    {card}
  </div>
)

/** One piece of a mask that can join the rest: a component (Tap, Radial...) or one part of a combined area. */
export interface MaskRow { id: string; label: string; op: MaskOp; first: boolean; at: MaskComponent | number }
const COMP_LABEL: Record<MaskComponent, string> = { seg: 'Parts', obj: 'Object', grad: 'Gradient', rad: 'Radial', taps: 'Tap', paint: 'Brush', sky: 'Sky', lum: 'Luminance', col: 'Colour' }
export const isRange = (k: MaskComponent | number): boolean => k === 'lum' || k === 'col'
/** The mask's pieces in the order they're drawn (what the first, then each later one, does to what's there). */
export function maskRows(m: AreaMask | undefined): MaskRow[] {
  if (!m) return []
  const rows: Omit<MaskRow, 'op' | 'first'>[] = []
  const comp = (k: MaskComponent): void => { if (m[k] && (k === 'sky' || k === 'obj' || k === 'lum' || k === 'col' || k === 'grad' || k === 'rad' || (m[k] as unknown[]).length)) rows.push({ id: k, label: COMP_LABEL[k], at: k }) }
  comp('seg'); comp('obj'); comp('grad')
  m.parts?.forEach((p, i) => { const sh = partShape(p); rows.push({ id: `p${i}`, label: sh ? COMP_LABEL[sh] : `Part ${i + 1}`, at: i }) })
  comp('rad'); comp('taps'); comp('paint'); comp('sky'); comp('lum'); comp('col')
  // more than one radial (or gradient): number them in draw order
  for (const w of ['Radial', 'Gradient']) { const k = rows.filter((r) => r.label === w); if (k.length > 1) k.forEach((r, n) => (r.label = `${w} ${n + 1}`)) }
  return rows.map((r, n) => ({ ...r, first: n === 0, op: n === 0 ? 'add' : typeof r.at === 'number' ? m.parts?.[r.at]?.op ?? 'add' : m.ops?.[r.at] ?? (isRange(r.at) ? 'int' : 'add') }))
}
/** The mask with one piece's op changed (add is the absence of one, except for ranges, which default to intersect). */
export function setRowOp(m: AreaMask, r: MaskRow, op: MaskOp): AreaMask {
  if (typeof r.at === 'number') return { ...m, parts: m.parts?.map((p, i) => { if (i !== r.at) return p; const { op: _o, ...rest } = p; return op === 'add' ? rest : { ...rest, op } }) }
  const ops = { ...m.ops, [r.at]: op }
  if (op === 'add' && !isRange(r.at)) delete ops[r.at]
  const { ops: _o, ...rest } = m
  return Object.keys(ops).length ? { ...rest, ops } : rest
}
export const OP_GLYPH: Record<MaskOp, string> = { add: '+', sub: '−', int: '∩' }
export const OP_NAME: Record<MaskOp, string> = { add: 'Add', sub: 'Subtract', int: 'Intersect' }
export const nextOp = (o: MaskOp): MaskOp => (o === 'add' ? 'sub' : o === 'sub' ? 'int' : 'add')

/** Desktop: a segmented Add / Subtract / Intersect for each piece of the mask (the first always adds). */
export function MaskCombine({ rows, onOp }: { rows: MaskRow[]; onOp: (r: MaskRow, op: MaskOp) => void }) {
  if (rows.length < 2) return null
  return (
    <div className="ar-comb" role="group" aria-label="How each part of the mask combines">
      {rows.map((r) => (
        <div key={r.id} className="ar-comb-r">
          <span>{r.label}</span>
          <div className="seg" role="radiogroup" aria-label={`${r.label}: how it combines`}>
            {(['add', 'sub', 'int'] as const).map((o) => (
              <button key={o} role="radio" aria-checked={r.op === o} className={r.op === o ? 'on' : ''} disabled={r.first} onClick={() => onOp(r, o)} title={r.first ? 'The first part always adds' : OP_NAME[o]}>
                {OP_NAME[o]}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/** The part of the photo an area covers (0..1, x0 y0 x1 y1), with room around it: where its look previews crop to. */
function areaBox(l: Radial, W: number, H: number): [number, number, number, number] {
  const long = Math.max(W, H), m = l.mask
  let x0: number, y0: number, x1: number, y1: number
  if (m?.grad || m?.seg?.length || m?.obj || m?.parts?.length || m?.sky || m?.lum || m?.col) [x0, y0, x1, y1] = [0, 0, 1, 1]
  else if (m) {
    const rr = m.rad ? m.rad.r * (m.rad.e ?? 1) : 0
    const pts: [number, number][] = [...(m.taps ?? []).map(([x, y]): [number, number] => [x, y]), ...(m.paint ?? []).flatMap((p) => p.pts), ...(m.rad ? [[m.rad.x - rr, m.rad.y - rr], [m.rad.x + rr, m.rad.y + rr]] as [number, number][] : [])]
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), pad = 0.12
    ;[x0, y0, x1, y1] = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad]
  } else {
    const R = l.r * (l.e ?? 1) * long
    ;[x0, y0, x1, y1] = [l.x - R / W, l.y - R / H, l.x + R / W, l.y + R / H]
  }
  // a square on the photo, at least a third of its long edge
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, side = Math.max((x1 - x0) * W, (y1 - y0) * H, long / 3)
  const hw = side / 2 / W, hh = side / 2 / H
  return [Math.max(0, cx - hw), Math.max(0, cy - hh), Math.min(1, cx + hw), Math.min(1, cy + hh)]
}

/** A look for just this area: each look previewed on the area, None, and how strong. */
export function AreaLooks({ area, index, recipe, work, base, onLook }: { area: Radial; index: number; recipe: Recipe; work: Working | null; base: Base; onLook: (look: Radial['look'] | undefined) => void }) {
  const cur = area.look
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const glRef = useRef<{ gl: GradeGL; canvas: HTMLCanvasElement } | null>(null)
  const small = useMemo(() => (work ? shrinkWorking(work, 320) : null), [work])
  useEffect(
    () => () => {
      glRef.current?.gl.dispose()
      glRef.current = null
    },
    []
  )
  // redrawn when the photo's edit or this area's shape changes, not when its own look does
  const others: Recipe = { ...recipe, local: recipe.local?.map((l, j) => (j === index ? { ...l, look: undefined } : l)) }
  const key = JSON.stringify(others)
  useEffect(() => {
    if (!small) return
    let live = true
    const t = setTimeout(() => {
      if (!glRef.current) {
        const canvas = document.createElement('canvas')
        try {
          glRef.current = { gl: new GradeGL(canvas), canvas }
        } catch {
          return
        }
      }
      const { gl, canvas } = glRef.current
      gl.setImage(small)
      const [bx0, by0, bx1, by1] = areaBox(area, small.width, small.height)
      const out: Record<string, string> = {}
      const queue = LOOKS.filter((l) => l.id !== 'natural')
      const crop = document.createElement('canvas')
      crop.width = crop.height = 96
      const step = (): void => {
        if (!live) return
        for (let n = 0; n < 4 && queue.length; n++) {
          const lk = queue.shift()!
          const rc: Recipe = { ...others, local: others.local?.map((l, j) => (j === index ? { ...l, look: { id: lk.id, k: cur?.k ?? 100, rc: lk.recipe } } : l)) }
          gl.draw(prepare(rc, base))
          crop.getContext('2d')!.drawImage(canvas, bx0 * canvas.width, by0 * canvas.height, (bx1 - bx0) * canvas.width, (by1 - by0) * canvas.height, 0, 0, 96, 96)
          out[lk.id] = crop.toDataURL('image/jpeg', 0.8)
        }
        setThumbs((c) => ({ ...c, ...out }))
        if (queue.length) requestAnimationFrame(step)
      }
      step()
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [small, key, base])
  return (
    <div className="al">
      <p className="ap-lead">
        A look inside <b>{area.label || 'this area'}</b> only. The rest of the photo keeps its own.
      </p>
      <button className={`al-none ${!cur ? 'on' : ''}`} onClick={() => onLook(undefined)}>
        No look
      </button>
      {LOOK_GROUPS.map((g) => {
        const ls = LOOKS.filter((l) => l.group === g.id && l.id !== 'natural')
        if (!ls.length) return null
        return (
          <div key={g.id} className="al-g">
            <h4>{g.title}</h4>
            <HScroll className="al-row">
              {ls.map((l) => (
                <button key={l.id} className={`al-card ${cur?.id === l.id ? 'on' : ''}`} onClick={() => onLook({ id: l.id, k: cur?.k ?? 100, rc: l.recipe })} title={l.description} data-clarity-unmask="true">
                  {thumbs[l.id] ? <img src={thumbs[l.id]} alt="" /> : <span className="al-ph" />}
                  <span>{l.name}</span>
                </button>
              ))}
            </HScroll>
          </div>
        )
      })}
      {cur && (
        <div className="al-k">
          <Slider label={`${LOOKS.find((l) => l.id === cur.id)?.name ?? 'Look'} strength`} value={cur.k} min={0} max={100} reset={100} fmt={(v) => `${Math.round(v)}%`} onChange={(k) => onLook({ ...cur, k })} />
        </div>
      )}
    </div>
  )
}
