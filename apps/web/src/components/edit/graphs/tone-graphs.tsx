import { useId, type CSSProperties, type ReactNode } from 'react'
import type { Focus, RangeCol, RangeLum, Recipe } from '@shared/grade'
import { ParamIcon, paramColour } from '../ParamIcon'
import { focusDim, focusWeight, histPath, hueReach, lumWeight, smooth, toneResponse } from './tone-math'
import './tone-graphs.css'

// ShotLab: helper graphs for the editor's tone controls. They look like StackBits' ToneHist / CurveGraph and take plain props.
// `bins` is GradeGL.histogram().bins (64 bins, 0..100, display luminance). The range mask works on sqrt-space luminance, which
// is close to display luminance, so the shaded bands line up with the histogram to within a few percent.

const pct = (v: number): number => Math.round(v * 100)
const N = 64
/** An svg path (viewBox 0 0 100 40) of a 0..1 weight over x: the area filled down to the bottom (the clip for the lit histogram), or just the line. */
const weightPath = (w: (x: number) => number, line = false, h = 40, pad = 2): string => {
  const pts = Array.from({ length: N + 1 }, (_, i) => `${((i / N) * 100).toFixed(1)} ${(h - w(i / N) * (h - pad)).toFixed(1)}`)
  return line ? `M${pts.join(' L')}` : `M0 ${h} L${pts.join(' L')} L100 ${h}Z`
}

/** The weight curve over a dim histogram, with the histogram lit where the weight is. */
function Weighted({ bins, w, colour, dim = 0.3 }: { bins: number[]; w: (x: number) => number; colour: string; dim?: number }) {
  const id = useId()
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
      <defs><clipPath id={id}><path d={weightPath(w)} /></clipPath></defs>
      <path d={weightPath(w)} fill={colour} opacity={0.2} />
      <path d={histPath(bins)} fill="#fff" opacity={dim} />
      <path d={histPath(bins)} fill="rgba(255,255,255,.7)" clipPath={`url(#${id})`} />
      <path d={weightPath(w, true)} fill="none" stroke={colour} strokeWidth={1.6} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}

/** Range mask > Luminance: the histogram with the picked band lit, soft edges as ramps. `lum` is the mask's RangeLum (lo, hi, soft 0..1). */
export function ToneRangeGraph({ bins, lum }: { bins: number[]; lum: RangeLum }) {
  const c = paramColour('exposure')
  return (
    <div className="mf-hist tone-g" role="img" aria-label={`Luminance range ${pct(lum.lo)} to ${pct(lum.hi)} percent, edges softened ${pct(lum.soft)} percent`}>
      <Weighted bins={bins} w={(x) => lumWeight(lum, x)} colour={c} />
      <span className="ed l" style={{ left: `${lum.lo * 100}%`, color: c }} aria-hidden>{pct(lum.lo)}</span>
      <span className="ed r" style={{ left: `${lum.hi * 100}%`, color: c }} aria-hidden>{pct(lum.hi)}</span>
    </div>
  )
}

const RING = { r: 36, w: 11, c: 46 }
const pt = (deg: number, r: number): [number, number] => [RING.c + Math.sin((deg * Math.PI) / 180) * r, RING.c - Math.cos((deg * Math.PI) / 180) * r]
const hueDist = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180)

/** Range mask > Colour: a hue ring with the picked hue's reach lit (full core, fading edge), the swatch in the middle. `col` is the mask's RangeCol. */
export function HueRangeRing({ col }: { col: RangeCol }) {
  const { hue, core, edge } = hueReach(col), sw = `rgb(${col.rgb.map((v) => Math.round(v * 255)).join(',')})`
  const grey = col.rgb.every((v) => Math.abs(v - col.rgb[0]!) < 0.02)
  const segs = Array.from({ length: 120 }, (_, i) => {
    const a = i * 3, d = hueDist(a + 1.5, hue), op = grey ? 0.9 : d <= core ? 1 : d >= edge ? 0.2 : 0.2 + 0.8 * (1 - smooth(core, edge, d))
    const [x1, y1] = pt(a, RING.r), [x2, y2] = pt(a + 3.4, RING.r)
    return <path key={i} d={`M${x1.toFixed(2)} ${y1.toFixed(2)} A${RING.r} ${RING.r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`} stroke={`hsl(${a + 1.5},78%,58%)`} strokeWidth={RING.w} opacity={op} fill="none" />
  })
  const [mx, my] = pt(hue, RING.r), width = Math.round(Math.min(core, 180))
  return (
    <div className="tone-ring" role="img" aria-label={`Colour range: hue ${Math.round(hue)} degrees, width plus or minus ${width} degrees, edges softened ${pct(col.soft)} percent`}>
      <svg viewBox="0 0 92 92" aria-hidden>
        {segs}
        {!grey && <circle cx={mx} cy={my} r={7} fill={sw} stroke="#fff" strokeWidth={2} />}
        <circle cx={RING.c} cy={RING.c} r={19} fill={sw} stroke="rgba(255,255,255,.25)" strokeWidth={1} />
      </svg>
      <span className="ro" style={{ color: paramColour('hue') } as CSSProperties}>
        <span><ParamIcon k="hue" size={13} />{grey ? 'grey' : `${Math.round(hue)}°`}</span>
        <span><ParamIcon k="soft" size={13} />±{width}° · {pct(col.soft)}%</span>
      </span>
    </div>
  )
}

/** Tonal focus: the kept range lit, the rest dimmed by Darken; the strip under it shows a colourful tone through Darken and Desaturate. `focus` is the recipe's Focus (darken / desat 0..100); `balance` the grade's balance (default 0). */
export function ToneFocusGraph({ bins, focus, balance = 0 }: { bins: number[]; focus: Focus; balance?: number }) {
  const c = paramColour(focus.range), dim = focusDim(focus.darken), d = focus.desat / 100
  const w = (x: number): number => focusWeight(focus.range, x, balance)
  const stops = Array.from({ length: 17 }, (_, i) => {
    const k = w(i / 16), s = k + (1 - k) * (1 - d), l = k + (1 - k) * dim
    return <stop key={i} offset={`${(i / 16) * 100}%`} stopColor={`hsl(32,${Math.round(80 * s)}%,${Math.round(58 * l)}%)`} />
  })
  const id = useId()
  return (
    <div className="mf-hist tone-g" role="img" aria-label={`Tonal focus on ${focus.range}: the rest darkened ${Math.round(focus.darken)} and desaturated ${Math.round(focus.desat)}`}>
      <Weighted bins={bins} w={w} colour={c} dim={0.3 * dim} />
      <svg className="strip" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id={id}>{stops}</linearGradient></defs>
        <rect width="100" height="5" fill={`url(#${id})`} />
      </svg>
      <span className="ro" aria-hidden style={focus.range === 'highlights' ? { right: 'auto', left: 6 } : undefined}><b style={{ color: paramColour('focus') }}>−{Math.round(focus.darken)}</b><b style={{ color: '#aeb4bf' }}>◐ {Math.round(focus.desat)}</b></span>
    </div>
  )
}

/**
 * A faint luminance (or one channel's) histogram that sits exactly behind CurveGraph's plot area (its 14 px padding, 120 px
 * tall). Wrap the graph: `<CurveHistUnderlay bins={...}><CurveGraph .../></CurveHistUnderlay>`. `colour` tints it per channel.
 */
export function CurveHistUnderlay({ bins, colour = '#fff', children }: { bins: number[]; colour?: string; children: ReactNode }) {
  return (
    <div className="tone-under">
      {bins.length > 0 && (
        <span className="hs" aria-hidden>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d={histPath(bins, 100, 4)} fill={colour} opacity={0.2} /></svg>
        </span>
      )}
      {children}
    </div>
  )
}

const RW = 120, RH = 60, RP = 5
/** The Light sliders' combined tone response (the recipe's exposure, contrast, highlights, shadows, whites, blacks), 120 x 60, over the identity diagonal. */
export function ToneResponse({ recipe, colour = paramColour('exposure') }: { recipe: Recipe; colour?: string }) {
  const v = toneResponse(recipe, 32), n = v.length - 1
  const x = (i: number): number => RP + (i / n) * (RW - 2 * RP), y = (o: number): number => RP + (1 - o) * (RH - 2 * RP)
  const mid = v[n / 2]!, d = Math.abs(mid - 0.5) > 0.005 ? (mid > 0.5 ? ', lifted' : ', lowered') : ''
  return (
    <svg className="tone-resp" viewBox={`0 0 ${RW} ${RH}`} role="img" aria-label={`Tone response: mid grey becomes ${pct(mid)} percent${d}`}>
      <g stroke="currentColor"><line x1={x(n / 2)} x2={x(n / 2)} y1={RP} y2={RH - RP} /><line x1={RP} x2={RW - RP} y1={y(0.5)} y2={y(0.5)} /></g>
      <line className="dg" x1={x(0)} y1={y(0)} x2={x(n)} y2={y(1)} />
      <polyline className="ln" stroke={colour} points={v.map((o, i) => `${x(i).toFixed(1)},${y(o).toFixed(1)}`).join(' ')} />
    </svg>
  )
}
