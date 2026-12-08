import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { cleanCurve, curveLut } from '@shared/grade'
import { ParamIcon, paramColour } from './ParamIcon'

// ShotLab: small pieces the stacked menu's cards use (docs/AGENT-UI.md, "Stacked menu"): the chip row for a setting, the
// grade wheel readout, the curve graph and the flare's source dot on the photo.

type Pts = [number, number][]
const ID: Pts = [[0, 0], [1, 1]]

/** A setting with a few choices, as chips on the card (never a cycle button). Each has an icon (a ParamIcon key) in its own colour, or a colour dot. */
export function MfChips<T extends string>({ label, value, options, onPick, color }: { label: string; value: T; options: { id: T; label: string; color?: string; icon?: string; /** Icon only (the label stays for screen readers). */ bare?: boolean }[]; onPick: (id: T) => void; color?: string }) {
  return (
    <div className="mf-chips eq" role="radiogroup" aria-label={label} style={color ? ({ ['--c' as string]: color } as CSSProperties) : undefined}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} aria-label={o.bare ? o.label : undefined} className={`mf-chip ${o.id === value ? 'on' : ''}`} onClick={() => (navigator.vibrate?.(4), onPick(o.id))}>
          {o.icon ? <ParamIcon k={o.icon} size={15} color={o.id === value ? 'currentColor' : o.color} /> : o.color && <i style={{ background: o.color }} aria-hidden />}
          {!o.bare && o.label}
        </button>
      ))}
    </div>
  )
}

const TONES: { k: string; label: string; from: number; to: number }[] = [
  { k: 'blacks', label: 'Blacks', from: 0, to: 0.2 },
  { k: 'shadows', label: 'Shadows', from: 0.2, to: 0.5 },
  { k: 'highlights', label: 'Highlights', from: 0.5, to: 0.8 },
  { k: 'whites', label: 'Whites', from: 0.8, to: 1 }
]

/** The Light tab's graph: the live histogram with the four tone regions (Blacks, Shadows, Highlights, Whites) shaded; the strip's chosen one is lit. */
export function ToneHist({ bins, sel }: { bins: number[]; sel: string }) {
  const n = bins.length - 1 || 1
  const d = `M0 40 ${bins.map((v, i) => `L${((i / n) * 100).toFixed(1)} ${(40 - (v / 100) * 38).toFixed(1)}`).join(' ')} L100 40Z`
  return (
    <div className="mf-hist" role="img" aria-label="Histogram with the tone regions">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
        {TONES.map((t) => (
          <rect key={t.k} x={t.from * 100} width={(t.to - t.from) * 100} y="0" height="40" fill={paramColour(t.k)} opacity={sel === t.k ? 0.36 : 0.13} />
        ))}
        <path d={d} fill="rgba(255,255,255,.62)" />
      </svg>
      <span className="rg" aria-hidden>
        {TONES.map((t) => (
          <b key={t.k} style={{ width: `${(t.to - t.from) * 100}%`, color: paramColour(t.k) }}>{t.label}</b>
        ))}
      </span>
    </div>
  )
}

/** The Colour tab's readout: Temp and Tint as their own gradients with a marker at the value. */
export function TempTint({ items }: { items: { key: string; label: string; value: number; min: number; max: number; track?: string }[] }) {
  return (
    <div className="mf-tt" role="img" aria-label={items.map((i) => `${i.label} ${Math.round(i.value)}`).join(', ')}>
      {items.map((i) => (
        <span key={i.key} className="r">
          <ParamIcon k={i.key} size={13} />
          <span className="bar" style={{ background: i.track }}>
            <i style={{ left: `${((i.value - i.min) / (i.max - i.min)) * 100}%` }} />
          </span>
        </span>
      ))}
    </div>
  )
}

/** The Mixer's 8-band bar graph: the current channel's value per band, each bar in its band's colour. Tap a bar to pick that band on the strip. */
export function BandBars({ bands, sel, onPick }: { bands: { key: string; label: string; value: number }[]; sel: string; onPick: (key: string) => void }) {
  return (
    <div className="mf-bands" role="group" aria-label="Mixer bands">
      {bands.map((b) => (
        <button key={b.key} className={`bd ${b.key === sel ? 'on' : ''}`} style={{ ['--bc' as string]: paramColour(b.key) } as CSSProperties} onClick={() => (navigator.vibrate?.(4), onPick(b.key))} aria-label={`${b.label} ${Math.round(b.value)}`} aria-pressed={b.key === sel}>
          <i style={{ height: `${Math.min(50, (Math.abs(b.value) / 100) * 50)}%`, [b.value >= 0 ? 'bottom' : 'top']: '50%' }} />
        </button>
      ))}
    </div>
  )
}

/** The Detail tab's patch: a zoomed look at the photo's centre (Edit draws into it), so sharpen and noise can be judged. */
export const DetailPatch = forwardRef<HTMLCanvasElement>(function DetailPatch(_p, ref) {
  return (
    <span className="mf-patch-wrap">
      <canvas ref={ref} className="mf-patch" width={480} height={160} role="img" aria-label="Zoomed patch of the photo centre: before on the left, after on the right" />
      <i className="b">Before</i>
      <i className="a">After</i>
    </span>
  )
})

/** The grade wheel as a readout: where the chosen range's hue and amount point (it follows the strip's Hue and Amount). */
export function GradeWheel({ hue, amount, lum }: { hue: number; amount: number; lum: number }) {
  const a = (hue * Math.PI) / 180, r = (amount / 100) * 22
  return (
    <span className="mf-wheel" role="img" aria-label={`Grade wheel: hue ${Math.round(hue)}, amount ${Math.round(amount)}`} style={{ ['--wl' as string]: `${50 + lum * 0.3}%` } as CSSProperties}>
      <i style={{ transform: `translate(${(Math.sin(a) * r).toFixed(1)}px, ${(-Math.cos(a) * r).toFixed(1)}px)` }} />
    </span>
  )
}

const H = 120
const PAD = 14
const HIT = 24 // radius of a point's touch target: 48 px across
const MAXPTS = 5

/**
 * The curve graph: 2 to 5 points. Tap an empty place to add one, drag to move, double-tap to remove (the two ends stay).
 * `value` is the recipe's curve (undefined = a straight line); `onChange` gets the points on every move (a straight line
 * comes back as `undefined`).
 */
export function CurveGraph({ value, color, onChange, onDrag }: { value: Pts | undefined; color: string; onChange: (pts: Pts | undefined) => void; onDrag: (on: boolean) => void }) {
  const box = useRef<SVGSVGElement>(null)
  const [w, setW] = useState(300)
  const [pts, setPts] = useState<Pts>(value ?? ID)
  const live = useRef(pts)
  const drag = useRef<number | null>(null)
  const last = useRef({ t: 0, i: -1 })
  // an undo, a reset or another channel changes the recipe's curve: take it over (a straight line with extra points is the same curve)
  const key = JSON.stringify(value ?? null)
  useEffect(() => {
    if (JSON.stringify(cleanCurve(live.current) ?? null) !== key) set(value ?? ID)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const set = (p: Pts): void => {
    live.current = p
    setPts(p)
  }
  const px = ([x, y]: [number, number]): [number, number] => [PAD + x * (w - 2 * PAD), PAD + (1 - y) * (H - 2 * PAD)]
  const at = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left - PAD) / (w - 2 * PAD))), Math.min(1, Math.max(0, 1 - (e.clientY - r.top - PAD) / (H - 2 * PAD)))]
  }
  const emit = (p: Pts): void => {
    set(p)
    onChange(cleanCurve(p))
  }
  const down = (e: React.PointerEvent): void => {
    e.stopPropagation()
    const r = box.current!.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
    let hit = -1, best = HIT
    live.current.forEach((p, i) => {
      const [x, y] = px(p), d = Math.hypot(x - mx, y - my)
      if (d <= best) (best = d), (hit = i)
    })
    const now = performance.now()
    if (hit >= 0 && last.current.i === hit && now - last.current.t < 320 && hit > 0 && hit < live.current.length - 1) {
      last.current = { t: 0, i: -1 }
      return emit(live.current.filter((_, i) => i !== hit))
    }
    last.current = { t: now, i: hit }
    if (hit < 0) {
      if (live.current.length >= MAXPTS) return
      const [x, y] = at(e)
      const p: Pts = [...live.current, [Math.min(0.98, Math.max(0.02, x)), y] as [number, number]].sort((a, b) => a[0] - b[0])
      hit = p.findIndex((q) => q[1] === y && Math.abs(q[0] - x) < 0.03)
      // too close to a neighbour to fit between: no new point
      if (p.some((q, i) => i > 0 && q[0] - p[i - 1]![0] < 0.04)) return
      emit(p)
    }
    drag.current = hit
    e.currentTarget.setPointerCapture(e.pointerId)
    onDrag(true)
  }
  const move = (e: React.PointerEvent): void => {
    const i = drag.current
    if (i === null) return
    const [x, y] = at(e), p = live.current.map((q) => [...q] as [number, number])
    p[i]![1] = y
    if (i > 0 && i < p.length - 1) p[i]![0] = Math.min(p[i + 1]![0] - 0.04, Math.max(p[i - 1]![0] + 0.04, x))
    emit(p)
  }
  const up = (): void => {
    if (drag.current === null) return
    drag.current = null
    onDrag(false)
  }
  const lut = curveLut(pts, 65)
  const line = [...lut].map((v, i) => px([i / 64, v]).map((n) => n.toFixed(1)).join(',')).join(' ')
  return (
    <svg ref={box} className="mf-curve" height={H} role="group" aria-label="Curve graph: tap to add a point, drag to move, double-tap to remove" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ ['--cc' as string]: color } as CSSProperties}>
      {[0.25, 0.5, 0.75].map((g) => (
        <g key={g} className="gr">
          <line x1={px([g, 0])[0]} x2={px([g, 0])[0]} y1={PAD} y2={H - PAD} />
          <line x1={PAD} x2={w - PAD} y1={px([0, g])[1]} y2={px([0, g])[1]} />
        </g>
      ))}
      <line className="dg" x1={px([0, 0])[0]} y1={px([0, 0])[1]} x2={px([1, 1])[0]} y2={px([1, 1])[1]} />
      <polyline className="ln" points={line} />
      {pts.map((p, i) => {
        const [x, y] = px(p)
        return <circle key={i} className="pt" data-pt={i} cx={x} cy={y} r={7} />
      })}
    </svg>
  )
}

/**
 * The flare's light source, a dot on the photo to drag (final-frame position 0..1, as flareX / flareY). Sits inside the zoomed
 * layer on top of the canvas, so it stays on its spot; the dot's touch target is 48 px whatever the zoom.
 */
export function FlareHandle({ canvas, x, y, zoom, onMove }: { canvas: RefObject<HTMLCanvasElement | null>; x: number; y: number; zoom: number; onMove: (x: number, y: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const dragging = useRef(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])
  const cv = canvas.current
  const a = cv && cv.height ? cv.width / cv.height : size.w / Math.max(1, size.h)
  const dw = size.w / Math.max(1, size.h) > a ? size.h * a : size.w, dh = dw / a
  const left = (size.w - dw) / 2 + x * dw, top = (size.h - dh) / 2 + y * dh
  const pos = (e: React.PointerEvent): void => {
    const r = box.current!.getBoundingClientRect(), k = r.width / Math.max(1, size.w) // the layer's on-screen scale
    const fx = (e.clientX - r.left) / k, fy = (e.clientY - r.top) / k
    onMove(Math.min(1, Math.max(0, (fx - (size.w - dw) / 2) / dw)), Math.min(1, Math.max(0, (fy - (size.h - dh) / 2) / dh)))
  }
  return (
    <div className="flare-h" ref={box}>
      {size.w > 0 && (
        <button
          className="flare-dot"
          aria-label="Flare source: drag to move"
          style={{ left, top, ['--k' as string]: 1 / Math.max(1, zoom) } as CSSProperties}
          onPointerDown={(e) => {
            e.stopPropagation()
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            navigator.vibrate?.(6)
          }}
          onPointerMove={(e) => dragging.current && pos(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
        >
          <i />
        </button>
      )}
    </div>
  )
}
