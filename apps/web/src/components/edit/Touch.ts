import { useEffect, useRef, useState } from 'react'
import { touches } from './gesture'

// ShotLab: touch gestures for the editor's photo on phones: two-finger pinch (zoom around the fingers) and pan, double-tap
// to toggle Fit / 100%, and Snapseed-style swipes with an adjustment open (left / right = value, up / down = parameter).

type Z = { s: number; x: number; y: number }

/** The value ticks felt while sliding (curved sliders and photo swipes alike): a firm one landing on the setting's
 *  zero, a light one each twentieth of the range. */
export function tick(p: { min: number; max: number; reset?: number }, from: number, to: number): void {
  const r = p.reset ?? 0, step = (p.max - p.min) / 20, band = (v: number): number => Math.floor((v - p.min) / step)
  if (to === r) navigator.vibrate?.(16)
  else if (band(to) !== band(from)) navigator.vibrate?.(4)
}

export interface SwipeParam { key: string; label: string; value: number; min: number; max: number; step?: number; fmt?: (v: number) => string; onChange: (v: number) => void }
export interface SwipeSpec { params: SwipeParam[]; sel: string; setSel: (key: string) => void }
/** Shown while a swipe is held: x / y = where the finger went down, `anchor` = the parameter that row stands for. */
export interface SwipeHud { mode: 'val' | 'sel'; x: number; y: number; anchor: string; key: string; fine?: boolean }

interface Opts {
  enabled: boolean
  zoom: Z
  setZoom: (z: Z) => void
  /** `soft`: while fingers are down, past the allowed range it resists like rubber; without it, the hard range. */
  clampZoom: (z: Z, soft?: boolean) => Z
  /** Two fingers just lifted (the view may spring back); two fingers just landed. */
  onRelease?: () => void
  onGrab?: () => void
  stage: () => HTMLElement | null
  /** Double-tap may toggle the zoom (not while placing something or in Crop). */
  canDoubleTap: () => boolean
  onDoubleTap: (cx: number, cy: number) => void
  /** Set while an adjustment is open (zoomed in too: one finger adjusts, two fingers zoom and pan). */
  swipe: () => SwipeSpec | null
  /** A single tap on the photo (not part of a double-tap). */
  onTap?: (cx: number, cy: number) => void
  /** The Hand tool is lit: one finger on the empty photo pans it (like two fingers do). */
  handPan?: () => boolean
}

type G =
  | { k: 'tap'; x: number; y: number; t: number; moved: boolean; swipe: SwipeSpec | null }
  | { k: 'val'; x: number; y: number; key: string; base: number; lastX: number; acc: number; fine: boolean }
  | { k: 'sel'; x: number; y: number; idx: number; keys: string[] }
  | { k: 'pan'; x: number; y: number; z0: Z }
  | { k: 'pinch'; d0: number; z0: Z; cx0: number; cy0: number }
  | { k: 'none' }

export function useTouchGestures(opts: Opts) {
  const o = useRef(opts)
  o.current = opts
  const pts = useRef(new Map<number, { x: number; y: number }>())
  const g = useRef<G | null>(null)
  const last = useRef<{ t: number; x: number; y: number } | null>(null)
  const tapTimer = useRef(0)
  /** The thumb list: where the swipe started (stage-independent client px), the row under the start, the chosen key. */
  const [hud, setHud] = useState<SwipeHud | null>(null)
  /** Two fingers are zooming / panning: the editor's chrome ghosts out (not for value swipes). */
  const [ghost, setGhost] = useState(false)
  const endPinch = (): void => {
    setGhost(false)
    o.current.onRelease?.()
  }
  const hudRef = useRef<SwipeHud | null>(null)
  const show = (h: SwipeHud): void => {
    const c = hudRef.current
    if (c && c.mode === h.mode && c.key === h.key && c.x === h.x && c.y === h.y && c.fine === h.fine) return
    hudRef.current = h
    setHud(h)
  }
  const fade = (): void => {
    hudRef.current = null
    setHud(null)
  }
  const centre = (): { x: number; y: number; d: number } => {
    // (every finger, wherever it landed: a finger on the dial or strip holds its own pointer)
    const [a, b] = touches.fingers()
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }
  }

  /** A second finger anywhere cancels what one finger started (a value swipe goes back to where it began) and pinch / pan takes over. */
  const startPinch = (): void => {
    const r = o.current.stage()?.getBoundingClientRect()
    const c = centre()
    g.current = { k: 'pinch', d0: c.d, z0: o.current.zoom, cx0: c.x - (r ? r.left + r.width / 2 : 0), cy0: c.y - (r ? r.top + r.height / 2 : 0) }
  }
  useEffect(() => {
    // Each finger sends its own pointermove: apply the pinch once per frame, after every finger has moved, or a
    // half-updated pair (one finger new, one old) makes a pan drift into a zoom.
    let raf = 0
    const move = (): void => {
      if (g.current?.k !== 'pinch' || raf) return
      raf = requestAnimationFrame(apply)
    }
    const apply = (): void => {
      raf = 0
      const s = g.current
      if (s?.k !== 'pinch') return
      const r = o.current.stage()?.getBoundingClientRect()
      if (!r || touches.fingers().length < 2) return
      const c = centre()
      const px = c.x - (r.left + r.width / 2), py = c.y - (r.top + r.height / 2)
      // (clampZoom has the last word: the new phone editor goes below fit)
      const s1 = Math.min(8, Math.max(0.5, (s.z0.s * c.d) / s.d0)), k = s1 / s.z0.s
      // The image point that was under the fingers' centre stays under it.
      o.current.setZoom(o.current.clampZoom({ s: s1, x: px - (s.cx0 - s.z0.x) * k, y: py - (s.cy0 - s.z0.y) * k }, true))
    }
    window.addEventListener('pointermove', move, true)
    const offPair = touches.onPair(() => {
      if (!o.current.enabled) return
      clearTimeout(tapTimer.current)
      last.current = null
      const s = g.current, sp = o.current.swipe()
      if (s?.k === 'val') sp?.params.find((x) => x.key === s.key)?.onChange(s.base)
      if (s?.k === 'sel' && sp && sp.sel !== s.keys[s.idx]) sp.setSel(s.keys[s.idx])
      fade()
      startPinch()
      setGhost(true)
      o.current.onGrab?.()
    })
    const offEnd = touches.onPairEnd(() => {
      if (g.current?.k !== 'pinch') return
      g.current = { k: 'none' }
      endPinch()
    })
    return () => (cancelAnimationFrame(raf), window.removeEventListener('pointermove', move, true), offPair(), offEnd())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** True when the gesture layer consumed the event (the caller skips its own handling). */
  const down = (e: React.PointerEvent): boolean => {
    if (!o.current.enabled || e.pointerType !== 'touch') return false
    // The first finger of a new touch: forget any finger whose lift we never saw (a stale one would freeze the pinch).
    if (e.isPrimary) {
      pts.current.clear()
      g.current = null
    }
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (touches.active()) return true // (the pair handler above has already made it a pinch)
    g.current = { k: 'tap', x: e.clientX, y: e.clientY, t: performance.now(), moved: false, swipe: o.current.swipe() }
    return false
  }

  const move = (e: React.PointerEvent): boolean => {
    if (!o.current.enabled || e.pointerType !== 'touch' || !pts.current.has(e.pointerId)) return false
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const s = g.current
    if (!s) return false
    if (s.k === 'none') return true
    if (s.k === 'pinch') return true // (zoomed by the window-level listener above)
    if (s.k === 'pan') {
      o.current.setZoom(o.current.clampZoom({ ...s.z0, x: s.z0.x + e.clientX - s.x, y: s.z0.y + e.clientY - s.y }, true))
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
            g.current = { k: 'val', x: e.clientX, y: s.y, key: p.key, base: p.value, lastX: e.clientX, acc: 0, fine: false }
          } else {
            const keys = sp.params.map((x) => x.key)
            g.current = { k: 'sel', x: s.x, y: s.y, idx: Math.max(0, keys.indexOf(sp.sel)), keys }
          }
          return move(e)
        }
        if (o.current.handPan?.()) {
          g.current = { k: 'pan', x: s.x, y: s.y, z0: o.current.zoom }
          setGhost(true)
          o.current.onGrab?.()
          return true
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
      // Drift far up or down while sliding sideways for fine control (a fifth of the speed).
      const fine = Math.abs(e.clientY - s.y) > 70
      if (fine !== s.fine) { s.fine = fine; navigator.vibrate?.(fine ? 12 : 6) }
      s.acc += ((e.clientX - s.lastX) / (w * 1.5)) * range * (fine ? 0.2 : 1)
      s.lastX = e.clientX
      const nv = Math.min(p.max, Math.max(p.min, Math.round((s.base + s.acc) / step) * step))
      if (nv !== p.value) {
        tick(p, p.value, nv)
        p.onChange(nv)
      }
      show({ mode: 'val', x: s.x, y: s.y, anchor: p.key, key: p.key, fine })
    } else {
      const i = Math.min(s.keys.length - 1, Math.max(0, s.idx + Math.round((e.clientY - s.y) / 34)))
      const p = sp.params.find((x) => x.key === s.keys[i])
      if (p) {
        if (p.key !== sp.sel) {
          navigator.vibrate?.(8)
          sp.setSel(p.key)
        }
        show({ mode: 'sel', x: s.x, y: s.y, anchor: s.keys[s.idx], key: p.key })
      }
    }
    return true
  }

  const up = (e: React.PointerEvent): boolean => {
    if (e.pointerType !== 'touch' || !pts.current.has(e.pointerId)) return false
    pts.current.delete(e.pointerId)
    const s = g.current
    if (pts.current.size === 0) g.current = null
    if (!s) return false
    if (s.k === 'pan') {
      endPinch()
      return true
    }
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
        clearTimeout(tapTimer.current)
        o.current.onDoubleTap(e.clientX, e.clientY)
      } else {
        last.current = { t: now, x: e.clientX, y: e.clientY }
        // A single tap waits out the double-tap window.
        clearTimeout(tapTimer.current)
        const tx = e.clientX, ty = e.clientY
        tapTimer.current = window.setTimeout(() => o.current.onTap?.(tx, ty), 320)
      }
    }
    return false
  }

  const cancel = (e: React.PointerEvent): void => {
    pts.current.delete(e.pointerId)
    const was = g.current?.k === 'pinch' || g.current?.k === 'pan'
    if (pts.current.size === 0) g.current = null
    if (was) endPinch()
    fade()
  }

  /** Sets the swipe HUD from outside (action playback redraws it as it was). */
  const force = (h: SwipeHud | null): void => {
    hudRef.current = h
    setHud(h)
  }

  return { hud, ghost, down, move, up, cancel, force }
}
