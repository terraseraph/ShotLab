// ShotLab: one rule for every touch on the editor: a second finger cancels whatever one finger started.
// `arbitrate` is the pure state machine; `touches` feeds it from window-level (capture) pointer events, so it sees every
// finger first, on the photo, the dial, the strip or an overlay, whichever element holds the pointer.

export interface Arb {
  /** Touch fingers down. */
  n: number
  /** Two or more fingers have been down since the last time none were: single-finger actions stay off until all lift. */
  multi: boolean
}
export interface ArbOut {
  s: Arb
  /** The second finger just landed: cancel what one finger started, pinch / pan takes over. */
  pair: boolean
  /** Back to one finger from two. */
  pairEnd: boolean
  /** This event belongs to a multi-touch gesture: it must not start, move, commit or tap anything single-finger. */
  ignore: boolean
}
export const ARB0: Arb = { n: 0, multi: false }

/** `primary`: the first finger of a new touch (any finger we never saw lift is forgotten). */
export function arbitrate(s: Arb, ev: 'down' | 'up', primary = false): ArbOut {
  if (ev === 'down') {
    const b = primary ? ARB0 : s, n = b.n + 1, multi = b.multi || n >= 2
    return { s: { n, multi }, pair: n === 2, pairEnd: false, ignore: multi }
  }
  const n = Math.max(0, s.n - 1)
  return { s: { n, multi: s.multi && n > 0 }, pair: false, pairEnd: s.n === 2 && n === 1, ignore: s.multi }
}

let st = ARB0
let endAt = -1e9
const pos = new Map<number, { x: number; y: number }>()
const pair = new Set<() => void>(), pairEnd = new Set<() => void>()
const GRACE = 150 // ms: the click that follows the last lift of a multi-touch is still part of it

function onEvent(ev: 'down' | 'up'): (e: PointerEvent) => void {
  return (e) => {
    if (e.pointerType !== 'touch') return
    const o = arbitrate(st, ev, ev === 'down' && e.isPrimary)
    if (ev === 'down') {
      if (e.isPrimary) (pos.clear(), (endAt = -1e9)) // a fresh touch is never part of the last gesture
      pos.set(e.pointerId, { x: e.clientX, y: e.clientY })
    } else {
      if (!pos.delete(e.pointerId)) return // a lift we never saw the touch of
    }
    if (ev === 'up' && st.multi && !o.s.multi) endAt = performance.now()
    st = o.s
    if (o.pair) pair.forEach((f) => f())
    if (o.pairEnd) pairEnd.forEach((f) => f())
  }
}
const down = onEvent('down'), up = onEvent('up')
const move = (e: PointerEvent): void => {
  if (e.pointerType === 'touch' && pos.has(e.pointerId)) pos.set(e.pointerId, { x: e.clientX, y: e.clientY })
}
const reset = (): void => (st = ARB0, pos.clear())
let users = 0
function install(): () => void {
  if (users++ === 0) {
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', reset)
  }
  return () => {
    if (--users === 0) {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', reset)
      reset()
    }
  }
}
const sub = (set: Set<() => void>, f: () => void): (() => void) => {
  set.add(f)
  const off = install()
  return () => (set.delete(f), off())
}

export const touches = {
  /** A multi-touch gesture is on (or has only just ended): single-finger actions must ignore this event. */
  active: (): boolean => st.multi || performance.now() - endAt < GRACE,
  /** A finger is down: the autosave waits (so a cancelled action never reaches the undo list). */
  down: (): boolean => st.n > 0,
  /** Where the fingers are now (client px, oldest first). */
  fingers: (): { x: number; y: number }[] => [...pos.values()],
  onPair: (f: () => void) => sub(pair, f),
  onPairEnd: (f: () => void) => sub(pairEnd, f),
  /** Always listening while the editor is up (keeps `down` right). */
  install
}
