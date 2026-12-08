import { MAX_STOPS } from '../../../lab/ultrahdr'
import './scope.css'

/** HDR export: SDR white (left end) to the gain map's largest boost (`max` stops, default the format's cap), marker at `stops`. 0 = nothing above SDR. */
export function HeadroomMeter({ stops, max = MAX_STOPS }: { stops: number; max?: number }) {
  const v = Math.min(max, Math.max(0, stops))
  const label = v < 0.1 ? 'SDR only' : `+${v.toFixed(1)} stops`
  return (
    <div className="sg-hrw" role="img" aria-label={`HDR headroom ${label} of ${max.toFixed(1)} stops available`}>
      <span className="sg-hr">
        {Array.from({ length: Math.ceil(max) - 1 }, (_, i) => <span key={i} className="tk" style={{ left: `${((i + 1) / max) * 100}%` }} />)}
        <i style={{ left: `${(v / max) * 100}%` }} />
      </span>
      <b>{label}</b>
    </div>
  )
}
