import { motion } from 'motion/react'
import type { SwipeHud, SwipeParam } from './Touch'
import { ParamIcon } from './ParamIcon'

// ShotLab: the list beside the thumb while a swipe is held on the photo. One row per parameter, 34 px apart (the same
// distance a vertical swipe moves the selection), placed so the row under the finger is the one that gets chosen: the
// highlight slides from row to row as the thumb moves. Lifted a little above and out from the thumb so it stays
// visible, and kept on the photo. Gone the moment the finger lifts.

const ROW = 34
const W = 176
const GAP = 60
/** The chosen row sits this far above the thumb, so the thumb never hides it. */
const LIFT = ROW * 1.5

const fmtDefault = (v: number): string => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`)

export function SwipeList({ hud, params, stage }: { hud: SwipeHud; params: SwipeParam[]; stage: DOMRect }) {
  const anchor = Math.max(0, params.findIndex((p) => p.key === hud.anchor))
  const sel = Math.max(0, params.findIndex((p) => p.key === hud.key))
  const x = hud.x - stage.left, y = hud.y - stage.top
  // Beside the thumb, on the side with more room, kept on the photo.
  const left = Math.min(stage.width - W - 6, Math.max(6, x > stage.width / 2 ? x - GAP - W : x + GAP))
  // Kept on the photo: near the bottom it moves up (it used to run under the tool tabs), near the top down. Only the
  // list moves; the swipe still steps one row per 34 px, so the highlight keeps following the thumb.
  const h = params.length * ROW
  const want = y - LIFT - anchor * ROW - ROW / 2
  // The bottom 56 px hold the zoom / compare buttons.
  const top = h + 62 > stage.height ? want : Math.min(stage.height - h - 56, Math.max(6, want))
  return (
    <motion.ol
      className={`ed-swl ${hud.mode}`}
      style={{ left, top, width: W }}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ type: 'spring', visualDuration: 0.18, bounce: 0.2 }}
      aria-live="polite"
    >
      {params.map((p, i) => {
        const on = i === sel
        const d = Math.abs(i - sel)
        return (
          <motion.li
            key={p.key}
            className={on ? 'on' : ''}
            animate={{ opacity: on ? 1 : Math.max(0.12, 0.7 - d * 0.18) }}
            transition={{ duration: 0.12 }}
            style={{ height: ROW }}
          >
            {on && <motion.span layoutId="ed-swl-hl" className="ed-swl-hl" transition={{ type: 'spring', visualDuration: 0.16, bounce: 0.15 }} />}
            <span className="ed-swl-l"><ParamIcon k={p.key} size={15} />{p.label}</span>
            <span className="ed-swl-v">{(p.fmt ?? fmtDefault)(p.value)}</span>
          </motion.li>
        )
      })}
    </motion.ol>
  )
}
