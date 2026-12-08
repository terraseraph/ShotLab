import './optics-graphs.css'
import { FALLOFF_MAX, fringeOffsets, gridLines, lensGridMap, lensVigGain, pathOf, perspMap, radialCurve, vignetteCurve, vignetteEdges, type Persp, type Pt } from './optics-math'

// ShotLab: helper graphs for the optics params, drawn in the value readout beside the dial (same look as StackBits' graphs).
// Each is a 110 x 64 SVG that scales with its box; `color` is the param's colour.

const W = 110, H = 64
const cs = (color?: string) => (color ? ({ ['--oc' as string]: color } as React.CSSProperties) : undefined)

/**
 * Brightness (Vignette) or weight (Radial feather) against distance from the centre. The ramp's start and end are marked,
 * and the curve is drawn from the renderer's own formulas. Vignette: amount -100..100, midpoint, feather 0..100.
 * Radial: feather 0..100 (omit `amount` and `midpoint`).
 */
export function FalloffProfile({ kind, amount = 0, midpoint = 50, feather = 50, color }: { kind: 'vignette' | 'radial'; amount?: number; midpoint?: number; feather?: number; color?: string }) {
  const vig = kind === 'vignette'
  const pts = vig ? vignetteCurve(amount, midpoint, feather) : radialCurve(feather)
  // vignette y is a mid-grey's result (0..1); radial y is the weight (0..1)
  const toPx = ([x, y]: Pt): Pt => [6 + (x / FALLOFF_MAX) * (W - 12), H - 8 - y * (H - 18)]
  const line = pts.map(toPx)
  const [a, b] = vig ? vignetteEdges(midpoint, feather) : [1 - feather / 100, 1]
  const base = toPx([0, vig ? 0.5 : 0])[1]
  const area = `${pathOf([line])}L${line[line.length - 1]![0].toFixed(1)} ${(H - 8).toFixed(1)}L${line[0]![0].toFixed(1)} ${(H - 8).toFixed(1)}Z`
  return (
    <span className="mf-opt" style={cs(color)} role="img" aria-label={vig ? `Vignette falloff: amount ${Math.round(amount)}, midpoint ${Math.round(midpoint)}, feather ${Math.round(feather)}` : `Radial falloff: feather ${Math.round(feather)}`}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        <rect className="ramp" x={toPx([a, 0])[0]} y="4" width={Math.max(0, toPx([b, 0])[0] - toPx([a, 0])[0])} height={H - 12} />
        <line className="dg" x1="6" x2={W - 6} y1={base} y2={base} />
        <line className="gr" x1="6" x2={W - 6} y1={H - 8} y2={H - 8} />
        <line className="mk" x1={toPx([1, 0])[0]} x2={toPx([1, 0])[0]} y1="4" y2={H - 8} />
        <path className="fl" d={area} />
        <path className="ln" d={pathOf([line])} />
      </svg>
    </span>
  )
}

const unit = (inset: number) => ([x, y]: Pt): Pt => [inset + x * (W - 2 * inset), inset + y * (H - 2 * inset)]
const gridPath = (map: (x: number, y: number) => Pt, inset: number): string => pathOf(gridLines(map, 8, 5, 20).map((l) => l.map(unit(inset))))

/** Lens: distortion (-100..100) bends a straight grid; Corners (-100..100) darkens or lifts the plate at the edges, as the photo does. */
export function LensGrid({ dist = 0, corners = 0, color }: { dist?: number; corners?: number; color?: string }) {
  const cols = 22, rows = 13
  const cells = []
  if (corners) {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const g = lensVigGain(corners, W, H, (c + 0.5) / cols, (r + 0.5) / rows), l = Math.round(255 * Math.min(1, 0.4 * g))
        cells.push(<rect key={`${r}-${c}`} x={(c * W) / cols} y={(r * H) / rows} width={W / cols + 0.4} height={H / rows + 0.4} fill={`rgb(${l},${l},${l})`} />)
      }
  }
  return (
    <span className="mf-opt" style={cs(color)} role="img" aria-label={`Lens grid: distortion ${Math.round(dist)}, corners ${Math.round(corners)}`}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        {corners ? cells : <rect className="plate" width={W} height={H} />}
        <path className="ln t" d={gridPath(lensGridMap(dist, W, H), 8)} />
      </svg>
    </span>
  )
}

/** Perspective: the photo's grid as the keystone (vertical/horizontal -100..100), rotate (degrees), aspect (-100..100) and scale (50..150) move it, inside the fixed frame. */
export function KeystoneGrid({ v = 0, h = 0, rot = 0, asp = 0, sc = 100, color }: Persp & { color?: string }) {
  const p: Persp = { v, h, rot, asp, sc }
  const map = perspMap(p, W, H)
  const ins = 9
  const outline = pathOf([[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].map(([x, y]) => map(x!, y!)).map(unit(ins))])
  return (
    <span className="mf-opt" style={cs(color)} role="img" aria-label={`Perspective grid: vertical ${Math.round(v)}, horizontal ${Math.round(h)}, rotate ${Math.round(rot)}, aspect ${Math.round(asp)}, scale ${Math.round(sc)}`}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        <rect className="frame" x={ins} y={ins} width={W - 2 * ins} height={H - 2 * ins} />
        <path className="fl" d={outline} />
        <path className="ln t" d={gridPath(map, ins)} />
      </svg>
    </span>
  )
}

/** Fringe: a white edge as three colour copies; red and blue slide apart by caR / caB (-100..100, shown enlarged). Right = away from the photo's centre. */
export function FringeSplit({ caR = 0, caB = 0, color }: { caR?: number; caB?: number; color?: string }) {
  const { r, b } = fringeOffsets(caR, caB, 9)
  const x = 62, w = 16
  return (
    <span className="mf-opt fringe" style={cs(color)} role="img" aria-label={`Fringe: red ${Math.round(caR)}, blue ${Math.round(caB)}`}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        <line className="mk" x1="16" x2="16" y1="6" y2={H - 6} />
        <rect className="c r" x={x + r} y="8" width={w} height={H - 16} />
        <rect className="c g" x={x} y="8" width={w} height={H - 16} />
        <rect className="c b" x={x + b} y="8" width={w} height={H - 16} />
      </svg>
    </span>
  )
}
