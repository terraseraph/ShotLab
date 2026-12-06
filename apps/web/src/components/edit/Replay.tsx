import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { UI_ATTR, advance, elAt, fmtDur, pointersAt, recordings, replayState, scrollsUpTo, timeMap, type Recording, type Scene, type Sc } from '../../lab/replay'
import './Replay.css'

// ShotLab: action recordings: the red pill while recording, the Recordings sheet, and the player (state playback with
// ghost fingers, for clean app-video takes).

export interface ReplayOpts { speed: number; trim: boolean; touches: boolean; countdown: boolean }
const OPTS_KEY = 'shotlab.replay.opts'
const SPEEDS = [0.5, 1, 1.5, 2]
/** "Trim pauses": the longest a gap between actions may last in playback. */
export const TRIM_CAP = 1500

export function loadOpts(): ReplayOpts {
  const d: ReplayOpts = { speed: 1, trim: true, touches: true, countdown: true }
  try {
    return { ...d, ...(JSON.parse(localStorage.getItem(OPTS_KEY) ?? '{}') as Partial<ReplayOpts>) }
  } catch {
    return d
  }
}
function saveOpts(o: ReplayOpts): void {
  try {
    localStorage.setItem(OPTS_KEY, JSON.stringify(o))
  } catch {
    /* not remembered */
  }
}

// Portalled, but React still bubbles their events up to the editor (the photo would start a pan): stop them here.
const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
const ui = { [UI_ATTR]: '', onPointerDown: stop, onPointerMove: stop, onPointerUp: stop, onPointerCancel: stop, onClick: stop, onWheel: stop, onKeyDown: stop, onContextMenu: stop }

/** While recording: a small red pill with the time and Stop (its own taps aren't recorded). */
export function RecordingPill({ since, onStop }: { since: number; onStop: () => void }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(t)
  }, [])
  return createPortal(
    <motion.div className="rp-pill" {...ui} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
      <span className="rp-dot" aria-hidden />
      <span className="rp-time">{fmtDur(Date.now() - since)}</span>
      <button onClick={onStop} aria-label="Stop recording">
        <span className="rp-stop" aria-hidden /> Stop
      </button>
    </motion.div>,
    document.body
  )
}

/** The Recordings sheet: start a recording, playback options, and this device's takes. */
export function RecordingsSheet({ shotId, canRecord, onClose, onRecord, onPlay, onResume }: { shotId: number | null; canRecord: boolean; onClose: () => void; onRecord: () => void; onPlay: (r: Recording, o: ReplayOpts) => void; onResume: (r: Recording) => void }) {
  const [list, setList] = useState<Recording[] | null>(null)
  const [opts, setOptsState] = useState(loadOpts)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const setOpts = (p: Partial<ReplayOpts>): void => setOptsState((o) => {
    const n = { ...o, ...p }
    saveOpts(n)
    return n
  })
  useEffect(() => {
    void recordings.list().then(setList)
  }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !renaming) {
        e.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', esc, true)
    return () => window.removeEventListener('keydown', esc, true)
  }, [onClose, renaming])
  // This photo's takes first.
  const sorted = useMemo(() => (list ?? []).slice().sort((a, b) => Number(b.shotId === shotId) - Number(a.shotId === shotId) || b.created - a.created), [list, shotId])
  const rename = (r: Recording, name: string): void => {
    setRenaming(null)
    const n = name.trim()
    if (!n || n === r.name) return
    const next = { ...r, name: n }
    setList((l) => l?.map((x) => (x.id === r.id ? next : x)) ?? l)
    void recordings.save(next)
  }
  return createPortal(
    <div className="rp-sheet-wrap" {...ui}>
      <motion.div className="rp-scrim" onPointerDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.div className="rp-sheet" role="dialog" aria-label="Recordings" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
        <div className="rp-head">
          <b>Recordings</b>
          <button className="rp-x" onClick={onClose} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <button className="rp-rec" disabled={!canRecord} onClick={onRecord}>
          <span className="rp-dot" aria-hidden />
          <span>
            Start recording
            <small>Your taps, swipes, pinches, zoom and edits on this photo, until you press Stop.</small>
          </span>
        </button>

        <div className="rp-opts">
          <div className="rp-opt">
            <span>Speed</span>
            <div className="seg" role="radiogroup" aria-label="Playback speed">
              {SPEEDS.map((s) => (
                <button key={s} role="radio" aria-checked={opts.speed === s} className={opts.speed === s ? 'on' : ''} onClick={() => setOpts({ speed: s })}>{s}×</button>
              ))}
            </div>
          </div>
          <Toggle on={opts.trim} onChange={(v) => setOpts({ trim: v })} label="Trim pauses" note={`no gap longer than ${TRIM_CAP / 1000}s`} />
          <Toggle on={opts.touches} onChange={(v) => setOpts({ touches: v })} label="Show touches" note="fingers and taps on screen" />
          <Toggle on={opts.countdown} onChange={(v) => setOpts({ countdown: v })} label="Countdown" note="3, 2, 1 before it plays" />
        </div>

        <div className="rp-list">
          {list === null ? (
            <div className="rp-empty"><span className="spin" /></div>
          ) : sorted.length === 0 ? (
            <div className="rp-empty">No recordings yet.</div>
          ) : (
            sorted.map((r) => {
              const here = r.shotId === shotId
              return (
                <div key={r.id} className={`rp-item ${here ? '' : 'other'}`}>
                  <button className="rp-play" disabled={!here} onClick={() => onPlay(r, opts)} aria-label={`Play ${r.name}`} title={here ? 'Play' : `Recorded on ${r.shotName}: open that photo to play it`}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15l13-7.5z" /></svg>
                  </button>
                  <div className="rp-info">
                    {renaming === r.id ? (
                      <input autoFocus defaultValue={r.name} maxLength={60} aria-label="Recording name" onBlur={(e) => rename(r, e.target.value)} onKeyDown={(e) => {
                        if (e.key === 'Enter') rename(r, e.currentTarget.value)
                        if (e.key === 'Escape') setRenaming(null)
                      }} />
                    ) : (
                      <b onClick={() => setRenaming(r.id)} title="Rename">{r.name}</b>
                    )}
                    <small>
                      {fmtDur(r.dur)}
                      {opts.trim && <> ({fmtDur(timeMap(r, TRIM_CAP).len)} trimmed)</>} · {new Date(r.created).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                      {!here && <> · {r.shotName}</>}
                      {r.unfinished && <> · <span className="rp-unfinished" title="The app closed or reloaded while recording: kept as far as it got">unfinished</span></>}
                    </small>
                  </div>
                  {here && canRecord && (
                    <button className={`rp-resume ${r.unfinished ? 'on' : ''}`} onClick={() => onResume(r)} aria-label={`${r.unfinished ? 'Resume' : 'Continue'} recording ${r.name}`} title="Carry on recording from where this take ends">
                      <span className="rp-dot" aria-hidden /> {r.unfinished ? 'Resume' : 'Continue'}
                    </button>
                  )}
                  <button
                    className={`rp-del ${confirm === r.id ? 'sure' : ''}`}
                    onClick={() => {
                      if (confirm !== r.id) return setConfirm(r.id)
                      setConfirm(null)
                      setList((l) => l?.filter((x) => x.id !== r.id) ?? l)
                      void recordings.remove(r.id)
                    }}
                    onBlur={() => setConfirm(null)}
                    aria-label={confirm === r.id ? 'Tap again to delete' : `Delete ${r.name}`}
                  >
                    {confirm === r.id ? 'Delete?' : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>}
                  </button>
                </div>
              )
            })
          )}
        </div>
      </motion.div>
    </div>,
    document.body
  )
}

function Toggle({ on, onChange, label, note }: { on: boolean; onChange: (v: boolean) => void; label: string; note: string }) {
  return (
    <button className="rp-opt rp-toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span>{label} <small>{note}</small></span>
      <i className={on ? 'on' : ''} aria-hidden />
    </button>
  )
}

type Phase = 'count' | 'play' | 'pause' | 'done'

/**
 * Plays a recording: sets the editor's state as it changed (via `apply`), puts scrolled strips back, and draws the
 * fingers. Input is blocked while it plays; a tap shows the controls.
 */
export function Player({ rec, opts, root, apply, onClose }: { rec: Recording; opts: ReplayOpts; root: HTMLElement; apply: (s: Scene) => void; onClose: () => void }) {
  const map = useMemo(() => timeMap(rec, opts.trim ? TRIM_CAP : null), [rec, opts.trim])
  const [phase, setPhase] = useState<Phase>(opts.countdown ? 'count' : 'play')
  const [count, setCount] = useState(3)
  const [p, setP] = useState(0)
  const [speed, setSpeed] = useState(opts.speed)
  const [controls, setControls] = useState(false)
  const [box, setBox] = useState(() => root.getBoundingClientRect())
  const st = useRef({ p: 0, scene: {} as Scene, step: 0, scroll: 0, pending: new Map<string, Sc>() })
  const applyRef = useRef(apply)
  applyRef.current = apply

  const putScrolls = (): void => {
    const s = st.current
    for (const sc of s.pending.values()) {
      const el = elAt(root, sc.p)
      if (el) el.scrollTo({ left: sc.x, top: sc.y, behavior: 'instant' })
    }
    s.pending.clear()
  }
  /** Back to the start, or straight to play time `to` (a seek). */
  const reset = (to = 0): void => {
    const s = st.current
    const t = map.toRec(to)
    s.scene = JSON.parse(JSON.stringify(rec.start)) as Scene
    s.step = advance(rec, s.scene, 0, t).next
    const sc = scrollsUpTo(rec, 0, t)
    s.scroll = sc.next
    s.pending = sc.at
    s.p = to
    setP(to)
    applyRef.current({ ...s.scene })
    requestAnimationFrame(putScrolls)
  }

  useEffect(() => {
    replayState.playing = true
    reset(0)
    return () => {
      replayState.playing = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 3, 2, 1
  useEffect(() => {
    if (phase !== 'count') return
    if (count === 0) return setPhase('play')
    const t = setTimeout(() => setCount((c) => c - 1), 750)
    return () => clearTimeout(t)
  }, [phase, count])

  // The clock.
  useEffect(() => {
    if (phase !== 'play') return
    let raf = 0, last = performance.now()
    const frame = (now: number): void => {
      const s = st.current
      putScrolls() // scroll targets rendered by last frame's state
      s.p = Math.min(map.len, s.p + (now - last) * speed)
      last = now
      const t = map.toRec(s.p)
      const { next, changed } = advance(rec, s.scene, s.step, t)
      s.step = next
      if (Object.keys(changed).length) applyRef.current(changed)
      const sc = scrollsUpTo(rec, s.scroll, t)
      s.scroll = sc.next
      for (const [k, v] of sc.at) s.pending.set(k, v)
      setP(s.p)
      setBox(root.getBoundingClientRect())
      if (s.p >= map.len) {
        requestAnimationFrame(putScrolls)
        setPhase('done')
        return
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, speed, map])

  // Controls: hidden while playing (a clean take), shown when paused or done.
  useEffect(() => {
    if (phase === 'pause' || phase === 'done') setControls(true)
    if (phase === 'play') {
      const t = setTimeout(() => setControls(false), 900)
      return () => clearTimeout(t)
    }
  }, [phase])

  const toggle = (): void => {
    if (phase === 'count') return
    if (phase === 'done') {
      reset(0)
      return setPhase('play')
    }
    setPhase(phase === 'play' ? 'pause' : 'play')
  }
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeRef.current()
      else if (e.code === 'Space') toggleRef.current()
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])

  const t = map.toRec(p)
  const fingers = opts.touches && phase !== 'count' ? pointersAt(rec, t) : []

  return createPortal(
    <div className="rp-player" {...ui} onPointerDown={(e) => (e.stopPropagation(), phase !== 'count' && setControls((c) => !c))} onContextMenu={(e) => (e.stopPropagation(), e.preventDefault())}>
      {fingers.map((f) => {
        const x = box.left + f.x * box.width, y = box.top + f.y * box.height
        const age = f.since >= 0 ? t - f.since : 9999
        if (f.m === 'm') {
          return (
            <div key={f.id} className={`rp-cursor ${f.down ? 'down' : ''}`} style={{ transform: `translate(${x}px, ${y}px)` }}>
              {age < 450 && <span className="rp-ripple sm" style={{ transform: `translate(-50%, -50%) scale(${0.4 + age / 450})`, opacity: 1 - age / 450 }} />}
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden><path d="M4 2.5l15 9.2-6.6 1.3 3.8 7.4-2.7 1.4-3.8-7.4L4.6 19z" fill="#fff" stroke="#111" strokeWidth="1.3" strokeLinejoin="round" /></svg>
            </div>
          )
        }
        return (
          <div key={f.id} className={`rp-finger ${f.down ? '' : 'up'}`} style={{ transform: `translate(${x}px, ${y}px)` }}>
            {age < 500 && <span className="rp-ripple" style={{ transform: `translate(-50%, -50%) scale(${0.6 + (age / 500) * 1.1})`, opacity: 0.9 - (age / 500) * 0.9 }} />}
            <span className="rp-dotf" />
          </div>
        )
      })}

      <AnimatePresence>
        {phase === 'count' && count > 0 && (
          <motion.div key={count} className="rp-count" initial={{ opacity: 0, scale: 1.4 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }} transition={{ duration: 0.25 }}>
            {count}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {controls && phase !== 'count' && (
          <motion.div className="rp-bar" onPointerDown={(e) => e.stopPropagation()} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} transition={{ duration: 0.16 }}>
            <button onClick={toggle} aria-label={phase === 'play' ? 'Pause' : phase === 'done' ? 'Play again' : 'Play'}>
              {phase === 'play' ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg>
              ) : phase === 'done' ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v5h5" /></svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4.5v15l13-7.5z" /></svg>
              )}
            </button>
            <input
              className="rp-seek"
              type="range"
              min={0}
              max={Math.max(1, Math.round(map.len))}
              value={Math.round(p)}
              aria-label="Position"
              onChange={(e) => {
                const to = Number(e.target.value)
                if (phase === 'play') setPhase('pause')
                else if (phase === 'done') setPhase('pause')
                reset(to)
              }}
            />
            <span className="rp-tc">{fmtDur(p)} / {fmtDur(map.len)}</span>
            <button className="rp-speed" onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length] ?? 1)} aria-label="Speed">{speed}×</button>
            <button onClick={onClose} aria-label="Close playback">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>,
    document.body
  )
}
