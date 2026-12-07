import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { prepare, sanitize, withLook, type Base, type Recipe } from '@shared/grade'
import { LOOKS, LOOK_GROUPS, TONES, withPop, type Look, type Tone } from '@shared/looks'
import type { Preset } from '../../api'
import { GradeGL, shrinkWorking, type Working } from '../../grade/gl'
import { geoView } from '@shotlab/grade/geometry'
import { Icon } from '../Icon'
import { Slider } from './Slider'
import { HScroll } from './HScroll'
import { ParamIcon, paramColour } from './ParamIcon'
import { DEFAULT_KIND, SaveKind, type PresetKind } from './EditsPanel'

export interface AiLook { name: string; description: string; recipe: Recipe }
export interface WB { temp: number; tint: number }

interface Props {
  work: Working | null
  base: Base
  recipe: Recipe
  /** The photo's corrected white balance, before any look or colour shift. */
  wb: WB
  /** The applied look's own white balance shift. */
  lookShift: WB
  applied: string | null
  tone: string
  presets: Preset[]
  aiLooks: AiLook[]
  aiBusy: boolean
  aiReady: boolean
  onApply: (id: string, look: Recipe, full?: boolean) => void
  onTone: (t: Tone) => void
  /** AI looks for this photo, optionally in a style ("cyberpunk", "80s film"). */
  onSuggest: (theme?: string) => void
  onSave: (name: string, kind: PresetKind) => void
  onDelete: (id: number) => void
  /** Hovering a card previews it on the main photo (null when the pointer leaves). */
  onPreview?: (p: { name: string; recipe: Recipe } | null) => void
  /** The new phone editor's Looks sheet: a tapped look is only previewed (onPend) until "Use this look" (onConfirmPend); Cancel drops it. */
  pend?: { id: string; name: string } | null
  onPend?: (x: { id: string; look: Recipe; full?: boolean; name: string; recipe: Recipe }) => void
  onConfirmPend?: () => void
  onCancelPend?: () => void
  /** Strength of the applied look, 0..100 (shown while a look is applied). */
  strength?: number
  onStrength?: (v: number) => void
  /** ShotLab: how much of the looks' own vignette to keep, 0..100 (100 = as designed). */
  vignette?: number
  onVignette?: (v: number) => void
  /** ShotLab (phones): Strength / Vignette / Colour pop as three chips over one slider instead of three sliders. */
  compact?: boolean
  /** Colour pop 0..100 (50 = normal), owned by the editor so the LOOK level can put it on the dial. */
  pop: number
  onPop: (v: number) => void
  /** The new phone editor's Looks sheet: only the list to browse (Strength, Vignette and Pop live in the LOOK level). */
  browse?: boolean
}

/** ShotLab: a look with its vignette at `pct`% (some built-in looks vignette hard). */
export function withVignette(r: Recipe, pct: number): Recipe {
  return r.vignette && pct < 100 ? { ...r, vignette: pct > 0 ? { ...r.vignette, amount: r.vignette.amount * (pct / 100) } : undefined } : r
}

interface Card { id: string; name: string; sub?: string; recipe: Recipe; presetId?: number; swatch?: string; full?: boolean }

const THUMB = 240
export const POP_KEY = 'shotdrop.edit.colourPopAmount'

/** The looks gallery: every card is the current photo rendered with that look (and the photo's own corrections). */
export function LooksPanel(p: Props) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [naming, setNaming] = useState<string | null>(null)
  const [saveKind, setSaveKind] = useState<PresetKind>(DEFAULT_KIND)
  const [theme, setTheme] = useState('')
  // Colour pop 0..100 (50 = the tuned accent boost, 100 = double): live on the applied look and on the thumbnails.
  const pop = p.pop, setPop = p.onPop
  const popK = pop / 50
  const [popInfo, setPopInfo] = useState(false)
  const [knob, setKnob] = useState<'strength' | 'vignette' | 'pop'>('strength')
  const [knobOpen, setKnobOpen] = useState(false)
  // The pinned sliders' height, so jumping to a section doesn't land it under them.
  const rootRef = useRef<HTMLDivElement>(null)
  const pinRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const pin = pinRef.current, root = rootRef.current
    if (!pin || !root) return
    const ro = new ResizeObserver(() => root.style.setProperty('--lk-pin', `${pin.offsetHeight}px`))
    ro.observe(pin)
    return () => ro.disconnect()
  }, [])
  const glRef = useRef<{ gl: GradeGL; canvas: HTMLCanvasElement } | null>(null)
  const small = useMemo(() => (p.work ? shrinkWorking(p.work, THUMB) : null), [p.work])
  const tone = TONES.find((t) => t.id === p.tone) ?? TONES[0]

  // A look card shows the look with the current colour shift; a colour card shows the current look with that shift.
  const lookRecipe = (look: Recipe): Recipe => withLook(p.recipe, { ...look, temp: (look.temp ?? 0) + tone.temp, tint: (look.tint ?? 0) + tone.tint }, p.wb)
  const toneRecipe = (t: Tone): Recipe => sanitize({ ...p.recipe, temp: p.wb.temp + p.lookShift.temp + t.temp, tint: p.wb.tint + p.lookShift.tint + t.tint })

  const byGroup = (g: Look['group']): Card[] => LOOKS.filter((l) => l.group === g).map((l) => ({ id: l.id, name: l.name, sub: l.description, recipe: withVignette(withPop(l.recipe, l.group, popK), p.vignette ?? 100) }))
  const ai: Card[] = p.aiLooks.map((l, i) => ({ id: `ai-${i}`, name: l.name, sub: l.description, recipe: l.recipe }))
  const sections = LOOK_GROUPS.map((g) => ({ ...g, cards: byGroup(g.id) }))
  const mine: Card[] = p.presets.map((x) => ({ id: `preset-${x.id}`, name: x.name, recipe: x.recipe, presetId: x.id, full: x.full, sub: x.full ? (x.recipe.local || x.recipe.spots || x.recipe.strokes ? 'The whole edit, with local edits' : 'The whole edit') : undefined }))
  const tones: Card[] = TONES.map((t) => ({ id: `tone-${t.id}`, name: t.name, recipe: toneRecipe(t), swatch: t.swatch }))
  const looks = [...ai, ...sections.flatMap((g) => g.cards), ...mine]
  const jump = (id: string): void => document.getElementById(`lk-sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const renders: { id: string; recipe: Recipe }[] = [...tones.map((c) => ({ id: c.id, recipe: c.recipe })), ...looks.map((c) => ({ id: c.id, recipe: c.full ? sanitize({ ...c.recipe, local: c.recipe.local ?? p.recipe.local, spots: c.recipe.spots ?? p.recipe.spots, strokes: c.recipe.strokes ?? p.recipe.strokes }) : lookRecipe(c.recipe) }))]
  const key = JSON.stringify(renders.map((r) => [r.id, r.recipe]))
  const renderOf = new Map(renders.map((r) => [r.id, r.recipe]))
  // Leaving the panel (or switching tool) ends any preview.
  useEffect(() => () => p.onPreview?.(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    glRef.current?.gl.dispose()
    glRef.current = null
  }, [])

  useEffect(() => {
    if (!small) return
    let live = true
    const t = setTimeout(() => {
      if (!glRef.current) {
        const canvas = document.createElement('canvas')
        try {
          glRef.current = { gl: new GradeGL(canvas), canvas }
        } catch {
          return
        }
      }
      const { gl, canvas } = glRef.current
      gl.setImage(small)
      const out: Record<string, string> = {}
      const queue = [...renders]
      // A few per frame so the panel stays responsive.
      const step = (): void => {
        if (!live) return
        for (let n = 0; n < 4 && queue.length; n++) {
          const c = queue.shift()!
          // ShotLab: cards show the photo as cropped / rotated, so a look's vignette sits on the final frame.
          gl.draw(prepare(c.recipe, p.base), geoView(p.recipe.geometry, small.width, small.height, 'final', p.recipe.lens))
          out[c.id] = canvas.toDataURL('image/jpeg', 0.82)
        }
        setThumbs((cur) => ({ ...cur, ...out }))
        if (queue.length) requestAnimationFrame(step)
      }
      step()
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [small, key, p.base, JSON.stringify(p.recipe.geometry ?? null), JSON.stringify(p.recipe.lens ?? null)])

  const grid = (cards: Card[], cls = '') => (
    <HScroll className={`lk-grid ${cls}`}>
      {cards.map((c) => {
        const on = c.id.startsWith('tone-') ? c.id === `tone-${tone.id}` : p.pend ? p.pend.id === c.id : p.applied === c.id
        return (
          <button
            key={c.id}
            className={`lk-card ${on ? 'on' : ''}`}
            onPointerEnter={(e) => e.pointerType === 'mouse' && p.onPreview?.({ name: c.name, recipe: renderOf.get(c.id) ?? c.recipe })}
            onPointerLeave={() => p.onPreview?.(null)}
            onClick={() => {
              if (p.onPend && !c.id.startsWith('tone-') && c.id !== p.applied && c.id !== 'natural') return p.onPend({ id: c.id, look: c.recipe, full: c.full, name: c.name, recipe: renderOf.get(c.id) ?? c.recipe })
              p.onPreview?.(null)
              if (c.id.startsWith('tone-')) p.onTone(TONES.find((t) => `tone-${t.id}` === c.id)!)
              else p.onApply(c.id, c.recipe, c.full)
            }}
            title={c.sub}
            data-clarity-unmask="true"
          >
            <span className="lk-img">
              {thumbs[c.id] ? <img src={thumbs[c.id]} alt="" /> : <span className="lk-ph" />}
              {c.swatch && <span className="lk-swatch" style={{ background: c.swatch }} />}
            </span>
            <span className="lk-name">{c.name}</span>
            {c.full && <span className="lk-full" title="The whole edit: light, white balance, colour, effects, radials">ALL</span>}
            {c.presetId !== undefined && (
              <span
                className="lk-del"
                role="button"
                aria-label={`Delete ${c.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  p.onDelete(c.presetId!)
                }}
              >
                <Icon name="close" size={11} />
              </span>
            )}
          </button>
        )
      })}
    </HScroll>
  )

  return (
    <div className="lk rows" ref={rootRef}>
      {/* ShotLab: the sliders stay pinned at the top while the looks scroll under them. */}
      <div className={`lk-pinned ${p.compact ? 'compact' : ''}`} ref={pinRef}>
      {p.compact ? (() => {
        // Phones: one slim row: the look's controls as small pills (a tap opens one slider under them, a second tap
        // closes it), then the jumps to each group of looks. Nothing takes room until it's asked for.
        const hasLook = !!(p.applied && p.applied !== 'natural' && p.onStrength)
        const knobs = p.browse ? [] : [
          ...(hasLook ? [{ id: 'strength' as const, label: 'Strength', value: p.strength ?? 100, reset: 100, fmt: (v: number) => `${Math.round(v)}%`, on: p.onStrength! }] : []),
          ...(hasLook && p.onVignette ? [{ id: 'vignette' as const, label: 'Vignette', value: p.vignette ?? 100, reset: 100, fmt: (v: number) => (v === 0 ? 'Off' : `${Math.round(v)}%`), on: p.onVignette }] : []),
          { id: 'pop' as const, label: 'Pop', value: pop, reset: 50, fmt: (v: number) => (v === 0 ? 'Off' : v === 50 ? 'Normal' : `${Math.round(v)}`), on: setPop }
        ]
        const k = knobOpen ? knobs.find((x) => x.id === knob) : undefined
        return (
          <section className="lk-sec lk-knobs">
            <HScroll className="lk-pills">
              {knobs.map((x) => (
                <button key={x.id} style={{ ['--pc' as string]: paramColour(x.id) }} className={`lk-pill knob ${x.id === k?.id ? 'on' : ''} ${x.value !== x.reset ? 'changed' : ''}`} onClick={() => (x.id === k?.id ? setKnobOpen(false) : (setKnob(x.id), setKnobOpen(true)))} aria-expanded={x.id === k?.id}>
                  <ParamIcon k={x.id} size={13} />
                  {x.label} <b>{x.fmt(x.value)}</b>
                </button>
              ))}
              {knobs.length > 0 && <span className="lk-pill-sep" aria-hidden />}
              {sections.map((g) => (
                <button key={g.id} className="lk-pill jump" onClick={() => jump(g.id)}>{g.title}</button>
              ))}
              {mine.length > 0 && <button className="lk-pill jump" onClick={() => jump('mine')}>My looks</button>}
            </HScroll>
            <AnimatePresence initial={false}>
              {k && (
                <motion.div className="lk-knob-sl" style={{ ['--accent' as string]: paramColour(k.id) }} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.16 }}>
                  <Slider label={k.id === 'pop' ? 'Colour pop' : k.label} value={k.value} min={0} max={100} reset={k.reset} fmt={k.fmt} onChange={k.on} />
                  <button type="button" className={`lk-info ${popInfo ? 'on' : ''}`} onClick={() => setPopInfo((v) => !v)} aria-expanded={popInfo} aria-label="What this does" title="What this does">?</button>
                  {popInfo && <p className="lk-pop-note">Strength: how much of the look. Vignette: how much of the look's own edge darkening. Colour pop: richer reds, magentas, blues and greens in the built-in looks, with skin kept natural (it works on those colour bands, not overall Saturation).</p>}
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        )
      })() : (<>
      <AnimatePresence initial={false}>
        {p.applied && p.applied !== 'natural' && p.onStrength && (
          <motion.section className="lk-sec lk-strength" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
            <Slider label={`Strength · ${looks.find((c) => c.id === p.applied)?.name ?? 'Look'}`} value={p.strength ?? 100} min={0} max={100} reset={100} fmt={(v) => `${Math.round(v)}%`} onChange={p.onStrength} />
            {p.onVignette && <Slider label="Look vignette" value={p.vignette ?? 100} min={0} max={100} reset={100} fmt={(v) => (v === 0 ? 'Off' : `${Math.round(v)}%`)} onChange={p.onVignette} />}
          </motion.section>
        )}
      </AnimatePresence>
      <section className="lk-sec lk-pop">
        <div className="lk-pop-row">
          <Slider label="Colour pop" value={pop} min={0} max={100} reset={50} fmt={(v) => (v === 0 ? 'Off' : v === 50 ? 'Normal' : `${Math.round(v)}`)} onChange={setPop} />
          <button type="button" className={`lk-info ${popInfo ? 'on' : ''}`} onClick={() => setPopInfo((v) => !v)} aria-expanded={popInfo} aria-label="What Colour pop does" title="What Colour pop does">?</button>
        </div>
        {popInfo && <p className="lk-pop-note">Boosts the accent colours in the built-in looks: reds, magentas, blues and greens (tattoos, hair, red heels), with orange eased back so skin stays natural. It works on those colour bands, not overall Saturation, so muted or neutral photos barely change and the Saturation slider doesn't move. Not used on black &amp; white looks or looks that are already very vivid or faded. 0 shows each look as designed.</p>}
      </section>
      </>)}
      </div>
      {!p.compact && <nav className="lk-jump" aria-label="Look groups">
        {sections.map((g) => (
          <button key={g.id} onClick={() => jump(g.id)}>{g.title}</button>
        ))}
        {mine.length > 0 && <button onClick={() => jump('mine')}>My looks</button>}
      </nav>}
      <section className="lk-sec">
        <div className="lk-h">
          <span>Suggested for this photo</span>
          <button className="tb lk-suggest" disabled={!p.aiReady || p.aiBusy} onClick={() => p.onSuggest(theme.trim() || undefined)} title="AI suggests looks that suit this photo">
            {p.aiBusy ? <span className="spin" /> : <Icon name="refresh" size={13} />} {ai.length ? 'More' : 'Suggest'}
          </button>
        </div>
        {p.aiReady && (
          <form
            className="lk-theme"
            onSubmit={(e) => {
              e.preventDefault()
              if (theme.trim() && !p.aiBusy) p.onSuggest(theme.trim())
            }}
          >
            <input value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="Any style? neon, cyberpunk, 80s film…" maxLength={80} aria-label="Look style" />
            <button className="tb" type="submit" disabled={!theme.trim() || p.aiBusy}>Design</button>
          </form>
        )}
        {ai.length ? grid(ai) : (!p.aiReady || !p.browse) && <p className="lk-empty">{p.aiReady ? 'Let AI suggest looks that suit this photo, or type a style and it will design looks in that style.' : 'Add an AI key in the AI bar settings to get suggestions.'}</p>}
      </section>

      <section className="lk-sec">
        <div className="lk-h"><span>Colour</span>{!p.browse && <span className="lk-note">white balance, on top of your correction</span>}</div>
        {grid(tones, 'tones')}
      </section>

      {sections.map((g) => (
        <section key={g.id} className="lk-sec" id={`lk-sec-${g.id}`}>
          <div className="lk-h"><span>{g.title}</span>{g.note && !p.browse && <span className="lk-note">{g.note}</span>}</div>
          {grid(g.cards)}
        </section>
      ))}

      <section className="lk-sec" id="lk-sec-mine">
        <div className="lk-h">
          <span>My looks</span>
          {naming === null && (
            <button className="tb" onClick={() => setNaming('')} title="Save this edit as a preset: the whole edit, or only the look">
              <Icon name="plus" size={13} /> Save current
            </button>
          )}
        </div>
        <AnimatePresence initial={false}>
          {naming !== null && (
            <motion.form
              className="lk-save"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              onSubmit={(e) => {
                e.preventDefault()
                if (naming.trim()) p.onSave(naming.trim(), saveKind)
                setNaming(null)
              }}
            >
              <SaveKind kind={saveKind} onKind={setSaveKind} />
              <input autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} placeholder="Name this look" maxLength={40} aria-label="Preset name" />
              <button className="tb primary" type="submit" disabled={!naming.trim()}>Save</button>
              <button className="tb" type="button" onClick={() => setNaming(null)}>Cancel</button>
            </motion.form>
          )}
        </AnimatePresence>
        {mine.length ? grid(mine) : !p.browse && <p className="lk-empty">Looks you save appear here and work on any photo.</p>}
      </section>
      {p.pend && (
        <div className="lk-confirm" role="group" aria-label="Use this look?">
          <span className="nm">{p.pend.name}</span>
          <button className="mf-btn go" onClick={p.onConfirmPend}>Use this look</button>
          <button className="mf-btn" onClick={p.onCancelPend}>Cancel</button>
        </div>
      )}
    </div>
  )
}
