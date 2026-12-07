import { useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { SEG_GROUPS, partShape, type AreaMask, type MaskComponent, type MaskOp, type Radial } from '@shared/grade'
import { Icon } from '../Icon'
import { OP_COL, PART_UI, TOOL, Sv } from './MaskUi'
import { OP_GLYPH, SEG_PART_CHOICES, areaName, maskRows } from './Areas'

// ShotLab: the Layers model. Every area is made of pieces (Object, Tap, Brush...), and this is where they are all listed:
// the chips at the top of the photo and the Layers sheet read it, and the sheet edits it (op, hide, delete).

/** One piece of an area's mask as the Layers sheet and the chips show it. */
export interface LayerPiece {
  id: string
  /** The component ('erase' for the take-away strokes inside Brush) or the index of a part of a combined area. */
  at: MaskComponent | 'erase' | number
  name: string
  sub: string
  c: string
  d: string
  op: MaskOp
  first: boolean
  off: boolean
}

const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`
/** "Person", "Face, Hair", or "Parts" for the subject parts picked. */
function segName(m: AreaMask): string {
  const on = SEG_PART_CHOICES.filter((p) => SEG_GROUPS[p.id].every((c) => m.seg?.includes(c)))
  if (on.some((p) => p.id === 'person')) return 'Person'
  return on.length === 0 ? 'Parts' : on.length <= 2 ? on.map((p) => p.title).join(', ') : 'Parts'
}

/** The mask's pieces in the order they are drawn. Brush and its take-away strokes (Erase) are two pieces. */
export function layerPieces(m: AreaMask | undefined): LayerPiece[] {
  if (!m) return []
  const hid = new Set(m.hide ?? [])
  const out: LayerPiece[] = []
  for (const r of maskRows(m)) {
    const base = { id: r.id, at: r.at, op: r.op, first: false, off: typeof r.at === 'number' ? !!m.parts?.[r.at]?.off : hid.has(r.at) }
    switch (r.at) {
      case 'seg': out.push({ ...base, name: segName(m), sub: 'subject parts', c: TOOL.mseg.c, d: TOOL.mseg.d }); break
      case 'obj': out.push({ ...base, name: 'Object', sub: n(m.obj?.pts.length ?? 0, 'point', 'points'), c: TOOL.object.c, d: TOOL.object.d }); break
      case 'grad': out.push({ ...base, name: r.label, sub: 'a fade across the photo', c: TOOL.mgrad.c, d: TOOL.mgrad.d }); break
      case 'rad': out.push({ ...base, name: r.label, sub: 'a soft circle', c: TOOL.mrad.c, d: TOOL.mrad.d }); break
      case 'taps': out.push({ ...base, name: 'Tap', sub: n(m.taps?.length ?? 0, 'tap', 'taps'), c: TOOL.select.c, d: TOOL.select.d }); break
      case 'sky': out.push({ ...base, name: 'Sky', sub: 'the clear sky', c: PART_UI.sky.c, d: PART_UI.sky.d }); break
      case 'lum': out.push({ ...base, name: 'Brightness', sub: m.lum ? `${Math.round(m.lum.lo * 100)} to ${Math.round(m.lum.hi * 100)}` : 'a band', c: TOOL.mrange.c, d: TOOL.mrange.d }); break
      case 'col': out.push({ ...base, name: 'Colour', sub: 'near a picked colour', c: TOOL.mrange.c, d: TOOL.mrange.d }); break
      case 'paint': {
        const adds = (m.paint ?? []).filter((p) => !p.erase), cuts = (m.paint ?? []).length - adds.length
        const smart = adds.length > 0 && adds.every((p) => p.smart || p.edges), t = smart ? TOOL.smart : TOOL.paint
        if (adds.length) out.push({ ...base, name: smart ? 'Smart' : 'Brush', sub: n(adds.length, 'stroke', 'strokes'), c: t.c, d: t.d })
        // the strokes that take out are their own piece: always −
        if (cuts) out.push({ ...base, id: 'erase', at: 'erase', op: 'sub', off: hid.has('erase'), name: 'Erase', sub: n(cuts, 'stroke', 'strokes'), c: TOOL.erase.c, d: TOOL.erase.d })
        break
      }
      default: {
        // a part that is one radial or gradient (made by adding another) is listed as that shape
        const sh = partShape(m.parts![r.at])
        if (sh) out.push({ ...base, name: r.label, sub: sh === 'rad' ? 'a soft circle' : 'a fade across the photo', c: TOOL[sh === 'rad' ? 'mrad' : 'mgrad'].c, d: TOOL[sh === 'rad' ? 'mrad' : 'mgrad'].d })
        else out.push({ ...base, name: `Part ${r.at + 1}`, sub: 'part of a combined area', c: '#c79bff', d: TOOL.mseg.d })
      }
    }
  }
  if (out.length) out[0].first = out[0].at !== 'erase'
  return out
}

/** The mask with one piece switched off (or on again). */
export function toggleLayer(m: AreaMask, p: LayerPiece): AreaMask {
  if (typeof p.at === 'number') return { ...m, parts: m.parts?.map((x, i) => { if (i !== p.at) return x; const { off: _o, ...rest } = x; return p.off ? rest : { ...rest, off: true as const } }) }
  const hide = (m.hide ?? []).filter((k) => k !== p.at)
  if (!p.off) hide.push(p.at)
  const { hide: _h, ...rest } = m
  return hide.length ? { ...rest, hide } : rest
}

/** The mask without one piece. */
export function dropLayer(m: AreaMask, p: LayerPiece): AreaMask {
  if (typeof p.at === 'number') {
    const parts = m.parts?.filter((_, i) => i !== p.at)
    const { parts: _p, ...rest } = m
    return parts?.length ? { ...rest, parts } : rest
  }
  const { hide, ops, ...rest } = m
  const keep: AreaMask = { ...rest }
  if (p.at === 'erase' || p.at === 'paint') {
    // Brush and Erase share a list: take out only its own strokes
    const paint = (m.paint ?? []).filter((s) => (p.at === 'erase' ? !s.erase : !!s.erase))
    if (paint.length) keep.paint = paint
    else delete keep.paint
  } else delete keep[p.at]
  const o = { ...ops }
  if (p.at !== 'erase') delete o[p.at]
  const h = (hide ?? []).filter((k) => k !== p.at)
  if (Object.keys(o).length) keep.ops = o
  if (h.length) keep.hide = h
  return keep
}

const SUM: [keyof Radial, string][] = [['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['temp', 'Temp'], ['tint', 'Tint'], ['saturation', 'Saturation'], ['clarity', 'Clarity'], ['blur', 'Blur'], ['colour', 'Colour wash']]
/** "Exposure +0.4 · Temp +12": what an area changes, in one line. */
export function areaSummary(l: Radial): string {
  const bits = SUM.filter(([k]) => l[k]).map(([k, t]) => { const v = l[k] as number; return `${t} ${k === 'blur' || k === 'colour' ? Math.round(v) : v > 0 ? '+' : '−'}${k === 'blur' || k === 'colour' ? '' : k === 'exposure' ? Math.abs(v).toFixed(1) : Math.round(Math.abs(v))}` })
  if (l.look) bits.push('Look')
  const adj = l.adj ? Object.keys(l.adj).length : 0
  if (adj) bits.push(n(adj, 'more', 'more'))
  return bits.slice(0, 3).join(' · ') + (bits.length > 3 ? ` · +${bits.length - 3}` : '') || 'No adjustments yet'
}

const OPS: { op: MaskOp; word: string }[] = [{ op: 'add', word: 'add' }, { op: 'sub', word: 'subtract' }, { op: 'int', word: 'intersect' }]
const Eye = ({ off }: { off: boolean }) => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 20 20 4" />}
  </svg>
)

/** The Layers sheet's body: every area with its pieces nested underneath. */
export function LayersList(o: {
  locals: Radial[]
  sel: number | null
  /** The overlay colour (css) every area's dot wears. */
  dot: string
  full: boolean
  onArea: (i: number) => void
  onAreaEye: (i: number) => void
  onRename: (i: number, name: string) => void
  onInvert?: (i: number) => void
  onDuplicate: (i: number) => void
  onDelete: (i: number) => void
  onPiece: (i: number, p: LayerPiece) => void
  onPieceEye: (i: number, p: LayerPiece) => void
  onPieceOp: (i: number, p: LayerPiece, op: MaskOp) => void
  onPieceDelete: (i: number, p: LayerPiece) => void
  onNew: () => void
}) {
  const [menu, setMenu] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<number | null>(null)
  return (
    <div className="lyr">
      {o.locals.length === 0 && <p className="mp-note">No areas yet.</p>}
      {(() => {
      const one = (l: Radial, i: number): ReactNode => {
        const nm = areaName(l, i), pcs = layerPieces(l.mask), cur = o.sel === i
        return (
          <section key={i} className={`lyr-a ${cur ? 'cur' : ''} ${l.off ? 'off' : ''}`} aria-label={`Layers of ${nm}`}>
            <div className="lyr-h">
              {renaming === i ? (
                <form className="lyr-ren" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('n') ?? '').trim(); if (v) o.onRename(i, v); setRenaming(null) }}>
                  <input name="n" defaultValue={nm} ref={(el) => el?.focus({ preventScroll: true })} onBlur={(e) => e.currentTarget.form?.requestSubmit()} aria-label="Area name" />
                </form>
              ) : (
                <button className="lyr-main" onClick={() => o.onArea(i)} aria-pressed={cur} aria-label={`Select ${nm}`} data-clarity-unmask="true">
                  <i className="dot" style={{ background: o.dot }} />
                  <span className="nm">
                    <b>{nm}</b>
                    <small>{areaSummary(l)}</small>
                  </span>
                </button>
              )}
              <button className={`lyr-ic ${l.off ? 'is-off' : ''}`} onClick={() => o.onAreaEye(i)} aria-pressed={!l.off} aria-label={l.off ? `Show ${nm}` : `Hide ${nm}`}>
                <Eye off={!!l.off} />
              </button>
              <button className="lyr-ic" onClick={() => setMenu(menu === i ? null : i)} aria-expanded={menu === i} aria-label={`More for ${nm}`}>
                <Sv d="M5 12h.01M12 12h.01M19 12h.01" size={18} />
              </button>
            </div>
            {menu === i && (
              <motion.div className="ap-acts" initial={{ opacity: 0, transform: 'translateY(-4px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ duration: 0.16 }}>
                {o.onInvert && <button aria-pressed={!!l.invert} className={l.invert ? 'on' : ''} onClick={() => (setMenu(null), o.onInvert!(i))}>Outside</button>}
                <button onClick={() => (setMenu(null), setRenaming(i))}>Rename</button>
                <button disabled={o.full} onClick={() => (setMenu(null), o.onDuplicate(i))}>Duplicate</button>
                <button className="bad" onClick={() => (setMenu(null), o.onDelete(i))}>Delete</button>
              </motion.div>
            )}
            {pcs.length === 0 && <p className="lyr-none">{l.mask ? 'No pieces yet' : 'A soft circle'}</p>}
            {pcs.map((p) => (
              <div key={p.id} className={`lyr-p ${p.off ? 'off' : ''}`}>
                <button className="lyr-main" onClick={() => o.onPiece(i, p)} aria-label={`Edit ${p.name} in ${nm}`}>
                  <span className="sw" style={{ background: p.c }}>
                    <Sv d={p.d} size={15} />
                    <em className={p.op} style={{ background: OP_COL[p.op] }}>{OP_GLYPH[p.op]}</em>
                  </span>
                  <span className="nm">
                    <b>{p.name}</b>
                    <small>{p.sub}</small>
                  </span>
                </button>
                <button className={`lyr-ic ${p.off ? 'is-off' : ''}`} onClick={() => o.onPieceEye(i, p)} aria-pressed={!p.off} aria-label={p.off ? `Show ${p.name} in ${nm}` : `Hide ${p.name} in ${nm}`}>
                  <Eye off={p.off} />
                </button>
                <span className="modes" role="radiogroup" aria-label={`${nm}, ${p.name}: how it combines`}>
                  {OPS.map((x) => (
                    <button key={x.op} role="radio" aria-checked={p.op === x.op} aria-label={`${p.name} in ${nm}: ${x.word}`} className={`${x.op} ${p.op === x.op ? 'on' : ''}`} disabled={p.first || p.at === 'erase'} onClick={() => o.onPieceOp(i, p, x.op)}>
                      {OP_GLYPH[x.op]}
                    </button>
                  ))}
                </span>
                <button className="lyr-ic bad" onClick={() => o.onPieceDelete(i, p)} aria-label={`Delete ${p.name} from ${nm}`}>
                  <Icon name="close" size={12} />
                </button>
              </div>
            ))}
          </section>
        )
      }
      // the area being edited comes first, then the others under a divider
      const cur = o.sel !== null && o.locals[o.sel] ? o.sel : null
      const rest = o.locals.map((l, i) => [l, i] as const).filter(([, i]) => i !== cur)
      return cur === null ? o.locals.map(one) : (
        <>
          <p className="lyr-div">Editing</p>
          {one(o.locals[cur]!, cur)}
          {rest.length > 0 && <p className="lyr-div">Other areas</p>}
          {rest.map(([l, i]) => one(l, i))}
        </>
      )
      })()}
      <button className="ap-new" disabled={o.full} onClick={o.onNew}>
        <Icon name="plus" size={13} /> New area
      </button>
      <p className="mp-note">The first piece always adds. − and ∩ need a piece before them.</p>
    </div>
  )
}
