// ShotLab: Detail > AI Denoise. A model runs on this device (WebGPU, else the CPU), once per photo, cached: RawNIND UtNet2 for
// Bayer RAWs, NAFNet for everything else. Amount blends it with the plain develop. Each model is downloaded on first use, after asking.
import { useEffect, useState } from 'react'
import type { Recipe } from '@shared/grade'
import { Slider } from './Slider'
import * as ai from '../../lab/ai/ai'
import { cacheSize, clearAiCache } from '../../lab/ai/cache'
import { AI_MODELS, type AiModelId } from '../../lab/ai/model'
import { aiFits, aiKey, aiModelOf } from '../../lab/decode'
import { aiStatus } from '../../lab/ai/status'

const idle = { phase: 'idle' } as const

interface Props {
  shotId: number
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
  /** ShotLab: the AI bar's small popover: the download offered straight away, shorter notes. */
  compact?: boolean
  /** The desktop Detail tab: only what the shared Denoise chips (useDenoiseChip's panel) don't have: model note, Clear AI cache, licence line. */
  extras?: boolean
}

/** AI Denoise on (as Camera Raw does, it sets manual noise reduction to 0). */
export const withAiDenoise = (r: Recipe): Recipe => {
  const { fast: _f, ...d } = r.denoise ?? {}
  return { ...r, denoise: { ...d, ai: 50, luma: 0, color: 0 } }
}

/** Off | Fast | Best: Fast is the GPU filter (always available), Best the AI model (photos; may need the one-time download). */
function Modes({ mode, onOff, onFast, onBest, bestOff }: { mode: 'off' | 'fast' | 'best'; onOff?: () => void; onFast: () => void; onBest: () => void; bestOff?: boolean }) {
  const b = (k: typeof mode, label: string, fn: (() => void) | undefined, disabled = false) => (
    <button key={k} type="button" className={`ad-chip ${mode === k ? 'on' : ''}`} aria-pressed={mode === k} disabled={disabled} onClick={fn}>{label}</button>
  )
  return <div className="ad-chips" role="group" aria-label="Denoise">{[onOff && b('off', 'Off', onOff), b('fast', 'Fast', onFast), b('best', 'Best', onBest, bestOff)]}</div>
}
/** Fast Denoise on (GPU, any photo or video, nothing to download); it replaces AI and the manual passes (its colour pass covers them). */
export const withFastDenoise = (r: Recipe): Recipe => {
  const { ai: _a, ...d } = r.denoise ?? {}
  return { ...r, denoise: { ...d, fast: d.fast ?? 50, luma: 0, color: 0 } }
}
/** Denoise off (Fast or Best): back to the photo's default noise reduction (RAW: colour 25). */
export function withoutAiDenoise(r: Recipe): Recipe {
  const { ai: _a, fast: _f, luma: _l, color: _c, ...rest } = r.denoise ?? {}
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
  const [wantBest, setWantBest] = useState(false)
  const supported = which === undefined ? null : which !== null
  useEffect(() => ai.subscribe(() => bump((n) => n + 1)), [])
  useEffect(() => {
    setWhich(undefined)
    setFit(null)
    setWantBest(false)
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
  const fastOn = !on && (recipe.denoise?.fast ?? 0) > 0
  const state = on && supported ? ai.stateOf(aiKey(shotId)) : null
  const tooBig = on && !!fit && !fit.fits && !ai.isAllowed(aiKey(shotId)) && (!state || state.phase === 'idle')
  const enable = (): void => (setWantBest(false), update(withAiDenoise))
  const disable = (): void => update(withoutAiDenoise)
  const mb = (b: number): string => `${Math.round(b / 1e6).toLocaleString()} MB`
  const pct = model.downloading !== null ? Math.round(model.downloading * 100) : null

  const status =
    fastOn ? 'Fast'
    : !supported ? ''
    : pct === 100 ? 'Checking'
    : pct !== null ? `${pct}%`
    : !on ? 'Off'
    : tooBig ? 'Too big?'
    : state?.phase === 'queued' ? 'Waiting'
    : state?.phase === 'running' ? `${state.done}/${state.total}`
    : state?.phase === 'error' ? 'Error'
    : 'Best'
  const busy = pct !== null || state?.phase === 'queued' || state?.phase === 'running'
  const title = fastOn ? `Fast Denoise is on (${recipe.denoise?.fast})` : on && supported ? `Best (AI) Denoise is on (${recipe.denoise?.ai})` : 'Denoise: Fast on the GPU, or Best with an AI model on this device'

  const Row = ({ children }: { children: React.ReactNode }) => <div className="ad-row">{children}</div>
  let panel: React.ReactNode
  if (supported === false) panel = null
  else if (!on && wantBest && (!model.cached || model.error))
    panel = (
      <>
        {pct !== null ? (
          <div className="ad-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%` }} />
            <span>{pct === 100 ? <><span className="spin" /> Checking the download…</> : `Downloading… ${pct}%`}</span>
          </div>
        ) : (
          <Row>
            <button className="tb primary" onClick={() => void ai.downloadModel(which ?? 'rawnind').then(enable, () => undefined)}>
              Download {Math.round(info.bytes / 1e6)} MB and turn on
            </button>
          </Row>
        )}
        {model.error && <p className="ad-note bad">{model.error}</p>}
        <p className="ad-note">
          One-time download; runs on this device, photos aren't uploaded.
          {!window.isSecureContext && " This page isn't https, so the model can't be kept and downloads again next visit."}
          {!model.webgpu && ' No WebGPU here: minutes per photo.'}
        </p>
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

  const mode = on && supported ? 'best' : fastOn ? 'fast' : 'off'
  const chips = (
    <Modes mode={mode} onOff={() => (setWantBest(false), disable())} onFast={() => (setWantBest(false), update(withFastDenoise))} onBest={() => (model.cached && !model.error ? enable() : setWantBest(true))} bestOff={supported === false} />
  )
  return { on: mode !== 'off', busy, status, title, panel: <div className="ad-box compact">{chips}{panel}</div> }
}

const fmtMs = (ms: number): string => (ms >= 60_000 ? `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s` : `${(ms / 1000).toFixed(1)} s`)

export function AiDenoise({ shotId, recipe, update, compact = false, extras = false }: Props) {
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
  const fastAmount = recipe.denoise?.fast ?? 0
  const fastOn = !on && fastAmount > 0
  const state = on && supported ? ai.stateOf(aiKey(shotId)) : null
  const nafnet = which === 'nafnet'
  const fullState = on && nafnet ? ai.slotState(ai.fullSlot(aiKey(shotId))) : idle
  const regionState = on && nafnet ? ai.slotState(ai.regionSlot(aiKey(shotId))) : idle
  const tooBig = !!fit && !fit.fits && !(supported && ai.isAllowed(aiKey(shotId)))
  const mb = (b: number): string => `${Math.round(b / 1e6).toLocaleString()} MB`

  const enable = (): void => update(withAiDenoise)
  const disable = (): void => update(withoutAiDenoise)
  const toggle = (): void => (on || fastOn ? disable() : update(withFastDenoise))
  const chooseBest = (): void => {
    if (on) return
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

  const clearRow = (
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
  )
  const credit = (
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
  )
  if (extras)
    return (
      <div className="ad-box compact ad-extras">
        {supported && !fastOn && <p className="ad-note ad-model">{info.note}</p>}
        {clearRow}
        {credit}
      </div>
    )

  return (
    <div className={`ad-box ${compact ? 'compact' : ''}`}>
      <label className="ad-head">
        <span className="ad-title">
          Denoise
        </span>
        <input type="checkbox" role="switch" className="ad-switch" checked={on || fastOn} disabled={model.downloading !== null} onChange={toggle} aria-label="Denoise" />
      </label>
      {(on || fastOn) && <Modes mode={on ? 'best' : 'fast'} onFast={() => (setAsking(false), update(withFastDenoise))} onBest={chooseBest} bestOff={supported === false} />}

      {supported === false && (on || fastOn) && <p className="ad-note">Best works on photos, not video.</p>}
      {/* which model this photo uses */}
      {supported && !fastOn && <p className="ad-note ad-model">{info.note}</p>}

      {(asking || (compact && !model.cached && supported !== false && !fastOn)) && !on && (
        <div className="ad-ask">
          <p>
            {compact ? 'One-time download of the model' : `Downloads the ${info.label} model once`} ({Math.round(info.bytes / 1e6)} MB, from {info.host}, {info.licence}). It runs on this device; your photos aren't uploaded.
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

      {fastOn && <Slider label="Amount" value={fastAmount} min={1} max={100} reset={50} onChange={(v) => update((r) => ({ ...r, denoise: { ...r.denoise, fast: Math.max(1, v) } }))} />}

      {on && (
        <>
          <Slider label="Amount" value={amount} min={1} max={100} reset={50} onChange={(v) => update((r) => ({ ...r, denoise: { ...r.denoise, ai: Math.max(1, v) } }))} />
          {nafnet ? (
            <p className={`ad-note ${state?.phase === 'error' ? 'bad' : ''}`}>
              {aiStatus(state ?? idle, fullState, regionState)}{' '}
              {(fullState.phase === 'running' || fullState.phase === 'queued') && (
                <button className="ad-clear" onClick={() => ai.cancel(ai.fullSlot(aiKey(shotId)))}>Cancel</button>
              )}
            </p>
          ) : (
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
          )}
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

      {clearRow}

      {credit}
    </div>
  )
}
