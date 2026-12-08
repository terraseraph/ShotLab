import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { addShape, centreColour, hasShape, partShape, MAX_AREA_PAINT, MAX_AREA_TAPS, MAX_LOCAL, MAX_SPOTS, MAX_STROKE_PATHS, MAX_STROKES, planSpot, snapSpot, type AreaMask, type AreaObj, type AreaPaint, type AreaRad, type AreaTap, type Radial, type Recipe, type Sampler, type Spot, type Stroke } from '@shared/grade'
import { Icon } from '../Icon'
import { Slider } from './Slider'
import { touches } from './gesture'
import { areaKind, nextAreaName } from './Areas'
import { affineOf, type GeoView } from '@shotlab/grade/geometry'
import { SAM_ID } from '../../lab/ai/sam-model'

export type Sel = { kind: 'local' | 'spot' | 'stroke'; i: number } | null
/** select / paint / erase build a selected area (the selected one, or a new one): tap to flood, brush in, brush out.
 *  mrad / mgrad / mseg add a radial, a gradient or subject parts to the mask being built. */
export type Adding = 'radial' | 'spot' | 'dodge' | 'burn' | 'select' | 'paint' | 'erase' | 'gradient' | 'mrad' | 'mgrad' | 'mseg' | 'mrange' | 'mobj' | 'mhand' | null
/** How the next mask stroke paints: smart (keeps to colours like its start), edges (doesn't cross an edge from its path),
 *  and the sensitivity it gets (new taps get it too). */
export interface MaskSmart { smart: boolean; edges: boolean; sens: number }
/** A tap or a stroke of the mask being built, picked to adjust its own sensitivity. */
/** (the Hand tool also picks object points, radials and gradients: for those two i is 0 and pi is the part that holds it, none for the area's own rad / grad) */
export type MaskItem = { kind: 'tap' | 'paint' | 'obj' | 'rad' | 'grad'; i: number; pi?: number }
/** The mask a radial / gradient lives in: the area's own (no pi) or its part pi (what "another radial" makes). */
export const slotOf = (m: AreaMask | undefined, pi?: number): AreaMask | undefined => (pi === undefined ? m : m?.parts?.[pi])
export const setSlot = (m: AreaMask | undefined, pi: number | undefined, f: (s: AreaMask) => AreaMask): AreaMask => (pi === undefined ? f(m ?? {}) : { ...m, parts: m?.parts?.map((q, k) => (k === pi ? f(q) : q)) })
/** Every radial or gradient of a mask with where it lives (pi: its part, none for the area's own). */
export const shapesOf = <K extends 'rad' | 'grad'>(m: AreaMask, kind: K): [NonNullable<AreaMask[K]>, number | undefined][] => [
  ...(m[kind] ? [[m[kind], undefined] as [NonNullable<AreaMask[K]>, undefined]] : []),
  ...(m.parts ?? []).flatMap((q, k) => (partShape(q) === kind ? [[q[kind], k] as [NonNullable<AreaMask[K]>, number]] : []))
]
/** size % of long edge, strength 0..100, soft 0..100; marks: draw the dodge & burn strokes over the photo. */
export interface Brush { size: number; strength: number; soft: number; marks?: boolean }

// ShotLab: a touch screen (handles get bigger)
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

// ---------------------------------------------------------------- panel

interface PanelProps {
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
  sel: Sel
  setSel: (s: Sel) => void
  adding: Adding
  setAdding: (a: Adding) => void
  brush: Brush
  setBrush: (b: Brush) => void
  /** Reads the working image, for heal source search. */
  sampler: { sample: Sampler; w: number; h: number } | null
  /** Optional: the AI retouch section (Edit's AI edit covers it now). */
  aiReady?: boolean
  aiBusy?: boolean
  reason?: string | null
  onAi?: (note: string, passes: number) => void
  /** Locals are edited in the Areas tool: leave them out here. */
  noLocal?: boolean
}

const PASSES_KEY = 'shotdrop.edit.passes'

/** Retouch tab: AI retouch, radials, spot fixes, dodge & burn, and the selected tool's settings. */
export function RetouchPanel(p: PanelProps) {
  const [note, setNote] = useState('')
  const [passes, setPasses] = useState(() => {
    try {
      return Math.min(3, Math.max(1, Number(localStorage.getItem(PASSES_KEY)) || 2))
    } catch {
      return 2
    }
  })
  const locals = p.recipe.local ?? []
  const spots = p.recipe.spots ?? []
  const strokes = p.recipe.strokes ?? []
  const setLocal = (i: number, patch: Partial<Radial>): void =>
    p.update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i ? { ...l, ...patch } : l)) }))
  const setSpot = (i: number, patch: Partial<Spot>): void =>
    p.update((r) => ({ ...r, spots: (r.spots ?? []).map((s, j) => (j === i ? { ...s, ...patch } : s)) }))
  const remove = (kind: 'local' | 'spots' | 'strokes', i: number): void => {
    p.update((r) => ({ ...r, [kind]: ((r[kind] as unknown[]) ?? []).filter((_, j) => j !== i) }))
    p.setSel(null)
  }
  const sl = p.sel?.kind === 'local' ? locals[p.sel.i] : undefined
  const sp = p.sel?.kind === 'spot' ? spots[p.sel.i] : undefined
  const st = p.sel?.kind === 'stroke' ? strokes[p.sel.i] : undefined
  const brushing = p.adding === 'dodge' || p.adding === 'burn'

  const item = (kind: Sel extends null ? never : NonNullable<Sel>['kind'], i: number, label: string, dot: string, listKey: 'local' | 'spots' | 'strokes') => (
    <button key={`${kind}${i}`} className={`rt-item ${p.sel?.kind === kind && p.sel.i === i ? 'on' : ''}`} onClick={() => p.setSel({ kind, i })}>
      <span className={`rt-dot ${dot}`} />
      <span className="rt-label">{label}</span>
      <span
        className={`rt-eye ${((p.recipe[listKey] as { off?: boolean }[] | undefined)?.[i]?.off) ? 'off' : ''}`}
        role="button"
        aria-label="Show or hide"
        title="Show / hide"
        onClick={(e) => {
          e.stopPropagation()
          p.update((r) => ({ ...r, [listKey]: ((r[listKey] as { off?: boolean }[]) ?? []).map((x, j) => (j === i ? { ...x, off: !x.off } : x)) }))
        }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </span>
      <span className="rt-x" role="button" aria-label="Remove" onClick={(e) => { e.stopPropagation(); remove(listKey, i) }}><Icon name="close" size={11} /></span>
    </button>
  )

  return (
    <div className="rt">
      {p.onAi && <section className="ep-ai rt-ai">
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={600} placeholder="What should AI fix? e.g. “soften the background, fill the missing paint on the wall” (optional)" aria-label="Retouch request" />
        <div className="rt-ai-row">
          <button className="tb primary ep-ai-go" disabled={!p.aiReady || p.aiBusy} onClick={() => p.onAi?.(note, passes)} title={p.aiReady ? 'AI places vignette, radials, spot fixes and dodge & burn' : 'Add an AI key under Adjust first'}>
            {p.aiBusy ? <><span className="spin dark" /> Retouching…</> : <><Icon name="edit" size={14} /> AI retouch</>}
          </button>
          <div className="seg rt-passes" role="radiogroup" aria-label="AI passes" title="Passes: after the first, AI reviews its own result and corrects it">
            {[1, 2, 3].map((n) => (
              <button
                key={n}
                role="radio"
                aria-checked={passes === n}
                className={passes === n ? 'on' : ''}
                onClick={() => {
                  setPasses(n)
                  try {
                    localStorage.setItem(PASSES_KEY, String(n))
                  } catch {
                    /* not remembered */
                  }
                }}
              >
                {n}×
              </button>
            ))}
          </div>
        </div>
        <AnimatePresence>{p.reason && <motion.p className="ep-reason" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{p.reason}</motion.p>}</AnimatePresence>
      </section>}

      <div className={`rt-tools ${p.noLocal ? 'three' : 'four'}`}>
        {!p.noLocal && (
          <button className={`tb ${p.adding === 'radial' ? 'on' : ''}`} disabled={locals.length >= MAX_LOCAL} onClick={() => p.setAdding(p.adding === 'radial' ? null : 'radial')}>
            <Icon name="plus" size={13} /> Local
          </button>
        )}
        <button className={`tb ${p.adding === 'spot' ? 'on' : ''}`} disabled={spots.length >= MAX_SPOTS} onClick={() => p.setAdding(p.adding === 'spot' ? null : 'spot')}>
          <Icon name="plus" size={13} /> Spot fix
        </button>
        <button className={`tb ${p.adding === 'dodge' ? 'on' : ''}`} disabled={strokes.length >= MAX_STROKES} onClick={() => p.setAdding(p.adding === 'dodge' ? null : 'dodge')} title="Brush to lighten">
          <span className="rt-sw dodge" /> Dodge
        </button>
        <button className={`tb ${p.adding === 'burn' ? 'on' : ''}`} disabled={strokes.length >= MAX_STROKES} onClick={() => p.setAdding(p.adding === 'burn' ? null : 'burn')} title="Brush to darken">
          <span className="rt-sw burn" /> Burn
        </button>
      </div>
      {p.adding === 'radial' && <p className="rt-hint">Click the photo to place a local adjustment.</p>}
      {p.adding === 'spot' && <p className="rt-hint">Click a mark or blemish. ShotDrop finds a matching patch nearby.</p>}
      {brushing && (
        <div className="rt-props">
          <p className="rt-hint">Paint on the photo to {p.adding === 'dodge' ? 'lighten' : 'darken'}. Each stroke can be removed below.</p>
          <Slider label="Brush size" value={p.brush.size} min={0.5} max={15} step={0.5} reset={3} fmt={(v) => `${v}%`} onChange={(v) => p.setBrush({ ...p.brush, size: v })} />
          <Slider label="Strength" value={p.brush.strength} min={5} max={100} reset={30} onChange={(v) => p.setBrush({ ...p.brush, strength: v })} />
          <Slider label="Softness" value={p.brush.soft} min={0} max={100} reset={60} onChange={(v) => p.setBrush({ ...p.brush, soft: v })} />
        </div>
      )}
      {(brushing || strokes.length > 0) && (
        <label className="rt-check rt-marks" title="Hide the stroke lines to judge the effect; a selected stroke still shows">
          <input type="checkbox" checked={p.brush.marks !== false} onChange={(e) => p.setBrush({ ...p.brush, marks: e.target.checked })} />
          Show dodge &amp; burn marks <span className="key">M</span>
        </label>
      )}

      <div className="rt-list">
        {!p.noLocal && locals.map((l, i) => item('local', i, l.label || `Local ${i + 1}`, 'radial', 'local'))}
        {spots.map((s, i) => item('spot', i, `${s.mode === 'fill' ? 'Fill' : 'Heal'} ${i + 1}`, 'spot', 'spots'))}
        {strokes.map((s, i) => item('stroke', i, `${s.amount > 0 ? 'Dodge' : 'Burn'} ${i + 1}`, s.amount > 0 ? 'dodge' : 'burn', 'strokes'))}
        {(p.noLocal || !locals.length) && !spots.length && !strokes.length && <p className="lk-empty">{p.noLocal ? 'No retouching yet. Add a spot fix or dodge & burn. Areas (Areas tool) change parts of the photo.' : 'No local edits yet. Add a radial, spot fix or dodge & burn, or ask AI.'}</p>}
        {strokes.length > 1 && (
          <button className="tb rt-clear" onClick={() => { p.update((r) => ({ ...r, strokes: [] })); p.setSel(null) }}>
            Clear all dodge & burn
          </button>
        )}
      </div>

      {sl && p.sel && (
        <div className="rt-props">
          <Slider label="Exposure" value={sl.exposure ?? 0} min={-3} max={3} step={0.05} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`} onChange={(v) => setLocal(p.sel!.i, { exposure: v })} />
          <Slider label="Temp" value={sl.temp ?? 0} track="linear-gradient(90deg,#4a7fd4,#d8d8d8,#e3b23c)" onChange={(v) => setLocal(p.sel!.i, { temp: v })} />
          <Slider label="Tint" value={sl.tint ?? 0} track="linear-gradient(90deg,#4caf6a,#d8d8d8,#c255c9)" onChange={(v) => setLocal(p.sel!.i, { tint: v })} />
          <Slider label="Saturation" value={sl.saturation ?? 0} onChange={(v) => setLocal(p.sel!.i, { saturation: v })} />
          <div className="rt-colour">
            <span className="ep-swatch" style={{ background: sl.colour ? `hsl(${sl.hue ?? 30} 70% 55%)` : 'var(--panel-3)' }} />
            <span>Colour wash</span>
          </div>
          <Slider label="Hue" value={sl.hue ?? 30} min={0} max={360} reset={30} track="linear-gradient(90deg,hsl(0 70% 50%),hsl(60 70% 50%),hsl(120 70% 50%),hsl(180 70% 50%),hsl(240 70% 50%),hsl(300 70% 50%),hsl(360 70% 50%))" fmt={(v) => `${Math.round(v)}°`} onChange={(v) => setLocal(p.sel!.i, { hue: v, colour: sl.colour || 25 })} />
          <Slider label="Amount" value={sl.colour ?? 0} min={0} max={100} onChange={(v) => setLocal(p.sel!.i, { colour: v, hue: sl.hue ?? 30 })} />
          <Slider label="Clarity" value={sl.clarity ?? 0} onChange={(v) => setLocal(p.sel!.i, { clarity: v })} />
          <Slider label="Blur" value={sl.blur ?? 0} min={0} max={100} onChange={(v) => setLocal(p.sel!.i, { blur: v })} />
          <Slider label="Size" value={Math.round(sl.r * 100)} min={1} max={100} reset={20} fmt={(v) => `${v}%`} onChange={(v) => setLocal(p.sel!.i, { r: v / 100 })} />
          <Slider label="Feather" value={sl.feather ?? 50} min={0} max={100} reset={50} onChange={(v) => setLocal(p.sel!.i, { feather: v })} />
          <Slider
            label="Stretch"
            value={sl.e ?? 1}
            min={1}
            max={8}
            step={0.05}
            reset={1}
            fmt={(v) => (v <= 1.02 ? 'Round' : `${v.toFixed(1)}×`)}
            onChange={(v) => setLocal(p.sel!.i, v <= 1.02 ? { e: undefined, a: undefined } : { e: v })}
          />
          {(sl.e ?? 1) > 1.02 && (
            <Slider label="Angle" value={sl.a ?? 0} min={-90} max={90} reset={0} fmt={(v) => `${Math.round(v)}°`} onChange={(v) => setLocal(p.sel!.i, { a: v })} />
          )}
          <label className="rt-check">
            <input type="checkbox" checked={!!sl.invert} onChange={(e) => setLocal(p.sel!.i, { invert: e.target.checked })} /> Apply outside the circle
          </label>
        </div>
      )}
      {sp && p.sel && (
        <div className="rt-props">
          <div className="seg rt-mode" role="radiogroup" aria-label="Spot fix mode">
            <button role="radio" aria-checked={sp.mode !== 'fill'} className={sp.mode !== 'fill' ? 'on' : ''} onClick={() => setSpot(p.sel!.i, { mode: undefined })} title="Copy a matching nearby patch (textured areas)">Heal</button>
            <button role="radio" aria-checked={sp.mode === 'fill'} className={sp.mode === 'fill' ? 'on' : ''} onClick={() => setSpot(p.sel!.i, { mode: 'fill' })} title="Paint in from the surroundings (walls, sky, plain fabric)">Smooth fill</button>
          </div>
          <Slider
            label="Size"
            value={Math.round(sp.r * 1000)}
            min={3}
            max={80}
            reset={15}
            fmt={(v) => `${(v / 10).toFixed(1)}%`}
            onChange={(v) => setSpot(p.sel!.i, { r: v / 1000 })}
          />
          <Slider
            label="Stretch"
            value={sp.e ?? 1}
            min={1}
            max={8}
            step={0.05}
            reset={1}
            fmt={(v) => (v <= 1.02 ? 'Round' : `${v.toFixed(1)}×`)}
            onChange={(v) => setSpot(p.sel!.i, v <= 1.02 ? { e: undefined, a: undefined } : { e: v })}
          />
          {(sp.e ?? 1) > 1.02 && (
            <Slider label="Angle" value={sp.a ?? 0} min={-90} max={90} reset={0} fmt={(v) => `${Math.round(v)}°`} onChange={(v) => setSpot(p.sel!.i, { a: v })} />
          )}
          {sp.mode !== 'fill' && (
            <>
              <button className="tb rt-find" disabled={!p.sampler} onClick={() => p.sampler && setSpot(p.sel!.i, planSpot(sp, p.sampler.w, p.sampler.h, p.sampler.sample))}>
                <Icon name="refresh" size={13} /> Find a better source
              </button>
              <p className="rt-hint">Or drag the dashed outline to choose where the patch comes from. Drag the blue dot on the spot to stretch it into an oval.</p>
            </>
          )}
        </div>
      )}
      {st && p.sel && (
        <div className="rt-props">
          <Slider
            label="Strength"
            value={Math.abs(st.amount)}
            min={5}
            max={100}
            reset={30}
            onChange={(v) => p.update((r) => ({ ...r, strokes: (r.strokes ?? []).map((s, j) => (j === p.sel!.i ? { ...s, amount: Math.sign(s.amount) * v } : s)) }))}
          />
          <Slider
            label="Softness"
            value={st.soft ?? 60}
            min={0}
            max={100}
            reset={60}
            onChange={(v) => p.update((r) => ({ ...r, strokes: (r.strokes ?? []).map((s, j) => (j === p.sel!.i ? { ...s, soft: v } : s)) }))}
          />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- overlay on the photo

interface OverlayProps {
  /** Working image size, for the aspect ratio. */
  w: number
  h: number
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
  sel: Sel
  setSel: (s: Sel) => void
  adding: Adding
  setAdding: (a: Adding) => void
  brush: Brush
  sampler: { sample: Sampler; w: number; h: number } | null
  /** Show outlines only while the pointer is over the photo. */
  auto?: boolean
  /** Preview zoom (the overlay is scaled with the photo): handles are drawn this much smaller to stay the same on screen. */
  zoom?: number
  /** The new phone editor: small dot handles, a label by the thumb while dragging. */
  slim?: boolean
  /** Select object: the model is still finding the outline of the last point (a ring pulses on it). */
  objWait?: boolean
  /** The photo is shown cropped / straightened (the preview's geometry): the handles follow it. Null: the whole photo. */
  geo?: GeoView | null
  /** A local or spot is being moved or resized (null when let go): the editor highlights what it affects. */
  onActive?: (a: { kind: 'local' | 'spot'; i: number } | null) => void
  /** The new phone editor: only the areas (locals), or only the retouch items (spots, strokes). */
  only?: 'areas' | 'retouch'
  /** Building an area's mask: only that area's markers show (none at all while a new area has no pieces yet). */
  building?: boolean
  /** Touches on the photo go through (to the swipe gestures); only the handles take them. */
  pass?: boolean
  /** Mask mode: how the next stroke paints; the picked tap or stroke, and picking one (a tap on its dot or marker). */
  maskSmart?: MaskSmart
  maskItem?: MaskItem | null
  onMaskItem?: (it: MaskItem | null) => void
  /** Range mask, Colour tab: a tap on the photo picks the target colour (0..1 of the photo). */
  onPickColour?: (x: number, y: number) => void
  /** Radial tool with Match colour on: a tap on the photo picks the colour (onPickColour) instead of adding a radial. */
  matchPick?: boolean
  /** Select object: a tap adds an inside point (true) or an outside one (false); Alt / Shift always makes it outside; a drag draws a box. */
  objAdd?: boolean
}

/** off: moving a point on a touch screen, it keeps this offset (overlay px) from the finger instead of hiding under it. */
/** g0 / g1 / gmid: a gradient's start, end, or both; g is the gradient when the drag began and (ix, iy) where it began (0..1). */
/** rad: the handle is the radial inside the area's mask, not the area's own circle. */
type Drag = { rad?: boolean; dot?: boolean; pi?: number; what: 'center' | 'edge' | 'inner' | 'spot' | 'source' | 'stretch' | 'size' | 'g0' | 'g1' | 'gmid' | 'tap' | 'obj'; ti?: number; kind: 'local' | 'spot'; i: number; x0: number; y0: number; live: boolean; off?: { x: number; y: number }; g?: [number, number, number, number]; ix?: number; iy?: number; fresh?: boolean }
type Grab = Omit<Drag, 'x0' | 'y0' | 'live' | 'g' | 'ix' | 'iy' | 'fresh'>

// A finger must travel this far (px) before a handle moves: a tap only selects.
const DEADZONE = 8
// A tap commits on lift only if the finger stayed within this many px of where it went down.
const TAP_SLOP = 10
const deg = (r: number): number => Math.round((r * 180) / Math.PI)
/** Folds an angle into -90..90 (an oval turned 180 degrees is the same oval). */
/** The point on an oval (centre, size R, stretch E, turned rad) in the screen direction th. */
const onOval = (cx: number, cy: number, R: number, E: number, rad: number, th: number): [number, number] => {
  const ph = th - rad, t = R / Math.hypot(Math.cos(ph) / E, Math.sin(ph))
  return [cx + t * Math.cos(th), cy + t * Math.sin(th)]
}
// A radial's handles: colour, the icon (24 grid) and the name shown while held
const RH: Record<string, { c: string; n: string; d: string }> = {
  pin: { c: '#ffaa5a', n: 'Move', d: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3' },
  edge: { c: '#ffd34d', n: 'Size', d: 'M4 12h16M4 12l4-4M4 12l4 4M20 12l-4-4M20 12l-4 4' },
  stretch: { c: '#9fd0ff', n: 'Stretch & turn', d: 'M12 4v16M12 4l-4 4M12 4l4 4M12 20l-4-4M12 20l4-4' },
  inner: { c: '#c79bff', n: 'Feather', d: 'M5 19c8 0 14-6 14-14-8 0-14 6-14 14z' }
}
const fold = (a: number): number => ((((a + 90) % 180) + 180) % 180) - 90

/** Handles for the radials, spot fixes and dodge & burn strokes, drawn over the photo where object-fit: contain puts it. */
export function RetouchOverlay(o: OverlayProps) {
  const box = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ cw: 0, ch: 0 })
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [live, setLive] = useState<[number, number][] | null>(null)
  const drag = useRef<Drag | null>(null)
  const painting = useRef<[number, number][] | null>(null)
  // Select object: where the press began (photo 0..1 and screen px), and the box being dragged
  const objDrag = useRef<{ x: number; y: number; cx: number; cy: number; out: boolean } | null>(null)
  const [objLive, setObjLive] = useState<[number, number, number, number] | null>(null)
  // One finger is provisional until it lifts: a tap (one on the photo that deselects, or one that adds something) commits on
  // pointerup if it stayed put (TAP_SLOP) and no second finger came; a stroke or a handle drag shows live, and is dropped
  // or put back as it was (`undo`) when a second finger lands anywhere (that is a pinch / pan). None of it is undoable.
  const tapOff = useRef<{ id: number; x: number; y: number } | null>(null)
  const pend = useRef<{ id: number; x: number; y: number; run: () => void } | null>(null)
  const pick = useRef<(() => void) | null>(null)
  const undo = useRef<{ rc: Recipe; sel: Sel; adding: Adding } | null>(null)
  const cancelAll = useRef(() => {})
  cancelAll.current = (): void => {
    painting.current = null
    setLive(null)
    objDrag.current = null
    setObjLive(null)
    tapOff.current = pend.current = pick.current = null
    clearTimeout(holdT.current)
    const u = undo.current
    if (drag.current && u) (o.update(() => u.rc), o.setSel(u.sel), o.setAdding(u.adding))
    if (drag.current?.live) o.onActive?.(null)
    undo.current = drag.current = null
    heldId.current = null
    setHeld(null)
    setTip(null)
  }
  useEffect(() => touches.onPair(() => cancelAll.current()), [])
  // A painting session: drags with the same tool and brush go into one stroke (a new tool or brush setting starts the next).
  const session = useRef<{ i: number; key: string } | null>(null)
  const bkey = `${o.adding}|${o.brush.size}|${o.brush.strength}|${o.brush.soft}`
  useEffect(() => {
    session.current = null
  }, [o.adding])
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null)
  const holdT = useRef(0)
  // the dodge or burn stroke just painted: its marks show for a moment, so a stroke is seen to have landed
  const [flash, setFlash] = useState<number | null>(null)
  useEffect(() => {
    if (flash === null) return
    const t = setTimeout(() => setFlash(null), 900)
    return () => clearTimeout(t)
  }, [flash])
  // Where each item's size handle sits (screen radians): it stays where the thumb left it.
  const [hang, setHang] = useState<Record<string, number>>({})
  // The radial handle under a finger (its class): it grows with its icon and name until let go.
  const [held, setHeld] = useState<string | null>(null)
  // (only that finger's lift or cancel lets it go: a stray pointerup, or a small wobble, must not shrink it mid-hold)
  const heldId = useRef<number | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ cw: el.clientWidth, ch: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // The handles are drawn in the photo's own space (source pixels at display scale, `vw` x `vh`), inside a group whose
  // transform places that space on screen: through the crop, rotation and flips when the preview shows them. The scale
  // is the same either way, so sizes and angles in the recipe need no conversion.
  const g = o.geo ?? null
  const a = g ? g.w / g.h : o.w / o.h
  const dw = size.cw / size.ch > a ? size.ch * a : size.cw
  const dh = dw / a
  const ox = (size.cw - dw) / 2, oy = (size.ch - dh) / 2
  const k = dw / (g ? g.w : o.w)
  const vw = o.w * k, vh = o.h * k
  const long = Math.max(vw, vh)
  const X = (x: number): number => x * vw
  const Y = (y: number): number => y * vh
  // Screen = M * (photo space). Without geometry it's a plain offset; with it, the inverse of the preview's output -> source map.
  const M = ((): [number, number, number, number, number, number] => {
    // no geometry, or not measured yet (the first render has a 0-size box: dividing by it gave NaN matrices)
    if (!g || !vw || !vh) return [1, 0, 0, 1, ox, oy]
    // Lens distortion is not part of this flat fit (it is near-identity around the middle, but a strong setting leaves
    // handles off by a few percent toward the corners): ponytail: use lensMap per handle if that ever matters.
    const m = affineOf(g.m), A = m[0], D = m[1], B = m[3], E = m[4], C = m[6], F = m[7], det = A * E - B * D || 1
    const ia = E / det, ib = -B / det, id = -D / det, ie = A / det, ic = (B * F - E * C) / det, jf = (D * C - A * F) / det
    return [(dw * ia) / vw, (dh * id) / vw, (dw * ib) / vh, (dh * ie) / vh, ox + dw * ic, oy + dh * jf]
  })()
  // The overlay is CSS-scaled with the photo when zoomed: client pixels -> its own layout pixels.
  const local = (e: React.PointerEvent): { x: number; y: number } => {
    const r = box.current!.getBoundingClientRect(), k = r.width / (size.cw || r.width)
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }
  }
  const toImg = (e: React.PointerEvent): { x: number; y: number } => fromLocal(local(e))
  /** Overlay px -> the photo's 0..1, and back. */
  const toLocal = (x: number, y: number): { x: number; y: number } => ({ x: M[0] * X(x) + M[2] * Y(y) + M[4], y: M[1] * X(x) + M[3] * Y(y) + M[5] })
  const fromLocal = (p: { x: number; y: number }): { x: number; y: number } => {
    const [ma, mb, mc, md, me, mf] = M, det = ma * md - mc * mb || 1
    const qx = p.x - me, qy = p.y - mf
    return { x: ((md * qx - mc * qy) / det) / vw, y: ((ma * qy - mb * qx) / det) / vh }
  }
  // ShotLab: finger-sized handles on touch screens
  const hs = (COARSE ? 1.9 : 1) / Math.max(1, o.zoom ?? 1)
  const zf = Math.max(1, o.zoom ?? 1)
  /** A handle: a small dot with a finger-sized invisible target in the new phone editor, the classic round handle otherwise. */
  const handle = (x: number, y: number, cls: string, g: Grab, r: number, title?: string) =>
    o.slim && RH[cls] ? (
      // a radial's handle: small, coloured and iconed at rest; under a finger it springs up with its name above
      <g className={`hd rh ${held === cls ? 'big' : ''}`} style={{ ['--c' as string]: RH[cls].c }} onPointerDown={(e) => { heldId.current = e.pointerId; setHeld(cls); start(g)(e) }}>
        <circle cx={x} cy={y} r={24 / zf} className="hd-hit" />
        <g className="rh-b" style={{ transform: `translate(${x}px, ${y}px) scale(${(held === cls ? 2.9 : 1) / zf})` }}>
          <circle r={9} className={`${cls} rh-dot`} />
          <g transform="translate(-5 -5) scale(0.4167)" className="rh-ic"><path d={RH[cls].d} /></g>
        </g>
        <g className="rh-lb-w" style={{ transform: `translate(${x}px, ${y}px) scale(${1 / zf})` }}>
          <g className="rh-lb"><rect x={-(RH[cls].n.length * 3.6 + 9)} y={-58} width={RH[cls].n.length * 7.2 + 18} height={22} rx={8} /><text y={-42.5} textAnchor="middle">{RH[cls].n}</text></g>
        </g>
      </g>
    ) : o.slim ? (
      <g className="hd" onPointerDown={start(g)}>
        <circle cx={x} cy={y} r={20 / zf} className="hd-hit" />
        <circle cx={x} cy={y} r={(cls === 'pin' ? 5 : 4.5) / zf} className={cls} />
      </g>
    ) : (
      <circle cx={x} cy={y} r={r * hs} className={cls} onPointerDown={start(g)}>
        {title && <title>{title}</title>}
      </circle>
    )
  // The thumb label stays inside the photo's frame (it would be cut off at the sides).
  const tipX = (t: { x: number; text: string }): number => {
    const hw = (t.text.length * 3.9 + 16) / zf
    return Math.min(Math.max(t.x, hw), size.cw - hw)
  }
  const brushing = o.adding === 'dodge' || o.adding === 'burn' || o.adding === 'paint' || o.adding === 'erase'
  // the selected area being built (select / paint / erase add to it), if it's a selected area
  const building = o.sel?.kind === 'local' && o.recipe.local?.[o.sel.i]?.mask ? o.sel.i : null
  const setArea = (i: number, f: (l: Radial) => Radial): void => o.update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i ? f(l) : l)) }))
  /** What a handle moves: a local or spot, or (rad) the radial in a local's mask. */
  const shapeOf = (kind: 'local' | 'spot', i: number, rad?: boolean, pi?: number): (Radial | Spot | AreaRad) | undefined =>
    kind === 'spot' ? o.recipe.spots?.[i] : rad ? slotOf(o.recipe.local?.[i]?.mask, pi)?.rad : o.recipe.local?.[i]
  const patchShape = (kind: 'local' | 'spot', i: number, rad: boolean | undefined, patch: Partial<Radial & Spot>, pi?: number): void => {
    if (rad) return setArea(i, (l) => (slotOf(l.mask, pi)?.rad ? { ...l, mask: setSlot(l.mask, pi, (q) => ({ ...q, rad: { ...q.rad!, ...(patch as Partial<AreaRad>) } })) } : l))
    const list = kind === 'local' ? 'local' : 'spots'
    o.update((rc) => ({ ...rc, [list]: ((rc[list] as Spot[]) ?? []).map((x2, j) => (j === i ? { ...x2, ...patch } : x2)) }))
  }
  const newArea = (l: Radial): void => {
    if ((o.recipe.local?.length ?? 0) >= MAX_LOCAL) return
    // a new area starts with no adjustment (the red mask shows where it is) and a name for its kind
    const named = { ...l, label: l.label ?? nextAreaName(areaKind(l), o.recipe.local ?? []) }
    o.update((r) => ({ ...r, local: [...(r.local ?? []), named] }))
    o.setSel({ kind: 'local', i: o.recipe.local?.length ?? 0 })
  }
  const plan = (s: Spot, keepSource = false): Spot => (o.sampler && s.mode !== 'fill' ? { ...s, ...planSpot(s, o.sampler.w, o.sampler.h, o.sampler.sample, keepSource) } : s)

  const tipAt = (e: React.PointerEvent, text: string): void => {
    if (!text) return setTip(null)
    const p = local(e)
    setTip({ x: p.x, y: p.y, text })
  }

  /** A radial's ring, feather ring and handles: an area's own circle, or (rad) the radial inside its mask. */
  const radialG = (l: AreaRad, i: number, on: boolean, rad?: boolean, pi?: number) => {
    const R = l.r * long, E = l.e ?? 1, ang = l.a ?? 0, ra = (ang * Math.PI) / 180, ca = Math.cos(ra), sa = Math.sin(ra)
    const cx = X(l.x), cy = Y(l.y), inner = 1 - (l.feather ?? 50) / 100
    const g = (what: Drag['what']): Grab => ({ what, kind: 'local', i, ...(rad ? { rad } : {}), ...(pi !== undefined ? { pi } : {}) })
    const oval = (k: number, cls: string, d?: Grab) => (
      <ellipse cx={cx} cy={cy} rx={R * E * k} ry={R * k} transform={`rotate(${ang} ${cx} ${cy})`} className={cls} onPointerDown={d ? start(d) : undefined} />
    )
    const [ex, ey] = onOval(cx, cy, R, E, ra, hang[`local${i}${rad ? 'r' : ''}${pi ?? ''}`] ?? ra + Math.PI / 2)
    return (
      <g key={rad ? `r${pi ?? ''}` : `l${i}`} className={`rt-radial ${on ? 'on' : ''} ${rad && o.maskItem?.kind === 'rad' && o.maskItem.pi === pi ? 'picked' : ''} ${!rad && (l as Radial).invert ? 'inv' : ''}`}>
        {oval(1, 'ring')}
        {oval(1, 'hit', g('center'))}
        {(l.feather ?? 50) > 0 && oval(inner, 'feather')}
        {on && handle(cx - R * E * inner * ca, cy - R * E * inner * sa, 'inner', g('inner'), 5, 'Drag to set where the effect fades out (feather)')}
        {handle(cx, cy, 'pin', g('center'), on ? 7 : 5)}
        {on && handle(cx + R * E * ca, cy + R * E * sa, 'stretch', g('stretch'), 6, 'Drag to stretch into an oval and turn it')}
        {on && handle(ex, ey, 'edge', g('edge'), 6, 'Drag to change the size')}
      </g>
    )
  }

  /** A radial that is not the active one: just a small centre dot (a 44 px hit area); a tap makes it the active one, a drag moves it. */
  const radDot = (l: AreaRad, i: number, pi?: number) => (
    <g key={`r${pi ?? ''}`} className="hd rt-pick rt-pickrad" onPointerDown={start({ what: 'center', kind: 'local', i, rad: true, dot: true, ...(pi !== undefined ? { pi } : {}) })}>
      <circle cx={X(l.x)} cy={Y(l.y)} r={22 / zf} className="hd-hit" />
      <circle cx={X(l.x)} cy={Y(l.y)} r={6 / zf} className="pk" />
      <circle cx={X(l.x)} cy={Y(l.y)} r={2 / zf} className="pk-s" />
    </g>
  )
  /** The Radial tool on empty photo: a new circle there (the area's own radial if it has none), now the picked one. */
  const addRadial = (b: number, x: number, y: number): void => {
    const m0 = o.recipe.local?.[b]?.mask ?? {}, m1 = addShape(m0, 'rad', { x, y, r: 0.2, feather: 60, edges: true, ...(o.sampler ? { match: 30, mc: centreColour(o.sampler.sample, o.sampler.w, o.sampler.h, x, y) } : {}) })
    if (m1 === m0) return
    setArea(b, (l) => ({ ...l, mask: m1 }))
    o.onMaskItem?.({ kind: 'rad', i: 0, pi: hasShape(m0, 'rad') ? m1.parts!.length - 1 : undefined })
  }
  const down = (e: React.PointerEvent): void => {
    if (touches.active()) return // a second finger (or the one left after a pinch): the stage zooms, nothing here starts
    undo.current = { rc: o.recipe, sel: o.sel, adding: o.adding }
    /** A tap that adds something: done on lift, if the finger stayed put and no second one came. */
    const later = (run: () => void): void => void (pend.current = { id: e.pointerId, x: e.clientX, y: e.clientY, run })
    const { x, y } = toImg(e)
    if (brushing) {
      if (x < 0 || x > 1 || y < 0 || y > 1) return
      painting.current = [[clamp01(x), clamp01(y)]]
      setLive(painting.current)
      box.current?.setPointerCapture(e.pointerId)
      return
    }
    if (!o.adding) {
      tapOff.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      return
    }
    if (o.adding === 'mhand') return // (the stage pans; only the markers take a touch)
    if (o.adding === 'gradient') {
      if ((o.recipe.local?.length ?? 0) >= MAX_LOCAL) return
      // it may start a little off the photo (a sky fading in from above the frame)
      const gx = Math.min(1.5, Math.max(-0.5, x)), gy = Math.min(1.5, Math.max(-0.5, y))
      const g: [number, number, number, number] = [gx, gy, gx, gy]
      newArea({ x: clamp01(gx), y: clamp01(gy), r: 0.2, feather: 0, mask: { grad: g } })
      drag.current = { what: 'g1', kind: 'local', i: o.recipe.local?.length ?? 0, x0: e.clientX, y0: e.clientY, live: true, g, ix: gx, iy: gy, fresh: true }
      box.current?.setPointerCapture(e.pointerId)
      o.setAdding(null)
      return
    }
    if (o.adding === 'mrange') {
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) later(() => o.onPickColour?.(x, y))
      return
    }
    if (o.adding === 'mgrad' || o.adding === 'mrad' || o.adding === 'mseg') {
      // adding to the mask being built: a drag lays a new gradient, a tap puts the radial there; subject parts are chips
      if (building === null || o.adding === 'mseg') return
      if (o.adding === 'mrad') return x < 0 || x > 1 || y < 0 || y > 1 ? undefined : later(() => (o.matchPick ? o.onPickColour?.(x, y) : addRadial(building, x, y)))
      // (it may start a little off the photo, as a new gradient area can) an empty-photo drag always lays a new gradient
      const gx = Math.min(1.5, Math.max(-0.5, x)), gy = Math.min(1.5, Math.max(-0.5, y)), g: [number, number, number, number] = [gx, gy, gx, gy]
      const m0 = o.recipe.local?.[building]?.mask ?? {}, m1 = addShape(m0, 'grad', g)
      if (m1 === m0) return
      const pi = hasShape(m0, 'grad') ? m1.parts!.length - 1 : undefined
      o.onActive?.({ kind: 'local', i: building })
      o.onMaskItem?.({ kind: 'grad', i: 0, pi })
      setArea(building, (l) => ({ ...l, mask: m1 }))
      drag.current = { what: 'g1', kind: 'local', i: building, ...(pi !== undefined ? { pi } : {}), x0: e.clientX, y0: e.clientY, live: true, g, ix: gx, iy: gy }
      box.current?.setPointerCapture(e.pointerId)
      return
    }
    if (x < 0 || x > 1 || y < 0 || y > 1) return
    if (o.adding === 'mobj') {
      objDrag.current = { x, y, cx: e.clientX, cy: e.clientY, out: !o.objAdd || e.altKey || e.shiftKey }
      box.current?.setPointerCapture(e.pointerId)
      return
    }
    if (o.adding === 'select') {
      // each tap adds to the area being built (or starts one); select stays on until Done
      // it carries the sensitivity set now, and is picked (the strip's Sensitivity is its own)
      const t: AreaTap = o.maskSmart ? [x, y, o.maskSmart.sens] : [x, y]
      later(() => {
        if (building !== null) setArea(building, (l) => ({ ...l, mask: { ...l.mask, taps: [...(l.mask?.taps ?? []), t].slice(-MAX_AREA_TAPS) } }))
        else newArea({ x, y, r: 0.2, feather: 30, mask: { taps: [t], sens: 50 } })
        o.onMaskItem?.({ kind: 'tap', i: building !== null ? Math.min(MAX_AREA_TAPS, (o.recipe.local?.[building]?.mask?.taps?.length ?? 0) + 1) - 1 : 0 })
      })
      return
    }
    if (o.adding === 'radial') {
      // Match colour is on by default (like Snapseed's control points): the local keeps to things like what's under it.
      later(() => {
        const mc = o.sampler ? centreColour(o.sampler.sample, o.sampler.w, o.sampler.h, x, y) : undefined
        o.update((r) => ({ ...r, local: [...(r.local ?? []), { x, y, r: 0.2, feather: 60, ...(o.slim ? { label: nextAreaName('Radial', r.local ?? []) } : { exposure: 0.3 }), ...(mc && { match: 50, mc }) }] }))
        o.setSel({ kind: 'local', i: o.recipe.local?.length ?? 0 })
        o.setAdding(null)
      })
    } else if (o.adding === 'spot') {
      later(() => {
        // Snap onto the mark under the click (and size to it); heal where the surroundings are busy, else fill.
        const sn = o.sampler ? snapSpot({ x, y, r: 0.012 }, o.sampler.w, o.sampler.h, o.sampler.sample, 0.015) : { x, y, r: 0.015, busy: true, found: false }
        const s = plan({ x: sn.x, y: sn.y, r: sn.r, sx: sn.x, sy: sn.y, mode: sn.busy ? undefined : 'fill' })
        o.update((r) => ({ ...r, spots: [...(r.spots ?? []), s] }))
        o.setSel({ kind: 'spot', i: o.recipe.spots?.length ?? 0 })
        o.setAdding(null)
      })
    }
  }

  const start = (d: Grab) => (e: React.PointerEvent): void => {
    // While placing a tool, clicks on existing ones fall through to the photo: a spot can go inside a radial.
    // (A selection's tap dots are the exception: they're moved, or held to remove, while selecting.)
    // The Hand tool grabs the markers of the area being built; no other tool does (a touch there always adds).
    const hand = o.adding === 'mhand'
    const own = (hand && (d.what === 'tap' || d.what === 'obj' || d.rad || d.what === 'g0' || d.what === 'g1' || d.what === 'gmid')) || (o.adding === 'mrad' && d.rad) || (o.adding === 'mgrad' && (d.what === 'g0' || d.what === 'g1' || d.what === 'gmid'))
    if ((brushing || o.adding) && !own) return
    e.stopPropagation()
    if (touches.active()) return
    undo.current = { rc: o.recipe, sel: o.sel, adding: o.adding }
    // (picking the marker waits for the lift, or for the drag to start: a second finger lands first when it is a pinch)
    pick.current = hand
      ? () => o.onMaskItem?.(d.what === 'tap' || d.what === 'obj' ? { kind: d.what, i: d.ti ?? 0 } : d.rad ? { kind: 'rad', i: 0, pi: d.pi } : { kind: 'grad', i: 0, pi: d.pi })
      : own
        ? () => o.onMaskItem?.(d.rad ? { kind: 'rad', i: 0, pi: d.pi } : { kind: 'grad', i: 0, pi: d.pi })
        : null
    const p0 = toImg(e), am = d.kind === 'local' ? o.recipe.local?.[d.i]?.mask : undefined
    const tp = d.ti === undefined ? undefined : d.what === 'tap' ? am?.taps?.[d.ti] : d.what === 'obj' ? am?.obj?.pts[d.ti] : undefined
    const gi: [number, number, number, number] | undefined = tp ? [tp[0], tp[1], 0, 0] : slotOf(am, d.pi)?.grad
    drag.current = { ...d, x0: e.clientX, y0: e.clientY, live: false, ...(gi ? { g: gi, ix: p0.x, iy: p0.y } : {}) }
    if (d.what === 'tap' || d.what === 'obj') {
      box.current?.setPointerCapture(e.pointerId)
      return
    }
    // Moving a point by touch: it follows the finger's movement, not its position, so it stays in sight. Pressed right on
    // it, it lifts above the finger (below, near the top) once the drag starts. The finger can carry on past the photo's
    // edge (the overlay holds the pointer), so every edge is still reachable.
    const it = shapeOf(d.kind, d.i, d.rad)
    if (COARSE && it && (d.what === 'center' || d.what === 'spot' || d.what === 'source')) {
      const sp = d.what === 'source' ? { x: (it as Spot).sx, y: (it as Spot).sy } : it
      const at = toLocal(sp.x, sp.y), f = local(e), lift = 56 / zf
      const under = Math.hypot(at.x - f.x, at.y - f.y) < 26 / zf
      drag.current.off = { x: at.x - f.x, y: at.y - f.y + (under ? (f.y - lift - 20 / zf < 0 ? lift : -lift) : 0) }
    }
    o.setSel({ kind: d.kind, i: d.i })
    box.current?.setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent): void => {
    if (touches.active()) return
    const { x, y } = toImg(e)
    if (objDrag.current) {
      const od = objDrag.current
      if (!od.out && Math.hypot(e.clientX - od.cx, e.clientY - od.cy) >= DEADZONE * 2) setObjLive([Math.min(od.x, x), Math.min(od.y, y), Math.max(od.x, x), Math.max(od.y, y)].map(clamp01) as [number, number, number, number])
      return
    }
    if (brushing) setCursor(local(e))
    if (painting.current) {
      const last = painting.current[painting.current.length - 1]
      // Keep points about a quarter brush apart: smooth strokes, small recipes.
      if (Math.hypot((x - last[0]) * vw, (y - last[1]) * vh) > Math.max(2, (o.brush.size / 100) * long * 0.25)) {
        painting.current = [...painting.current, [clamp01(x), clamp01(y)]]
        setLive(painting.current)
      }
      return
    }
    const d = drag.current
    if (!d) return
    if (!d.live) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DEADZONE) return
      clearTimeout(holdT.current)
      d.live = true
      pick.current?.()
      pick.current = null
      o.onActive?.({ kind: d.kind, i: d.i })
    }
    if (d.fresh) {
      d.fresh = false
      o.onActive?.({ kind: d.kind, i: d.i })
    }
    const it = shapeOf(d.kind, d.i, d.rad, d.pi) as (Radial & Spot) | undefined
    if (!it) return
    const q = d.off ? fromLocal({ x: local(e).x + d.off.x, y: local(e).y + d.off.y }) : { x, y }
    const cx = clamp01(q.x), cy = clamp01(q.y)
    const px = (x - it.x) * vw, py = (y - it.y) * vh, dist = Math.hypot(px, py), E = it.e ?? 1
    const rad = ((it.a ?? 0) * Math.PI) / 180, ca = Math.cos(rad), sa = Math.sin(rad)
    let patch: Partial<Radial & Spot> = {}, text = ''
    if (d.what === 'obj' && d.ti !== undefined && d.g) {
      // an object point moves with the finger too (it keeps its + or -)
      const ob = (it as Radial).mask?.obj
      if (!ob) return
      const [tx0, ty0] = d.g, r3 = (v: number): number => Math.round(clamp01(v) * 1000) / 1000
      patch = { mask: { ...(it as Radial).mask, obj: { ...ob, pts: ob.pts.map((p, k): [number, number, number] => (k === d.ti ? [r3(tx0 + x - d.ix!), r3(ty0 + y - d.iy!), p[2]] : p)) } } }
    } else if (d.what === 'tap' && d.ti !== undefined && d.g) {
      // a tap dot moves with the finger (relative); the selection refloods from its new place
      const [tx0, ty0] = d.g, taps = [...((it as Radial).mask?.taps ?? [])]
      const ts = taps[d.ti]?.[2]
      taps[d.ti] = ts === undefined ? [clamp01(tx0 + x - d.ix!), clamp01(ty0 + y - d.iy!)] : [clamp01(tx0 + x - d.ix!), clamp01(ty0 + y - d.iy!), ts]
      patch = { mask: { ...(it as Radial).mask, taps } }
    } else if ((d.what === 'g0' || d.what === 'g1' || d.what === 'gmid') && d.g) {
      // a gradient's ends move with the finger (relative, so nothing hides under the thumb)
      const ddx = x - d.ix!, ddy = y - d.iy!, [a0, b0, a1, b1] = d.g
      const g: [number, number, number, number] = d.what === 'g0' ? [a0 + ddx, b0 + ddy, a1, b1] : d.what === 'g1' ? [a0, b0, a1 + ddx, b1 + ddy] : [a0 + ddx, b0 + ddy, a1 + ddx, b1 + ddy]
      const c = g.map((v) => Math.min(1.5, Math.max(-0.5, v))) as [number, number, number, number]
      // (an area that's only a gradient keeps its dot in the middle of it)
      patch = { mask: setSlot((it as Radial).mask, d.pi, (q) => ({ ...q, grad: c })), ...(o.adding === 'mgrad' || d.pi !== undefined ? {} : { x: clamp01((c[0] + c[2]) / 2), y: clamp01((c[1] + c[3]) / 2) }) }
    } else if (d.what === 'edge' || d.what === 'size') {
      // The oval passes through the thumb; the handle stays at the thumb's angle.
      const u = px * ca + py * sa, v = -px * sa + py * ca, rr = Math.hypot(u / E, v) / long
      const r = d.kind === 'local' ? Math.min(1, Math.max(0.01, rr)) : Math.min(0.08, Math.max(0.003, rr))
      patch = { r }
      text = `Size ${(r * 100).toFixed(d.kind === 'local' ? 0 : 1)}%`
      setHang((h) => ({ ...h, [`${d.kind}${d.i}${d.rad ? 'r' : ''}${d.pi ?? ''}`]: Math.atan2(py, px) }))
    } else if (d.what === 'stretch') {
      // The stretch handle sets the oval's length and angle.
      const e2 = Math.min(8, Math.max(1, dist / (it.r * long)))
      patch = e2 < 1.05 ? { e: undefined, a: undefined } : { e: Math.round(e2 * 100) / 100, a: deg(Math.atan2(py, px)) }
      text = e2 < 1.05 ? 'Round' : `${e2.toFixed(1)}× · ${fold(deg(Math.atan2(py, px)))}°`
    } else if (d.what === 'inner') {
      // The inner ring is where the effect is full strength: its size (along the long axis) sets the feather.
      const f = Math.round(Math.min(100, Math.max(0, 100 * (1 - dist / (it.r * E * long)))))
      patch = { feather: f }
      text = `Feather ${f}`
    } else if (d.what === 'source') patch = { sx: cx, sy: cy }
    else if (d.kind === 'spot') {
      const sp = it as Spot
      patch = { x: cx, y: cy, sx: clamp01(sp.sx + (cx - sp.x)), sy: clamp01(sp.sy + (cy - sp.y)) }
    } else {
      // match colour follows the centre as it moves, so the preview (and the red highlight) are right mid-drag
      const l = it as Radial, s = o.sampler
      patch = { x: cx, y: cy, ...(l.match && s ? { mc: centreColour(s.sample, s.w, s.h, cx, cy) } : {}) }
    }
    patchShape(d.kind, d.i, d.rad, patch, d.pi)
    if (o.slim) tipAt(e, text)
  }
  const up = (e: React.PointerEvent): void => {
    if (heldId.current === null || heldId.current === e.pointerId) (heldId.current = null, setHeld(null))
    box.current?.releasePointerCapture?.(e.pointerId)
    // A multi-touch gesture owns this lift (everything it touched was cancelled when the second finger landed).
    if (touches.active()) return void (tapOff.current = pend.current = pick.current = undo.current = null)
    const still = (t: { x: number; y: number }): boolean => Math.hypot(e.clientX - t.x, e.clientY - t.y) < TAP_SLOP
    const pn = pend.current
    pend.current = null
    if (pn && pn.id === e.pointerId && e.type !== 'pointercancel' && still(pn)) pn.run()
    const od = objDrag.current
    if (od) {
      // Select object: a tap is an inside (or, with Alt / Shift / the minus toggle, outside) point; a drag is a box
      objDrag.current = null
      const bx = objLive
      setObjLive(null)
      box.current?.releasePointerCapture?.(e.pointerId)
      const r3 = (v: number): number => Math.round(clamp01(v) * 1000) / 1000
      const prev = building !== null ? o.recipe.local?.[building]?.mask?.obj : undefined
      const next = (old?: AreaObj): AreaObj =>
        bx && !od.out
          ? { m: old?.m ?? SAM_ID, pts: old?.pts ?? [], box: bx.map(r3) as [number, number, number, number] }
          : { m: old?.m ?? SAM_ID, ...(old?.box ? { box: old.box } : {}), pts: [...(old?.pts ?? []), [r3(od.x), r3(od.y), od.out ? 0 : 1] as [number, number, number]].slice(-MAX_AREA_TAPS) }
      if (building !== null) setArea(building, (l) => ({ ...l, mask: { ...l.mask, obj: next(l.mask?.obj) } }))
      else if (!od.out) newArea({ x: bx ? (bx[0] + bx[2]) / 2 : od.x, y: bx ? (bx[1] + bx[3]) / 2 : od.y, r: 0.2, feather: 15, mask: { sens: 50, obj: next(prev) } })
      return
    }
    if (tapOff.current?.id === e.pointerId) {
      if (e.type !== 'pointercancel' && still(tapOff.current)) o.setSel(null)
      tapOff.current = null
    }
    pick.current?.()
    pick.current = null
    undo.current = null
    if (painting.current && (o.adding === 'paint' || o.adding === 'erase')) {
      const pts = painting.current.slice(0, 400)
      painting.current = null
      setLive(null)
      const ms = o.maskSmart, smart = !!ms && (ms.smart || ms.edges)
      const pa: AreaPaint = { pts, r: o.brush.size / 100 / 2, soft: o.brush.soft, ...(o.adding === 'erase' ? { erase: true } : {}), ...(ms?.smart ? { smart: true } : {}), ...(ms?.edges ? { edges: true } : {}), ...(smart ? { sens: ms.sens } : {}) }
      if (building !== null) setArea(building, (l) => ({ ...l, mask: { ...l.mask, paint: [...(l.mask?.paint ?? []), pa].slice(-MAX_AREA_PAINT) } }))
      else if (o.adding !== 'erase') newArea({ x: pts[0][0], y: pts[0][1], r: 0.2, feather: 30, mask: { sens: 50, paint: [pa] } })
      // a smart stroke is picked (its Sensitivity can be changed afterwards); a plain one has none
      if (building !== null || o.adding !== 'erase')
        o.onMaskItem?.(smart ? { kind: 'paint', i: building !== null ? Math.min(MAX_AREA_PAINT, (o.recipe.local?.[building]?.mask?.paint?.length ?? 0) + 1) - 1 : 0 } : null)
    }
    if (painting.current) {
      const pts = painting.current.slice(0, 400)
      painting.current = null
      setLive(null)
      const stroke: Stroke = { pts, r: o.brush.size / 100 / 2, amount: (o.adding === 'burn' ? -1 : 1) * o.brush.strength, soft: o.brush.soft }
      const list = o.recipe.strokes ?? [], ss = session.current, cur = ss ? list[ss.i] : undefined
      if (ss && cur && ss.key === bkey && !cur.off && Math.sign(cur.amount) === Math.sign(stroke.amount) && (cur.more?.length ?? 0) < MAX_STROKE_PATHS)
        (o.update((r) => ({ ...r, strokes: (r.strokes ?? []).map((s, j) => (j === ss.i ? { ...s, more: [...(s.more ?? []), pts] } : s)) })), setFlash(ss.i))
      else {
        session.current = { i: list.length, key: bkey }
        o.update((r) => ({ ...r, strokes: [...(r.strokes ?? []), stroke] }))
        setFlash(list.length)
      }
    }
    clearTimeout(holdT.current)
    const d = drag.current
    drag.current = null
    box.current?.releasePointerCapture?.(e.pointerId)
    // a tap dot tapped (not moved) is picked
    setTip(null)
    if (d?.live) o.onActive?.(null)
    // A gradient dropped with a tap (no drag): give it a length to start from.
    if (d?.what === 'g1' && d.g && d.g[0] === d.g[2] && d.g[1] === d.g[3]) {
      const l = o.recipe.local?.[d.i], g = slotOf(l?.mask, d.pi)?.grad
      if (g && Math.hypot((g[2] - g[0]) * vw, (g[3] - g[1]) * vh) < 12) setArea(d.i, (x) => ({ ...x, mask: setSlot(x.mask, d.pi, (q) => ({ ...q, grad: [g[0], g[1], g[0], Math.min(1.5, g[1] + 0.25)] })) }))
    }
    // The Radial tool: a tap that lands on a circle's body (no drag) makes a new circle there, as a tap on empty photo does
    // (a tap on another radial's dot only makes it the active one)
    if (d?.rad && !d.dot && d.what === 'center' && !d.live && o.adding === 'mrad' && building !== null) {
      const q = toImg(e)
      if (q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1) (o.matchPick ? o.onPickColour?.(q.x, q.y) : addRadial(building, q.x, q.y))
    }
    // A moved spot looks for a new source; a moved source keeps its place and just re-matches colour.
    const s = o.sampler
    if (d?.kind === 'local' && d.what === 'center' && d.live && s)
      o.update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === d.i && l.match ? { ...l, mc: centreColour(s.sample, s.w, s.h, l.x, l.y) } : l)) }))
    if (d?.kind === 'spot' && d.live) o.update((r) => ({ ...r, spots: (r.spots ?? []).map((s, j) => (j === d.i ? plan(s, d.what === 'source') : s)) }))
  }

  return (
    <svg
      ref={box}
      className={`rt-overlay ${o.adding && o.adding !== 'mhand' ? 'adding' : ''} ${brushing ? 'brushing' : ''} ${o.auto && !o.adding ? 'auto' : ''} ${o.adding === 'mhand' ? 'hand' : ''} ${o.slim ? 'slim' : ''} ${o.pass ? 'pass' : ''}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerLeave={() => setCursor(null)}
    >
      <g transform={`matrix(${M.join(' ')})`}>
      <clipPath id="rt-photo"><rect x={0} y={0} width={vw} height={vh} /></clipPath>
      {size.cw > 0 &&
        o.only !== 'areas' &&
        (o.recipe.strokes ?? []).map((s, i) => {
          const on = o.sel?.kind === 'stroke' && o.sel.i === i
          const marks = o.brush.marks !== false
          if (!marks && !on && flash !== i) return null
          // With the marks hidden, the selected stroke is just its dashed path: its effect stays in view.
          return [s.pts, ...(s.more ?? [])].map((path, pi) => (
            <polyline
              key={`k${i}-${pi}`}
              className={`rt-stroke ${s.amount > 0 ? 'dodge' : 'burn'} ${on && marks ? 'on' : ''} ${flash === i && !marks ? 'flash' : ''}`}
              points={(path.length === 1 ? [path[0], path[0]] : path).map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')}
              strokeWidth={(on && marks) || flash === i ? Math.max(2, s.r * 2 * long) : 1.5 / zf}
              onPointerDown={(e) => {
                if (brushing || o.adding) return
                e.stopPropagation()
                o.setSel({ kind: 'stroke', i })
              }}
            />
          ))
        })}
      {objLive && <rect x={X(objLive[0])} y={Y(objLive[1])} width={X(objLive[2] - objLive[0])} height={Y(objLive[3] - objLive[1])} className="ob-box live" />}
      {live && (
        <polyline
          className={`rt-stroke live ${o.adding === 'burn' ? 'burn' : 'dodge'} ${o.brush.marks === false ? 'thin' : ''}`}
          points={(live.length === 1 ? [live[0], live[0]] : live).map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')}
          strokeWidth={o.brush.marks === false ? 1.5 / zf : (o.brush.size / 100) * long}
        />
      )}
      {size.cw > 0 &&
        o.only !== 'retouch' &&
        (o.recipe.local ?? []).map((l, i) => {
          const on = o.sel?.kind === 'local' && o.sel.i === i, m = l.mask
          // Areas: while one area is picked, the others are just their dots (tap one to switch), never their rings or handles
          const others = o.only === 'areas' && o.sel?.kind === 'local' && !on
          const pickDot = (
            <g key={`l${i}`} className={`hd rt-pick ${on ? 'on' : ''} ${l.off ? 'off' : ''}`} onPointerDown={(e) => { if (brushing || o.adding) return; e.stopPropagation(); o.setSel({ kind: 'local', i }) }}>
              <circle cx={X(l.x)} cy={Y(l.y)} r={20 / zf} className="hd-hit" />
              <circle cx={X(l.x)} cy={Y(l.y)} r={6 / zf} className="pk" />
              {m?.grad && !m.taps?.length && !m.paint?.length ? <path d={`M${X(l.x) - 3.5 / zf},${Y(l.y)}h${7 / zf}`} className="pk-g" /> : <circle cx={X(l.x)} cy={Y(l.y)} r={2 / zf} className="pk-s" />}
            </g>
          )
          if (o.building && !on) return null
          if (others) return pickDot
          if (!m) return radialG(l, i, on)
          // a masked area has no ring: a dot where it was started picks it; picked, its parts' handles show (the taps only
          // while tap selecting, the radial and gradient with no tool or their own)
          const parts = [
            on && (o.adding === 'select' || o.adding === 'mhand') && (
              <g key="t" className="rt-taps">
                {(m.taps ?? []).map(([tx, ty], n) => (
                  <g key={n} className={`${o.adding === 'mhand' ? 'hd' : ''} ${o.maskItem?.kind === 'tap' && o.maskItem.i === n ? 'picked' : ''}`} onPointerDown={o.adding === 'mhand' ? start({ what: 'tap', kind: 'local', i, ti: n }) : undefined}>
                    {o.adding === 'mhand' && <circle cx={X(tx)} cy={Y(ty)} r={20 / zf} className="hd-hit" />}
                    <circle cx={X(tx)} cy={Y(ty)} r={6 / zf} className="tp" />
                    <circle cx={X(tx)} cy={Y(ty)} r={6 / zf} className="tp-ring" />
                  </g>
                ))}
              </g>
            ),
            // Select object: its inside / outside points and box
            on && (o.adding === 'mobj' || o.adding === 'mhand') && m.obj && (
              <g key="o" className="rt-obj">
                {/* the box shows only while it is being dragged (objLive), never at rest */}
                {m.obj.pts.map(([px, py, v], n) => (
                  <g key={n} className={`ob-pt ${v ? 'in' : 'out'} ${o.maskItem?.kind === 'obj' && o.maskItem.i === n ? 'sel' : ''} ${o.objWait && n === m.obj!.pts.length - 1 ? 'wait' : ''}`} style={{ transform: `translate(${X(px)}px, ${Y(py)}px) scale(${1 / zf})` }}>
                    <circle r={11} />
                    <circle className="ob-ring" r={11} />
                    <path d={v ? 'M-5 0h10M0 -5v10' : 'M-5 0h10'} />
                  </g>
                ))}
                {o.adding === 'mhand' && m.obj.pts.map(([px, py], n) => (
                  <g key={`h${n}`} className="hd" onPointerDown={start({ what: 'obj', kind: 'local', i, ti: n })}>
                    <circle cx={X(px)} cy={Y(py)} r={20 / zf} className="hd-hit" />
                  </g>
                ))}
              </g>
            ),
            // the smart strokes: a sparkle where each began (tap one to pick it); the picked one's path dashed
            on && (o.adding === 'paint' || o.adding === 'erase' || o.adding === 'mhand') && (
              <g key="p" className="rt-strokes">
                {(m.paint ?? []).map((pa, n) => {
                  if (!pa.smart && !pa.edges) return null
                  const picked = o.maskItem?.kind === 'paint' && o.maskItem.i === n, [sx, sy] = pa.pts[0]
                  return (
                    <g key={n} className={`${o.adding === 'mhand' ? 'hd' : ''} sk ${picked ? 'picked' : ''} ${pa.erase ? 'erase' : ''}`} onPointerDown={o.adding === 'mhand' ? (e) => (e.stopPropagation(), o.onMaskItem?.({ kind: 'paint', i: n })) : undefined}>
                      {picked && <polyline className="sk-path" points={(pa.pts.length === 1 ? [pa.pts[0], pa.pts[0]] : pa.pts).map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')} />}
                      {o.adding === 'mhand' && <circle cx={X(sx)} cy={Y(sy)} r={20 / zf} className="hd-hit" />}
                      <path d={`M${X(sx)},${Y(sy) - 7 / zf}L${X(sx) + 2 / zf},${Y(sy) - 2 / zf}L${X(sx) + 7 / zf},${Y(sy)}L${X(sx) + 2 / zf},${Y(sy) + 2 / zf}L${X(sx)},${Y(sy) + 7 / zf}L${X(sx) - 2 / zf},${Y(sy) + 2 / zf}L${X(sx) - 7 / zf},${Y(sy)}L${X(sx) - 2 / zf},${Y(sy) - 2 / zf}Z`} className="sk-star" />
                    </g>
                  )
                })}
              </g>
            ),
            // only the active radial (the picked one, else the last) has its ring and handles; the others are dots
            ...(on && (!o.adding || o.adding === 'mrad' || o.adding === 'mhand') ? (() => { const rs = shapesOf(m, 'rad'), act = (o.maskItem?.kind === 'rad' ? rs.find(([, q]) => q === o.maskItem!.pi) : undefined) ?? rs[rs.length - 1]; return rs.map(([rd, pi]) => (rs.length > 1 && act && pi !== act[1] ? radDot(rd, i, pi) : radialG(rd, i, true, true, pi))) })() : []),
            ...(on && (!o.adding || o.adding === 'mgrad' || o.adding === 'mhand') ? (() => { const gs = shapesOf(m, 'grad'), act = (o.maskItem?.kind === 'grad' ? gs.find(([, q]) => q === o.maskItem!.pi) : undefined) ?? gs[gs.length - 1]; return gs.map(([gr, pi]) => [gr, pi, gs.length > 1 && !!act && pi !== act[1]] as const) })().map(([gr, pi, dim]) => (() => {
              const P0 = { x: X(gr[0]), y: Y(gr[1]) }, P1 = { x: X(gr[2]), y: Y(gr[3]) }, dx = P1.x - P0.x, dy = P1.y - P0.y, L = Math.hypot(dx, dy) || 1
              const nx = (-dy / L) * long * 2, ny = (dx / L) * long * 2
              const across = (P: { x: number; y: number }, cls: string) => <line className={cls} x1={P.x - nx} y1={P.y - ny} x2={P.x + nx} y2={P.y + ny} />
              return (
                <g key={`g${pi ?? ''}`} className={`rt-grad ${dim ? 'dim' : ''} ${o.maskItem?.kind === 'grad' && o.maskItem.pi === pi ? 'picked' : ''}`}>
                  {!dim && (
                    <g clipPath="url(#rt-photo)">
                      {across(P0, 'gl')}
                      {across(P1, 'gl end')}
                    </g>
                  )}
                  <line className="gc" x1={P0.x} y1={P0.y} x2={P1.x} y2={P1.y} />
                  {/* only the active gradient has all its handles; the others keep just the one on the centre line */}
                  {!dim && handle(P0.x, P0.y, 'pin', { what: 'g0', kind: 'local', i, ...(pi !== undefined ? { pi } : {}) }, 6)}
                  {handle((P0.x + P1.x) / 2, (P0.y + P1.y) / 2, 'stretch', { what: 'gmid', kind: 'local', i, ...(pi !== undefined ? { pi } : {}) }, 6)}
                  {!dim && handle(P1.x, P1.y, 'edge', { what: 'g1', kind: 'local', i, ...(pi !== undefined ? { pi } : {}) }, 6)}
                </g>
              )
            })()) : [])
          ].filter(Boolean)
          return parts.length ? <g key={`l${i}`}>{parts}</g> : pickDot
        })}
      {size.cw > 0 &&
        o.only !== 'areas' &&
        (o.recipe.spots ?? []).map((s, i) => {
          const on = o.sel?.kind === 'spot' && o.sel.i === i
          const R = Math.max(4, s.r * long), E = s.e ?? 1, ang = s.a ?? 0, rad = (ang * Math.PI) / 180
          const ca = Math.cos(rad), sa = Math.sin(rad)
          const oval = (x: number, y: number, cls: string, d: Grab) => (
            <ellipse cx={x} cy={y} rx={R * E} ry={R} transform={`rotate(${ang} ${x} ${y})`} className={cls} onPointerDown={start(d)} />
          )
          const [ex, ey] = onOval(X(s.x), Y(s.y), R, E, rad, hang[`spot${i}`] ?? rad + Math.PI / 2)
          return (
            <g key={`s${i}`} className={`rt-spot ${on ? 'on' : ''} ${s.mode === 'fill' ? 'fill' : ''}`}>
              {on && s.mode !== 'fill' && <line x1={X(s.x)} y1={Y(s.y)} x2={X(s.sx)} y2={Y(s.sy)} className="link" />}
              {on && s.mode !== 'fill' && oval(X(s.sx), Y(s.sy), 'source', { what: 'source', kind: 'spot', i })}
              {/* ShotLab: a finger-sized grab area (a small spot's ring is only a few pixels: it couldn't be tapped again) */}
              <circle cx={X(s.x)} cy={Y(s.y)} r={Math.max(R * E, 16 * hs)} className="grab" onPointerDown={start({ what: 'spot', kind: 'spot', i })} />
              {oval(X(s.x), Y(s.y), 'ring', { what: 'spot', kind: 'spot', i })}
              {on && handle(X(s.x) + R * E * ca, Y(s.y) + R * E * sa, 'stretch', { what: 'stretch', kind: 'spot', i }, 5.5, 'Drag to stretch into an oval and turn it')}
              {on && handle(ex, ey, 'size', { what: 'size', kind: 'spot', i }, 4.5, 'Drag to change the size')}
            </g>
          )
        })}
      </g>
      {tip && (
        <g className="rt-tip" transform={`translate(${tipX(tip)} ${tip.y - 64 / zf > 24 ? tip.y - 64 / zf : tip.y + 64 / zf}) scale(${1 / zf})`}>
          <rect x={-tip.text.length * 3.9 - 10} y={-14} width={tip.text.length * 7.8 + 20} height={28} rx={14} />
          <text x={0} y={5} textAnchor="middle">{tip.text}</text>
        </g>
      )}
      {brushing && cursor && <circle className={`rt-brush ${o.adding}`} cx={cursor.x} cy={cursor.y} r={((o.brush.size / 100) * long) / 2} />}
    </svg>
  )
}
