import type { ReactNode } from 'react'
import { Eye, type EyeState } from './Eye'
import { ParamIcon } from './ParamIcon'

/** A centre-zero slider row: label, value, coloured or filled track. Double-click resets to `reset` (0). */
export function Slider({ label, value, min = -100, max = 100, step = 1, fmt, track, reset = 0, onChange, eye, icon, graph, onActive }: { label: string; value: number; min?: number; max?: number; step?: number; fmt?: (v: number) => string; track?: string; reset?: number; onChange: (v: number) => void; eye?: EyeState; /** A ParamIcon key: the same icon and colour as the phone's chip for this setting. */ icon?: string; /** A helper graph of this value, drawn under the track (the caller shows it for the slider last touched). */ graph?: ReactNode; /** The slider was touched or focused. */ onActive?: () => void }) {
  const pct = ((value - min) / (max - min)) * 100
  // the fill starts at 0, or at the reset value when 0 is off the scale (Scale 50-150 % fills from 100 %)
  const origin = min > 0 || max < 0 ? reset : 0
  const zero = ((Math.min(max, Math.max(min, origin)) - min) / (max - min)) * 100
  const fill = track ? undefined : `linear-gradient(90deg, transparent ${Math.min(pct, zero)}%, var(--accent) ${Math.min(pct, zero)}%, var(--accent) ${Math.max(pct, zero)}%, transparent ${Math.max(pct, zero)}%)`
  return (
    <label className={`ep-slider ${value !== reset ? 'changed' : ''}`} onDoubleClick={() => onChange(reset)} onPointerDown={onActive} onFocus={onActive} title="Double-click to reset">
      <span className="ep-sl-label">{icon && <ParamIcon k={icon} size={13} className="sl-ic" />}{label}{eye && <Eye eye={eye} className="sl-eye" />}</span>
      <span className="ep-sl-val">{fmt ? fmt(value) : value > 0 ? `+${Math.round(value)}` : Math.round(value)}</span>
      <span className="ep-sl-track" style={{ background: track ?? 'var(--panel-3)' }}>
        {fill && <span className="ep-sl-fill" style={{ background: fill }} />}
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
      </span>
      {graph && <span className="ep-sl-gfx">{graph}</span>}
    </label>
  )
}

