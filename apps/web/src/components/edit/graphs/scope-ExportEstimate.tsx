import { useEffect, useRef, useState } from 'react'
import { FORMAT_MIME, type ExportFormat } from '../../../lab/export-options'
import { estimateBytes, fmtBytes, type SizeSample } from './scope-math'
import './scope.css'

const QS = [50, 65, 80, 90, 100]
const S = 256 // sample edge, px

const toBlob = (c: HTMLCanvasElement, type: string, q: number): Promise<Blob | null> => new Promise((r) => c.toBlob(r, type, q / 100))

/**
 * Size-vs-quality curve (quality 50..100) for the chosen format at the output size, the current quality marked, "≈ x MB".
 * Encodes one 256 px sample cut from `source` at the OUTPUT scale (so detail density matches) at 5 qualities, debounced and
 * cached per (format, output size, `rev`); bump `rev` when the edit changes. The sample is read after the debounce, so `source`
 * must hold its pixels then: pass a 2D canvas (e.g. the one the preview is copied to), not a WebGL canvas without
 * preserveDrawingBuffer. PNG has no quality (one sample, no curve); TIFF is the raw size.
 */
export function ExportEstimate({ source, format, quality, outW, outH, bits = 8, rev = 0 }: { source: HTMLCanvasElement | null; format: ExportFormat; quality: number; outW: number; outH: number; bits?: 8 | 16; rev?: number }) {
  const [samples, setSamples] = useState<SizeSample[] | null>(null)
  const cache = useRef(new Map<string, SizeSample[]>())
  const lossy = format === 'jpeg' || format === 'webp' || format === 'avif'
  const key = `${format}|${outW}x${outH}|${rev}`

  useEffect(() => {
    if (format === 'tiff' || !source || !source.width || !outW) return setSamples(null)
    const hit = cache.current.get(key)
    if (hit) return setSamples(hit)
    let dead = false
    const t = setTimeout(async () => {
      const sc = outW / source.width, side = Math.min(source.width, source.height, Math.round(S / sc))
      const c = document.createElement('canvas')
      c.width = c.height = S
      c.getContext('2d')!.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, S, S)
      const out: SizeSample[] = []
      for (const q of lossy ? QS : [100]) {
        const b = await toBlob(c, FORMAT_MIME[format], q)
        if (!b || b.type !== FORMAT_MIME[format]) return // this browser can't encode the format: show nothing
        out.push({ q, bytes: b.size })
      }
      cache.current.set(key, out)
      if (!dead) setSamples(out)
    }, 400)
    return () => {
      dead = true
      clearTimeout(t)
    }
  }, [source, key, format, lossy, outW]) // eslint-disable-line react-hooks/exhaustive-deps

  const px = outW * outH
  const at = (q: number): number => estimateBytes(samples ?? [], q, S * S, px)
  const bytes = format === 'tiff' ? px * 3 * (bits / 8) : samples ? at(quality) : 0
  if (!bytes) return null
  const X = (q: number): number => (q - 50) * 2
  const mx = lossy ? at(100) : 1
  const mn = lossy ? at(50) : 0
  const Y = (b: number): number => 54 - ((b - mn) / Math.max(1, mx - mn)) * 46 // the y axis spans this photo's smallest to largest size
  const line = lossy ? Array.from({ length: 26 }, (_, i) => `${i === 0 ? 'M' : 'L'}${X(50 + i * 2)} ${Y(at(50 + i * 2)).toFixed(1)}`).join(' ') : ''
  return (
    <div className={`sg-est ${lossy ? '' : 'flat'}`} role="img" aria-label={`Estimated file size about ${fmtBytes(bytes)}${lossy ? ` at quality ${Math.round(quality)}` : ''}`}>
      {lossy && (
        <svg viewBox="0 0 100 56" preserveAspectRatio="none" aria-hidden>
          <line className="gr" x1={X(75)} x2={X(75)} y1="0" y2="56" />
          <path className="fl" d={`${line} L100 56 L0 56Z`} />
          <path className="ln" d={line} />
          <line className="cur" x1={X(quality)} x2={X(quality)} y1="0" y2="56" />
        </svg>
      )}
      <span className="rd">≈ {fmtBytes(bytes)}</span>
      {lossy && (
        <span className="ax" aria-hidden>
          <b>50</b>
          <b>100</b>
        </span>
      )}
    </div>
  )
}
