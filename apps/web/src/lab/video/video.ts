/**
 * In-browser video engine: open a clip, show any frame graded like a photo, export the graded clip as MP4.
 * Mediabunny (MPL-2.0, used unmodified, loaded on first use) demuxes/muxes and drives WebCodecs: it seeks from the
 * nearest key frame and keeps its decoder at the last position, decodes the trimmed range, hands each frame to our
 * `process` hook (grade on an off-screen GradeGL, same recipe path as photo export), encodes and writes the MP4 with
 * the source audio (copied when MP4 can hold it, else re-encoded to AAC). It holds a few frames at a time.
 * Colour: see ./colour.ts. Pure maths (bitrate, size, trim) is in ./plan.ts.
 */
import { BASE_JPEG, geoView, prepare, srgbToLinear, type GeoView, type Recipe } from '@shotlab/grade'
import { GradeGL, parseWorking, strokeMask, type Working } from '@shotlab/grade/gl'
import { bitmapLinear, toSdw1, type Linear16 } from '../decode'
import { bitrateFor, clampTrim, even, sizeScale, type VideoSize } from './plan'

type MB = typeof import('mediabunny')

export interface VideoInfo {
  duration: number
  width: number
  height: number
  fps: number
  rotation: 0 | 90 | 180 | 270
  hasAudio: boolean
  codec: string
  canDecode: boolean
  canEncode: { avc: boolean; hevc: boolean }
  why?: string
}

export interface VideoHandle {
  info: VideoInfo
  close(): void
  /** @internal */
  mb: MB
  /** @internal */
  input: InstanceType<MB['Input']>
  /** @internal */
  track: InstanceType<MB['InputVideoTrack']>
  /** @internal the opened file, for live playback (an HTMLVideoElement plays it) */
  blob: Blob
  /** @internal */
  player?: Playback
  /** @internal */
  sink?: { key: string; s: InstanceType<MB['CanvasSink']> }
}

export interface VideoExportOptions {
  trim: [number, number]
  size: VideoSize
  quality: number
  codec: 'avc' | 'hevc'
  /** false forces the CPU path (testing, comparing); default: GPU upload when the browser supports it, else CPU. */
  gpu?: boolean
}

/** Which path the last export ran and what it cost per frame (for the UI and for measuring). */
export let lastExport: { path: 'gpu' | 'cpu'; frames: number; msPerFrame: number } | null = null

/** Phones (touch first, or iOS) never export above 1080p. */
const isPhone = (): boolean => (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) || /iPhone|iPad|iPod/.test(navigator.userAgent)

export async function openVideo(file: Blob): Promise<VideoHandle> {
  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('No video found in this file.')
    const [duration, stats, audio, codec, canDecode] = await Promise.all([
      input.computeDuration(),
      track.computePacketStats(120),
      input.getPrimaryAudioTrack(),
      track.getCodecParameterString(),
      track.canDecode()
    ])
    const width = track.displayWidth, height = track.displayHeight
    const [avc, hevc] = await Promise.all((['avc', 'hevc'] as const).map((c) => mb.canEncodeVideo(c, { width: even(width), height: even(height) }).catch(() => false)))
    const name = track.codec ?? 'unknown'
    const phone = isPhone()
    const why = !canDecode
      ? `This ${phone ? 'phone' : 'browser'} can't decode ${name.toUpperCase()} video${phone ? '; try a desktop browser' : '; try Chrome or Edge, or convert the clip to H.264'}.`
      : !avc && !hevc
        ? `This ${phone ? 'phone' : 'browser'} can't encode video, so the graded clip can't be saved here.`
        : undefined
    const info: VideoInfo = { duration, width, height, fps: Number.isFinite(stats.averagePacketRate) ? Math.round(stats.averagePacketRate * 100) / 100 : 30, rotation: track.rotation, hasAudio: !!audio, codec: codec ?? name, canDecode, canEncode: { avc, hevc }, ...(why ? { why } : {}) }
    const h: VideoHandle = { info, mb, input, track, blob: file, close: () => (stop(h), input.dispose()) }
    return h
  } catch (e) {
    input.dispose()
    throw e
  }
}

/** One frame (upright, colour converted by the browser) at `t` seconds, at most `maxEdge` on its long side, as linear 16-bit like a photo. */
export async function frameAt(h: VideoHandle, t: number, maxEdge: number): Promise<Linear16> {
  const { width, height } = h.info
  const k = Math.min(1, maxEdge / Math.max(width, height))
  const w = even(width * k), ht = even(height * k)
  const key = `${w}x${ht}`
  if (h.sink?.key !== key) h.sink = { key, s: new h.mb.CanvasSink(h.track, { width: w, height: ht, fit: 'fill' }) }
  const first = await h.track.getFirstTimestamp()
  const got = await h.sink.s.getCanvas(Math.min(Math.max(t, first), Math.max(first, h.info.duration - 1e-3)))
  if (!got) throw new Error('No frame at that time.')
  const bmp = await createImageBitmap(got.canvas)
  try {
    return { width: w, height: ht, raw: false, data: bitmapLinear(bmp, w, ht) }
  } finally {
    bmp.close()
  }
}

/** 8-bit sRGB code -> half float linear, the photo path's linearisation (decode.ts) without the 16-bit detour per pixel. */
let lut: Uint16Array | null = null
function halfLut(): Uint16Array {
  if (lut) return lut
  const data = new Uint16Array(256 * 3)
  for (let i = 0; i < 256; i++) data.fill(Math.round(Math.min(1, srgbToLinear(i / 255)) * 65535), i * 3, i * 3 + 3)
  const half = parseWorking(toSdw1({ width: 256, height: 1, raw: false, data })).half
  lut = new Uint16Array(256)
  for (let i = 0; i < 256; i++) lut[i] = half[i * 3]!
  return lut
}

const abortError = (): Error => new DOMException('Export cancelled', 'AbortError')

/**
 * Grades and saves the clip (trim range, size, quality, codec) as MP4. `onProgress(done, total)` is per frame.
 * Abort the signal to cancel: nothing is written and this rejects with an AbortError.
 */
export async function exportVideo(h: VideoHandle, recipe: Recipe, o: VideoExportOptions, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Blob> {
  const { mb, info } = h
  if (!info.canDecode) throw new Error(info.why ?? "This browser can't decode this video.")
  if (!info.canEncode[o.codec]) throw new Error(o.codec === 'hevc' ? "This browser can't encode HEVC; choose H.264." : (info.why ?? "This browser can't encode H.264 video."))
  if (signal.aborted) throw abortError()
  const [start, end] = clampTrim(o.trim, info.duration)
  const total = Math.max(1, Math.ceil((end - start) * info.fps))

  // Source frames arrive already scaled to (sw x sh); the geometry (crop, rotate, straighten) is then drawn at that size
  // to the final output (even sizes for the encoder), the way renderPhoto sizes a photo.
  const geo0 = geoView(recipe.geometry, info.width, info.height, 'final', recipe.lens)
  const fw = geo0?.w ?? info.width, fh = geo0?.h ?? info.height
  const k = sizeScale(fw, fh, o.size, isPhone())
  const sw = even(info.width * k), sh = even(info.height * k)
  let geo: GeoView | null = geoView(recipe.geometry, sw, sh, 'final', recipe.lens)
  if (geo) geo = { m: geo.m, w: even(geo.w), h: even(geo.h) }
  const ow = geo?.w ?? sw, oh = geo?.h ?? sh

  const canvas = document.createElement('canvas')
  const gl = new GradeGL(canvas)
  const grab = new OffscreenCanvas(sw, sh)
  const g2 = grab.getContext('2d', { willReadFrequently: true })!
  const L = halfLut(), p = prepare(recipe, BASE_JPEG)
  const mask = await strokeMask(recipe.strokes, sw, sh)
  gl.setMask(mask) // static masks: uploaded once, kept across frames
  let done = 0, edges: Working | undefined
  let gpu = o.gpu !== false
  const t0 = performance.now()
  // CPU path (also the fallback): 8-bit canvas -> half floats on the CPU, setImage (reallocates targets every frame).
  const cpu = (s: InstanceType<MB['VideoSample']>): Working => {
    s.draw(g2, 0, 0, sw, sh)
    const px = g2.getImageData(0, 0, sw, sh).data, half = new Uint16Array(sw * sh * 3)
    for (let i = 0, j = 0; i < px.length; i += 4, j += 3) {
      half[j] = L[px[i]!]!
      half[j + 1] = L[px[i + 1]!]!
      half[j + 2] = L[px[i + 2]!]!
    }
    return { width: sw, height: sh, raw: false, half, headroom: 1 }
  }
  const process = (s: InstanceType<MB['VideoSample']>): HTMLCanvasElement => {
    if (gpu) {
      try {
        // the first frame also feeds the stop-at-edges masks (cut once from it); every frame goes straight to the GPU
        edges ??= cpu(s)
        gl.setFrame(s.toCanvasImageSource(), { width: sw, height: sh, edges })
      } catch (e) {
        console.warn('ShotLab: GPU frame upload unavailable, using the CPU path', e)
        gpu = false
      }
    }
    if (!gpu) gl.setImage(cpu(s))
    gl.draw(p, geo)
    onProgress(Math.min(total, ++done), total)
    return canvas // read by the encoder right away, before the next frame is drawn
  }

  const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target: new mb.BufferTarget() })
  let conv: Awaited<ReturnType<typeof mb.Conversion.init>> | undefined
  const stop = (): void => void conv?.cancel()
  signal.addEventListener('abort', stop)
  try {
    conv = await mb.Conversion.init({
      input: h.input,
      output,
      trim: { start, end },
      video: { codec: o.codec, bitrate: bitrateFor(o.quality, ow, oh, info.fps, o.codec), width: sw, height: sh, fit: 'fill', allowTransformationMetadata: false, process, processedWidth: ow, processedHeight: oh },
      audio: { codec: 'aac' }
    })
    if (signal.aborted) throw abortError()
    if (!conv.isValid) throw new Error(`Couldn't set up the export (${conv.discardedTracks.map((d) => d.reason).join(', ') || 'unsupported video'}).`)
    if (conv.discardedTracks.some((d) => d.track.type === 'audio' && d.reason !== 'discarded_by_user')) console.warn('ShotLab: the audio could not be written (no AAC encoder in this browser)')
    await conv.execute()
    if (signal.aborted) throw abortError()
    lastExport = { path: gpu ? 'gpu' : 'cpu', frames: done, msPerFrame: (performance.now() - t0) / Math.max(1, done) }
    console.info(`ShotLab video export: ${lastExport.path} path, ${lastExport.msPerFrame.toFixed(1)} ms/frame over ${done} frames`)
    return new Blob([output.target.buffer!], { type: 'video/mp4' })
  } catch (e) {
    if (signal.aborted) throw abortError()
    throw e
  } finally {
    signal.removeEventListener('abort', stop)
    gl.dispose()
    canvas.width = canvas.height = 0
  }
}

export interface Playback {
  stop(): void
  /** Frames drawn, frames the display presented that we skipped to keep up, and the drawn rate since play started. */
  readonly stats: { frames: number; dropped: number; fps: number }
}

export interface PlayOptions {
  /** Long edge of the graded picture (default 1280). */
  maxEdge?: number
  muted?: boolean
  loop?: boolean
}

/** Stops the clip's live playback, if any. */
export function stop(h: VideoHandle): void {
  h.player?.stop()
}

/**
 * Plays [from, to] of the clip in real time on `glc`'s canvas, graded with `recipe` on the GPU. An HTMLVideoElement
 * decodes and plays the audio (so sync is the browser's); each frame it presents is uploaded with `GradeGL.setFrame` and
 * drawn. If grading is slower than the clip the display skips frames (counted in `stats.dropped`), it never lags.
 * `recipe` may be a function, read per frame, so dial changes show while playing. `onTime(t)` gets the media time
 * (seconds) of each drawn frame. Resolves once playing; `stop(h)` / `Playback.stop()` ends it (it also ends at `to`).
 * Call it from the click on the play button so audio is allowed (if blocked it plays muted). Stop-at-edges masks of
 * areas are not cut during playback.
 */
export async function play(h: VideoHandle, glc: GradeGL, recipe: Recipe | (() => Recipe), from: number, to: number, onTime: (t: number) => void, o: PlayOptions = {}): Promise<Playback> {
  stop(h)
  const { width, height, duration } = h.info
  const [a, b] = clampTrim([from, to], duration)
  const k = Math.min(1, (o.maxEdge ?? 1280) / Math.max(width, height))
  const w = even(width * k), ht = even(height * k)
  const v = document.createElement('video')
  const url = URL.createObjectURL(h.blob)
  v.src = url
  v.muted = !!o.muted
  v.playsInline = true
  v.preload = 'auto'
  try {
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res()
      v.onerror = () => rej(new Error("This browser can't play this clip live."))
    })
    v.currentTime = a
    await new Promise<void>((res) => (v.onseeked = () => res()))
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
  const getR = typeof recipe === 'function' ? recipe : () => recipe
  const view = (r: Recipe): GeoView | null => {
    const g = geoView(r.geometry, w, ht, 'final', r.lens)
    return g ? { m: g.m, w: even(g.w), h: even(g.h) } : null
  }
  let r = getR(), p = prepare(r, BASE_JPEG), geo = view(r)
  glc.setMask(await strokeMask(r.strokes, w, ht))
  let dead = false, last = -1
  const stats = { frames: 0, dropped: 0, fps: 0 }
  const t0 = performance.now()
  const end = (): void => {
    if (dead) return
    dead = true
    v.pause()
    v.removeAttribute('src')
    v.load()
    URL.revokeObjectURL(url)
    if (h.player === pb) h.player = undefined
  }
  const tick = (_now: number, m: VideoFrameCallbackMetadata): void => {
    if (dead) return
    if (m.mediaTime >= b - 1e-3) {
      if (!o.loop) return end()
      v.currentTime = a
    } else {
      const cur = getR()
      if (cur !== r) {
        r = cur
        p = prepare(r, BASE_JPEG)
        geo = view(r)
      }
      glc.setFrame(v, { width: w, height: ht })
      glc.draw(p, geo)
      if (last >= 0 && m.presentedFrames > last + 1) stats.dropped += m.presentedFrames - last - 1
      last = m.presentedFrames
      stats.frames++
      stats.fps = (stats.frames * 1000) / Math.max(1, performance.now() - t0)
      onTime(m.mediaTime)
    }
    v.requestVideoFrameCallback(tick)
  }
  const pb: Playback = { stop: end, stats }
  h.player = pb
  v.onended = end
  v.requestVideoFrameCallback(tick)
  await v.play().catch(() => {
    v.muted = true // autoplay policy: a muted clip is still allowed
    return v.play()
  })
  return pb
}
