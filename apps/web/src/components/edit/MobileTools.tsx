import { useEffect, useRef, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { centreColour, planSpot, MAX_LOCAL, MAX_SPOTS, MAX_STROKES, type AreaTap, type Radial, type Recipe, type Sampler, type Spot } from '@shared/grade'
import { Icon } from '../Icon'
import { Eye } from './Eye'
import { ParamIcon } from './ParamIcon'
import { Ruler, type DialParam } from './Dial'
import type { Adding, Brush, Sel } from './Retouch'

// ShotLab: the phone's adjustment area. One row of parameter chips (each shows its value), one large ruler for the chosen
// one, and a "More" chip that opens the full panel. Replaces the stacked sliders of the desktop sheet on phones.

const fmtDefault = (v: number): string => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`)

/** A chip: tap selects, a second quick tap resets (touch screens don't reliably send dblclick). */
function Chip({ p, on, onSel }: { p: DialParam; on: boolean; onSel: () => void }) {
  const t = useRef(0)
  const changed = p.value !== (p.reset ?? 0)
  return (
    <button
      role="tab"
      aria-selected={on}
      className={`dl-chip ${on ? 'on' : ''} ${changed ? 'changed' : ''}`}
      data-key={p.key}
      onClick={() => {
        const now = performance.now()
        if (on && now - t.current < 400 && changed) p.onChange(p.reset ?? 0)
        t.current = now
        onSel()
      }}
    >
      {on && <motion.span layoutId="mt-chip-hl" className="mt-chip-hl" transition={{ type: 'spring', visualDuration: 0.22, bounce: 0.15 }} />}
      <span className="dl-chip-l"><ParamIcon k={p.key} size={13} />{p.label}</span>
      <span className="dl-chip-v">{(p.fmt ?? fmtDefault)(p.value)}</span>
    </button>
  )
}

export function MobileAdjust({ params, sel, onSel, lead, actions, hint }: { params: DialParam[]; sel: string; onSel: (k: string) => void; lead?: ReactNode; actions?: ReactNode; hint?: string }) {
  const p = params.find((x) => x.key === sel) ?? params[0]
  const changed = p && p.value !== (p.reset ?? 0)
  // A swipe on the photo can choose a chip that is scrolled out of view: bring it to the middle of the strip.
  const strip = useRef<HTMLDivElement>(null)
  const key = p?.key
  useEffect(() => {
    const c = strip.current, el = c?.querySelector<HTMLElement>(`[data-key="${key}"]`)
    if (!c || !el) return
    const want = el.offsetLeft - (c.clientWidth - el.offsetWidth) / 2
    c.scrollTo({ left: Math.max(0, want), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [key])
  return (
    <div className="mt">
      <motion.div layoutScroll className="mt-chips" role="tablist" ref={strip}>
        {lead}
        {params.map((x) => (
          <Chip key={x.key} p={x} on={x.key === p?.key} onSel={() => onSel(x.key)} />
        ))}
        {actions}
      </motion.div>
      {hint && <p className="mt-hint">{hint}</p>}
      {p && (
        <>
          <div className="mt-read">
            <span className="mt-name"><ParamIcon k={p.key} size={14} />{p.label}{p.eye && <Eye eye={p.eye} className="sl-eye" />}</span>
            <b className={changed ? 'changed' : ''}>{(p.fmt ?? fmtDefault)(p.value)}</b>
            <button className="mt-reset" disabled={!changed} onClick={() => p.onChange(p.reset ?? 0)} aria-label={`Reset ${p.label}`}>Reset</button>
          </div>
          <Ruler key={p.key} p={p} />
        </>
      )}
    </div>
  )
}

interface LocalProps {
  recipe: Recipe
  update: (fn: (r: Recipe) => Recipe) => void
  sel: Sel
  setSel: (s: Sel) => void
  adding: Adding
  setAdding: (a: Adding) => void
  brush: Brush
  setBrush: (b: Brush) => void
  sampler: { sample: Sampler; w: number; h: number } | null
  param: string
  setParam: (k: string) => void
  more: ReactNode
}

const TEMP = 'linear-gradient(90deg,#4a7fd4,#d8d8d8,#e3b23c)'
const TINT = 'linear-gradient(90deg,#4caf6a,#d8d8d8,#c255c9)'
const HUE = 'linear-gradient(90deg,hsl(0 70% 50%),hsl(60 70% 50%),hsl(120 70% 50%),hsl(180 70% 50%),hsl(240 70% 50%),hsl(300 70% 50%),hsl(360 70% 50%))'
const pm2 = (v: number): string => `${v > 0 ? '+' : ''}${v.toFixed(2)}`
const stretchFmt = (v: number): string => (v <= 1.02 ? 'Round' : `${v.toFixed(1)}×`)

type LocalBase = Omit<LocalProps, 'param' | 'setParam' | 'more'> & { /** The new phone editor: locals are Areas, not a Retouch tool. */ noLocal?: boolean; /** Opens an area's mask (any kind) in mask mode. */ onEditMask?: (i: number) => void }

/** The Retouch tool for a phone screen: the selected item's settings, its actions, a hint, the tool buttons and the item chips. */
export function localTool(p: LocalBase) {
  const locals = p.recipe.local ?? [], spots = p.recipe.spots ?? [], strokes = p.recipe.strokes ?? []
  const brushing = p.adding === 'dodge' || p.adding === 'burn'
  const areaBrush = p.adding === 'paint' || p.adding === 'erase'
  const setLocal = (i: number, patch: Partial<Radial>): void => p.update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i ? { ...l, ...patch } : l)) }))
  const setSpot = (i: number, patch: Partial<Spot>): void => p.update((r) => ({ ...r, spots: (r.spots ?? []).map((s, j) => (j === i ? { ...s, ...patch } : s)) }))
  const setStroke = (i: number, patch: { amount?: number; soft?: number }): void => p.update((r) => ({ ...r, strokes: (r.strokes ?? []).map((s, j) => (j === i ? { ...s, ...patch } : s)) }))
  const remove = (kind: 'local' | 'spots' | 'strokes', i: number): void => {
    p.update((r) => ({ ...r, [kind]: ((r[kind] as unknown[]) ?? []).filter((_, j) => j !== i) }))
    p.setSel(null)
  }
  const toggleOff = (kind: 'local' | 'spots' | 'strokes', i: number): void =>
    p.update((r) => ({ ...r, [kind]: ((r[kind] as { off?: boolean }[]) ?? []).map((x, j) => (j === i ? { ...x, off: !x.off } : x)) }))

  const sl = p.sel?.kind === 'local' ? locals[p.sel.i] : undefined
  const sp = p.sel?.kind === 'spot' ? spots[p.sel.i] : undefined
  const st = p.sel?.kind === 'stroke' ? strokes[p.sel.i] : undefined
  const i = p.sel?.i ?? 0

  let params: DialParam[] = []
  let actions: ReactNode = null
  let hint = ''
  if (brushing) {
    params = [
      { key: 'bsize', label: 'Brush size', value: p.brush.size, min: 0.5, max: 15, step: 0.5, reset: 3, fmt: (v) => `${v}%`, onChange: (v) => p.setBrush({ ...p.brush, size: v }) },
      { key: 'bstr', label: 'Strength', value: p.brush.strength, min: 5, max: 100, reset: 30, fmt: (v) => `${Math.round(v)}`, onChange: (v) => p.setBrush({ ...p.brush, strength: v }) },
      { key: 'bsoft', label: 'Softness', value: p.brush.soft, min: 0, max: 100, reset: 60, fmt: (v) => `${Math.round(v)}`, onChange: (v) => p.setBrush({ ...p.brush, soft: v }) }
    ]
    hint = `Paint on the photo to ${p.adding === 'dodge' ? 'lighten' : 'darken'}.`
  } else if (areaBrush) {
    params = [
      { key: 'bsize', label: 'Brush size', value: p.brush.size, min: 0.5, max: 15, step: 0.5, reset: 3, fmt: (v) => `${v}%`, onChange: (v) => p.setBrush({ ...p.brush, size: v }) },
      { key: 'bsoft', label: 'Softness', value: p.brush.soft, min: 0, max: 100, reset: 60, fmt: (v) => `${Math.round(v)}`, onChange: (v) => p.setBrush({ ...p.brush, soft: v }) }
    ]
    hint = p.adding === 'erase' ? 'Paint over what to take out of the area.' : 'Paint over what to add to the area.'
  } else if (p.adding === 'radial') hint = 'Tap the photo to place a local adjustment.'
  else if (p.adding === 'spot') hint = 'Tap a mark or blemish. A matching patch is found nearby.'
  else if (sl) {
    params = [
      { key: 'exposure', label: 'Exposure', value: sl.exposure ?? 0, min: -3, max: 3, step: 0.05, fmt: pm2, onChange: (v) => setLocal(i, { exposure: v }) },
      { key: 'contrast', label: 'Contrast', value: sl.contrast ?? 0, min: -100, max: 100, onChange: (v) => setLocal(i, { contrast: v }) },
      { key: 'highlights', label: 'Highlights', value: sl.highlights ?? 0, min: -100, max: 100, onChange: (v) => setLocal(i, { highlights: v }) },
      { key: 'shadows', label: 'Shadows', value: sl.shadows ?? 0, min: -100, max: 100, onChange: (v) => setLocal(i, { shadows: v }) },
      { key: 'size', label: 'Size', value: Math.round(sl.r * 100), min: 1, max: 100, reset: 20, fmt: (v) => `${v}%`, onChange: (v) => setLocal(i, { r: v / 100 }) },
      { key: 'feather', label: 'Feather', value: sl.feather ?? 50, min: 0, max: 100, reset: 60, fmt: (v) => `${Math.round(v)}`, onChange: (v) => setLocal(i, { feather: v }) },
      // Match colour: only pixels like the one under the centre (0 = off); the target is read from the photo.
      { key: 'match', label: 'Match colour', value: sl.match ?? 0, min: 0, max: 100, fmt: (v) => (v ? `${Math.round(v)}` : 'Off'), onChange: (v) => setLocal(i, v ? { match: v, mc: sl.mc ?? (p.sampler ? centreColour(p.sampler.sample, p.sampler.w, p.sampler.h, sl.x, sl.y) : undefined) } : { match: undefined, mc: undefined }) },
      { key: 'temp', label: 'Temp', value: sl.temp ?? 0, min: -100, max: 100, track: TEMP, onChange: (v) => setLocal(i, { temp: v }) },
      { key: 'tint', label: 'Tint', value: sl.tint ?? 0, min: -100, max: 100, track: TINT, onChange: (v) => setLocal(i, { tint: v }) },
      { key: 'saturation', label: 'Saturation', value: sl.saturation ?? 0, min: -100, max: 100, onChange: (v) => setLocal(i, { saturation: v }) },
      { key: 'clarity', label: 'Clarity', value: sl.clarity ?? 0, min: -100, max: 100, onChange: (v) => setLocal(i, { clarity: v }) },
      { key: 'blur', label: 'Blur', value: sl.blur ?? 0, min: 0, max: 100, onChange: (v) => setLocal(i, { blur: v }) },
      { key: 'wash', label: 'Colour wash', value: sl.colour ?? 0, min: 0, max: 100, onChange: (v) => setLocal(i, { colour: v, hue: sl.hue ?? 30 }) },
      { key: 'hue', label: 'Wash hue', value: sl.hue ?? 30, min: 0, max: 360, reset: 30, track: HUE, fmt: (v) => `${Math.round(v)}°`, onChange: (v) => setLocal(i, { hue: v }) },
      { key: 'stretch', label: 'Stretch', value: sl.e ?? 1, min: 1, max: 8, step: 0.05, reset: 1, fmt: stretchFmt, onChange: (v) => setLocal(i, v <= 1.02 ? { e: undefined, a: undefined } : { e: v }) },
      ...((sl.e ?? 1) > 1.02 ? [{ key: 'angle', label: 'Angle', value: sl.a ?? 0, min: -90, max: 90, reset: 0, fmt: (v: number) => `${Math.round(v)}°`, onChange: (v: number) => setLocal(i, { a: v }) }] : [])
    ]
    // A selected area has no shape or centre: its edge's sensitivity instead, and a softer default feather.
    const mk = sl.mask
    if (mk?.grad) params = params.filter((x) => !['size', 'stretch', 'angle', 'match', 'feather'].includes(x.key))
    else if (mk)
      params = [
        ...params.filter((x) => !['size', 'stretch', 'angle', 'match', 'feather'].includes(x.key)),
        // for the whole area: every tap and smart stroke takes it (their own sensitivities go)
        { key: 'sens', label: 'Sensitivity', value: mk.sens ?? 50, min: 0, max: 100, reset: 50, fmt: (v) => `${Math.round(v)}`, onChange: (v) => setLocal(i, { mask: { ...mk, sens: v, ...(mk.taps ? { taps: mk.taps.map((t): AreaTap => [t[0], t[1]]) } : {}), ...(mk.paint ? { paint: mk.paint.map(({ sens: _s, ...q }) => q) } : {}) } }) },
        { key: 'feather', label: 'Feather', value: sl.feather ?? 30, min: 0, max: 100, reset: 30, fmt: (v) => `${Math.round(v)}`, onChange: (v) => setLocal(i, { feather: v }) }
      ]
    actions = (
      <>
        {(p.onEditMask || (mk && !mk.grad)) && <button className="mt-act" onClick={() => (p.onEditMask ? p.onEditMask(i) : p.setAdding('select'))}>Edit mask</button>}
        {!mk && <button className={`mt-act ${sl.edges ? 'on' : ''}`} onClick={() => setLocal(i, { edges: !sl.edges || undefined })} aria-pressed={!!sl.edges} title="Stop at edges">Edges</button>}
        <button className={`mt-act ${sl.invert ? 'on' : ''}`} onClick={() => setLocal(i, { invert: !sl.invert })} aria-pressed={!!sl.invert}>Outside</button>
        <button className={`mt-act ${sl.off ? 'on' : ''}`} onClick={() => toggleOff('local', i)} aria-pressed={!!sl.off}>{sl.off ? 'Show' : 'Hide'}</button>
        <button className="mt-act bad" onClick={() => remove('local', i)}>Delete</button>
      </>
    )
  } else if (sp) {
    params = [
      { key: 'size', label: 'Size', value: Math.round(sp.r * 1000), min: 3, max: 80, reset: 15, fmt: (v) => `${(v / 10).toFixed(1)}%`, onChange: (v) => setSpot(i, { r: v / 1000 }) },
      { key: 'stretch', label: 'Stretch', value: sp.e ?? 1, min: 1, max: 8, step: 0.05, reset: 1, fmt: stretchFmt, onChange: (v) => setSpot(i, v <= 1.02 ? { e: undefined, a: undefined } : { e: v }) },
      ...((sp.e ?? 1) > 1.02 ? [{ key: 'angle', label: 'Angle', value: sp.a ?? 0, min: -90, max: 90, reset: 0, fmt: (v: number) => `${Math.round(v)}°`, onChange: (v: number) => setSpot(i, { a: v }) }] : [])
    ]
    actions = (
      <>
        <button className={`mt-act ${sp.mode !== 'fill' ? 'on' : ''}`} onClick={() => setSpot(i, { mode: undefined })}>Heal</button>
        <button className={`mt-act ${sp.mode === 'fill' ? 'on' : ''}`} onClick={() => setSpot(i, { mode: 'fill' })}>Smooth fill</button>
        {sp.mode !== 'fill' && (
          <button className="mt-act" disabled={!p.sampler} onClick={() => p.sampler && setSpot(i, planSpot(sp, p.sampler.w, p.sampler.h, p.sampler.sample))}>
            Find source
          </button>
        )}
        <button className={`mt-act ${sp.off ? 'on' : ''}`} onClick={() => toggleOff('spots', i)} aria-pressed={!!sp.off}>{sp.off ? 'Show' : 'Hide'}</button>
        <button className="mt-act bad" onClick={() => remove('spots', i)}>Delete</button>
      </>
    )
    hint = sp.mode !== 'fill' ? 'Drag the dashed outline on the photo to choose where the patch comes from.' : ''
  } else if (st) {
    params = [
      { key: 'strength', label: 'Strength', value: Math.abs(st.amount), min: 5, max: 100, reset: 30, fmt: (v) => `${Math.round(v)}`, onChange: (v) => setStroke(i, { amount: Math.sign(st.amount) * v }) },
      { key: 'soft', label: 'Softness', value: st.soft ?? 60, min: 0, max: 100, reset: 60, fmt: (v) => `${Math.round(v)}`, onChange: (v) => setStroke(i, { soft: v }) }
    ]
    actions = (
      <>
        <button className={`mt-act ${st.off ? 'on' : ''}`} onClick={() => toggleOff('strokes', i)} aria-pressed={!!st.off}>{st.off ? 'Show' : 'Hide'}</button>
        <button className="mt-act bad" onClick={() => remove('strokes', i)}>Delete</button>
      </>
    )
  } else hint = (!p.noLocal && locals.length) || spots.length || strokes.length ? 'Pick a tool above, or select an edit to adjust it.' : p.noLocal ? 'Pick a tool to start: spot fix, dodge or burn.' : 'Pick a tool to start: spot fix, local, dodge or burn.'

  const toolBtn = (id: Exclude<Adding, null>, label: string, full: boolean, icon: ReactNode) => (
    <button key={id} className={`mt-tool ${p.adding === id ? 'on' : ''}`} disabled={full} onClick={() => p.setAdding(p.adding === id ? null : id)} aria-pressed={p.adding === id}>
      {icon} {label}
    </button>
  )
  const itemChip = (kind: 'local' | 'spot' | 'stroke', n: number, label: string, off?: boolean) => (
    <button key={`${kind}${n}`} className={`mt-item ${p.sel?.kind === kind && p.sel.i === n ? 'on' : ''} ${off ? 'off' : ''}`} onClick={() => (p.setAdding(null), p.setSel({ kind, i: n }))}>
      {label}
    </button>
  )

  const tools = [
    toolBtn('spot', 'Spot fix', spots.length >= MAX_SPOTS, <Icon name="plus" size={12} />),
    ...(p.noLocal ? [] : [toolBtn('radial', 'Local', locals.length >= MAX_LOCAL, <span className="rt-sw local" />)]),
    toolBtn('dodge', 'Dodge', strokes.length >= MAX_STROKES, <span className="rt-sw dodge" />),
    toolBtn('burn', 'Burn', strokes.length >= MAX_STROKES, <span className="rt-sw burn" />)
  ]
  const items = [
    ...spots.map((s, n) => itemChip('spot', n, `${s.mode === 'fill' ? 'Fill' : 'Heal'} ${n + 1}`, s.off)),
    ...(p.noLocal ? [] : locals.map((l, n) => itemChip('local', n, l.label || `Local ${n + 1}`, l.off))),
    ...strokes.map((s, n) => itemChip('stroke', n, `${s.amount > 0 ? 'Dodge' : 'Burn'} ${n + 1}`, s.off))
  ]
  return { params, actions, hint, tools, items }
}

/** Local tool on a phone: pick the tool (Spot fix, Local, Dodge, Burn), then that tool's parameters as chips + ruler. */
export function MobileLocal(p: LocalProps) {
  const { params, actions, hint, tools, items } = localTool(p)
  const key = params.some((x) => x.key === p.param) ? p.param : params[0]?.key
  return (
    <div className="mt mt-local">
      <div className="mt-chips mt-tools">
        {tools}
        {items.length > 0 && <span className="mt-sep" aria-hidden />}
        {items}
        {p.more}
      </div>
      {params.length > 0 ? <MobileAdjust params={params} sel={key ?? ''} onSel={p.setParam} actions={actions} hint={hint} /> : <p className="mt-hint">{hint}</p>}
    </div>
  )
}
