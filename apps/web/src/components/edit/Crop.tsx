// ShotLab: the Crop tool (crop, straighten, rotate, flip). Not in ShotDrop.
import { useEffect, useRef, useState } from 'react'
import type { Geometry, Recipe } from '@shared/grade'
import { cropForAspect, fitCrop, mirror, orientedSize, straighten, turn } from '@shotlab/grade/geometry'
import { Slider } from './Slider'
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

const ASPECTS: { label: string; value: number | 'original' | null }[] = [
  { label: 'Free', value: null },
  { label: 'Original', value: 'original' },
  { label: '1:1', value: 1 },
  { label: '4:5', value: 4 / 5 },
  { label: '5:4', value: 5 / 4 },
  { label: '2:3', value: 2 / 3 },
  { label: '3:2', value: 3 / 2 },
  { label: '9:16', value: 9 / 16 },
  { label: '16:9', value: 16 / 9 }
]

const setGeo = (r: Recipe, g: Geometry | undefined): Recipe => {
  const n = { ...r }
  if (g && Object.keys(g).length) n.geometry = g
  else delete n.geometry
  return n
}

export function CropPanel({ w, h, recipe, update, compact = false }: Common & { compact?: boolean }) {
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
      return setGeo(r, { ...geo, aspect: a, crop: cropForAspect(geo, w, h, a) })
    })
  const px = g?.crop ? `${Math.round(g.crop.w * ow)} × ${Math.round(g.crop.h * oh)}` : `${ow} × ${oh}`

  const rot = (dir: -1 | 1) => (): void => update((r) => setGeo(r, turn(r.geometry, dir)))
  const flip = (ax: 'h' | 'v') => (): void => update((r) => setGeo(r, mirror(r.geometry, ax)))
  // ShotLab (phones): one row of icon buttons and aspect chips, then the straighten slider. No headings, no note.
  if (compact)
    return (
      <div className="cr-panel compact">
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
            <button key={a.label} className={`cr-asp ${chosen(a.value) ? 'on' : ''}`} onClick={() => pick(a.value)}>
              {a.label}
            </button>
          ))}
        </div>
        <Slider label={`Straighten · ${px}`} value={g?.angle ?? 0} min={-45} max={45} step={0.1} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`} onChange={(v) => update((r) => setGeo(r, straighten(r.geometry, w, h, v)))} />
      </div>
    )

  return (
    <div className="cr-panel">
      <div className="cr-sec">
        <h3>Aspect</h3>
        <div className="cr-chips">
          {ASPECTS.map((a) => (
            <button key={a.label} className={`chip ${chosen(a.value) ? 'on' : ''}`} onClick={() => pick(a.value)}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
      <div className="cr-sec">
        <Slider label="Straighten" value={g?.angle ?? 0} min={-45} max={45} step={0.1} fmt={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`} onChange={(v) => update((r) => setGeo(r, straighten(r.geometry, w, h, v)))} />
      </div>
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
      <p className="cr-note">
        {px} px. Drag the frame or its corners on the photo; hold <span className="key">Shift</span> to keep the aspect. Local edits stay put when you crop.
      </p>
    </div>
  )
}

type Drag = { mode: 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'; x: number; y: number; start: Rect; keep: number | null }

/**
 * The crop frame over the straightened photo (the canvas shows the whole frame while this tool is open).
 * Coordinates are fractions of that frame; the overlay fills the stage and letterboxes like the canvas does.
 */
export function CropOverlay({ w, h, recipe, update, zoom }: Common & { zoom: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ cw: 0, ch: 0 })
  const drag = useRef<Drag | null>(null)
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

  const a = ow / oh
  const dw = size.cw / size.ch > a ? size.ch * a : size.cw
  const dh = dw / a
  const ox = (size.cw - dw) / 2, oy = (size.ch - dh) / 2

  const onDown = (mode: Drag['mode']) => (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    // Locked aspect, or the current one while Shift is held (in pixels: the frame isn't square).
    drag.current = { mode, x: e.clientX, y: e.clientY, start: c, keep: g?.aspect ?? null }
  }

  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d || !dw) return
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
    const fitted = fitCrop(g, w, h, r)
    update((rc) => setGeo(rc, { ...(rc.geometry ?? {}), crop: fitted }))
  }

  const onUp = (e: React.PointerEvent): void => {
    drag.current = null
    ;(e.currentTarget as Element).releasePointerCapture?.(e.pointerId)
  }

  const L = ox + c.x * dw, T = oy + c.y * dh, W = c.w * dw, H = c.h * dh
  const handles: Drag['mode'][] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

  return (
    // Presses on the shade don't start the stage's press-to-compare.
    <div ref={box} className="cr-overlay" onPointerDown={(e) => e.button === 0 && e.stopPropagation()} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {dw > 0 && (
        <>
          <svg className="cr-shade" width={size.cw} height={size.ch} aria-hidden>
            <path fillRule="evenodd" d={`M${ox},${oy}h${dw}v${dh}h${-dw}z M${L},${T}v${H}h${W}v${-H}z`} />
          </svg>
          <div className="cr-frame" style={{ left: L, top: T, width: W, height: H }} onPointerDown={onDown('move')}>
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
