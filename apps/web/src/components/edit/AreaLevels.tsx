import { useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../Icon'
import { HScroll } from './HScroll'
import { NEW, type NewArea } from './Areas'

// ShotLab: the cards of the stacked menu's Areas levels (docs/PLAN-menu-stack.md): AREAS (a chip per area), NEW AREA (the nine
// ways to mark one) and AREA n's secondary row (Edit mask / Look / ⋯) and its ⋯ actions card (Inside | Outside, Hide, Show, Rename, Duplicate, Delete). Presentation only.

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

const Gl = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)
const PEN = 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4'
const MASK_C = '#f2b134', LOOK_C = '#c79bff'
// the ⋯ level's icons and colours: the two sides, hide, rename, copy, delete (red)
const G = {
  inside: { d: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z', c: '#6aa8ff' },
  outside: { d: 'M3 3h18v18H3zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z', c: '#f2b134' },
  hide: { d: 'M3 12s3.6-6 9-6 9 6 9 6-3.6 6-9 6-9-6-9-6ZM9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0ZM4 20 20 4', c: '#9fd0ff' },
  rename: { d: PEN, c: '#c79bff' },
  copy: { d: 'M9 9h11v11H9zM5 15V4h11', c: '#3fd1b4' },
  del: { d: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', c: '#ff5a5f' }
}

/** Under AREA n's tabs: the secondary things, one compact row. Edit mask and Look push a level; ⋯ opens the area's actions. */
export function AreaSecondary({ hasLook, onMask, onLook, onMore }: { hasLook: boolean; onMask: () => void; onLook: () => void; onMore: () => void }) {
  return (
    <div className="mf-links ma-sec">
      <button className="mf-link" style={{ ['--c' as string]: MASK_C }} onClick={onMask} aria-label="Edit mask">
        <Gl d={PEN} size={14} /> Edit mask
      </button>
      <button className="mf-link" style={{ ['--c' as string]: LOOK_C }} onClick={onLook} aria-label="Look for this area">
        <Gl d="M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4Z" size={14} /> Look{hasLook && <i className="dot" />}
      </button>
      <button className="mf-link ma-more" style={{ ['--c' as string]: '#cfcfcf' }} onClick={onMore} aria-label="More: side, hide, rename, duplicate, delete">
        <Gl d="M5 12h.01M12 12h.01M19 12h.01" size={18} />
      </button>
    </div>
  )
}

/** AREA n ⋯: the side of the mask the edits go to, and the area's actions, each with its icon and colour. */
export function AreaActsCard({ name, outside, showOn, shown, full, onSide, onShow, onHide, onRename, onDuplicate, onDelete }: { name: string; outside: boolean; showOn: boolean; shown: boolean; full: boolean; onSide: (outside: boolean) => void; onShow: () => void; onHide: () => void; onRename: (name: string) => void; onDuplicate: () => void; onDelete: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [ask, setAsk] = useState(false)
  const side = (out: boolean, label: string, g: { d: string; c: string }) => (
    <button key={label} role="radio" aria-checked={outside === out} className={`mf-chip ${outside === out ? 'on' : ''}`} style={{ ['--c' as string]: g.c }} onClick={() => (navigator.vibrate?.(4), onSide(out))}>
      <Gl d={g.d} size={15} /> {label}
    </button>
  )
  const act = (label: string, g: { d: string; c: string }, run: () => void, extra: { disabled?: boolean; on?: boolean; cls?: string } = {}) => (
    <button className={`mf-btn ma-act ${extra.cls ?? ''} ${extra.on ? 'on' : ''}`} style={{ ['--c' as string]: g.c }} onClick={run} disabled={extra.disabled} aria-pressed={extra.on}>
      <Gl d={g.d} size={15} /> {label}
    </button>
  )
  return (
    <>
      <div className="mf-chips eq" role="radiogroup" aria-label="Edit the inside or the outside">
        {side(false, 'Inside', G.inside)}
        {side(true, 'Outside', G.outside)}
      </div>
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
          <button className="mf-btn danger ma-del" onClick={() => (setAsk(false), onDelete())}>Delete</button>
        </div>
      ) : (
        <div className="mf-acts wrap">
          {act(shown ? 'Hide' : 'Unhide', G.hide, onHide)}
          {act('Show', { d: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0Z', c: '#ff7a8a' }, onShow, { on: showOn, disabled: !shown })}
          {act('Rename', G.rename, () => setRenaming(name))}
          {act('Duplicate', G.copy, onDuplicate, { disabled: full })}
          {act('Delete', G.del, () => setAsk(true), { cls: 'danger ma-del' })}
        </div>
      )}
    </>
  )
}
