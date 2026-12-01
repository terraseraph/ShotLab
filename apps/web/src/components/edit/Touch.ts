import { useRef, useState } from 'react'

// ShotLab: touch gestures for the editor's photo on phones: two-finger pinch (zoom around the fingers) and pan, double-tap
// to toggle Fit / 100%, and Snapseed-style swipes with an adjustment open (left / right = value, up / down = parameter).

type Z = { s: number; x: number; y: number }

export interface SwipeParam { key: string; label: string; value: number; min: number; max: number; step?: number; fmt?: (v: number) => string; onChange: (v: number) => void }
export interface SwipeSpec { params: SwipeParam[]; sel: string; setSel: (key: string) => void }

interface Opts {
  enabled: boolean
  zoom: Z
  setZoom: (z: Z) => void
  clampZoom: (z: Z) => Z
  stage: () => HTMLElement | null
  /** Double-tap may toggle the zoom (not while placing something or in Crop). */
  canDoubleTap: () => boolean
  onDoubleTap: (cx: number, cy: number) => void
  /** Set while an adjustment is open and the photo is at Fit. */
  swipe: () => SwipeSpec | null
}

type G =
  | { k: 'tap'; x: number; y: number; t: number; moved: boolean; swipe: SwipeSpec | null }
  | { k: 'val'; x: number; key: string; base: number }
  | { k: 'sel'; y: number; idx: number; keys: string[] }
  | { k: 'pinch'; d0: number; z0: Z; cx0: number; cy0: number }
  | { k: 'none' }

const fmtDefault = (v: number): string => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`)

export function useTouchGestures(opts: Opts) {
  const o = useRef(opts)
  o.current = opts
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const g = useRef<G | null>(null)
  const last = useRef<{ t: number; x: number; y: number } | null>(null)
  const hideT = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [hud, setHud] = useState<{ label: string; value: string } | null>(null)

  const flash = (label: string, value: string): void => {
    clearTimeout(hideT.current)
    setHud({ label, value })
  }
  const fade = (): void => {
    clearTimeout(hideT.current)
    hideT.current = setTimeout(() => setHud(null), 700)
  }
  const centre = (): { x: number; y: number; d: number } => {
    const [a, b] = [...pts.current.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }
  }

  /** True when the gesture layer consumed the event (the caller skips its own handling). */
  const down = (e: React.PointerEvent): boolean => {
    if (!o.current.enabled || e.pointerType !== 'touch') return false
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.current.size >= 2) {
      const r = o.current.stage()?.getBoundingClientRect()
      const c = centre()
      g.current = { k: 'pinch', d0: c.d, z0: o.current.zoom, cx0: c.x - (r ? r.left + r.width / 2 : 0), cy0: c.y - (r ? r.top + r.height / 2 : 0) }
      setHud(null)
      return true
    }
    const z = o.current.zoom
    g.current = { k: 'tap', x: e.clientX, y: e.clientY, t: performance.now(), moved: false, swipe: z.s <= 1.001 ? o.current.swipe() : null }
    return false
  }

  const move = (e: React.PointerEvent): boolean => {
    if (!o.current.enabled || e.pointerType !== 'touch' || !pts.current.has(e.pointerId)) return false
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const s = g.current
    if (!s) return false
    if (s.k === 'none') return true
    if (s.k === 'pinch') {
      if (pts.current.size < 2) return true
      const r = o.current.stage()?.getBoundingClientRect()
      if (!r) return true
      const c = centre()
      const px = c.x - (r.left + r.width / 2), py = c.y - (r.top + r.height / 2)
      const s1 = Math.min(8, Math.max(1, (s.z0.s * c.d) / s.d0)), k = s1 / s.z0.s
      // The image point that was under the fingers' centre stays under it.
      o.current.setZoom(o.current.clampZoom({ s: s1, x: px - (s.cx0 - s.z0.x) * k, y: py - (s.cy0 - s.z0.y) * k }))
      return true
    }
    if (s.k === 'tap') {
      const dx = e.clientX - s.x, dy = e.clientY - s.y
      if (!s.moved && Math.hypot(dx, dy) > 10) {
        s.moved = true
        const sp = s.swipe
        if (sp) {
          if (Math.abs(dx) >= Math.abs(dy)) {
            const p = sp.params.find((x) => x.key === sp.sel) ?? sp.params[0]
            g.current = { k: 'val', x: e.clientX, key: p.key, base: p.value }
          } else {
            const keys = sp.params.map((x) => x.key)
            g.current = { k: 'sel', y: e.clientY, idx: Math.max(0, keys.indexOf(sp.sel)), keys }
          }
          return move(e)
        }
      }
      return false
    }
    const sp = o.current.swipe()
    if (!sp) return true
    if (s.k === 'val') {
      const p = sp.params.find((x) => x.key === s.key)
      if (!p) return true
      const w = o.current.stage()?.clientWidth ?? 320
      const range = p.max - p.min, step = p.step ?? 1
      // About one and a half photo widths cover the whole range: fine control, no re-gripping for big moves.
      const nv = Math.min(p.max, Math.max(p.min, Math.round((s.base + ((e.clientX - s.x) / (w * 1.5)) * range) / step) * step))
      if (nv !== p.value) p.onChange(nv)
      flash(p.label, (p.fmt ?? fmtDefault)(nv))
    } else {
      const i = Math.min(s.keys.length - 1, Math.max(0, s.idx + Math.round((e.clientY - s.y) / 34)))
      const p = sp.params.find((x) => x.key === s.keys[i])
      if (p) {
        if (p.key !== sp.sel) sp.setSel(p.key)
        flash(p.label, (p.fmt ?? fmtDefault)(p.value))
      }
    }
    return true
  }

  const up = (e: React.PointerEvent): boolean => {
    if (e.pointerType !== 'touch' || !pts.current.has(e.pointerId)) return false
    pts.current.delete(e.pointerId)
    const s = g.current
    if (pts.current.size === 0) g.current = null
    else if (s?.k === 'pinch') g.current = { k: 'none' }
    if (!s) return false
    if (s.k === 'pinch' || s.k === 'none') return true
    if (s.k === 'val' || s.k === 'sel') {
      fade()
      return true
    }
    // A tap: two close together toggle the zoom.
    if (!s.moved && performance.now() - s.t < 350) {
      const now = performance.now(), l = last.current
      if (l && now - l.t < 350 && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 40 && o.current.canDoubleTap()) {
        last.current = null
        o.current.onDoubleTap(e.clientX, e.clientY)
      } else last.current = { t: now, x: e.clientX, y: e.clientY }
    }
    return false
  }

  const cancel = (e: React.PointerEvent): void => {
    pts.current.delete(e.pointerId)
    if (pts.current.size === 0) g.current = null
    fade()
  }

  return { hud, down, move, up, cancel }
}
