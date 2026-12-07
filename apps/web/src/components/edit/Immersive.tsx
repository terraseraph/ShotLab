import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { DialParam } from './Dial'
import { ParamIcon, paramColour } from './ParamIcon'
import { tick } from './Touch'
import { touches } from './gesture'
import { Eye } from './Eye'

// ShotLab: the phone editor ("I" in the mockups). The photo takes the screen; drag on it sideways for the value and up
// or down for the setting. A strip of settings on the right, a readout and a curved slider (or a quarter arc in a
// bottom corner) above one row of groups, and a drawer for everything else. The classic editor is still a setting away.

export type ImGroupId = 'looks' | 'light' | 'colour' | 'detail' | 'effects' | 'curve' | 'retouch' | 'crop' | 'ai'
export type SliderPos = 'center' | 'right' | 'left'

export const IM_GROUPS: { id: ImGroupId; label: string; icon: string }[] = [
  { id: 'looks', label: 'Looks', icon: 'M4 6h11v11H4zM9 3h11v11' },
  { id: 'light', label: 'Light', icon: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z' },
  { id: 'colour', label: 'Colour', icon: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z' },
  { id: 'detail', label: 'Detail', icon: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4' },
  { id: 'effects', label: 'Effects', icon: 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z' },
  { id: 'retouch', label: 'Retouch', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z' },
  { id: 'crop', label: 'Crop', icon: 'M7 3v14h14M3 7h14v14' },
  { id: 'ai', label: 'Auto', icon: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z' }
]
/** Editing an area, these groups (whole-photo only, and Effects, whose place the area's own shape takes) make way for the area's button. */
const AREA_HIDES: ImGroupId[] = ['effects', 'retouch', 'crop', 'ai']
/** Groups with a list of settings (the others open a panel or a drawer). */
export const SLIDER_GROUPS: ImGroupId[] = ['light', 'colour', 'detail', 'effects', 'curve']

/** Colour tracks, low → high, for settings that lean somewhere. */
const TRACKS: Record<string, string[]> = {
  temp: ['#4a7fd4', '#d8d8d8', '#e3b23c'],
  tint: ['#4caf6a', '#d8d8d8', '#c255c9'],
  hue: ['#e05a5a', '#e0c95a', '#5ae07a', '#5ac8e0', '#7a5ae0', '#e05ac8'],
  saturation: ['#8a8a8a', '#f07a7a'],
  vibrance: ['#8a8a8a', '#62d2a6'],
  exposure: ['#141414', '#f4f4f4'],
  highlights: ['#5a5a5a', '#fafafa'],
  shadows: ['#000000', '#8c8c8c'],
  whites: ['#9a9a9a', '#ffffff'],
  blacks: ['#000000', '#6a6a6a'],
  glow: ['#3a3a3a', '#fff1cf'],
  halation: ['#3a2a26', '#ff6a3d'],
  fringe: ['#4a5cff', '#d8d8d8', '#ff4a6a'],
  grain: ['#6a6a6a', '#d0d0d0'],
  flare: ['#2e2a22', '#ffd27a'],
  contrast: ['#7a7a7a', '#f0f0f0']
}

/** One line on what each setting does, shown for a moment when it's chosen. */
const DESCRIBE: Record<string, string> = {
  exposure: 'Overall brightness',
  contrast: 'Difference between the darks and the lights',
  highlights: 'Brightness of the bright areas',
  shadows: 'Brightness of the dark areas',
  whites: 'Where the brightest tones sit',
  blacks: 'Where the darkest tones sit',
  temp: 'Cooler (blue) or warmer (yellow)',
  tint: 'Greener or more magenta',
  vibrance: 'Livens muted colours, gentle on skin',
  saturation: 'Strength of every colour',
  sharpen: 'Crisper fine detail',
  clarity: 'Midtone contrast: more definition; below zero softens',
  texture: 'Fine detail: skin, muscle, fabric; below zero smooths',
  sharpenMask: 'Sharpen edges only: higher keeps smooth skin and noise soft',
  dehaze: 'Cuts haze and flatness for punch; below zero adds a soft haze',
  nrLuma: 'Smooths grain',
  nrColor: 'Removes coloured speckles',
  glow: 'Soft light blooming from the bright areas',
  halation: 'Film look: a red-orange glow around bright highlights',
  fringe: 'Red and blue edges toward the corners, like an old lens',
  vignette: 'Darker (or lighter) corners',
  grain: 'Film grain: fine speckle that looks the same at any size',
  grainSize: 'How coarse the grain is',
  grainRough: 'Smooth and soft, or gritty',
  midpoint: 'How far in the vignette reaches',
  feather: 'How soft the edge is',
  rfeather: 'How soft the radial in the mask is',
  sens: 'How easily the selection stops at an edge',
  focus: 'Keep one tonal range in colour, sink the rest',
  focusDarken: 'How dark the rest goes',
  focusDesat: 'How grey the rest goes',
  size: 'How big it is',
  match: 'Only colours like the one under the centre',
  stretch: 'Stretch it into an oval',
  angle: 'Turn the oval',
  blur: 'Softens the area',
  wash: 'Tints the area toward a colour',
  hue: 'The tint colour',
  bsize: 'Brush size',
  bstr: 'How strong each stroke is',
  bsoft: 'How soft the brush edge is',
  strength: 'How strong the stroke is',
  soft: 'How soft the stroke edge is',
  straighten: 'Turn the photo to level the horizon',
  pv: 'Fix lines that lean in or out (tall buildings)',
  ph: 'Fix lines that lean left or right',
  prot: 'Turn the photo, as part of the perspective fix',
  pasp: 'Stretch it wider or taller',
  psc: 'Zoom the corrected photo in or out',
  ldist: 'Straighten bowed lines: barrel or pincushion',
  lvig: 'Darker or lighter corners from the lens',
  lcaR: 'Red and cyan edges round bright details',
  lcaB: 'Blue and yellow edges round bright details'
}

const fmtDefault = (v: number): string => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`)
export const fmtP = (p: DialParam, v = p.value): string => (p.fmt ?? fmtDefault)(v)
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const snap = (p: DialParam, v: number): number => { const s = p.step ?? 1; return clamp(Math.round(v / s) * s, p.min, p.max) }
const buzz = (ms: number): void => void navigator.vibrate?.(ms)
const Svg = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)

// ---------------------------------------------------------------- the strip of settings (right, or left)

/** A tool in the strip that does something instead of holding a value (the white balance picker, a drawer). */
export interface StripTool { key: string; label: string; on?: boolean; dot?: boolean; run: () => void }

export function ImStrip({ params, sel, off, onPick, mode, side, top, bottom, quietStart, tools = [], head }: {
  params: DialParam[]
  sel: string
  /** Settings switched off (tapped again: they come back to this value). */
  off: Record<string, number>
  onPick: (key: string) => void
  /** names: every name shown (switching setting); quiet: icons only (a value is being dragged). */
  mode: 'idle' | 'names' | 'quiet'
  side: 'right' | 'left'
  top: number
  bottom: number
  /** No name flash when it appears (Retouch: it appears as an item is selected, over its handles). */
  quietStart?: boolean
  /** Tools after the settings, named the same way. */
  tools?: StripTool[]
  /** Above the settings (Crop: the Crop | Perspective | Lens switch). */
  head?: ReactNode
}) {
  // Names show for a moment whenever the group changes, then fold to icons (the chosen one keeps its name).
  const [flash, setFlash] = useState(!quietStart)
  const sig = params.map((p) => p.key).join('|')
  useEffect(() => {
    if (quietStart) return
    setFlash(true)
    const t = setTimeout(() => setFlash(false), 1500)
    return () => clearTimeout(t)
  }, [sig, quietStart])
  // Picking a setting shows the names for a moment too; idle, even the chosen one is just its icon.
  const lastSel = useRef(sel)
  useEffect(() => {
    if (lastSel.current === sel) return
    lastSel.current = sel
    setFlash(true)
    const t = setTimeout(() => setFlash(false), 1200)
    return () => clearTimeout(t)
  }, [sel])
  const wasNames = useRef(false)
  useEffect(() => {
    if (mode === 'names') wasNames.current = true
    else if (wasNames.current) {
      wasNames.current = false
      setFlash(true)
      const t = setTimeout(() => setFlash(false), 1200)
      return () => clearTimeout(t)
    }
  }, [mode])
  // One width for every name in the group, so the strip stays even: measured from the names as drawn (label + value).
  const box = useRef<HTMLDivElement>(null)
  const [nmw, setNmw] = useState(96)
  const vals = params.map((p) => fmtP(p)).join('|')
  useLayoutEffect(() => {
    let w = 0
    for (const nm of box.current?.querySelectorAll<HTMLElement>('.ims-i .nm') ?? []) {
      const kids = [...nm.children] as HTMLElement[]
      w = Math.max(w, kids.reduce((t, c) => t + c.scrollWidth, 0) + 8 * (kids.length - 1) + 2)
    }
    if (w) setNmw(Math.ceil(w))
  }, [sig, vals, tools.length, sel])
  const reduce = useReducedMotion()
  const amp = useSwell(mode === 'names')
  const selI = params.findIndex((p) => p.key === sel)
  // as the slider's ruler: the chosen one at its full size, the others smaller the further away; they stay that way at
  // rest, and shrink a little more while swiping between settings
  const fall = 0.22 + 0.1 * ((amp - 0.4) / 0.6)
  const swell = (i: number): number => (selI < 0 ? 1 : 1 - fall * (1 - Math.exp(-((i - selI) ** 2) / 1.6)))
  // keep the chosen setting in view when the strip scrolls
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('.ims-i.on')
    const b = box.current
    if (!el || !b || b.scrollHeight <= b.clientHeight) return
    b.scrollTo({ top: el.offsetTop - b.clientHeight / 2 + el.offsetHeight / 2, behavior: 'smooth' })
  }, [sel])
  return (
    <motion.div
      layoutScroll
      ref={box}
      className={`ims ${side} ${mode === 'quiet' ? 'quiet' : ''} ${mode === 'names' || flash ? 'names' : ''}`}
      style={{ ['--nmw' as string]: `${nmw}px`, top, maxHeight: Math.max(120, bottom - top) }}
      onPointerDown={(e) => e.stopPropagation()}
      onClickCapture={(e) => touches.active() && (e.stopPropagation(), e.preventDefault())}
    >
      {head}
      {params.map((p, i) => {
        const changed = p.value !== (p.reset ?? 0)
        return (
          <motion.button
            key={p.key}
            className={`ims-i ${p.sub ? 'sub' : ''} ${p.key === sel ? 'on' : ''} ${changed ? 'chg' : ''} ${off[p.key] !== undefined ? 'off' : ''}`}
            onClick={() => onPick(p.key)}
            aria-pressed={p.key === sel}
            aria-label={`${p.label} ${fmtP(p)}`}
            style={{ ['--sc' as string]: swell(i).toFixed(3) }}
            // transform only: the pills' own opacity (quiet, off) stays with the CSS
            initial={reduce ? false : { transform: `translateX(${side === 'right' ? 56 : -56}px)` }}
            animate={{ transform: 'translateX(0px)' }}
            transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.12, delay: Math.min(i, 10) * 0.025 }}
          >
            {p.key === sel && <motion.span layoutId="ims-ring" className="ims-ring" transition={{ type: 'spring', visualDuration: 0.24, bounce: 0.15 }} />}
            <span className="nm">
              <span>{p.label}</span>
              <b>{fmtP(p)}</b>
            </span>
            <span className="ic"><ParamIcon k={p.key} size={18} /></span>
            {changed && <i className="dot" />}
          </motion.button>
        )
      })}
      {tools.map((t, i) => (
        <motion.button
          key={t.key}
          className={`ims-i tool ${i === 0 ? 'first' : ''} ${t.on ? 'on' : ''}`}
          onClick={t.run}
          aria-pressed={t.on}
          aria-label={t.label}
          initial={reduce ? false : { transform: `translateX(${side === 'right' ? 56 : -56}px)` }}
          animate={{ transform: 'translateX(0px)' }}
          transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.12, delay: Math.min(params.length + i, 10) * 0.025 }}
        >
          <span className="nm"><span>{t.label}</span></span>
          <span className="ic"><ParamIcon k={t.key} size={18} /></span>
          {t.dot && <i className="dot" />}
        </motion.button>
      ))}
    </motion.div>
  )
}

// ---------------------------------------------------------------- − / + with typing (tap the value)
function Stepper({ p, x, y, onClose }: { p: DialParam; x: number; y: number; onClose: () => void }) {
  const [typing, setTyping] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const rearm = (): void => {
    clearTimeout(timer.current)
    timer.current = setTimeout(onClose, 3500)
  }
  useEffect(() => {
    rearm()
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const step = p.step ?? 1
  const nudge = (d: number): void => {
    const nv = snap(p, p.value + d * step)
    if (nv !== p.value) { p.onChange(nv); buzz(nv === (p.reset ?? 0) ? 16 : 5) }
    rearm()
  }
  return (
    <motion.div
      className="ims-step"
      style={{ left: clamp(x, 92, window.innerWidth - 92), top: y, x: '-50%', y: '-100%', transformOrigin: '50% 100%' }}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', visualDuration: 0.22, bounce: 0.2 }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button onClick={() => nudge(-1)} aria-label={`Less ${p.label}`}>−</button>
      {typing ? (
        <span>
          <small>{p.label}</small>
          <input
            autoFocus
            type="number"
            inputMode="decimal"
            step={step}
            defaultValue={p.value}
            aria-label={p.label}
            onFocus={(e) => { clearTimeout(timer.current); e.currentTarget.select() }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') { setTyping(false); rearm() }
            }}
            onBlur={(e) => {
              const v = Number(e.currentTarget.value)
              if (e.currentTarget.value.trim() !== '' && Number.isFinite(v)) p.onChange(snap(p, v))
              setTyping(false)
              rearm()
            }}
          />
        </span>
      ) : (
        <span role="button" tabIndex={0} onClick={() => { setTyping(true); clearTimeout(timer.current) }} title="Type a value">
          <small>{p.label}</small>
          {fmtP(p)}
        </span>
      )}
      <button onClick={() => nudge(1)} aria-label={`More ${p.label}`}>+</button>
    </motion.div>
  )
}

// ---------------------------------------------------------------- the sliders
function stops(p: DialParam): string[] | null {
  return TRACKS[p.key] ?? null
}
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [ref])
  return w
}

/** A loupe: a magnified ruler around the value, shown in fine mode. */
function Loupe({ p, x, y }: { p: DialParam; x: number; y: number }) {
  const v = p.value, step = p.step ?? 1, ppu = 9 / step
  const ticks: ReactNode[] = []
  for (let i = -9; i <= 9; i++) {
    const t = Math.round(v / step + i) * step
    if (t < p.min || t > p.max) continue
    const xx = 75 + ((t - v) / step) * (ppu * step), n = Math.round(t / step), big = n % 5 === 0, z = Math.abs(t - (p.reset ?? 0)) < step / 2
    ticks.push(<line key={i} x1={xx} y1={z ? 8 : big ? 12 : 17} x2={xx} y2={30} stroke={z ? '#fff' : 'rgba(255,255,255,0.5)'} strokeWidth={z ? 2.5 : 1.4} />)
    if (big) ticks.push(<text key={`t${i}`} x={xx} y={42} textAnchor="middle" fontSize="9" fill="#8a867e" fontFamily="monospace">{fmtP(p, t)}</text>)
  }
  return (
    <div className="ims-loupe" style={{ left: clamp(x, 80, window.innerWidth - 80), top: y }}>
      <svg width="150" height="46" viewBox="0 0 150 46">
        {ticks}
        <line x1="75" y1="4" x2="75" y2="32" stroke={paramColour(p.key)} strokeWidth="3" strokeLinecap="round" />
      </svg>
    </div>
  )
}

type DragState = { base: number; acc: number; last: number; y: number; fine: boolean }

/** The curved slider across the bottom: the whole range; tap to jump, drag to slide, lift the thumb up for fine. */
/** How far a slider's ruler swells around the knob: eased toward 1 while held, 0.4 at rest. */
function useSwell(held: boolean): number {
  const [amp, setAmp] = useState(0.4)
  const ampRef = useRef(0.4)
  useEffect(() => {
    const to = held ? 1 : 0.4
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setAmp((ampRef.current = to))
    let raf = 0
    const go = (): void => {
      const n = ampRef.current + (to - ampRef.current) * 0.18
      ampRef.current = Math.abs(to - n) > 0.01 ? n : to
      setAmp(ampRef.current)
      if (ampRef.current !== to) raf = requestAnimationFrame(go)
    }
    raf = requestAnimationFrame(go)
    return () => cancelAnimationFrame(raf)
  }, [held])
  return amp
}

/** A dial drag in progress goes back to the value it started from (no undo entry) when a second finger lands anywhere. */
function useCancelOnPair(reset: () => void, p: DialParam) {
  const v0 = useRef<number | null>(null), dead = useRef(false), pr = useRef(p), rs = useRef(reset)
  pr.current = p
  rs.current = reset
  useEffect(() => touches.onPair(() => {
    if (v0.current === null) return
    pr.current.onChange(v0.current)
    v0.current = null
    dead.current = true
    rs.current()
  }), [])
  return { arm: (v: number): void => { v0.current = v; dead.current = false }, disarm: (): void => { v0.current = null }, dead: (): boolean => dead.current }
}

function ArcSlider({ p, onDrag }: { p: DialParam; onDrag: (on: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const W = useWidth(box)
  const [drag, setDrag] = useState<DragState | null>(null)
  const [loupe, setLoupe] = useState<{ x: number; y: number } | null>(null)
  const x0 = 30, x1 = Math.max(x0 + 1, W - 30), R = W * 1.25, cx = W / 2, cy = 12 + R
  const yAt = (x: number): number => cy - Math.sqrt(Math.max(0, R * R - (x - cx) * (x - cx)))
  const xOf = (v: number): number => x0 + (x1 - x0) * ((v - p.min) / (p.max - p.min))
  const path = (a: number, b: number): string => {
    let d = ''
    for (let i = 0; i <= 36; i++) { const x = a + (b - a) * (i / 36); d += `${i ? 'L' : 'M'}${x.toFixed(1)},${yAt(x).toFixed(1)}` }
    return d
  }
  const reset = p.reset ?? 0, tr = stops(p), col = paramColour(p.key), xv = xOf(p.value), xz = xOf(reset)
  const id = `imtrk-${p.key}`
  const amp = useSwell(!!drag)
  const cancel = useCancelOnPair(() => { setDrag(null); setLoupe(null); onDrag(false) }, p)
  const down = (e: React.PointerEvent): void => {
    if (touches.active()) return // a second finger is zooming: the dial sits still until all fingers are up
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    cancel.arm(p.value)
    const r = box.current!.getBoundingClientRect(), x = e.clientX - r.left
    let base = p.value
    if (Math.abs(x - xv) > 26) { base = snap(p, p.min + (p.max - p.min) * ((x - x0) / (x1 - x0))); p.onChange(base); buzz(8) }
    setDrag({ base, acc: 0, last: e.clientX, y: e.clientY, fine: false })
    onDrag(true)
  }
  const move = (e: React.PointerEvent): void => {
    if (!drag || cancel.dead()) return
    const fine = drag.y - e.clientY > 44
    if (fine !== drag.fine) buzz(fine ? 12 : 6)
    const acc = drag.acc + ((e.clientX - drag.last) / ((x1 - x0) / (p.max - p.min))) * (fine ? 0.12 : 1)
    const nv = snap(p, drag.base + acc)
    if (nv !== p.value) { tick(p, p.value, nv); p.onChange(nv) }
    setDrag({ ...drag, acc, last: e.clientX, fine })
    const r = box.current!.getBoundingClientRect()
    setLoupe(fine ? { x: e.clientX, y: r.top + yAt(clamp(e.clientX - r.left, x0, x1)) - 66 } : null)
  }
  const up = (): void => { cancel.disarm(); setDrag(null); setLoupe(null); onDrag(false) }
  return (
    <div className="ims-arc" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {W > 0 && (
        <svg width={W} height={70} viewBox={`0 0 ${W} 70`}>
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x0} y1="0" x2={x1} y2="0">
              {(tr ?? ['#3a3a3e', '#3a3a3e']).map((c, i, a) => <stop key={i} offset={i / (a.length - 1)} stopColor={c} />)}
            </linearGradient>
          </defs>
          <path className="trk" d={path(x0, x1)} stroke={`url(#${id})`} opacity={tr ? 0.5 : 1} />
          {Math.abs(xv - xz) > 0.5 && <path className="trk" d={path(Math.min(xv, xz), Math.max(xv, xz))} stroke={tr ? `url(#${id})` : col} />}
          {Array.from({ length: 41 }, (_, i) => {
            // the ruler under the track (as the corner slider's): swells around the knob while held, lit from zero to it
            const u = i / 40, x = x0 + (x1 - x0) * u, y = yAt(x), nx = (cx - x) / R, ny = (cy - y) / R, big = i % 10 === 0
            const tv = (xv - x0) / (x1 - x0), tz = (xz - x0) / (x1 - x0), d = tv * 40 - i, bump = Math.exp((-d * d) / 42.25)
            const r0 = 11, r1 = r0 + (big ? 8 : 5) + amp * 10 * bump
            const lit = u >= Math.min(tv, tz) - 0.001 && u <= Math.max(tv, tz) + 0.001
            const c = lit ? (tr ? tr[Math.round(u * (tr.length - 1))] : col) : undefined
            return <line key={i} className={`rk ${big ? 'big' : ''} ${lit ? 'lit' : ''}`} style={c ? { stroke: c } : undefined} x1={x + nx * r0} y1={y + ny * r0} x2={x + nx * r1} y2={y + ny * r1} />
          })}
          <line className="zt" x1={xz} y1={yAt(xz) - 11} x2={xz} y2={yAt(xz) + 11} />
          <text className="et" x={x0 - 4} y={yAt(x0) - 13} textAnchor="start">{fmtP(p, p.min)}</text>
          <text className="et" x={x1 + 4} y={yAt(x1) - 13} textAnchor="end">{fmtP(p, p.max)}</text>
          <circle className="knob" cx={xv} cy={yAt(xv)} r={drag ? 15 : 12} stroke={col} />
        </svg>
      )}
      {loupe && <Loupe p={p} x={loupe.x} y={loupe.y} />}
    </div>
  )
}

/** The slider as a quarter circle round a bottom corner, by the thumb (low near the bar, high at the top). */
/**
 * `rest`: the readout (name, value, eye) inside the curve at rest. While the value moves (the knob dragged, or a swipe on
 * the photo: `swiping`) the name and value run along the outside of the arc by the knob instead, and on letting go the
 * readout springs back from there into the curve.
 */
function CornerSlider({ p, side, onDrag, rest, swiping = false }: { p: DialParam; side: 'right' | 'left'; onDrag: (on: boolean) => void; rest?: ReactNode; swiping?: boolean }) {
  // tucked into the corner, thick enough to feel like a control, with a ruler along its inside
  const R = Math.min(136, window.innerWidth * 0.36), S = R + 30
  const right = side === 'right'
  // the arc's centre is the panel's top corner; this box is the square above it
  const C = { x: right ? S - 10 : 10, y: S - 2 }
  const at = (t: number): { x: number; y: number; a: number } => { const a = right ? Math.PI + (t * Math.PI) / 2 : (-t * Math.PI) / 2; return { x: C.x + Math.cos(a) * R, y: C.y + Math.sin(a) * R, a } }
  const tOf = (x: number, y: number): number => { let a = Math.atan2(y - C.y, x - C.x); if (right) { if (a < 0) a += 2 * Math.PI; return (a - Math.PI) / (Math.PI / 2) } return -a / (Math.PI / 2) }
  const path = (t0: number, t1: number): string => { let d = ''; for (let i = 0; i <= 40; i++) { const q = at(t0 + (t1 - t0) * (i / 40)); d += `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}` } return d }
  const box = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<(DragState & { lastT: number }) | null>(null)
  const [loupe, setLoupe] = useState<{ x: number; y: number } | null>(null)
  const amp = useSwell(!!drag)
  const live = !!drag || swiping
  // each let-go springs the readout back in from where the knob was
  const [back, setBack] = useState(0)
  const wasLive = useRef(false)
  useEffect(() => {
    if (wasLive.current && !live) setBack((n) => n + 1)
    wasLive.current = live
  }, [live])
  const reduce = useReducedMotion()
  const reset = p.reset ?? 0, t = (p.value - p.min) / (p.max - p.min), tz = (reset - p.min) / (p.max - p.min)
  const tr = stops(p), col = paramColour(p.key), a0 = at(0), a1 = at(1), kv = at(t), zi = at(tz)
  const id = `imcrn-${p.key}`
  const local = (e: React.PointerEvent): { x: number; y: number } => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const cancel = useCancelOnPair(() => { setDrag(null); setLoupe(null); onDrag(false) }, p)
  const down = (e: React.PointerEvent): void => {
    if (touches.active()) return // a second finger is zooming: the dial sits still until all fingers are up
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    cancel.arm(p.value)
    const q = local(e), tt = clamp(tOf(q.x, q.y), 0, 1)
    let base = p.value
    if (Math.hypot(q.x - kv.x, q.y - kv.y) > 30) { base = snap(p, p.min + (p.max - p.min) * tt); p.onChange(base); buzz(8) }
    setDrag({ base, acc: 0, last: 0, y: 0, fine: false, lastT: tt })
    onDrag(true)
  }
  const move = (e: React.PointerEvent): void => {
    if (!drag || cancel.dead()) return
    const q = local(e), d = Math.hypot(q.x - C.x, q.y - C.y), tt = tOf(q.x, q.y)
    const fine = Math.abs(d - R) > 44
    if (fine !== drag.fine) buzz(fine ? 12 : 6)
    const acc = drag.acc + (tt - drag.lastT) * (p.max - p.min) * (fine ? 0.12 : 1)
    const nv = snap(p, drag.base + acc)
    if (nv !== p.value) { tick(p, p.value, nv); p.onChange(nv) }
    setDrag({ ...drag, acc, lastT: tt, fine })
    setLoupe(fine ? { x: e.clientX - (right ? 90 : -90), y: e.clientY - 70 } : null)
  }
  const up = (): void => { cancel.disarm(); setDrag(null); setLoupe(null); onDrag(false) }
  return (
    <>
      <svg ref={box} className={`ims-corner ${side}`} width={S} height={S} viewBox={`0 0 ${S} ${S}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <defs>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={a0.x} y1={a0.y} x2={a1.x} y2={a1.y}>
            {(tr ?? ['#3a3a3e', '#3a3a3e']).map((c, i, a) => <stop key={i} offset={i / (a.length - 1)} stopColor={c} />)}
          </linearGradient>
        </defs>
        {/* a wide invisible band takes the touches; the rest of the square lets them through to the photo */}
        <path className="hit" d={path(-0.05, 1.05)} />
        <path className="trk" d={path(0, 1)} stroke={`url(#${id})`} opacity={tr ? 0.55 : 1} />
        {Math.abs(t - tz) > 0.003 && <path className="trk" d={path(Math.min(t, tz), Math.max(t, tz))} stroke={tr ? `url(#${id})` : col} />}
        {Array.from({ length: 41 }, (_, i) => {
          // the ruler swells around the knob while it's held, and the ticks from zero to the knob take the track's colour
          const u = i / 40, q = at(u), big = i % 10 === 0, d = t * 40 - i, bump = Math.exp((-d * d) / 42.25)
          const r0 = R - 12, r1 = r0 - (big ? 10 : 6) - amp * 16 * bump
          const lit = u >= Math.min(t, tz) - 0.001 && u <= Math.max(t, tz) + 0.001
          const c = lit ? (tr ? tr[Math.round(u * (tr.length - 1))] : col) : undefined
          return <line key={i} className={`rk ${big ? 'big' : ''} ${lit ? 'lit' : ''}`} style={c ? { stroke: c } : undefined} x1={C.x + Math.cos(q.a) * r0} y1={C.y + Math.sin(q.a) * r0} x2={C.x + Math.cos(q.a) * r1} y2={C.y + Math.sin(q.a) * r1} />
        })}
        <line className="zt" x1={zi.x + Math.cos(zi.a) * 11} y1={zi.y + Math.sin(zi.a) * 11} x2={zi.x - Math.cos(zi.a) * 11} y2={zi.y - Math.sin(zi.a) * 11} />
        <circle className="knob" cx={kv.x} cy={kv.y} r={drag ? 15 : 12} stroke={col} />
        {live && rest && (() => {
          // the name and value along the outside of the arc, centred on the knob (kept clear of the arc's ends); the path
          // runs so the letters stand upright and outward on either side
          const Rt = R + 22, pts: string[] = []
          for (let i = 0; i <= 40; i++) {
            const u = right ? i / 40 : 1 - i / 40, a = right ? Math.PI + (u * Math.PI) / 2 : (-u * Math.PI) / 2
            pts.push(`${i ? 'L' : 'M'}${(C.x + Math.cos(a) * Rt).toFixed(1)},${(C.y + Math.sin(a) * Rt).toFixed(1)}`)
          }
          // the icon sits on the arc just before the text (its width estimated from the characters), turned with it; the
          // whole label stays on the arc, so a long one stops short of its ends
          const L = (Rt * Math.PI) / 2, tw = p.label.length * 7.4 + fmtP(p).length * 10 + 6
          const lo = ((tw / 2 + 24) / L) * 100, hi = 100 - ((tw / 2 + 6) / L) * 100
          const at = Math.min(Math.max(lo, hi), Math.max(lo, (right ? t : 1 - t) * 100))
          const iu = Math.max(0.02, (at / 100) - (tw / 2 + 11) / L), ia = right ? Math.PI + (iu * Math.PI) / 2 : (-(1 - iu) * Math.PI) / 2
          const ix = C.x + Math.cos(ia) * (Rt + 4), iy = C.y + Math.sin(ia) * (Rt + 4), rot = (ia * 180) / Math.PI + (right ? 90 : 90)
          return (
            <g className="arc-read">
              <g transform={`translate(${ix.toFixed(1)} ${iy.toFixed(1)}) rotate(${rot.toFixed(1)}) translate(-7 -7)`}>
                <ParamIcon k={p.key} size={14} className="arc-ic" />
              </g>
              <path id={`${id}-tp`} d={pts.join('')} fill="none" stroke="none" />
              <text textAnchor="middle">
                <textPath href={`#${id}-tp`} startOffset={`${at.toFixed(1)}%`}>
                  <tspan className="n">{p.label}</tspan>
                  <tspan className={`v ${p.value !== (p.reset ?? 0) ? 'chg' : ''}`} dx="6">{fmtP(p)}</tspan>
                </textPath>
              </text>
            </g>
          )
        })()}
      </svg>
      <AnimatePresence>
        {rest && !live && (
          <motion.div
            key={`rest-${back}`}
            className={`imc-read ${side}`}
            // from the knob, overshooting a little as it lands (a rubber band)
            initial={back && !reduce ? { x: kv.x - (right ? S - 40 : 40), y: kv.y - (S - 41), scale: 0.55, opacity: 0.4 } : false}
            animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.08 } }}
            transition={{ type: 'spring', visualDuration: 0.45, bounce: 0.45 }}
          >
            {rest}
          </motion.div>
        )}
      </AnimatePresence>
      {loupe && <Loupe p={p} x={loupe.x} y={loupe.y} />}
    </>
  )
}

// ---------------------------------------------------------------- the bottom panel
export function ImBottom({ group, onGroup, p, panel, top, editCount, pos, onPos, onSlide, dots, hint, area, onNew, bar, stack, noRead = false, holdDesc = false, swiping = false }: {
  group: ImGroupId
  onGroup: (g: ImGroupId | 'more') => void
  /** The chosen setting (slider groups). */
  p: DialParam | null
  /** Retouch / Crop: their own controls in place of the readout and slider. */
  panel: ReactNode
  /** Retouch: its tools and actions, above the readout and slider. */
  top?: ReactNode
  /** How many edits: shown on the bar's Edits button. */
  editCount: number
  pos: SliderPos
  onPos: () => void
  onSlide: (on: boolean) => void
  /** Groups with edits (a dot on their button). */
  dots: Partial<Record<ImGroupId, boolean>>
  hint?: string
  /** Editing an area: the groups that don't apply give their room to one button for the area itself (its shape and
   *  actions, or a new area); the rest keep their places. */
  area?: { label: string; on: boolean; isNew: boolean; onClick: () => void }
  /** Editing an area: the empty gap between the groups and the area's button becomes "+ New area". */
  onNew?: () => void
  /** A swipe on the photo is changing the value (the corner slider's readout follows the knob meanwhile). */
  swiping?: boolean
  /** Swiping up / down through the settings: the one-liner stays up (and follows), and goes half a second after. */
  holdDesc?: boolean
  /** Replaces the group bar (building a mask: Cancel / Done). */
  bar?: ReactNode
  /** The stacked menu (MenuStack) in place of the group bar, outside area mode. */
  stack?: ReactNode
  /** The EDIT root: nothing chosen, so no readout row. */
  noRead?: boolean
}) {
  const [step, setStep] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => setStep(null), [p?.key])
  // What the chosen setting does, for a moment after choosing it (icons alone don't say).
  const [desc, setDesc] = useState<string | null>(null)
  const pk = p?.key
  useEffect(() => {
    const d = pk ? DESCRIBE[pk] : undefined
    setDesc(d ?? null)
    if (!d || holdDesc) return
    const t = setTimeout(() => setDesc(null), 500)
    return () => clearTimeout(t)
  }, [pk, holdDesc])
  const descOn = !!desc && !panel && !step
  return (
    <div className="imb" onPointerDown={(e) => e.stopPropagation()}>
      <AnimatePresence>
        {descOn && (
          <motion.p key="desc" className="imb-desc" initial={{ opacity: 0, transform: 'translate(-50%, 6px)' }} animate={{ opacity: 1, transform: 'translate(-50%, 0px)' }} exit={{ opacity: 0, transition: { duration: 0.35 } }} transition={{ duration: 0.15 }}>
            {desc}
          </motion.p>
        )}
      </AnimatePresence>
      {p && pos !== 'center' && !panel && (
        <CornerSlider
          p={p}
          side={pos}
          onDrag={onSlide}
          swiping={swiping}
          rest={
            <>
              {p.eye && <Eye eye={p.eye} className="imb-eye" />}
              <span className="l">
                <ParamIcon k={p.key} size={13} />
                {p.label}
              </span>
              <button
                className={`v ${p.value !== (p.reset ?? 0) ? 'chg' : ''}`}
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setStep({ x: r.left + r.width / 2, y: r.top - 6 }) }}
                aria-label={`${p.label} ${fmtP(p)}: tap to type`}
              >
                {fmtP(p)}
              </button>
            </>
          }
        />
      )}
      {panel ?? (
        <>
          {top}
          {!(p && pos !== 'center') && !noRead && <div className="imb-read">
            <button className="imb-pos" onClick={onPos} aria-label="Move the slider" title="Slider: across the bottom, or in the right or left corner">
              <Svg d="M7 16l-4-4 4-4M17 8l4 4-4 4M3 12h18" size={16} />
            </button>
            {p ? (
              <>
                <motion.span key={p.key} className="l" initial={{ opacity: 0, transform: 'translateY(4px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ duration: 0.18, ease: 'easeOut' }}>
                  <ParamIcon k={p.key} size={16} />
                  {p.label}
                </motion.span>
                <button
                  className={`v ${p.value !== (p.reset ?? 0) ? 'chg' : ''}`}
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setStep({ x: r.left + r.width / 2, y: r.top - 6 }) }}
                  aria-label={`${p.label} ${fmtP(p)}: tap to type`}
                >
                  {fmtP(p)}
                </button>
                {p.eye ? <Eye eye={p.eye} className="imb-eye" /> : <span className="imb-eye-sp" />}
              </>
            ) : (
              <span className="hint">{hint}</span>
            )}
          </div>}
          {p && pos === 'center' && <ArcSlider p={p} onDrag={onSlide} />}
          {/* Retouch with nothing selected: keep the slider's room so the photo doesn't jump when one is */}
          {!p && top && pos === 'center' && <div className="ims-arc" aria-hidden />}
        </>
      )}
      {bar ?? stack ?? <nav className="imb-bar" aria-label="Edit groups">
        {IM_GROUPS.map((g) =>
          area && AREA_HIDES.includes(g.id) ? (
            // the groups that don't apply leave their room empty (nothing else moves); the last holds the area's button
            g.id === AREA_HIDES[AREA_HIDES.length - 1] ? (
              <span key="area" className="imb-gw area">
                <span className="sep" aria-hidden />
                {!area.isNew && (
                  <button className={`imb-area ${area.on ? 'on' : ''}`} onClick={area.onClick} aria-pressed={area.on} aria-label={`${area.label}: its shape and actions`}>
                    {area.on && <motion.span layoutId="imb-bar-hl" className="imb-hl" transition={{ type: 'spring', visualDuration: 0.28, bounce: 0.18 }} />}
                    <Svg d="M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4" />
                    <span className="t">{area.label}</span>
                  </button>
                )}
              </span>
            ) : g.id === AREA_HIDES[1] ? (
              // the gap: a round amber + with its label
              <span key={g.id} className="imb-gw newgap">
                {onNew && (
                  <button className="imb-new" onClick={onNew} aria-label="New area">
                    <i><Svg d="M12 5v14M5 12h14" size={18} /></i>
                    <span className="t">New area</span>
                  </button>
                )}
              </span>
            ) : (
              <span key={g.id} className="imb-gw" aria-hidden />
            )
          ) : (
            <span key={g.id} className="imb-gw">
              <button onClick={() => onGroup(g.id)} aria-pressed={g.id === group} className={g.id === group ? 'on' : ''}>
                {g.id === group && <motion.span layoutId="imb-bar-hl" className="imb-hl" transition={{ type: 'spring', visualDuration: 0.28, bounce: 0.18 }} />}
                <Svg d={g.icon} />
                {g.label}
                {dots[g.id] && <i className="dot" />}
              </button>
              {g.id === 'looks' && <span className="sep" aria-hidden />}
            </span>
          )
        )}
        <span className="imb-gw">
          <button onClick={() => onGroup('more')} aria-label={`Edits: ${editCount}`}>
            <Svg d="M4 6h2M10 6h10M4 12h2M10 12h10M4 18h2M10 18h10" />
            Edits
            {editCount > 0 && <b className="cnt">{editCount}</b>}
          </button>
        </span>
      </nav>}
      <AnimatePresence>{step && p && <Stepper key={p.key} p={p} x={step.x} y={step.y} onClose={() => setStep(null)} />}</AnimatePresence>
    </div>
  )
}

// ---------------------------------------------------------------- the drawer and the edits list
/** Drawer heights, as a share of the screen: a peek with most of the photo showing, half, and nearly all of it. */
const SNAPS = [0.36, 0.5, 0.92]
const vh = (): number => window.innerHeight
// Each drawer opens where it was last left (per title).
const snapKey = (title?: string): string => `shotlab.edit.drawerSnap.${title ?? ''}`
const savedSnap = (title: string | undefined, start: number): number => {
  try {
    const v = Number(localStorage.getItem(snapKey(title)))
    return localStorage.getItem(snapKey(title)) !== null && v >= 0 && v < SNAPS.length ? v : start
  } catch {
    return start
  }
}

export function ImDrawer({ open, title, onClose, children, start = 0, photoTaps = false }: { open: boolean; title?: string; onClose: () => void; children: ReactNode; start?: number; /** Taps on the photo reach it (e.g. dropping an AI pin) instead of closing the drawer. */ photoTaps?: boolean }) {
  const [snap, setSnap] = useState(() => savedSnap(title, start))
  // While the handle is held: the drawer's height in px follows the finger.
  const [held, setHeld] = useState<number | null>(null)
  const drag = useRef<{ y: number; h: number; ly: number; lt: number; v: number } | null>(null)
  useEffect(() => {
    if (open) setSnap(savedSnap(title, start))
  }, [open, start, title])
  const target = SNAPS[snap] * vh()
  return (
    <AnimatePresence>
      {open && (
        <>
          {/* see-through: the photo stays at full brightness; a tap above the drawer closes it */}
          {!photoTaps && <div className="imd-scrim" onClick={onClose} />}
          <motion.div
            className="imd"
            role="dialog"
            aria-label={title}
            initial={{ height: 0 }}
            animate={{ height: held ?? target }}
            exit={{ height: 0 }}
            transition={held !== null ? { duration: 0 } : { type: 'spring', visualDuration: 0.34, bounce: 0.12 }}
          >
            <div
              className="imd-h"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                drag.current = { y: e.clientY, h: target, ly: e.clientY, lt: e.timeStamp, v: 0 }
                setHeld(target)
              }}
              onPointerMove={(e) => {
                const d = drag.current
                if (!d) return
                const dt = Math.max(1, e.timeStamp - d.lt)
                d.v = (e.clientY - d.ly) / dt
                d.ly = e.clientY
                d.lt = e.timeStamp
                setHeld(Math.min(vh() * 0.95, Math.max(0, d.h - (e.clientY - d.y))))
              }}
              onPointerUp={() => {
                const d = drag.current
                drag.current = null
                if (!d || held === null) return setHeld(null)
                // Where a flick would carry it, then the nearest height; well below the lowest one closes it.
                const h = held - d.v * 140
                setHeld(null)
                if (h < SNAPS[0] * vh() - 90) return onClose()
                let best = 0
                for (let i = 1; i < SNAPS.length; i++) if (Math.abs(SNAPS[i] * vh() - h) < Math.abs(SNAPS[best] * vh() - h)) best = i
                setSnap(best)
                try {
                  localStorage.setItem(snapKey(title), String(best))
                } catch {
                  /* not remembered */
                }
              }}
              onPointerCancel={() => {
                drag.current = null
                setHeld(null)
              }}
            >
              <i />
            </div>
            <div className="imd-b">{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}

/** One thing that has changed on the photo (the Edits history). */
export interface HistoryItem {
  group: string
  id: string
  label: string
  value: string
  /** A ParamIcon key, for rows that are a setting. */
  icon?: string
  off?: boolean
  /** The switch-off eye; absent = nothing to switch off. */
  onToggle?: () => void
  /** Tapping the row goes to it. */
  onJump: () => void
}

/** Edits as history: what has changed, grouped, each row with its value and a switch-off eye. Tap a row to go to it. No sliders. */
export function ImHistory({ items }: { items: HistoryItem[] }) {
  if (!items.length) return <p className="imd-none">Nothing changed yet. Edits you make show up here.</p>
  const groups = [...new Set(items.map((i) => i.group))]
  return (
    <div className="imh">
      {groups.map((g) => (
        <section key={g} aria-label={g}>
          <h3 className="imd-t">{g}</h3>
          {items.filter((i) => i.group === g).map((i) => (
            <div key={i.id} className={`imh-r ${i.off ? 'off' : ''}`}>
              <button className="imh-main" onClick={i.onJump} aria-label={`${i.label} ${i.value}: go to it`}>
                {i.icon ? <ParamIcon k={i.icon} size={18} /> : <i className="imh-dot" aria-hidden />}
                <span className="n">{i.label}</span>
                <b>{i.off ? `${i.value} off` : i.value}</b>
              </button>
              {i.onToggle ? (
                <button className="imh-eye" onClick={i.onToggle} aria-pressed={!i.off} aria-label={`Switch ${i.label} ${i.off ? 'on' : 'off'}`}>
                  <Svg d={i.off ? 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM4 20 20 4' : 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'} size={17} />
                </button>
              ) : (
                <span className="imh-eye sp" aria-hidden />
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- the gesture tip
const TIPS: { text: string; demo: 'x' | 'y' | 'pinch' | 'tap' }[] = [
  { text: 'Slide sideways on the photo to adjust', demo: 'x' },
  { text: 'Slide up or down to switch setting', demo: 'y' },
  { text: 'Two fingers to zoom and move', demo: 'pinch' },
  { text: 'Tap the photo to hide the controls', demo: 'tap' },
  { text: 'Tap a value to type it exactly', demo: 'tap' },
  { text: 'Effects: drag the flare dot on the photo', demo: 'x' }
]

/** One quiet line over the photo, cycling through the gestures with a tiny moving finger. Tap it to close. */
export function ImGestureTip({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0)
  const reduce = useReducedMotion()
  useEffect(() => {
    // Twice round, then it goes by itself.
    if (i >= TIPS.length * 2) return onClose()
    const t = setTimeout(() => setI((n) => n + 1), 2600)
    return () => clearTimeout(t)
  }, [i, onClose])
  const tip = TIPS[i % TIPS.length]
  const loop = { duration: 1.3, repeat: Infinity, repeatDelay: 0.25, ease: 'easeInOut' } as const
  const dot = (anim: Record<string, string[]>, k?: string) => (
    <motion.i key={k} className="igt-dot" animate={reduce ? undefined : anim} transition={loop} />
  )
  return (
    <motion.button
      className="igt"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onClose}
      aria-label={`${tip.text}. Tap to close`}
      initial={{ opacity: 0, transform: 'translate(-50%, 8px)' }}
      animate={{ opacity: 1, transform: 'translate(-50%, 0px)' }}
      exit={{ opacity: 0, transform: 'translate(-50%, 4px)' }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
    >
      <span className="igt-demo" aria-hidden>
        {tip.demo === 'x' && dot({ transform: ['translateX(-6px)', 'translateX(6px)', 'translateX(-6px)'] }, 'x')}
        {tip.demo === 'y' && dot({ transform: ['translateY(-6px)', 'translateY(6px)', 'translateY(-6px)'] }, 'y')}
        {tip.demo === 'pinch' && (
          <>
            {dot({ transform: ['translate(-3px, 3px)', 'translate(-8px, 7px)', 'translate(-3px, 3px)'] }, 'p1')}
            {dot({ transform: ['translate(3px, -3px)', 'translate(8px, -7px)', 'translate(3px, -3px)'] }, 'p2')}
          </>
        )}
        {tip.demo === 'tap' && dot({ transform: ['scale(1)', 'scale(0.6)', 'scale(1)'], opacity: ['1', '0.6', '1'] }, 't')}
      </span>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={tip.text} className="igt-t" initial={{ opacity: 0, transform: 'translateY(5px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} exit={{ opacity: 0, transform: 'translateY(-5px)' }} transition={{ duration: 0.18 }}>
          {tip.text}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  )
}
