// ShotLab: Export > tiled rendering. Automatic when a photo is too big for this GPU; this forces it, for testing.
import { useState } from 'react'
import { MfChips } from './StackBits'
import { gpuLimits, lastRender, renderOptions, setRenderOptions, type RenderOptions } from '../../lab/render'

const SIZES = [512, 1024, 2048, 4096]

export function RenderTiles({ card = false }: { card?: boolean }) {
  const [o, setO] = useState<RenderOptions>(renderOptions)
  const lim = gpuLimits()
  const set = (n: RenderOptions): void => {
    setO(n)
    setRenderOptions(n)
  }
  const last = lastRender
  if (card)
    return (
      <>
        <button className={`mf-sw ${o.tiles === 'always' ? 'on' : ''}`} role="switch" aria-checked={o.tiles === 'always'} onClick={() => set({ ...o, tiles: o.tiles === 'always' ? 'auto' : 'always' })}>
          <span className="tg" aria-hidden />
          Render in tiles
        </button>
        {o.tiles === 'always' && <MfChips label="Tile size" value={String(o.tileSize)} onPick={(v) => set({ ...o, tileSize: Number(v) })} options={SIZES.map((s) => ({ id: String(s), label: `${s}` }))} />}
        <p className="mf-hint">{o.tiles === 'always' ? 'Every export renders in tiles and is stitched.' : `Automatic: tiles only for photos over ${lim.maxSize.toLocaleString()} px.`}</p>
      </>
    )
  return (
    <div className="tl-box">
      <label className="tl-row">
        <input type="checkbox" checked={o.tiles === 'always'} onChange={(e) => set({ ...o, tiles: e.target.checked ? 'always' : 'auto' })} />
        <span>Render in tiles</span>
        {o.tiles === 'always' && (
          <select className="tl-size" value={o.tileSize} onChange={(e) => set({ ...o, tileSize: Number(e.target.value) })} aria-label="Tile size">
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s} px
              </option>
            ))}
          </select>
        )}
      </label>
      <p className="tl-note">
        {o.tiles === 'always' ? 'Every export renders in tiles and is stitched (for testing).' : `Automatic: tiles only for photos over ${lim.maxSize.toLocaleString()} px or about ${Math.round(lim.budget / 1e6)} MB of GPU memory on this device.`}
        {last && ` Last export: ${last.width}×${last.height}, ${last.tiled ? `${last.tiles} tiles` : 'one pass'}, ${(last.ms / 1000).toFixed(1)} s${last.encoder === 'js' ? ', strip encoder' : ''}.`}
      </p>
    </div>
  )
}
