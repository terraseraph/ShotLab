import { idb } from './idb'

/**
 * Action recordings for the editor: what changed (edits, zoom, panels, sliders) plus the raw touches, mouse and scrolls,
 * timed, so a session can be played back as a clean take for app videos.
 *
 * Playback drives the editor's state from `steps` (exact on any screen size); `touches` only draw the ghost fingers and
 * `scrolls` put strips and lists where they were.
 */

/** The editor's state that playback can set: key -> value (plain JSON). */
export type Scene = Record<string, unknown>
/** A change of one scene key. Patched keys (the recipe) carry only their changed fields in `v` and removed ones in `d`. */
export interface Step { t: number; k: string; v: unknown; d?: string[] }
/** A pointer sample: e 0 move, 1 down, 2 up; m touch / mouse / pen; x, y as fractions of the editor's box. */
export interface Tp { t: number; id: number; x: number; y: number; e: 0 | 1 | 2; m: 't' | 'm' | 'p' }
/** A scroll position of an element inside the editor, found again by its child-index path. */
export interface Sc { t: number; p: string; x: number; y: number }
export interface Recording {
  id: string
  name: string
  shotId: number
  shotName: string
  created: number
  /** Length in ms. */
  dur: number
  start: Scene
  steps: Step[]
  touches: Tp[]
  scrolls: Sc[]
  /** Saved as it went along and never stopped (the page was reloaded or closed mid-take): kept, playable as far as it got. */
  unfinished?: boolean
}

const PATCHED = new Set(['recipe'])
const KEY = 'replays'
/** The scene keys left open when recording stops from a menu (cut off, with the tap that opened them). */
const MENUS = ['imMore', 'exportMenu']
/** Marks the recording / playback controls themselves: pointers on them aren't recorded. */
export const UI_ATTR = 'data-replay-ui'

const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))
const sameJson = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/** A path of child indexes from `root` to `el` ("" = root itself). */
function pathOf(root: Element, el: Element): string | null {
  const out: number[] = []
  let n: Element | null = el
  while (n && n !== root) {
    const p: Element | null = n.parentElement
    if (!p) return null
    out.push(Array.prototype.indexOf.call(p.children, n) as number)
    n = p
  }
  return n === root ? out.reverse().join('.') : null
}
export function elAt(root: Element, path: string): Element | null {
  let n: Element | null = root
  for (const i of path ? path.split('.') : []) n = n?.children[Number(i)] ?? null
  return n
}

/** Resuming a take: the new part starts this long after where it ended (a short beat, not the real pause). */
export const RESUME_GAP = 400

/** The editor's state at the end of a take (its start with every step applied). */
export function endScene(rec: Recording): Scene {
  const scene = clone(rec.start)
  advance(rec, scene, 0, Infinity)
  return scene
}

export class Recorder {
  /** The take's id from the start: the copies saved while recording and the final one are the same take. */
  readonly id: string = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  private created = Date.now()
  private t0 = performance.now()
  private last: Scene = {}
  private steps: Step[] = []
  private touches: Tp[] = []
  private scrolls: Sc[] = []
  private start: Scene | null = null
  private moved = new Map<string, number>()
  private off: () => void

  /** from: a take to carry on (same id, same start; new steps follow its end after RESUME_GAP). The editor should
   *  already show the take's end state (endScene), so nothing jumps where the two parts meet. */
  constructor(private root: HTMLElement, from?: Recording) {
    if (from) {
      this.id = from.id
      this.created = from.created
      this.start = clone(from.start)
      this.last = endScene(from)
      this.steps = [...from.steps]
      this.touches = [...from.touches]
      this.scrolls = [...from.scrolls]
      const t = from.dur + RESUME_GAP
      this.t0 = performance.now() - t
      // fingers still down where it stopped lift as it carries on (no finger stuck on screen in playback)
      for (const p of pointersAt(from, from.dur)) if (p.down) this.touches.push({ t: from.dur, id: p.id, x: p.x, y: p.y, e: 2, m: p.m })
      // the strips and lists as they are now
      this.root.querySelectorAll('*').forEach((el) => {
        if (el.scrollLeft || el.scrollTop) {
          const p = pathOf(this.root, el)
          if (p !== null) this.scrolls.push({ t, p, x: Math.round(el.scrollLeft), y: Math.round(el.scrollTop) })
        }
      })
    }
    const now = (): number => Math.round(performance.now() - this.t0)
    const mine = (e: Event): boolean => e.target instanceof Element && !!e.target.closest(`[${UI_ATTR}]`)
    const ptr = (e: PointerEvent): void => {
      if (!this.start || mine(e)) return
      const kind = e.type === 'pointerdown' ? 1 : e.type === 'pointermove' ? 0 : 2
      const m = e.pointerType === 'touch' ? 't' : e.pointerType === 'pen' ? 'p' : 'm'
      const t = now()
      // Moves at most one per frame per pointer (plenty for a smooth finger, small files).
      if (kind === 0) {
        const k = `p${e.pointerId}`
        if (t - (this.moved.get(k) ?? -99) < 16) return
        this.moved.set(k, t)
      }
      const r = this.root.getBoundingClientRect()
      this.touches.push({ t, id: e.pointerId, x: +((e.clientX - r.left) / r.width).toFixed(4), y: +((e.clientY - r.top) / r.height).toFixed(4), e: kind, m })
    }
    const scroll = (e: Event): void => {
      if (!this.start || !(e.target instanceof Element) || !this.root.contains(e.target) || mine(e)) return
      const p = pathOf(this.root, e.target)
      if (p === null) return
      const t = now()
      const k = `s${p}`
      if (t - (this.moved.get(k) ?? -99) < 16) return
      this.moved.set(k, t)
      this.scrolls.push({ t, p, x: Math.round(e.target.scrollLeft), y: Math.round(e.target.scrollTop) })
    }
    const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const
    for (const ty of types) window.addEventListener(ty, ptr, { capture: true, passive: true })
    document.addEventListener('scroll', scroll, { capture: true, passive: true })
    this.off = () => {
      for (const ty of types) window.removeEventListener(ty, ptr, { capture: true })
      document.removeEventListener('scroll', scroll, { capture: true })
    }
  }

  /** Called after every render with the editor's current scene. The first call is the starting point. */
  observe(scene: Scene): void {
    if (!this.start) {
      this.t0 = performance.now()
      this.start = clone({ ...scene, ...Object.fromEntries(MENUS.map((k) => [k, false])) })
      this.last = { ...scene }
      // Strips and lists already scrolled when recording starts.
      this.root.querySelectorAll('*').forEach((el) => {
        if (el.scrollLeft || el.scrollTop) {
          const p = pathOf(this.root, el)
          if (p !== null) this.scrolls.push({ t: 0, p, x: Math.round(el.scrollLeft), y: Math.round(el.scrollTop) })
        }
      })
      return
    }
    const t = Math.round(performance.now() - this.t0)
    for (const k of Object.keys(scene)) {
      const v = scene[k], was = this.last[k]
      if (v === was) continue
      this.last[k] = v
      if (PATCHED.has(k) && v && was && typeof v === 'object' && typeof was === 'object') {
        const a = was as Record<string, unknown>, b = v as Record<string, unknown>
        const set: Record<string, unknown> = {}
        for (const f of Object.keys(b)) if (!sameJson(a[f], b[f])) set[f] = clone(b[f])
        const d = Object.keys(a).filter((f) => !(f in b))
        if (Object.keys(set).length || d.length) this.steps.push({ t, k, v: set, ...(d.length ? { d } : {}) })
      } else if (!sameJson(v, was)) this.steps.push({ t, k, v: clone(v) })
    }
  }

  stop(meta: { name: string; shotId: number; shotName: string }): Recording | null {
    this.off()
    return this.take(meta, false)
  }

  /** The take so far, to save while still recording (so a reload or a crash doesn't lose it). */
  snapshot(meta: { name: string; shotId: number; shotName: string }): Recording | null {
    return this.take(meta, true)
  }

  private take(meta: { name: string; shotId: number; shotName: string }, unfinished: boolean): Recording | null {
    if (!this.start) return null
    let end = Math.round(performance.now() - this.t0)
    // Stopped from an open menu: cut at the tap that opened it.
    const open = unfinished ? [] : MENUS.filter((k) => this.last[k])
    if (open.length) {
      const opened = Math.min(...open.map((k) => [...this.steps].reverse().find((s) => s.k === k && s.v)?.t ?? end))
      const tap = [...this.touches].reverse().find((p) => p.e === 1 && p.t <= opened)
      end = Math.max(0, (tap?.t ?? opened) - 1)
    }
    return {
      id: this.id,
      ...meta,
      created: this.created,
      ...(unfinished ? { unfinished } : {}),
      dur: end,
      start: this.start,
      steps: this.steps.filter((s) => s.t <= end),
      touches: this.touches.filter((p) => p.t <= end),
      scrolls: this.scrolls.filter((s) => s.t <= end)
    }
  }

  cancel(): void {
    this.off()
  }
}

/** The value of key `k` after a step. */
function stepValue(cur: unknown, s: Step): unknown {
  if (!PATCHED.has(s.k)) return s.v
  const next = { ...((cur as Record<string, unknown>) ?? {}), ...(s.v as Record<string, unknown>) }
  for (const f of s.d ?? []) delete next[f]
  return next
}

/** Applies the steps after index `from` up to time `t` onto `scene` (in place); returns the next index and changed keys. */
export function advance(rec: Recording, scene: Scene, from: number, t: number): { next: number; changed: Scene } {
  const changed: Scene = {}
  let i = from
  for (; i < rec.steps.length && rec.steps[i].t <= t; i++) {
    const s = rec.steps[i]
    scene[s.k] = stepValue(scene[s.k], s)
    changed[s.k] = scene[s.k]
  }
  return { next: i, changed }
}

/** Each scrolled element's position at time `t` (path -> last sample), for samples after index `from`. */
export function scrollsUpTo(rec: Recording, from: number, t: number): { next: number; at: Map<string, Sc> } {
  const at = new Map<string, Sc>()
  let i = from
  for (; i < rec.scrolls.length && rec.scrolls[i].t <= t; i++) at.set(rec.scrolls[i].p, rec.scrolls[i])
  return { next: i, at }
}

/** The pointers at time `t`: where each is, whether it's down, and when it last went down (for the ripple). */
export function pointersAt(rec: Recording, t: number): { id: number; x: number; y: number; m: Tp['m']; down: boolean; since: number }[] {
  const m = new Map<number, { id: number; x: number; y: number; m: Tp['m']; down: boolean; since: number; t: number }>()
  for (const p of rec.touches) {
    if (p.t > t) break
    const c = m.get(p.id)
    const down = p.e === 1 ? true : p.e === 2 ? false : (c?.down ?? false)
    m.set(p.id, { id: p.id, x: p.x, y: p.y, m: p.m, down, since: p.e === 1 ? p.t : (c?.since ?? -1), t: p.t })
  }
  // Touches show only while down (and a moment after lifting); the mouse shows while it was seen in the last 3 s.
  return [...m.values()].filter((p) => (p.m === 'm' ? t - p.t < 3000 || p.down : p.down || t - p.t < 160))
}

/**
 * Play time vs recorded time. With `cap` (ms), pauses longer than it shrink to it, so a take keeps its rhythm without the
 * dead air. Times of every event are the joints; within a gap time runs linearly.
 */
export function timeMap(rec: Recording, cap: number | null): { len: number; toRec: (p: number) => number; toPlay: (t: number) => number } {
  if (!cap) return { len: rec.dur, toRec: (p) => p, toPlay: (t) => t }
  const ts = [...new Set([0, ...rec.steps.map((s) => s.t), ...rec.touches.map((p) => p.t), ...rec.scrolls.map((s) => s.t), rec.dur])].sort((a, b) => a - b)
  const ps = [0]
  for (let i = 1; i < ts.length; i++) ps.push(ps[i - 1] + Math.min(ts[i] - ts[i - 1], cap))
  const find = (arr: number[], v: number): number => {
    let lo = 0, hi = arr.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (arr[mid] <= v) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const lerp = (from: number[], to: number[], v: number): number => {
    const i = find(from, v)
    if (i >= from.length - 1) return to[to.length - 1]
    const span = from[i + 1] - from[i]
    return span ? to[i] + ((v - from[i]) / span) * (to[i + 1] - to[i]) : to[i]
  }
  return { len: ps[ps.length - 1], toRec: (p) => lerp(ps, ts, p), toPlay: (t) => lerp(ts, ps, t) }
}

// ---- storage (IndexedDB, this device only)

export const recordings = {
  list: async (): Promise<Recording[]> => (await idb.get<Recording[]>(KEY)) ?? [],
  save: async (r: Recording): Promise<void> => {
    const all = await recordings.list()
    await idb.set(KEY, [r, ...all.filter((x) => x.id !== r.id)])
  },
  remove: async (id: string): Promise<void> => {
    const all = await recordings.list()
    await idb.set(KEY, all.filter((x) => x.id !== id))
  }
}

export const fmtDur = (ms: number): string => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** True while a recording plays: the editor's keyboard shortcuts stand down (the player owns the keys). */
export const replayState = { playing: false }
