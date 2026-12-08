// ShotLab: the Crop tool (crop, straighten, rotate, flip). Not in ShotDrop.
import { useEffect, useRef, useState } from 'react'
import type { Geometry, Lens, Recipe } from '@shared/grade'
import { cropForAspect, fitCrop, mirror, orientedSize, refitForLens, setPersp, straighten, turn } from '@shotlab/grade/geometry'
import { Slider } from './Slider'
import { touches } from './gesture'
import type { DialParam } from './Dial'
import { ParamIcon, paramColour } from './ParamIcon'
import { FringeSplit, KeystoneGrid, LensGrid } from './graphs/optics-graphs'
import './Crop.css'

type Rect = { x: number; y: number; w: number; h: number }
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }

interface Common {
  /** Working image size (the source photo's proportions). */
  w: number
  h: number
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
}

const ASPECTS: { label: string; value: number | 'original' | null; /** The chip's own colour. */ c: string }[] = [
  { label: 'Free', value: null, c: '#9aa0aa' },
  { label: 'Original', value: 'original', c: '#7fd0c8' },
  { label: '1:1', value: 1, c: '#f2c55c' },
  { label: '4:5', value: 4 / 5, c: '#f07a9a' },
  { label: '5:4', value: 5 / 4, c: '#f07a9a' },
  { label: '2:3', value: 2 / 3, c: '#7cc8f5' },
  { label: '3:2', value: 3 / 2, c: '#7cc8f5' },
  { label: '9:16', value: 9 / 16, c: '#c79bff' },
  { label: '16:9', value: 16 / 9, c: '#c79bff' }
]

const setGeo = (r: Recipe, g: Geometry | undefined): Recipe => {
  const n = { ...r }
  if (g && Object.keys(g).length) n.geometry = g
  else delete n.geometry
  return n
}

type PKey = 'v' | 'h' | 'rot' | 'asp' | 'sc'
const signed = (v: number, d = 0): string => `${v > 0 ? '+' : ''}${v.toFixed(d)}`
const PERSP: { k: PKey; label: string; min: number; max: number; reset: number; fmt: (v: number) => string }[] = [
  { k: 'v', label: 'Vertical', min: -100, max: 100, reset: 0, fmt: (v) => signed(Math.round(v)) },
  { k: 'h', label: 'Horizontal', min: -100, max: 100, reset: 0, fmt: (v) => signed(Math.round(v)) },
  { k: 'rot', label: 'Rotate', min: -45, max: 45, reset: 0, fmt: (v) => `${signed(v, 1)}°` },
  { k: 'asp', label: 'Aspect', min: -100, max: 100, reset: 0, fmt: (v) => signed(Math.round(v)) },
  { k: 'sc', label: 'Scale', min: 50, max: 150, reset: 100, fmt: (v) => `${Math.round(v)}%` }
]

type Upd = (fn: (r: Recipe) => Recipe) => void
const setPerspVal = (update: Upd, w: number, h: number, k: PKey, v: number): void => update((r) => setGeo(r, setPersp(r.geometry, w, h, { [k]: v }, r.lens)))
// Turning Constrain on pulls the crop back inside the warped photo straight away (an empty setPersp refits with the current persp and lens)
const toggleConstrain = (update: Upd, w: number, h: number): void =>
  update((r) => {
    if (r.geometry?.constrain !== false) return setGeo(r, { ...(r.geometry ?? {}), constrain: false })
    const { constrain: _c, ...on } = r.geometry
    return setGeo(r, setPersp(on, w, h, {}, r.lens))
  })
const setLensVal = (update: Upd, w: number, h: number, k: keyof Lens, v: number): void =>
  update((r) => {
    const lens: Lens = { ...(r.lens ?? {}), [k]: Math.max(-100, Math.min(100, Math.round(v))) }
    for (const key of Object.keys(lens) as (keyof Lens)[]) if (!lens[key]) delete lens[key]
    const n = setGeo(r, refitForLens(r.geometry, w, h, lens))
    if (Object.keys(lens).length) n.lens = lens
    else delete n.lens
    return n
  })

/** Perspective: five sliders (all at once on desktop, one at a time on phones) plus Constrain crop and Reset. */
function PerspControls({ w, h, recipe, update, compact }: Common & { compact: boolean }) {
  const g = recipe.geometry
  const [pk, setPk] = useState<PKey>('v')
  const val = (k: PKey): number => g?.persp?.[k] ?? PERSP.find((x) => x.k === k)!.reset
  const set = (k: PKey, v: number): void => setPerspVal(update, w, h, k, v)
  const constrained = g?.constrain !== false
  const toggle = (): void => toggleConstrain(update, w, h)
  const reset = (): void =>
    update((r) => {
      const { persp: _p, constrain: _c, ...rest } = r.geometry ?? {}
      return setGeo(r, Object.keys(rest).length ? rest : undefined)
    })
  const any = !!g?.persp
  const one = PERSP.find((x) => x.k === pk)!
  const slider = (x: (typeof PERSP)[number]) => (
    <Slider key={x.k} label={x.label} value={val(x.k)} min={x.min} max={x.max} step={x.k === 'rot' ? 0.1 : 1} reset={x.reset} fmt={x.fmt} onChange={(v) => set(x.k, v)} icon={compact ? undefined : PERSP_KEYS[x.k]} />
  )
  if (compact)
    return (
      <div className="cr-persp compact">
        <div className="cr-strip">
          {PERSP.map((x) => (
            <button key={x.k} className={`cr-asp ${pk === x.k ? 'on' : ''}`} onClick={() => setPk(x.k)} aria-pressed={pk === x.k}>
              {x.label}
              {val(x.k) !== x.reset ? ' •' : ''}
            </button>
          ))}
          <span className="cr-sep" aria-hidden />
          <button className={`cr-asp ${constrained ? 'on' : ''}`} onClick={toggle} aria-pressed={constrained}>
            Constrain
          </button>
          <button className="cr-asp" onClick={reset} disabled={!any}>
            Reset
          </button>
        </div>
        {slider(one)}
      </div>
    )
  return (
    <div className="cr-sec cr-persp">
      <h3>Perspective</h3>
      <div className="cr-gfx"><KeystoneGrid v={val('v')} h={val('h')} rot={val('rot')} asp={val('asp')} sc={val('sc')} color={paramColour('pv')} /></div>
      {PERSP.map(slider)}
      <div className="cr-row">
        <button className={`tb ${constrained ? 'on' : ''}`} onClick={toggle} aria-pressed={constrained} title="Keep the crop inside the warped photo">
          <ParamIcon k="constrain" size={14} />Constrain crop
        </button>
        <button className="tb" onClick={reset} disabled={!any}>
          Reset
        </button>
      </div>
    </div>
  )
}

const LENS_ROWS: { k: keyof Lens; label: string }[] = [
  { k: 'dist', label: 'Distortion' },
  { k: 'vig', label: 'Corners' },
  { k: 'caR', label: 'Red/Cyan fringe' },
  { k: 'caB', label: 'Blue/Yellow fringe' }
]

/**
 * Manual lens corrections (Recipe.lens): four sliders (all at once on desktop, one at a time on phones) and Reset.
 * It sits in the Crop tool because distortion reshapes the frame like perspective does: the crop is refitted with it.
 */
function LensControls({ w, h, recipe, update, compact }: Common & { compact: boolean }) {
  const [lk, setLk] = useState<keyof Lens>('dist')
  const val = (k: keyof Lens): number => recipe.lens?.[k] ?? 0
  const set = (k: keyof Lens, v: number): void => setLensVal(update, w, h, k, v)
  const reset = (): void =>
    update((r) => {
      const n = { ...r }
      delete n.lens
      return n
    })
  const any = !!recipe.lens
  const slider = (x: (typeof LENS_ROWS)[number]) => <Slider key={x.k} label={x.label} value={val(x.k)} min={-100} max={100} step={1} reset={0} fmt={(v) => signed(Math.round(v))} onChange={(v) => set(x.k, v)} icon={compact ? undefined : LENS_KEYS[x.k]} />
  if (compact)
    return (
      <div className="cr-persp compact" data-lens>
        <div className="cr-strip">
          {LENS_ROWS.map((x) => (
            <button key={x.k} className={`cr-asp ${lk === x.k ? 'on' : ''}`} onClick={() => setLk(x.k)} aria-pressed={lk === x.k}>
              {x.label}
              {val(x.k) ? ' •' : ''}
            </button>
          ))}
          <span className="cr-sep" aria-hidden />
          <button className="cr-asp" onClick={reset} disabled={!any}>
            Reset
          </button>
        </div>
        {slider(LENS_ROWS.find((x) => x.k === lk)!)}
      </div>
    )
  return (
    <div className="cr-sec cr-persp" data-lens>
      <h3>Lens</h3>
      <div className="cr-gfx">
        <LensGrid dist={val('dist')} corners={val('vig')} color={paramColour('ldist')} />
        <FringeSplit caR={val('caR')} caB={val('caB')} color={paramColour('lcaR')} />
      </div>
      {LENS_ROWS.map(slider)}
      <div className="cr-row">
        <button className="tb" onClick={reset} disabled={!any}>
          Reset
        </button>
      </div>
    </div>
  )
}

// ---- the new phone editor: the same settings as DialParams, for the strip, corner dial and photo swipes
export type CropSeg = 'crop' | 'persp' | 'lens'
const LENS_KEYS: Record<keyof Lens, string> = { dist: 'ldist', vig: 'lvig', caR: 'lcaR', caB: 'lcaB' }
const PERSP_KEYS: Record<PKey, string> = { v: 'pv', h: 'ph', rot: 'prot', asp: 'pasp', sc: 'psc' }

export function cropParams(seg: CropSeg, w: number, h: number, recipe: Recipe, update: Upd): DialParam[] {
  const g = recipe.geometry
  if (seg === 'crop')
    return [{ key: 'straighten', label: 'Straighten', value: g?.angle ?? 0, min: -45, max: 45, step: 0.1, fmt: (v) => `${signed(v, 1)}°`, onChange: (v) => update((r) => setGeo(r, straighten(r.geometry, w, h, v, r.lens))) }]
  if (seg === 'persp')
    return PERSP.map((x) => ({ key: PERSP_KEYS[x.k], label: x.label, value: g?.persp?.[x.k] ?? x.reset, min: x.min, max: x.max, step: x.k === 'rot' ? 0.1 : 1, reset: x.reset, fmt: x.fmt, onChange: (v) => setPerspVal(update, w, h, x.k, v) }))
  return LENS_ROWS.map((x) => ({ key: LENS_KEYS[x.k], label: x.label, value: recipe.lens?.[x.k] ?? 0, min: -100, max: 100, onChange: (v) => setLensVal(update, w, h, x.k, v) }))
}

/** The Constrain crop toggle, as a tool chip at the end of the Perspective settings. */
export const cropConstrainTool = (w: number, h: number, recipe: Recipe, update: Upd) => ({
  key: 'constrain', label: 'Constrain crop', on: recipe.geometry?.constrain !== false, run: () => toggleConstrain(update, w, h)
})

/** An aspect chip: the little frame of its ratio (dashed for Free) in the chip's own colour, then its name. */
function AspectChip({ a, original, on, onPick }: { a: (typeof ASPECTS)[number]; original: number; on: boolean; onPick: () => void }) {
  const r = a.value === null ? 1 : a.value === 'original' ? original : a.value
  return (
    <button className={`cr-asp ${on ? 'on' : ''}`} style={{ ['--ac' as string]: a.c }} onClick={onPick} aria-pressed={on}>
      <i className={`ar ${a.value === null ? 'free' : ''}`} style={a.value === null ? undefined : { width: r >= 1 ? 14 : 14 * r, height: r >= 1 ? 14 / r : 14 }} aria-hidden />
      {a.label}
    </button>
  )
}

/** Rotate, flip and the aspect chips in one scrolling row (used by both phone editors). */
export function CropRow({ w, h, recipe, update }: Common) {
  const g = recipe.geometry
  const [ow, oh] = orientedSize(g, w, h)
  const original = ow / oh
  const current = g?.aspect ?? null
  const chosen = (v: number | 'original' | null): boolean => (v === null ? current === null : v === 'original' ? current !== null && Math.abs(current - original) < 1e-3 : current !== null && Math.abs(current - v) < 1e-3)
  const pick = (v: number | 'original' | null): void =>
    update((r) => {
      const geo = r.geometry ?? {}
      if (v === null) return setGeo(r, { ...geo, aspect: undefined })
      const a = v === 'original' ? orientedSize(geo, w, h)[0] / orientedSize(geo, w, h)[1] : v
      return setGeo(r, { ...geo, aspect: a, crop: cropForAspect(geo, w, h, a, r.lens) })
    })
  const rot = (dir: -1 | 1) => (): void => update((r) => setGeo(r, turn(r.geometry, dir)))
  const flip = (ax: 'h' | 'v') => (): void => update((r) => setGeo(r, mirror(r.geometry, ax)))
  return (
    <div className="cr-strip">
      <button className="cr-ico" onClick={rot(-1)} aria-label="Rotate left" title="Rotate left">
        <svg viewBox="0 0 24 24" aria-hidden><path d="M4 9a8 8 0 1 1 1.5 7.5" /><path d="M4 4v5h5" /></svg>
      </button>
      <button className="cr-ico" onClick={rot(1)} aria-label="Rotate right" title="Rotate right">
        <svg viewBox="0 0 24 24" aria-hidden><path d="M20 9a8 8 0 1 0-1.5 7.5" /><path d="M20 4v5h-5" /></svg>
      </button>
      <button className={`cr-ico ${g?.flipH ? 'on' : ''}`} onClick={flip('h')} aria-label="Flip left to right" aria-pressed={!!g?.flipH} title="Flip H">
        <svg viewBox="0 0 24 24" aria-hidden><path d="M12 3v18" strokeDasharray="2 2" /><path d="M9 6 3 18h6zM15 6l6 12h-6z" /></svg>
      </button>
      <button className={`cr-ico ${g?.flipV ? 'on' : ''}`} onClick={flip('v')} aria-label="Flip top to bottom" aria-pressed={!!g?.flipV} title="Flip V">
        <svg viewBox="0 0 24 24" aria-hidden><path d="M3 12h18" strokeDasharray="2 2" /><path d="M6 9 18 3v6zM6 15l12 6v-6z" /></svg>
      </button>
      <span className="cr-sep" aria-hidden />
      {ASPECTS.map((a) => (
        <AspectChip key={a.label} a={a} original={original} on={chosen(a.value)} onPick={() => pick(a.value)} />
      ))}
    </div>
  )
}

export function CropPanel({ w, h, recipe, update, compact = false }: Common & { compact?: boolean }) {
  const g = recipe.geometry
  const [seg, setSeg] = useState<'straighten' | 'persp' | 'lens'>('straighten')
  const [ow, oh] = orientedSize(g, w, h)
  const original = ow / oh
  const current = g?.aspect ?? null
  const chosen = (v: number | 'original' | null): boolean => (v === null ? current === null : v === 'original' ? current !== null && Math.abs(current - original) < 1e-3 : current !== null && Math.abs(current - v) < 1e-3)
  const pick = (v: number | 'original' | null): void =>
    update((r) => {
      const geo = r.geometry ?? {}
      if (v === null) return setGeo(r, { ...geo, aspect: undefined })
      const a = v === 'original' ? orientedSize(geo, w, h)[0] / orientedSize(geo, w, h)[1] : v
      return setGeo(r, { ...geo, aspect: a, crop: cropForAspect(geo, w, h, a, r.lens) })
    })
  const px = g?.crop ? `${Math.round(g.crop.w * ow)} × ${Math.round(g.crop.h * oh)}` : `${ow} × ${oh}`

  // ShotLab (phones): one row of icon buttons and aspect chips, then the straighten slider. No headings, no note.
  if (compact)
    return (
      <div className="cr-panel compact">
        <CropRow w={w} h={h} recipe={recipe} update={update} />
        <div className="cr-strip cr-seg" role="tablist">
          <button role="tab" aria-selected={seg === 'straighten'} className={`cr-asp ${seg === 'straighten' ? 'on' : ''}`} onClick={() => setSeg('straighten')}>
            Straighten
          </button>
          <button role="tab" aria-selected={seg === 'persp'} className={`cr-asp ${seg === 'persp' ? 'on' : ''}`} onClick={() => setSeg('persp')}>
            Perspective{g?.persp ? ' •' : ''}
          </button>
          <button role="tab" aria-selected={seg === 'lens'} className={`cr-asp ${seg === 'lens' ? 'on' : ''}`} onClick={() => setSeg('lens')}>
            Lens{recipe.lens ? ' •' : ''}
          </button>
        </div>
        {seg === 'straighten' ? (
          <Slider label={`Straighten · ${px}`} value={g?.angle ?? 0} min={-45} max={45} step={0.1} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`} onChange={(v) => update((r) => setGeo(r, straighten(r.geometry, w, h, v, r.lens)))} />
        ) : seg === 'persp' ? (
          <PerspControls w={w} h={h} recipe={recipe} update={update} compact />
        ) : (
          <LensControls w={w} h={h} recipe={recipe} update={update} compact />
        )}
      </div>
    )

  return (
    <div className="cr-panel">
      <div className="cr-sec">
        <h3>Aspect</h3>
        <div className="cr-chips">
          {ASPECTS.map((a) => (
            <AspectChip key={a.label} a={a} original={original} on={chosen(a.value)} onPick={() => pick(a.value)} />
          ))}
        </div>
      </div>
      <div className="cr-sec">
        <Slider label="Straighten" icon="straighten" value={g?.angle ?? 0} min={-45} max={45} step={0.1} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`} onChange={(v) => update((r) => setGeo(r, straighten(r.geometry, w, h, v, r.lens)))} />
      </div>
      <PerspControls w={w} h={h} recipe={recipe} update={update} compact={false} />
      <LensControls w={w} h={h} recipe={recipe} update={update} compact={false} />
      <div className="cr-sec">
        <h3>Rotate &amp; flip</h3>
        <div className="cr-row">
          <button className="tb" onClick={() => update((r) => setGeo(r, turn(r.geometry, -1)))} title="Rotate left (anticlockwise)">
            ⟲ Left
          </button>
          <button className="tb" onClick={() => update((r) => setGeo(r, turn(r.geometry, 1)))} title="Rotate right (clockwise)">
            ⟳ Right
          </button>
          <button className={`tb ${g?.flipH ? 'on' : ''}`} onClick={() => update((r) => setGeo(r, mirror(r.geometry, 'h')))} title="Mirror left to right">
            ⇋ Flip H
          </button>
          <button className={`tb ${g?.flipV ? 'on' : ''}`} onClick={() => update((r) => setGeo(r, mirror(r.geometry, 'v')))} title="Mirror top to bottom">
            ⇵ Flip V
          </button>
        </div>
      </div>
      {compact ? (
        <p className="cr-note">
          {px} px. Drag the frame or its corners on the photo; hold <span className="key">Shift</span> to keep the aspect. Local edits stay put when you crop.
        </p>
      ) : (
        <p className="cr-note">{px} px</p>
      )}
    </div>
  )
}

type Drag = { mode: 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'; x: number; y: number; start: Rect; keep: number | null; rc0: Recipe }

/**
 * The crop frame over the straightened photo (the canvas shows the whole frame while this tool is open).
 * Coordinates are fractions of that frame; the overlay fills the stage and letterboxes like the canvas does.
 */
export function CropOverlay({ w, h, recipe, update, zoom, swipe = false, grid = false }: Common & { zoom: number; swipe?: boolean; grid?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ cw: 0, ch: 0 })
  const drag = useRef<Drag | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  /** Phone editor: a touch on the frame body that hasn't yet become a move (held still for HOLD ms first). */
  const pend = useRef<{ mode: Drag['mode']; x: number; y: number; id: number; timer: number } | null>(null)
  const g = recipe.geometry
  const [ow, oh] = orientedSize(g, w, h)
  const c = g?.crop ?? FULL

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ cw: el.clientWidth, ch: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A second finger anywhere cancels a frame drag (or a press that was about to become one): the frame goes back, no undo entry.
  const up2 = useRef(update)
  up2.current = update
  useEffect(() => touches.onPair(() => {
    const d = drag.current
    if (pend.current) (clearTimeout(pend.current.timer), (pend.current = null))
    if (!d) return
    drag.current = null
    frame.current?.classList.remove('held')
    up2.current(() => d.rc0)
  }), [])

  const a = ow / oh
  const dw = size.cw / size.ch > a ? size.ch * a : size.cw
  const dh = dw / a
  const ox = (size.cw - dw) / 2, oy = (size.ch - dh) / 2

  const onDown = (mode: Drag['mode']) => (e: React.PointerEvent): void => {
    if (e.button !== 0 || touches.active()) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    // Locked aspect, or the current one while Shift is held (in pixels: the frame isn't square).
    drag.current = { mode, x: e.clientX, y: e.clientY, start: c, keep: g?.aspect ?? null, rc0: recipe }
  }

  // Phone editor: sideways swipes on the photo change the strip's value, so the frame body moves only after a short press
  // (a buzz, and the frame lights up); handles always move at once. A swipe that starts moving first goes to the value.
  const onBodyDown = (e: React.PointerEvent): void => {
    if (!swipe || e.pointerType !== 'touch') return onDown('move')(e)
    if (touches.active()) return
    const p = { mode: 'move' as const, x: e.clientX, y: e.clientY, id: e.pointerId, timer: 0 }
    p.timer = window.setTimeout(() => {
      pend.current = null
      frame.current?.setPointerCapture(p.id)
      frame.current?.classList.add('held')
      navigator.vibrate?.(12)
      drag.current = { mode: p.mode, x: p.x, y: p.y, start: c, keep: g?.aspect ?? null, rc0: recipe }
    }, 300)
    pend.current = p
  }

  const onMove = (e: React.PointerEvent): void => {
    const q = pend.current
    if (q && Math.hypot(e.clientX - q.x, e.clientY - q.y) > 10) (clearTimeout(q.timer), (pend.current = null))
    const d = drag.current
    if (!d || !dw) return
    if (swipe) e.stopPropagation() // a held frame move is not a value swipe
    const k = zoom || 1
    const dx = (e.clientX - d.x) / (dw * k), dy = (e.clientY - d.y) / (dh * k)
    const s = d.start
    const keep = d.keep ?? (e.shiftKey ? (s.w * ow) / (s.h * oh) : null)
    let r: Rect
    if (d.mode === 'move') {
      r = { ...s, x: Math.min(1 - s.w, Math.max(0, s.x + dx)), y: Math.min(1 - s.h, Math.max(0, s.y + dy)) }
    } else {
      let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h
      if (d.mode.includes('w')) x0 = Math.min(x1 - 0.03, Math.max(0, x0 + dx))
      if (d.mode.includes('e')) x1 = Math.max(x0 + 0.03, Math.min(1, x1 + dx))
      if (d.mode.includes('n')) y0 = Math.min(y1 - 0.03, Math.max(0, y0 + dy))
      if (d.mode.includes('s')) y1 = Math.max(y0 + 0.03, Math.min(1, y1 + dy))
      r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
      if (keep) {
        // Hold the aspect: the dragged edge leads, the other side follows, anchored at the opposite corner/edge.
        const pxW = r.w * ow, pxH = r.h * oh
        const horizontalLead = d.mode === 'e' || d.mode === 'w' || (d.mode.length === 2 && Math.abs(dx * ow) >= Math.abs(dy * oh))
        let nw = r.w, nh = r.h
        if (horizontalLead) nh = pxW / keep / oh
        else nw = (pxH * keep) / ow
        if (nw > 1) (nw = 1), (nh = (ow / keep) / oh)
        if (nh > 1) (nh = 1), (nw = (oh * keep) / ow)
        const ax = d.mode.includes('w') ? s.x + s.w : d.mode.includes('e') ? s.x : s.x + s.w / 2
        const ay = d.mode.includes('n') ? s.y + s.h : d.mode.includes('s') ? s.y : s.y + s.h / 2
        const nx = d.mode.includes('w') ? ax - nw : d.mode.includes('e') ? ax : ax - nw / 2
        const ny = d.mode.includes('n') ? ay - nh : d.mode.includes('s') ? ay : ay - nh / 2
        r = { x: Math.min(1 - nw, Math.max(0, nx)), y: Math.min(1 - nh, Math.max(0, ny)), w: nw, h: nh }
      }
    }
    const fitted = fitCrop(g, w, h, r, recipe.lens)
    update((rc) => setGeo(rc, { ...(rc.geometry ?? {}), crop: fitted }))
  }

  const onUp = (e: React.PointerEvent): void => {
    if (pend.current) (clearTimeout(pend.current.timer), (pend.current = null))
    if (drag.current && swipe) e.stopPropagation()
    frame.current?.classList.remove('held')
    drag.current = null
    ;(e.currentTarget as Element).releasePointerCapture?.(e.pointerId)
  }

  const L = ox + c.x * dw, T = oy + c.y * dh, W = c.w * dw, H = c.h * dh
  const handles: Drag['mode'][] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

  return (
    // Presses on the shade don't start the stage's press-to-compare.
    // (phone editor: touches pass through to the photo's swipes, except those on the handles, or held on the frame)
    <div ref={box} className="cr-overlay" onPointerDown={(e) => e.button === 0 && !swipe && e.stopPropagation()} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {dw > 0 && (
        <>
          <svg className="cr-shade" width={size.cw} height={size.ch} aria-hidden>
            <path fillRule="evenodd" d={`M${ox},${oy}h${dw}v${dh}h${-dw}z M${L},${T}v${H}h${W}v${-H}z`} />
          </svg>
          {/* a fine grid over the whole frame, shown by Crop.css while a perspective slider is held */}
          <div className={`cr-grid ${grid ? 'on' : ''}`} style={{ left: ox, top: oy, width: dw, height: dh }} />
          <div ref={frame} className="cr-frame" style={{ left: L, top: T, width: W, height: H }} onPointerDown={onBodyDown}>
            <i className="cr-third v1" />
            <i className="cr-third v2" />
            <i className="cr-third h1" />
            <i className="cr-third h2" />
            {handles.map((m) => (
              <span key={m} className={`cr-h cr-${m}`} onPointerDown={onDown(m)} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}
