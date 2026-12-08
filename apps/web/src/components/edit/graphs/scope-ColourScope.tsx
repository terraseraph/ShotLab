import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { hueAngle, scopePoints, SKIN_DEG } from './scope-math'
import './scope.css'

const N = 64 // sample size: at most N x N pixels are read per update

export type ScopeSource = HTMLCanvasElement | ImageBitmap | HTMLImageElement
export interface ColourScopeHandle {
  /**
   * Redraw from `src`. Call it in the SAME task right after the GradeGL draw (like Edit's drawPatch): a WebGL canvas without
   * preserveDrawingBuffer is blank once the frame is presented, so an effect that runs later would read black.
   */
  draw: (src: ScopeSource) => void
}

/**
 * Vectorscope: the photo's colours on a hue wheel (distance from the centre = saturation), the skin-tone line, and an optional
 * lit sector for a Mixer band (`band`: HSV hue centre and width in degrees, red = 0; `color` its tint). Feed it with the ref's `draw(canvas)`.
 */
export const ColourScope = forwardRef<ColourScopeHandle, { size?: number; band?: { hue: number; width: number; color?: string } | null; /** Chroma gain: normal photos' colours are close to grey, so they're pushed out (and clamped to the rim). */ gain?: number }>(function ColourScope({ size = 124, band, gain = 2.5 }, ref) {
  const cv = useRef<HTMLCanvasElement>(null)
  const tmp = useRef<HTMLCanvasElement | null>(null)
  const pts = useRef<Float32Array | null>(null)

  const paint = (): void => {
    const c = cv.current, g = c?.getContext('2d')
    if (!c || !g) return
    const px = c.width, R = px / 2 - 3, m = px / 2, d = px / size // d: device px per css px
    g.clearRect(0, 0, px, px)
    // y is flipped: the scope's Cr axis points up
    const at = (deg: number, r: number): [number, number] => [m + Math.cos((deg * Math.PI) / 180) * r, m - Math.sin((deg * Math.PI) / 180) * r]
    if (band) {
      const a = hueAngle(band.hue), hw = Math.max(4, band.width / 2)
      g.beginPath()
      g.moveTo(m, m)
      g.arc(m, m, R, (-(a + hw) * Math.PI) / 180, (-(a - hw) * Math.PI) / 180)
      g.closePath()
      g.fillStyle = band.color ?? '#fff'
      g.globalAlpha = 0.3
      g.fill()
      g.globalAlpha = 1
    }
    g.lineWidth = d
    g.strokeStyle = 'rgba(255,255,255,.12)'
    for (const r of [R, R * 0.5]) {
      g.beginPath()
      g.arc(m, m, r, 0, 7)
      g.stroke()
    }
    g.beginPath()
    g.moveTo(m - R, m)
    g.lineTo(m + R, m)
    g.moveTo(m, m - R)
    g.lineTo(m, m + R)
    g.stroke()
    g.strokeStyle = 'rgba(255,196,140,.85)' // skin line, one-sided like the real I-line
    g.beginPath()
    g.moveTo(m, m)
    g.lineTo(...at(SKIN_DEG, R))
    g.stroke()
    const p = pts.current
    if (p) {
      g.globalCompositeOperation = 'lighter'
      g.fillStyle = 'rgba(255,255,255,.07)'
      const s = 1.3 * d
      for (let i = 0; i < p.length; i += 2) {
        const x = p[i]! * gain, y = p[i + 1]! * gain, k = Math.min(1, 1 / Math.hypot(x, y)) // the rim stops a very colourful point
        g.fillRect(m + x * k * R - s / 2, m - y * k * R - s / 2, s, s)
      }
      g.globalCompositeOperation = 'source-over'
    }
  }

  useImperativeHandle(ref, () => ({
    draw(src) {
      const w = 'naturalWidth' in src ? src.naturalWidth : src.width, h = 'naturalHeight' in src ? src.naturalHeight : src.height
      if (!w || !h) return
      const k = Math.min(1, N / Math.max(w, h)), tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k))
      const t = (tmp.current ??= document.createElement('canvas'))
      t.width = tw
      t.height = th
      const tg = t.getContext('2d', { willReadFrequently: true })!
      tg.drawImage(src, 0, 0, tw, th)
      pts.current = scopePoints(tg.getImageData(0, 0, tw, th).data, tw, th, 1)
      paint()
    }
  }))
  useEffect(paint, [band?.hue, band?.width, band?.color, size, gain]) // eslint-disable-line react-hooks/exhaustive-deps
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  return <canvas ref={cv} className="sg-scope" width={size * dpr} height={size * dpr} style={{ width: size, height: size }} role="img" aria-label={band ? `Colour scope, ${Math.round(band.hue)} degree band lit` : 'Colour scope'} />
})
