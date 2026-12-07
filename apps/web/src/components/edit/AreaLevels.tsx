import { useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../Icon'
import { HScroll } from './HScroll'
import { MfChips } from './StackBits'
import { StackTools, type StackTool } from './MenuStack'
import { NEW, type NewArea } from './Areas'

// ShotLab: the cards of the stacked menu's Areas levels (docs/PLAN-menu-stack.md): AREAS (a chip per area), NEW AREA (the nine
// ways to mark one) and AREA n (Mask / Adjust / Look, Inside | Outside, Show / Rename / Duplicate / Delete). Presentation only.

const Eye = ({ off }: { off: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 20 20 4" />}
  </svg>
)

/** One area: a tap opens it, a long press goes straight to its mask, the eye hides it. */
function AreaChip({ name, off, dot, onOpen, onHold, onEye }: { name: string; off: boolean; dot: string; onOpen: () => void; onHold: () => void; onEye: () => void }) {
  const timer = useRef<number>(0)
  const held = useRef(false)
  const stop = (): void => window.clearTimeout(timer.current)
  return (
    <span className={`ma-chip ${off ? 'off' : ''}`}>
      <button
        className="ma-main"
        onPointerDown={() => {
          held.current = false
          timer.current = window.setTimeout(() => {
            held.current = true
            navigator.vibrate?.(10)
            // the lifted finger would click whatever the mask card puts under it
            const eat = (e: Event): void => (e.stopPropagation(), e.preventDefault())
            window.addEventListener('click', eat, { capture: true, once: true })
            window.setTimeout(() => window.removeEventListener('click', eat, true), 1500)
            onHold()
          }, 500)
        }}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => !held.current && onOpen()}
        aria-label={`Open ${name}`}
      >
        <i style={{ background: dot }} aria-hidden />
        {name}
      </button>
      <button className="ma-eye" onClick={onEye} aria-pressed={!off} aria-label={off ? `Show ${name}` : `Hide ${name}`}>
        <Eye off={off} />
      </button>
    </span>
  )
}

/** AREAS: one chip per area, "+ New area" and Layers ▤. */
export function AreasCard({ areas, dot, full, onOpen, onMask, onEye, onNew, onLayers }: { areas: { name: string; off: boolean }[]; dot: string; full: boolean; onOpen: (i: number) => void; onMask: (i: number) => void; onEye: (i: number) => void; onNew: () => void; onLayers: () => void }) {
  return (
    <>
      <HScroll className="mf-chips ma-row">
        {areas.map((a, i) => (
          <AreaChip key={i} name={a.name} off={a.off} dot={dot} onOpen={() => onOpen(i)} onHold={() => onMask(i)} onEye={() => onEye(i)} />
        ))}
        <button className="mf-chip ma-new" disabled={full} onClick={onNew} aria-label="New area">
          <Icon name="plus" size={13} /> New area
        </button>
        <button className="mf-chip ma-layers" onClick={onLayers} aria-label="Layers: every area and its pieces">
          Layers
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h10" /></svg>
        </button>
      </HScroll>
      <p className="mf-hint">{areas.length ? 'Tap an area to edit it, hold one for its mask.' : 'Change just one part of the photo.'}</p>
    </>
  )
}

/** NEW AREA: the nine tools; one tap makes the area and opens its mask on that tool. */
export function NewAreaCard({ full, subject, onPick }: { full: boolean; subject: 'loading' | 'ready' | 'failed'; onPick: (how: NewArea) => void }) {
  return (
    <>
      <div className="na na-grid" role="group" aria-label="How to mark the area">
        {NEW.map((n, k) => (
          <motion.button key={n.id} className="ap-tile" disabled={full} onClick={() => (navigator.vibrate?.(5), onPick(n.id))} aria-label={n.title} initial={{ opacity: 0, transform: 'translateY(8px)' }} animate={{ opacity: 1, transform: 'translateY(0px)' }} transition={{ delay: k * 0.025, duration: 0.18 }}>
            <span className="bub" style={{ background: `color-mix(in srgb, ${n.c} 17%, transparent)`, color: n.c }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={n.d} /></svg>
            </span>
            {n.title}
          </motion.button>
        ))}
      </div>
      <p className="mf-hint">{subject === 'loading' ? 'Pick how to mark it (Parts is still getting its AI model).' : 'Pick how to mark the area. You tap or paint it next.'}</p>
    </>
  )
}

/** AREA n: its three menus, the side of the mask the edits go to, and the area's actions. */
export function AreaCard({ name, tools, outside, showOn, hidden, full, onSide, onShow, onRename, onDuplicate, onDelete }: { name: string; tools: StackTool[]; outside: boolean; showOn: boolean; hidden: boolean; full: boolean; onSide: (outside: boolean) => void; onShow: () => void; onRename: (name: string) => void; onDuplicate: () => void; onDelete: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [ask, setAsk] = useState(false)
  return (
    <>
      <StackTools tools={tools} label="Area menu" />
      <MfChips label="Edit" value={outside ? 'out' : 'in'} options={[{ id: 'in', label: 'Inside' }, { id: 'out', label: 'Outside' }]} onPick={(v) => onSide(v === 'out')} />
      {renaming !== null && (
        <form className="mf-name" onSubmit={(e) => { e.preventDefault(); if (renaming.trim()) onRename(renaming.trim().slice(0, 40)); setRenaming(null) }}>
          <input autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} maxLength={40} aria-label="Area name" />
          <button className="mf-btn go" type="submit" disabled={!renaming.trim()}>Save</button>
          <button className="mf-btn" type="button" onClick={() => setRenaming(null)}>Cancel</button>
        </form>
      )}
      {ask ? (
        <div className="mf-acts" role="alertdialog" aria-label={`Delete ${name}?`}>
          <span className="mf-ask">Delete {name}?</span>
          <button className="mf-btn" onClick={() => setAsk(false)}>Keep</button>
          <button className="mf-btn danger" onClick={() => (setAsk(false), onDelete())}>Delete</button>
        </div>
      ) : (
        <div className="mf-acts">
          <button className={`mf-btn ${showOn ? 'on' : ''}`} onClick={onShow} disabled={hidden} aria-pressed={showOn} aria-label="Show the area on the photo">
            <Eye off={false} /> Show
          </button>
          <button className="mf-btn" onClick={() => setRenaming(name)} aria-label="Rename the area">Rename</button>
          <button className="mf-btn" onClick={onDuplicate} disabled={full} aria-label="Duplicate the area">Duplicate</button>
          <button className="mf-btn danger" onClick={() => setAsk(true)} aria-label="Delete the area">
            <Icon name="trash" size={14} /> Delete
          </button>
        </div>
      )}
    </>
  )
}
