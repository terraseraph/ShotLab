// ShotLab: Detail > AI Denoise. A model runs on this device (WebGPU, else the CPU), once per photo, cached: RawNIND UtNet2 for
// Bayer RAWs, SCUNet for everything else. Amount blends it with the plain develop. Each model is downloaded on first use, after asking.
import { useEffect, useState } from 'react'
import type { Recipe } from '@shared/grade'
import { Slider } from './Slider'
import * as ai from '../../lab/ai/ai'
import { cacheSize, clearAiCache } from '../../lab/ai/cache'
import { AI_MODELS, type AiModelId } from '../../lab/ai/model'
import { aiFits, aiKey, aiModelOf } from '../../lab/decode'

interface Props {
  shotId: number
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
  /** ShotLab: the AI bar's small popover: the download offered straight away, shorter notes. */
  compact?: boolean
}

/** AI Denoise on (as Camera Raw does, it sets manual noise reduction to 0). */
export const withAiDenoise = (r: Recipe): Recipe => ({ ...r, denoise: { ...r.denoise, ai: 50, luma: 0, color: 0 } })
/** AI Denoise off: back to the photo's default noise reduction (RAW: colour 25). */
export function withoutAiDenoise(r: Recipe): Recipe {
  const { ai: _a, luma: _l, color: _c, ...rest } = r.denoise ?? {}
  const n = { ...r }
  if (Object.keys(rest).length) n.denoise = rest
  else delete n.denoise
  return n
}

/** The AI bar's Denoise chip: a short status, and a click that just toggles. `panel` is set only when there's a choice to
 * make first (the one-time download, a memory warning, an error), shown in a small popover. */
export interface DenoiseChip {
  on: boolean
  busy: boolean
  status: string
  title: string
  onToggle?: () => void
  panel?: React.ReactNode
}

export function useDenoiseChip(shotId: number | null, recipe: Recipe, update: (fn: (r: Recipe) => Recipe) => void): DenoiseChip | undefined {
  const [, bump] = useState(0)
  const [which, setWhich] = useState<AiModelId | null | undefined>(undefined)
  const [fit, setFit] = useState<{ fits: boolean; needed: number; budget: number } | null>(null)
  const supported = which === undefined ? null : which !== null
  useEffect(() => ai.subscribe(() => bump((n) => n + 1)), [])
  useEffect(() => {
    setWhich(undefined)
    setFit(null)
    if (shotId === null) return
    let live = true
    void aiModelOf(shotId).then((m) => {
      if (!live) return
      setWhich(m)
      if (m) void aiFits(shotId).then((f) => live && setFit(f))
    }, () => live && setWhich(null))
    return () => {
      live = false
    }
  }, [shotId])
  if (shotId === null) return undefined

  const info = AI_MODELS[which ?? 'rawnind']
  const model = ai.modelState(which ?? 'rawnind')
  const on = (recipe.denoise?.ai ?? 0) > 0
  const state = on && supported ? ai.stateOf(aiKey(shotId)) : null
  const tooBig = on && !!fit && !fit.fits && !ai.isAllowed(aiKey(shotId)) && (!state || state.phase === 'idle')
  const enable = (): void => update(withAiDenoise)
  const disable = (): void => update(withoutAiDenoise)
  const mb = (b: number): string => `${Math.round(b / 1e6).toLocaleString()} MB`
  const pct = model.downloading !== null ? Math.round(model.downloading * 100) : null

  const status =
    // Nothing for photos it can't use (a dim dot is enough; a tap says why), so the AI field keeps its room on phones.
    !supported ? ''
    : pct !== null ? `${pct}%`
    : !on ? 'Off'
    : tooBig ? 'Too big?'
    : state?.phase === 'queued' ? 'Waiting'
    : state?.phase === 'running' ? `${state.done}/${state.total}`
    : state?.phase === 'error' ? 'Error'
    : 'On'
  const busy = pct !== null || state?.phase === 'queued' || state?.phase === 'running'
  const title = !supported ? 'AI Denoise works on photos, not video' : on ? `AI Denoise is on (${recipe.denoise?.ai}). Click to turn off` : 'AI Denoise: removes noise with an AI model on this device'

  const Row = ({ children }: { children: React.ReactNode }) => <div className="ad-row">{children}</div>
  let panel: React.ReactNode
  if (supported === false) panel = <p className="ad-note">AI Denoise works on photos, not video.</p>
  else if (!on && (!model.cached || model.error))
    panel = (
      <>
        <p className="ad-note">
          One-time download of the AI model ({Math.round(info.bytes / 1e6)} MB, {info.licence}). It runs on this device; your photos aren't uploaded.
          {!model.webgpu && ' No WebGPU here, so it would take minutes per photo.'}
        </p>
        {model.error && <p className="ad-note bad">{model.error}</p>}
        {pct !== null ? (
          <div className="ad-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%` }} />
            <span>Downloading… {pct}%</span>
          </div>
        ) : (
          <Row>
            <button className="tb primary" onClick={() => void ai.downloadModel(which ?? 'rawnind').then(enable, () => undefined)}>
              Download and turn on
            </button>
          </Row>
        )}
        <p className="ad-credit">
          {info.credit},{' '}
          <a href={info.licenceUrl} target="_blank" rel="noreferrer">{info.licence}</a>
        </p>
      </>
    )
  else if (tooBig)
    panel = (
      <>
        <p className="ad-note">This photo needs about {mb(fit!.needed)} of memory; this device may only have {mb(fit!.budget)}, so the browser could close the tab.</p>
        <Row>
          <button className="tb primary" onClick={() => ai.allowLarge(aiKey(shotId))}>Try anyway</button>
          <button className="tb" onClick={disable}>Turn off</button>
        </Row>
      </>
    )
  else if (state?.phase === 'error')
    panel = (
      <>
        <p className="ad-note bad">Couldn't denoise: {state.error}</p>
        <Row>
          <button className="tb" onClick={disable}>Turn off</button>
        </Row>
      </>
    )

  if (panel) panel = <div className="ad-box compact">{panel}</div>
  return { on: on && !!supported, busy, status, title, panel, onToggle: panel ? undefined : on ? disable : enable }
}

const fmtMs = (ms: number): string => (ms >= 60_000 ? `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s` : `${(ms / 1000).toFixed(1)} s`)

export function AiDenoise({ shotId, recipe, update, compact = false }: Props) {
  const [, bump] = useState(0)
  const [which, setWhich] = useState<AiModelId | null | undefined>(undefined)
  const supported = which === undefined ? null : which !== null
  const [asking, setAsking] = useState(false)
  const [fit, setFit] = useState<{ fits: boolean; needed: number; budget: number } | null>(null)
  // The saved AI results (shared by all photos): their size, and the clear button's two steps (ask, then done).
  const [cacheBytes, setCacheBytes] = useState<number | null>(null)
  const [clearing, setClearing] = useState<'ask' | 'done' | null>(null)
  useEffect(() => ai.subscribe(() => bump((n) => n + 1)), [])
  useEffect(() => {
    void cacheSize().then(setCacheBytes)
  }, [shotId])
  useEffect(() => {
    let live = true
    setWhich(undefined)
    setFit(null)
    void aiModelOf(shotId).then((m) => {
      if (!live) return
      setWhich(m)
      if (m) void aiFits(shotId).then((f) => live && setFit(f))
    })
    return () => {
      live = false
    }
  }, [shotId])

  const info = AI_MODELS[which ?? 'rawnind']
  const model = ai.modelState(which ?? 'rawnind')
  const amount = recipe.denoise?.ai ?? 0
  const on = amount > 0
  const state = on && supported ? ai.stateOf(aiKey(shotId)) : null
  const tooBig = !!fit && !fit.fits && !(supported && ai.isAllowed(aiKey(shotId)))
  const mb = (b: number): string => `${Math.round(b / 1e6).toLocaleString()} MB`

  const enable = (): void => update(withAiDenoise)
  const disable = (): void => update(withoutAiDenoise)
  const toggle = (): void => {
    if (on) return disable()
    if (model.cached) return enable()
    setAsking(true)
  }
  // Empty the saved results and the in-memory copies, so no photo keeps showing a cached result.
  const clearCache = async (): Promise<void> => {
    await clearAiCache()
    ai.forgetResults()
    setCacheBytes(await cacheSize())
    setClearing('done')
  }
  const download = async (): Promise<void> => {
    try {
      await ai.downloadModel(which ?? 'rawnind')
      setAsking(false)
      enable()
    } catch {
      /* shown from model.error */
    }
  }

  return (
    <div className={`ad-box ${compact ? 'compact' : ''}`}>
      <label className="ad-head">
        <span className="ad-title">
          AI Denoise <span className="ad-tag">Beta</span>
        </span>
        <input type="checkbox" role="switch" className="ad-switch" checked={on} disabled={supported === false || model.downloading !== null} onChange={toggle} aria-label="AI Denoise" />
      </label>

      {supported === false && <p className="ad-note">AI Denoise works on photos, not video.</p>}
      {/* which model this photo uses */}
      {supported && <p className="ad-note ad-model">{info.note}</p>}

      {(asking || (compact && !model.cached && supported !== false)) && !on && (
        <div className="ad-ask">
          <p>
            {compact ? 'One-time download of the model' : `Downloads the ${info.label} model once`} ({Math.round(info.bytes / 1e6)} MB, from Hugging Face, {info.licence}). It runs on this device; your photos aren't uploaded.
            {!model.webgpu && ' This browser has no WebGPU, so it would run on the CPU and take minutes per photo.'}
          </p>
          <div className="ad-row">
            <button className="tb primary" onClick={() => void download()} disabled={model.downloading !== null}>
              Download and turn on
            </button>
            {asking && (
              <button className="tb" onClick={() => setAsking(false)} disabled={model.downloading !== null}>
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {model.downloading !== null && (
        <div className="ad-progress" role="progressbar" aria-valuenow={Math.round(model.downloading * 100)} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${model.downloading * 100}%` }} />
          <span>Downloading the model… {Math.round(model.downloading * 100)}%</span>
        </div>
      )}
      {model.error && <p className="ad-note bad">{model.error}</p>}

      {on && (
        <>
          <Slider label="Amount" value={amount} min={1} max={100} reset={50} onChange={(v) => update((r) => ({ ...r, denoise: { ...r.denoise, ai: Math.max(1, v) } }))} />
          <p className={`ad-note ${state?.phase === 'error' ? 'bad' : ''}`}>
            {state?.phase === 'queued' && 'Waiting to start…'}
            {state?.phase === 'running' && (
              <>
                Denoising on {model.webgpu ? 'the GPU' : 'the CPU'}… {state.done} of {state.total}
              </>
            )}
            {state?.phase === 'ready' && (state.ms ? `Ready · took ${fmtMs(state.ms)} on ${state.backend === 'webgpu' ? 'the GPU' : 'the CPU'}` : 'Ready')}
            {state?.phase === 'error' && `Couldn't denoise: ${state.error}`}
            {(!state || state.phase === 'idle') && !tooBig && 'Starts when the photo is open.'}
          </p>
          {tooBig && (!state || state.phase === 'idle') && (
            <div className="ad-ask">
              <p>
                This photo needs about {mb(fit!.needed)} of memory for AI Denoise; this device may only have room for {mb(fit!.budget)}, so the browser could close the tab.
              </p>
              <div className="ad-row">
                <button className="tb" onClick={() => ai.allowLarge(aiKey(shotId))}>
                  Try anyway
                </button>
              </div>
            </div>
          )}
          {state?.phase === 'running' && (
            <div className="ad-progress">
              <i style={{ width: `${(state.done / state.total) * 100}%` }} />
            </div>
          )}
          {!compact && <p className="ad-note">Manual noise reduction is set to 0 while this is on; the preview shows the AI result once it's ready.</p>}
        </>
      )}

      {/* Clear the saved AI results (all photos). Two clicks: asks first, since the next denoise runs the model again. */}
      <div className="ad-clear-row">
        {clearing === 'ask' ? (
          <>
            <span className="ad-note">Clear every saved AI result?</span>
            <button className="ad-clear" onClick={() => void clearCache()}>Yes</button>
            <button className="ad-clear" onClick={() => setClearing(null)}>No</button>
          </>
        ) : (
          <button className="ad-clear" onClick={() => setClearing('ask')} disabled={cacheBytes === 0}>
            Clear AI cache{cacheBytes ? ` (${mb(cacheBytes)})` : ''}
          </button>
        )}
        {clearing === 'done' && <span className="ad-note">Cleared.</span>}
      </div>

      <p className="ad-credit">
        {info.credit},{' '}
        <a href={info.licenceUrl} target="_blank" rel="noreferrer">
          {info.licence}
        </a>{' '}
        ·{' '}
        <a href={info.source} target="_blank" rel="noreferrer">
          source
        </a>
      </p>
    </div>
  )
}
