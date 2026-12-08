import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'

// ShotLab: the stacked phone menu (see docs/PLAN-menu-stack.md). The level you are in is the front card; the levels you
// came from sit behind it as slim frosted strips that keep the tool you tapped lit, and tap to go back. Past two strips
// (or when the photo needs the room) older levels fold into a breadcrumb pill. Escape and the phone's Back pop one level.
// Pattern from StoryLab's MenuStack, with the photo-height cap added: the stack never takes more than 45% of the screen.

export interface StackLevel {
  id: string
  /** Shown on the card and the strip, and in "Back to <label>". */
  label: string
  color: string
  /** The card's body (a tool row, chips, switches). */
  card: ReactNode
  /** Little icons for the strip when this level is behind; the lit one is the tool that led on. */
  minis?: { key: string; icon: string; lit?: boolean; color?: string }[]
  /** Return to this level (pops everything above it). */
  onBack: () => void
  /** Shows the "Reset this" icon on the card. */
  reset?: () => void
  /** Shows an ⓘ on the card (what this level's marks and tools mean). */
  info?: () => void
  /** Shows a red trash on the card header: deletes what's picked on the photo (e.g. MASK's selected radial). */
  del?: { label: string; run: () => void }
}

export interface StackTool {
  key: string
  label: string
  /** SVG path data (24 box). */
  icon: string
  onClick: () => void
  /** The icon's own colour. */
  color?: string
  /** Opens a sheet (a small ▤) / a deeper level (a ⌄ chevron). A dot only ever means "has edits". */
  sheet?: boolean
  opens?: boolean
  /** Has edits. */
  has?: boolean
  on?: boolean
  label2?: string
}

/** The EDIT tools' own colours (shared with the strip's minis). */
export const TOOL_HUE = { looks: '#b08cff', adjust: '#5ba7f7', areas: '#ff8a5b', retouch: '#ff6b9a', crop: '#3dd68c', ai: '#7fd0c8', edits: '#c6e36a' } as const

export const STACK_HUE = { mixer: '#ff9b3d', grade: '#e07bff', edit: '#f0b43a', adjust: '#5ba7f7', retouch: '#ff6b9a', look: '#b08cff', crop: '#3dd68c', persp: '#c9a0f0', lens: '#4fd1c5', areas: '#ff8a5b', mask: '#ff5d73', export: '#4fc3f7', photo: '#c6e36a' } as const

const STEP = 36 // a strip: 34 px + 2 px gap
const POCKET = 28 // the breadcrumb pill's row
const PAD = 12 // the stack's own padding
const MIN_FRONT = 64 // the card never gets smaller than this; past it, it scrolls
const SHARE = 0.45 // of the screen: the most the whole bottom panel may take (the photo keeps 55%)
const SPRING = { type: 'spring', bounce: 0.2, visualDuration: 0.35 } as const
const hue = (c: string): CSSProperties => ({ ['--c' as string]: c }) as CSSProperties
const Ico = ({ d, s = 20 }: { d: string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
)

/** The "opens a deeper level" mark: a small ⌄ (a dot means edits, never this). */
export const Chev = ({ s = 9 }: { s?: number }) => (
  <svg className="chev" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 9 7 7 7-7" /></svg>
)

/** One row of big tool buttons (the EDIT level). */
export function StackTools({ tools, label }: { tools: StackTool[]; label: string }) {
  return (
    <nav className="mrow" aria-label={label}>
      {tools.map((t) => (
        <motion.button key={t.key} className={`mtool ${t.on ? 'on' : ''}`} onClick={() => (navigator.vibrate?.(t.opens ? 6 : 4), t.onClick())} whileTap={{ scale: 0.9 }} transition={SPRING} aria-pressed={t.on}>
          <span className="mico" style={t.color ? ({ ['--tc' as string]: t.color } as CSSProperties) : undefined}>
            <Ico d={t.icon} />
            {t.has && <i className="has" aria-hidden />}
            {t.opens && <span className="opn"><Chev /></span>}
            {t.sheet && <svg className="shm" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h10" /></svg>}
          </span>
          <span className="mlabel">{t.label}</span>
        </motion.button>
      ))}
    </nav>
  )
}

/** Android Back (popstate) pops one level: each level past the first holds one history entry. */
function useStackHistory(depth: number, pop: () => void, off: boolean): void {
  const pushed = useRef(0)
  const skip = useRef(0)
  const popRef = useRef(pop)
  popRef.current = pop
  useEffect(() => {
    const want = off ? 0 : depth - 1
    while (pushed.current < want) history.pushState({ shotlabStack: ++pushed.current }, '')
    if (pushed.current > want) {
      const n = pushed.current - want
      pushed.current = want
      skip.current++ // history.go(-n) fires one popstate that we caused ourselves
      history.go(-n)
    }
  }, [depth, off])
  useEffect(() => {
    const on = (): void => {
      if (skip.current > 0) return void skip.current--
      if (pushed.current > 0) {
        pushed.current-- // the browser has already gone back one
        popRef.current()
      }
    }
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  useEffect(() => () => {
    if (pushed.current > 0) history.go(-pushed.current)
  }, [])
}

export function MenuStack({ levels, off = false, compact = false }: { levels: StackLevel[]; /** A drawer or menu is open over it: Esc and Back belong to that. */ off?: boolean; /** A tall card is being dragged on (the curve graph): the strips behind give their room to the photo meanwhile. */ compact?: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  const depth = levels.length
  const front = levels[depth - 1]
  const behind = levels.slice(0, -1).reverse() // nearest first
  const back = useCallback(() => levels[depth - 2]?.onBack(), [levels, depth])
  useStackHistory(depth, back, off)
  useEffect(() => {
    if (off || depth < 2) return
    const down = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement | null)?.closest?.('input, textarea')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      back()
    }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [off, depth, back])

  // The height cap: what the rest of the bottom panel (readout, slider) takes is measured; the strips and then the card
  // share what's left of 45% of the screen. Older strips go first (into the pill), then the card scrolls.
  const [fit, setFit] = useState({ strips: 2, front: 9999 })
  const measure = useCallback(() => {
    const el = root.current, panel = el?.closest('.imb') as HTMLElement | null
    if (!el || !panel) return
    const room = window.innerHeight * SHARE - (panel.offsetHeight - el.offsetHeight) - PAD
    let s = compact ? 0 : Math.min(2, behind.length)
    const need = (n: number): number => (compact ? 0 : n * STEP + (behind.length > n ? POCKET : 0))
    while (s > 0 && room - need(s) < MIN_FRONT) s--
    const f = Math.max(MIN_FRONT, Math.floor(room - need(s)))
    setFit((o) => (o.strips === s && Math.abs(o.front - f) < 2 ? o : { strips: s, front: f }))
  }, [behind.length, compact])
  useLayoutEffect(() => {
    measure()
    const panel = root.current?.closest('.imb')
    if (!panel) return
    const ro = new ResizeObserver(measure)
    ro.observe(panel)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure, front.id])
  // the dial and the setting strip sit above the stack: tell the stylesheet how tall it is
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const ed = el.closest('.ed') as HTMLElement | null
    const set = (): void => ed?.style.setProperty('--stack-h', `${el.offsetHeight}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => {
      ro.disconnect()
      ed?.style.removeProperty('--stack-h')
    }
  }, [])

  const shown = compact ? [] : behind.slice(0, fit.strips).reverse() // oldest first (top)
  const folded = compact ? [] : behind.slice(fit.strips).reverse()
  return (
    <MotionConfig reducedMotion="user">
      <div className="mstack" ref={root} onPointerDown={(e) => e.stopPropagation()}>
        <AnimatePresence initial={false}>
          {folded.length > 0 && (
            <motion.div key="pocket" className="mpocket" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12, transition: { duration: 0.15 } }} transition={SPRING} layout="position">
              {folded.map((l) => (
                <button key={l.id} className="mcrumb" style={hue(l.color)} onClick={l.onBack} aria-label={`Back to ${l.label}`}>
                  <i />
                  {l.label} ›
                </button>
              ))}
            </motion.div>
          )}
          {shown.map((l, k) => (
            <motion.button
              key={l.id}
              layout="position"
              className="mstrip"
              style={{ ...hue(l.color), marginInline: (shown.length - k) * 5 }}
              onClick={() => (navigator.vibrate?.(5), l.onBack())}
              initial={{ y: 26, opacity: 0 }}
              animate={{ y: 0, opacity: 1 - (shown.length - 1 - k) * 0.12 }}
              exit={{ y: 26, opacity: 0, transition: { duration: 0.15 } }}
              transition={SPRING}
              aria-label={`Back to ${l.label}`}
            >
              <span className="mstrip-head">
                <i />
                {l.label}
              </span>
              <span className="mstrip-minis">
                {l.minis?.map((m) => (
                  <span key={m.key} className={`mmini ${m.lit ? 'lit' : ''}`} style={m.color ? ({ ['--mc' as string]: m.color } as CSSProperties) : undefined}>
                    <Ico d={m.icon} s={15} />
                  </span>
                ))}
              </span>
            </motion.button>
          ))}
        </AnimatePresence>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={front.id}
            className="mfront"
            style={{ ...hue(front.color), maxHeight: fit.front }}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 34, opacity: 0, transition: { duration: 0.14 } }}
            transition={SPRING}
          >
            {depth > 1 && (
              <div className="mf-head">
                <span className="lab">
                  <i />
                  {front.label}
                </span>
                <span className="pips" aria-hidden>
                  {[1, 2, 3, 4].map((n) => (
                    <b key={n} className={n <= depth ? 'on' : ''} />
                  ))}
                </span>
                <span className="fl" />
                {front.del && (
                  <button className="del" onClick={front.del.run} aria-label={front.del.label} title={front.del.label}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                )}
                {front.info && (
                  <button className="inf" onClick={front.info} aria-label="What this means" title="What this means">i</button>
                )}
                {front.reset && (
                  <button className="rst" onClick={front.reset} aria-label="Reset this" title="Reset this">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5" /></svg>
                  </button>
                )}
              </div>
            )}
            {front.card}
          </motion.div>
        </AnimatePresence>
      </div>
    </MotionConfig>
  )
}
