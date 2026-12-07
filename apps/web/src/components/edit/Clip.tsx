import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Recipe } from '@shared/grade'
import type { Linear16 } from '../../lab/decode'
import { entry, source } from '../../lab/library'
import { bitrateFor, even, sizeScale } from '../../lab/video/plan'
import { exportVideo, frameAt, openVideo, play, type Playback, type VideoHandle, type VideoInfo } from './videoEngine'
import type { GradeGL } from '@shotlab/grade/gl'
import { MfChips } from './StackBits'
import { Chev } from './MenuStack'
import { ParamIcon } from './ParamIcon'

// ---- the clip: open, show a frame, scrub, play, trim (kept in the recipe as video.trim), export ----
type RV = Recipe & { video?: { trim?: [number, number] } }
const MIN_CUT = 0.2 // shortest clip the trim handles allow (s)
const THUMBS = 8
const PREVIEW_EDGE = 640 // playing: small frames, best effort
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

export const fmtT = (t: number): string => {
  const m = Math.floor(t / 60), s = t - m * 60
  return `${m}:${s < 9.95 ? '0' : ''}${s.toFixed(1)}`
}
export const trimOf = (r: Recipe, dur: number): [number, number] => {
  const t = (r as RV).video?.trim
  return t ? [clamp(t[0], 0, dur), clamp(t[1], 0, dur)] : [0, dur]
}

export interface VideoX { codec: 'avc' | 'hevc'; size: 'original' | '1080' | '720'; quality: number }
const VX_KEY = 'shotlab.video.export'
const readVx = (): VideoX => {
  try {
    const v = JSON.parse(localStorage.getItem(VX_KEY) ?? '{}') as Partial<VideoX>
    return { codec: v.codec === 'hevc' ? 'hevc' : 'avc', size: v.size === '720' || v.size === '1080' ? v.size : 'original', quality: clamp(Number(v.quality) || 75, 1, 100) }
  } catch {
    return { codec: 'avc', size: 'original', quality: 75 }
  }
}

/** The size the file will be (the engine's own rule: Original is capped to 1080p on phones, never upscaled, even numbers). */
export function outSize(info: VideoInfo, vx: VideoX, phone: boolean): { w: number; h: number; capped: boolean } {
  const k = sizeScale(info.width, info.height, vx.size, phone)
  return { w: even(info.width * k), h: even(info.height * k), capped: vx.size === 'original' && phone && k < 1 }
}
/** The size to expect: the encoder's bitrate for this Quality, over the trimmed length, plus the sound. */
export function estBytes(info: VideoInfo, vx: VideoX, phone: boolean, secs: number): number {
  const o = outSize(info, vx, phone)
  return ((bitrateFor(vx.quality, o.w, o.h, info.fps, vx.codec) + (info.hasAudio ? 128_000 : 0)) * secs) / 8
}
const fmtMB = (b: number): string => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} MB`)

/** A small frame as a JPEG data URL for the filmstrip (linear 16-bit -> sRGB). */
function thumbUrl(img: Linear16): string {
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  const g = c.getContext('2d')!
  const px = g.createImageData(img.width, img.height)
  const k = (img.headroom ?? 1) / 65535
  for (let i = 0, o = 0; i < img.data.length; i += 3, o += 4) {
    for (let j = 0; j < 3; j++) {
      const v = clamp(img.data[i + j]! * k, 0, 1)
      px.data[o + j] = (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055) * 255
    }
    px.data[o + 3] = 255
  }
  g.putImageData(px, 0, 0)
  return c.toDataURL('image/jpeg', 0.6)
}

interface Opts {
  shotId: number | null
  shotName: string
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
  /** Put this frame on the stage (graded live like a photo's working image). */
  show: (img: Linear16) => void
  toast: (text: string, tone?: 'error' | 'info') => void
  mobile: boolean
  /** Save the recipe now (before an export reads it). */
  flush: () => Promise<void>
  /** The stage's GPU grader: live playback draws graded frames straight onto it. */
  gl?: () => GradeGL | null
}

export function useClip(o: Opts) {
  const ref = useRef<VideoHandle | null>(null)
  const [info, setInfo] = useState<VideoInfo | null>(null)
  const [t, setT] = useState(0)
  const [thumbs, setThumbs] = useState<string[]>([])
  const [playing, setPlaying] = useState(false)
  const [vx, setVxState] = useState<VideoX>(readVx)
  const setVx = (p: Partial<VideoX>): void => setVxState((v) => (localStorage.setItem(VX_KEY, JSON.stringify({ ...v, ...p })), { ...v, ...p }))
  const [job, setJob] = useState<{ done: number; total: number; t0: number } | null>(null)
  const [result, setResult] = useState<{ key: string; blob: Blob; name: string } | null>(null)
  const ctl = useRef<AbortController | null>(null)
  const serial = useRef<Promise<unknown>>(Promise.resolve()) // the engine decodes one frame at a time
  const want = useRef<number | null>(null)
  const draining = useRef(false)
  const playRef = useRef(false)
  const live = useRef<Playback | null>(null)
  const tRef = useRef(0)
  const oRef = useRef(o)
  oRef.current = o

  const run = <T,>(f: () => Promise<T>): Promise<T> => {
    const p = serial.current.then(f, f)
    serial.current = p.catch(() => undefined)
    return p
  }
  const edge = o.mobile ? 1280 : 1920
  const draw = async (at: number, e: number): Promise<void> => {
    const h = ref.current
    if (!h) return
    try {
      const img = await frameAt(h, at, e)
      if (ref.current === h) oRef.current.show(img)
    } catch (err) {
      oRef.current.toast(`Couldn't read that frame: ${(err as Error).message}`, 'error')
    }
  }
  /** Open the clip for `id` and return its first frame (Edit puts it on the stage). */
  const open = async (id: number, signal: AbortSignal): Promise<Linear16> => {
    const h = await openVideo(await source().read(entry(id).photo))
    if (signal.aborted) {
      h.close()
      throw new DOMException('Aborted', 'AbortError')
    }
    ref.current = h
    setInfo(h.info)
    const img = await run(() => frameAt(h, 0, edge))
    // filmstrip: one cell at a time, queued behind scrubbing
    const out: string[] = []
    let i = 0
    const next = (): void => {
      const k = i++
      if (ref.current !== h || k >= THUMBS) return
      void run(async () => {
        try {
          const f = await frameAt(h, ((k + 0.5) / THUMBS) * h.info.duration, 96)
          if (ref.current === h) {
            out[k] = thumbUrl(f)
            setThumbs([...out])
          }
        } catch { /* a missing cell stays dark */ }
      }).then(next)
    }
    next()
    return img
  }
  useEffect(() => {
    setInfo(null)
    setThumbs([])
    setT(0)
    tRef.current = 0
    setPlaying(false)
    playRef.current = false
    setResult(null)
    return () => {
      playRef.current = false
      live.current?.stop()
      live.current = null
      ctl.current?.abort()
      const h = ref.current
      ref.current = null
      if (h) void serial.current.then(() => h.close())
    }
  }, [o.shotId])

  const dur = info?.duration ?? 0
  const trim = useMemo(() => (info ? trimOf(o.recipe, info.duration) : ([0, 0] as [number, number])), [o.recipe, info])
  const trimRef = useRef(trim)
  trimRef.current = trim

  /** Scrub: show the frame at `at` (latest wins while a decode is running). */
  const seek = useCallback((at: number): void => {
    tRef.current = at
    setT(at)
    want.current = at
    playRef.current = false
    if (live.current) (live.current.stop(), (live.current = null), setPlaying(false))
    if (draining.current) return
    draining.current = true
    void run(async () => {
      try {
        while (want.current !== null) {
          const w = want.current
          want.current = null
          await draw(w, edge)
        }
      } finally {
        draining.current = false
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edge])
  const togglePlay = (): void => {
    if (playRef.current) {
      playRef.current = false
      return
    }
    const [a, b] = trimRef.current
    const from = tRef.current >= b - 0.05 || tRef.current < a ? a : tRef.current
    // Real time on the GPU (graded live, with sound) when the stage's grader can take video frames; the frame-by-frame
    // preview below is the fallback.
    const gl = oRef.current.gl?.(), h = ref.current
    if (live.current) {
      live.current.stop()
      live.current = null
      setPlaying(false)
      seek(tRef.current) // back to a full-size frame
      return
    }
    if (gl && h) {
      setPlaying(true)
      const end = (): void => {
        live.current?.stop()
        live.current = null
        setPlaying(false)
        seek(tRef.current)
      }
      play(h, gl, () => oRef.current.recipe, from, b, (at) => {
        tRef.current = at
        setT(at)
        if (at >= b - 0.04) end()
      }, { maxEdge: o.mobile ? 1280 : 1920 })
        .then((pb) => (live.current = pb))
        .catch(() => (setPlaying(false), playFrames(from, b)))
      return
    }
    playFrames(from, b)
  }
  const playFrames = (from: number, b: number): void => {
    playRef.current = true
    setPlaying(true)
    void run(async () => {
      const t0 = performance.now()
      let last = from
      while (playRef.current) {
        last = from + (performance.now() - t0) / 1000
        if (last >= b) {
          last = b
          break
        }
        tRef.current = last
        setT(last)
        await draw(last, PREVIEW_EDGE)
      }
      playRef.current = false
      setPlaying(false)
      if (want.current === null) {
        tRef.current = last
        setT(last)
        await draw(last, edge) // back to a full-size frame
      }
    })
  }

  /** Trim in the recipe (so Undo works); the whole clip stores nothing. */
  const setTrim = (tr: [number, number]): void => {
    const a = Math.round(clamp(tr[0], 0, dur) * 100) / 100, b = Math.round(clamp(tr[1], 0, dur) * 100) / 100
    const whole = a <= 0.001 && b >= dur - 0.001
    o.update((r) => {
      const { video, ...rest } = r as RV
      if (whole) return rest as Recipe
      return { ...rest, video: { ...video, trim: [a, b] } } as Recipe
    })
  }

  // ---- export
  const phone = o.mobile
  const why = info ? info.why ?? (!info.canDecode ? "This browser can't read this video." : !info.canEncode.avc && !info.canEncode.hevc ? "This browser can't write MP4 video." : '') : ''
  const canExport = !!info && !why
  const render = async (): Promise<{ blob: Blob; name: string } | null> => {
    const h = ref.current
    if (!h || !info) return null
    const key = JSON.stringify([o.recipe, vx, trim])
    if (result?.key === key) return result
    await o.flush()
    const c = (ctl.current = new AbortController())
    const t0 = performance.now()
    setJob({ done: 0, total: 1, t0 })
    try {
      const blob = await exportVideo(h, o.recipe, { trim, size: vx.size, quality: vx.quality, codec: vx.codec === 'hevc' && info.canEncode.hevc ? 'hevc' : 'avc' }, (done, total) => setJob({ done, total, t0 }), c.signal)
      const r = { key, blob, name: `${o.shotName}_edit.mp4` }
      setResult(r)
      return r
    } catch (e) {
      if ((e as Error).name === 'AbortError' || c.signal.aborted) o.toast('Export cancelled', 'info')
      else o.toast(`Video export failed: ${(e as Error).message}`, 'error')
      return null
    } finally {
      setJob(null)
    }
  }
  const download = (r: { blob: Blob; name: string }): void => {
    const href = URL.createObjectURL(r.blob)
    Object.assign(document.createElement('a'), { href, download: r.name }).click()
    setTimeout(() => URL.revokeObjectURL(href), 30_000)
  }
  const share = async (r: { blob: Blob; name: string }): Promise<void> => {
    const file = new File([r.blob], r.name, { type: 'video/mp4' })
    try {
      if (!navigator.canShare?.({ files: [file] })) return download(r)
      await navigator.share({ files: [file], title: r.name })
    } catch (e) {
      const n = (e as Error).name
      if (n === 'NotAllowedError') o.toast('Tap Share again to send it', 'info') // the tap expired while rendering; the result is kept
      else if (n !== 'AbortError') o.toast(`Couldn't share: ${(e as Error).message}`, 'error')
    }
  }
  const go = async (after: 'export' | 'share' | 'save'): Promise<void> => {
    if (o.shotId === null) return
    const r = await render()
    if (!r) return
    if (after === 'share') return share(r)
    if (after === 'save') {
      download(r)
      return o.toast(`Saved ${r.name}`)
    }
    const done = await source().saveCopy(entry(o.shotId).photo, r.name, r.blob)
    o.toast(`${done === 'downloaded' ? 'Downloaded' : 'Saved'} ${r.name}${done === 'downloaded' ? '' : ' to Edited'}`)
  }
  const cancel = (): void => ctl.current?.abort()

  return { info, t, dur, trim, thumbs, playing, seek, togglePlay, setTrim, open, vx, setVx, job, result, go, cancel, canExport, why, phone }
}
export type Clip = ReturnType<typeof useClip>

// ---- the timeline bar: filmstrip, playhead, trim handles ----
type Drag = 'in' | 'out' | 'head'
export function Timeline({ c }: { c: Clip }) {
  const track = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ what: Drag; at: number } | null>(null)
  const [a, b] = c.trim
  const d = Math.max(0.01, c.dur)
  const [la, lb] = drag?.what === 'in' ? [drag.at, b] : drag?.what === 'out' ? [a, drag.at] : [a, b]
  const pct = (v: number): string => `${(v / d) * 100}%`
  const at = (e: React.PointerEvent): number => {
    const r = track.current!.getBoundingClientRect()
    return clamp((e.clientX - r.left) / r.width, 0, 1) * d
  }
  const move = (e: React.PointerEvent, what: Drag | undefined): void => {
    if (!what) return
    let v = at(e)
    if (what === 'in') v = clamp(v, 0, b - MIN_CUT)
    if (what === 'out') v = clamp(v, a + MIN_CUT, d)
    setDrag({ what, at: v })
    c.seek(v) // the photo shows the frame under the handle
  }
  const down = (e: React.PointerEvent): void => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = track.current!.getBoundingClientRect()
    const x = e.clientX - r.left, px = (v: number): number => (v / d) * r.width
    const near = 24 // a finger-sized target around each handle
    const dIn = Math.abs(x - px(a)), dOut = Math.abs(x - px(b))
    move(e, dIn < near && dIn <= dOut ? 'in' : dOut < near ? 'out' : 'head')
  }
  const up = (): void => {
    if (drag?.what === 'in') c.setTrim([drag.at, b])
    if (drag?.what === 'out') c.setTrim([a, drag.at])
    setDrag(null)
  }
  return (
    <div className={`vt ${drag ? 'drag' : ''}`} role="group" aria-label="Video timeline" onPointerDown={(e) => e.stopPropagation()}>
      <button className="vt-play" onClick={c.togglePlay} aria-label={c.playing ? 'Pause' : 'Play'} title={c.playing ? 'Pause' : 'Play the trimmed clip (small preview)'}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>{c.playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5v14l11-7z" />}</svg>
      </button>
      <div className="vt-bar" onPointerDown={down} onPointerMove={(e) => drag && move(e, drag.what)} onPointerUp={up} onPointerCancel={up} role="slider" aria-label="Frame" aria-valuemin={0} aria-valuemax={d} aria-valuenow={c.t} aria-valuetext={fmtT(c.t)}>
        <div className="vt-track" ref={track}>
          <div className="vt-film">
            {Array.from({ length: THUMBS }, (_, i) => <span key={i} style={c.thumbs[i] ? { backgroundImage: `url(${c.thumbs[i]})` } : undefined} />)}
          </div>
          <i className="vt-dim" style={{ left: 0, width: pct(la) }} />
          <i className="vt-dim" style={{ left: pct(lb), right: 0 }} />
          <i className="vt-cut" style={{ left: pct(la), width: pct(lb - la) }} />
          <i className="vt-head" style={{ left: pct(clamp(c.t, 0, d)) }} />
          <i className={`vt-h in ${drag?.what === 'in' ? 'on' : ''}`} style={{ left: pct(la) }} aria-hidden />
          <i className={`vt-h out ${drag?.what === 'out' ? 'on' : ''}`} style={{ left: pct(lb) }} aria-hidden />
          {drag && <b className="vt-tip" style={{ left: pct(drag.what === 'head' ? c.t : drag.at) }}>{fmtT(drag.what === 'head' ? c.t : drag.at)}</b>}
        </div>
      </div>
    </div>
  )
}

// ---- the EXPORT card for a video ----
export function VideoXCard({ c, onMore }: { c: Clip; onMore?: () => void }) {
  const [more, setMore] = useState(false)
  const info = c.info
  if (!info) return <p className="mf-hint">Reading the video…</p>
  const secs = Math.max(0, c.trim[1] - c.trim[0])
  const o = outSize(info, c.vx, c.phone)
  const j = c.job
  if (j) {
    const frac = j.total ? j.done / j.total : 0
    const left = frac > 0.03 ? ((performance.now() - j.t0) / frac) * (1 - frac) / 1000 : null
    return (
      <div className="vx-prog" role="status">
        <div className="bk-bar"><span style={{ width: `${Math.round(frac * 100)}%` }} /></div>
        <p className="mf-out">Frame {j.done} / {j.total} · {Math.round(frac * 100)}%{left !== null ? ` · about ${left < 90 ? `${Math.ceil(left)} s` : `${Math.ceil(left / 60)} min`} left` : ''}</p>
        <div className="mf-acts"><button className="mf-btn danger" onClick={c.cancel}>Cancel</button></div>
      </div>
    )
  }
  const bi = (k: string, cur = false): React.ReactElement => <ParamIcon k={k} size={15} color={cur ? 'currentColor' : undefined} />
  const off = !c.canExport
  return (
    <>
      <MfChips label="Video format" value={c.vx.codec === 'hevc' && !info.canEncode.hevc ? 'avc' : c.vx.codec} onPick={(codec) => c.setVx({ codec })} options={[{ id: 'avc', label: 'MP4 · H.264', icon: 'vAvc' }, ...(info.canEncode.hevc ? [{ id: 'hevc' as const, label: 'MP4 · HEVC', icon: 'vHevc' }] : [])]} />
      <MfChips label="Video size" value={c.vx.size} onPick={(size) => c.setVx({ size })} options={[{ id: 'original', label: 'Original', icon: 'rzOrig' }, { id: '1080', label: '1080p', icon: 'vs1080' }, { id: '720', label: '720p', icon: 'vs720' }]} />
      <p className="mf-out" data-export="out-size">{o.w} × {o.h} · {Math.round(info.fps)} fps · ~{fmtMB(estBytes(info, c.vx, c.phone, secs))}</p>
      <p className="mf-out vx-trim" data-export="trim">
        <span>Trim {fmtT(c.trim[0])} – {fmtT(c.trim[1])} · {secs.toFixed(1)} s</span>
        <button className="mf-i" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-label="About video export">ⓘ</button>
        {onMore && <button className="vx-more" onClick={onMore}>More<Chev /></button>}
      </p>
      {off ? <p className="mf-hint" role="alert">{c.why}</p> : o.capped && <p className="mf-hint">Original is capped to 1080p on phones.</p>}
      {more && <p className="mf-hint">The whole clip gets this one edit. Sound is copied as it is. Quality 1–100 is on the dial. Trim on the bar under the photo. HDR and AI Denoise are photo-only.</p>}
      {c.result && <p className="mf-out vx-done">Ready · {c.result.name} · {fmtMB(c.result.blob.size)}</p>}
      <div className="mf-acts">
        <button className="mf-btn go" disabled={off} onClick={() => void c.go('export')}>{bi('bExport', true)}Export</button>
        <button className="mf-btn" disabled={off} onClick={() => void c.go('share')}>{bi('bShare')}Share</button>
        <button className="mf-btn" disabled={off} onClick={() => void c.go('save')}>{bi('bSaveDev')}Save to device</button>
      </div>
    </>
  )
}
