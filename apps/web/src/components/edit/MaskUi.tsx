import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import type { MaskOp } from '@shared/grade'
import { ImDrawer } from './Immersive'
import type { LayerPiece } from './Layers'

// ShotLab: the area / mask mode's phone (and desktop) pieces: the one-line hint pill with its legend and mask colour,
// the tool row, the pieces sheet and the Parts grid. Presentation only: the recipe and the tool logic live in Edit.tsx.

export const Sv = ({ d, size = 18, fill = false }: { d: string; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)

/** Every tool of the "Add a piece with" row. Erase is Brush / Smart with Take away on, so it has a hint and colour but no button. */
export type MaskToolId = 'hand' | 'object' | 'select' | 'paint' | 'smart' | 'mrad' | 'mgrad' | 'mseg' | 'mrange'
export type HintId = MaskToolId | 'erase'
const SPARK = 'M12 1l2.6 7.4L22 11l-7.4 2.6L12 21l-2.6-7.4L2 11l7.4-2.6z'
export const TOOL: Record<HintId, { name: string; d: string; c: string; hint: string }> = {
  hand: { name: 'Hand', d: 'M8 13V5.5a1.5 1.5 0 013 0V11M11 10V4.5a1.5 1.5 0 013 0V11M14 10.5V6a1.5 1.5 0 013 0v7c0 4-3 7-6 7s-5-2-6-4l-2-4a1.5 1.5 0 012.6-1.4L8 14', c: '#cfcfcf', hint: 'drag to move the photo, or grab a marker' },
  select: { name: 'Tap', d: 'M5 3l14 8-6 2-2 6z', c: '#f2b134', hint: 'fills out to the edges you touch' },
  object: { name: 'Object', d: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5', c: '#ff86cf', hint: 'tap the thing you want' },
  paint: { name: 'Brush', d: 'M18 3l3 3-9 9-3-3zM9 15c-3 0-5 2-5 6 3 0 6-1 6-4', c: '#d0d0d0', hint: 'paint the area by hand' },
  smart: { name: 'Smart', d: 'M18 3l3 3-9 9-3-3zM9 15c-3 0-5 2-5 6 3 0 6-1 6-4', c: '#3ecf7a', hint: 'keeps to colours like your start' },
  erase: { name: 'Erase', d: 'M4 20h16M7 16l9-9 4 4-9 9H7l-3-3 3-1z', c: '#ff8a8a', hint: 'rub out parts of the area' },
  mrad: { name: 'Radial', d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', c: '#ffaa5a', hint: 'tap empty photo for a new circle, drag handles to shape it' },
  mgrad: { name: 'Gradient', d: 'M4 4h16v16H4zM4 9h16M4 14h16', c: '#78dcd2', hint: 'drag on empty photo for a new fade, drag handles to shape it' },
  mseg: { name: 'Parts', d: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 21v-2a6 6 0 0 1 12 0v2', c: '#c79bff', hint: 'tap the parts to include' },
  mrange: { name: 'Range', d: 'M4 18h16M7 18V8M12 18V5M17 18v-7', c: '#f2dc5a', hint: 'a band of brightness or colour' }
}

/** The overlay colours the swatch cycles through (shader mode 11's uShow.z): Red, Green, Blue, then B&W (the mask alone). */
export const MASK_COLOURS = [
  { name: 'Red', css: '#e5384a' },
  { name: 'Green', css: '#26bd4d' },
  { name: 'Blue', css: '#2a5eeb' },
  { name: 'B&W', css: 'linear-gradient(135deg,#fff 50%,#000 50%)' }
] as const
const COLOUR_KEY = 'shotlab.edit.maskColour'
/** The chosen overlay colour (remembered), and a way to go to the next one. */
export function useMaskColour(): [number, () => void, (i: number) => void] {
  const [c, setC] = useState(() => {
    try {
      const v = Number(localStorage.getItem(COLOUR_KEY))
      return v >= 0 && v < MASK_COLOURS.length ? v : 0
    } catch {
      return 0
    }
  })
  const set = (n: number): void => {
    setC(n)
    try {
      localStorage.setItem(COLOUR_KEY, String(n))
    } catch {
      /* not remembered */
    }
  }
  return [c, () => set((c + 1) % MASK_COLOURS.length), set]
}

const LEGEND: { g: ReactNode; c: string; t: ReactNode }[] = [
  { g: <Sv d={TOOL.hand.d} />, c: TOOL.hand.c, t: <><b>Hand</b> moves the photo, or grab a marker to move, flip or delete it. It never adds.</> },
  { g: <Sv d={TOOL.select.d} />, c: TOOL.select.c, t: <><b>Tool</b> Tap fills out from a touch, Brush paints, Parts finds a person or sky.</> },
  { g: <Sv d={TOOL.mrad.d} />, c: TOOL.mrad.c, t: <><b>Radial</b> and <b>Gradient</b>: tap (Radial) or drag (Gradient) on empty photo for another one, drag handles to shape it.</> },
  { g: '+', c: '#3ecf7a', t: <><b>Adds</b> to the area (green).</> },
  { g: '−', c: '#ff5a5f', t: <><b>Takes away</b> from it (red).</> },
  { g: '∩', c: '#6aa8ff', t: <><b>Only where both</b> overlap, such as a radial and a colour. The first piece always adds; − and ∩ need a piece before them.</> },
  { g: <Sv d="M4 18c4-8 12-8 16 0M12 6v4" />, c: '#f2b134', t: <><b>Sensitivity</b> says how easily it stops at edges.</> },
  { g: <Sv d={TOOL.mrad.d} />, c: '#3ecf7a', t: <><b>Match</b> and <b>Edges</b> (Radial, on to start): keeps to colours like its centre (how close: Match on the dial; tap the swatch, then the photo, to pick again) and stops at edges.</> },
  { g: <Sv d="M5 19c8 0 14-6 14-14-8 0-14 6-14 14z" />, c: '#9fd0ff', t: <><b>Feather</b> softens the edge.</> }
]

/** The one-line hint in mask mode: tool icon, one line of text and the ⓘ legend (which also picks the overlay colour).
 *  `flash` replaces the line for a moment ("+ Added Parts"). */
export function MaskHint({ tool, line, flash, colour, onColour, inline = false, row = false, busy }: { tool: HintId; line?: string; flash?: string | null; colour: number; onColour: (i: number) => void; inline?: boolean; row?: boolean; busy?: string | null }) {
  const [info, setInfo] = useState(false)
  const t = TOOL[tool]
  return (
    <>
      <div className={`mh ${inline ? 'inline' : ''} ${row ? 'row' : ''}`} onPointerDown={(e) => e.stopPropagation()} style={{ ['--c' as string]: t.c }} data-clarity-unmask="true">
        <span className="mh-ic">
          <Sv d={t.d} size={18} />
          {tool === 'smart' && <Sv d={SPARK} size={8} fill />}
        </span>
        <motion.span key={`${tool}-${flash ?? line ?? ''}`} className="mh-t" role="status" initial={{ opacity: 0, transform: 'translateY(6px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
          {flash ? <b>{flash}</b> : <><b>{t.name}</b> {line ?? t.hint}</>}
        </motion.span>
        {!row && <button className="mh-i" onClick={() => setInfo(true)} aria-label="What the marks mean">i</button>}
      </div>
      {busy && !row && <MaskBusy busy={busy} />}
      {!row && <MaskLegend open={info} onClose={() => setInfo(false)} colour={colour} onColour={onColour} />}
    </>
  )
}

/** The ⓘ legend for marking an area: what the marks mean, and the mask colour on the photo. (The phone's MASK card opens
 *  it from the ⓘ on its header.) */
export function MaskLegend({ open, onClose, colour, onColour }: { open: boolean; onClose: () => void; colour: number; onColour: (i: number) => void }) {
  return (
    <>
      <ImDrawer open={open} title="Marking an area" onClose={onClose} start={1}>
        <div className="mlegend-col" role="radiogroup" aria-label="Mask colour on the photo">
          <span>Mask colour</span>
          {MASK_COLOURS.map((m, n) => (
            <button key={m.name} role="radio" aria-checked={n === colour} className={`mf-chip ${n === colour ? 'on' : ''}`} style={{ ['--c' as string]: '#f3f3f3' }} onClick={() => onColour(n)}>
              <i style={{ background: m.css }} aria-hidden />
              {m.name}
            </button>
          ))}
        </div>
        <div className="mlegend">
          {LEGEND.map((l, n) => (
            <div key={n} className="row">
              <span className="g" style={{ color: l.c }}>{l.g}</span>
              <span>{l.t}</span>
            </div>
          ))}
        </div>
      </ImDrawer>
    </>
  )
}

/** "Finding its outline…" over the photo while the object model runs. */
export const MaskBusy = ({ busy }: { busy: string }) => (
  <div className="mh-think" role="status">
    <i />
    {busy}
  </div>
)

/** The tool row: icon over label, one row that scrolls on a narrow screen; the active tool is kept in view. */
export function ToolRow({ tools, active, disabled, onPick, noLabel = false }: { tools: MaskToolId[]; active: MaskToolId; disabled: (id: MaskToolId) => boolean; onPick: (id: MaskToolId) => void; noLabel?: boolean }) {
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const b = row.current?.querySelector<HTMLElement>('.on')
    if (b && row.current) row.current.scrollTo({ left: b.offsetLeft - row.current.clientWidth / 2 + b.offsetWidth / 2, behavior: 'smooth' })
  }, [active])
  return (
    <div className="mtools-w">
    {!noLabel && <p className="mt-addlab">Add a piece with</p>}
    <div className="mtools" ref={row}>
      {tools.map((id) => {
        const t = TOOL[id], on = active === id
        return (
          <button key={id} className={`mt-tool mt-stack ${on ? 'on' : ''}`} onClick={() => onPick(id)} aria-pressed={on} aria-label={id === 'hand' ? 'Hand: move the photo or grab a marker' : t.name} disabled={disabled(id)}>
            <span className="mt-ic">
              <Sv d={t.d} size={22} />
              {(id === 'select' || id === 'smart') && (
                <svg className="mt-spark" width="9" height="9" viewBox="0 0 24 24" aria-hidden>
                  <path d={SPARK} />
                </svg>
              )}
            </span>
            {t.name}
          </button>
        )
      })}
    </div>
    </div>
  )
}

export const OP_COL: Record<MaskOp, string> = { add: '#3ecf7a', sub: '#ff5a5f', int: '#6aa8ff' }
const OP_WORD: Record<MaskOp, string> = { add: 'adds', sub: 'takes away', int: 'only where both' }
const OP_G: Record<MaskOp, string> = { add: '+', sub: '−', int: '∩' }

/** The one switch that decides what the next piece, tap or stroke does: + Add or − Take away. */
export function OpSwitch({ take, disabled, onChange, label = 'The next piece' }: { take: boolean; disabled?: boolean; onChange: (take: boolean) => void; label?: string }) {
  return (
    <span className="mt-seg mseg pm" role="group" aria-label={label}>
      <button className={`mt-tool mt-mode ${!take ? 'on' : ''}`} onClick={() => onChange(false)} aria-pressed={!take} disabled={disabled && label !== 'The next piece'}>+ Add</button>
      <button className={`mt-tool mt-mode ${take ? 'on' : ''}`} onClick={() => onChange(true)} aria-pressed={take} disabled={disabled}>− Take away</button>
    </span>
  )
}

/** At the top of the photo while an area is built. Phone (`onOpen`): a status readout, not a button row: one pill "Name · N layers"
 *  and a tiny coloured badge per layer (+ − ∩); a tap opens the Layers sheet. Desktop (no sheet): the name and a chip per piece. */
export function MaskTop({ name, colour, onColour, pieces, fresh, onOpen, onChip }: { name: string; colour: number; onColour: () => void; pieces: LayerPiece[]; fresh: string | null; onOpen?: () => void; onChip: (p: LayerPiece) => void }) {
  const row = useRef<HTMLDivElement>(null)
  // the dot cycles the overlay colour and names the new one inside the pill for a moment
  const [cname, setCname] = useState<string | null>(null)
  const ct = useRef<number>(0)
  const cycle = (e: { stopPropagation: () => void }): void => {
    e.stopPropagation()
    setCname(MASK_COLOURS[(colour + 1) % MASK_COLOURS.length].name)
    window.clearTimeout(ct.current)
    ct.current = window.setTimeout(() => setCname(null), 1100)
    onColour()
  }
  // the newest piece scrolls into view
  useEffect(() => {
    row.current?.querySelector<HTMLElement>('.new')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
  }, [fresh])
  const n = pieces.length, count = n === 0 ? 'no layers yet' : `${n} ${n === 1 ? 'layer' : 'layers'}`
  return (
    <div className="mtop" onPointerDown={(e) => e.stopPropagation()} data-clarity-unmask="true">
      <button className={`mtop-name ${onOpen && fresh ? 'pulse' : ''}`} onClick={onOpen} disabled={!onOpen} aria-haspopup={onOpen ? 'dialog' : undefined} aria-label={onOpen ? `${name}: ${count}, open the layers list` : `${name}: ${count}`}>
        <i className="mtop-dot" role="button" tabIndex={0} style={{ background: MASK_COLOURS[colour].css }} onClick={cycle} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), cycle(e))} aria-label={`Mask colour: ${MASK_COLOURS[colour].name} (tap for the next)`} />
        <span>{name}{cname ? ` · ${cname}` : onOpen && n > 0 ? ` · ${count}` : ''}</span>
        {onOpen && (
          <em className="mtop-ops" aria-hidden>
            {pieces.map((p) => (
              <b key={p.id} className={p.off ? 'off' : ''} style={{ background: OP_COL[p.op] }}>{OP_G[p.op]}</b>
            ))}
          </em>
        )}
      </button>
      {!onOpen && (
        <div className="mtop-chips" ref={row} role="list" aria-label="Pieces of this area">
          {pieces.map((p) => (
            <button key={p.id} role="listitem" className={`mpc ${p.op} ${fresh === p.id ? 'new' : ''} ${p.off ? 'off' : ''}`} onClick={() => onChip(p)} aria-label={`${p.name}: ${OP_WORD[p.op]}${p.off ? ' (hidden)' : ''}`}>
              <b className="op" style={{ background: OP_COL[p.op] }}>{OP_G[p.op]}</b>
              <span className="ic" style={{ color: p.c }}><Sv d={p.d} size={14} /></span>
              {p.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The tool row, in order. */
export const MASK_TOOLS: MaskToolId[] = ['hand', 'object', 'select', 'paint', 'smart', 'mrad', 'mgrad', 'mseg', 'mrange']

/** Subject parts as round icon buttons, each in its own colour (selected ones fill with it). */
export const PART_UI: Record<string, { c: string; d: string }> = {
  person: { c: '#f2b134', d: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM7 21v-6l-2-3 4-3h6l4 3-2 3v6' },
  face: { c: '#ffb59a', d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM9 10h.01M15 10h.01M9 15c2 1.5 4 1.5 6 0' },
  hair: { c: '#c79bff', d: 'M5 20c0-9 3-15 7-15s7 6 7 15M9 20c0-6 1-10 3-12M15 20c0-6-1-10-3-12' },
  skin: { c: '#f6c79c', d: 'M8 13V5.5a1.5 1.5 0 013 0V11M11 10V4.5a1.5 1.5 0 013 0V11M14 10.5V6a1.5 1.5 0 013 0v7c0 4-3 7-6 7s-5-2-6-4l-2-4a1.5 1.5 0 012.6-1.4L8 14' },
  body: { c: '#d9a679', d: 'M12 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM6 9h12M12 9v6M9 21l3-6 3 6' },
  clothes: { c: '#6aa8ff', d: 'M8 3l4 2 4-2 5 4-3 3-2-1v12H8V9l-2 1-3-3z' },
  background: { c: '#3fd1b4', d: 'M3 19l6-8 4 5 3-3 5 6zM17 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z' },
  sky: { c: '#6ebeff', d: 'M7 18a4 4 0 010-8 6 6 0 0111 2 3 3 0 010 6z' },
  object: { c: '#ff86cf', d: TOOL.object.d }
}
export function PartsGrid({ parts, on, disabled, onToggle }: { parts: { id: string; title: string }[]; on: (id: string) => boolean; disabled: (id: string) => boolean; onToggle: (id: string) => void }) {
  return (
    <div className="mparts" role="group" aria-label="Parts to include">
      {parts.map((p) => {
        const u = PART_UI[p.id], sel = on(p.id)
        return (
          <button key={p.id} className={`part ${sel ? 'on' : ''}`} style={{ ['--c' as string]: u.c }} onClick={() => onToggle(p.id)} aria-label={p.title} aria-pressed={sel} disabled={disabled(p.id)}>
            <span className="bub">
              <Sv d={u.d} size={19} />
            </span>
            {p.title}
          </button>
        )
      })}
    </div>
  )
}
