import type { Ref, ReactNode } from 'react'
import { HSL_CENTERS, type Recipe } from '@shared/grade'
import { paramColour } from './ParamIcon'
import { ToneResponse } from './graphs/tone-graphs'
import { FalloffProfile, FringeSplit, KeystoneGrid, LensGrid } from './graphs/optics-graphs'
import { ColourScope, type ColourScopeHandle } from './graphs/scope-ColourScope'

// ShotLab: which helper graph belongs to which value. The phone shows it in the readout while that value is slid; the desktop
// shows it under the Dial ruler / the touched slider (and beside the Perspective and Lens sliders in the Crop panel).

const LIGHT = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']
const PERSP = ['pv', 'ph', 'prot', 'pasp', 'psc']
const LENS = ['ldist', 'lvig']
/** Values that the Detail patch (Before | After at 3x) is the right look at. */
export const PATCH_KEYS = ['grain', 'grainSize', 'grainRough', 'glow', 'halation', 'fringe']

/**
 * The graph for one value, or null. `key` is the DialParam key; `value` its current value (radial feather only). `area` = a
 * value of an area (the tone response is the photo's, so it isn't drawn for those). `scope` receives the colour scope's handle;
 * `small` = the phone's corner (a smaller scope).
 */
export function paramGraph(key: string, value: number, recipe: Recipe, scope: Ref<ColourScopeHandle>, area = false, small = false): ReactNode {
  const c = paramColour(key)
  if (!area && LIGHT.includes(key)) return <ToneResponse recipe={recipe} colour={c} />
  if (key === 'vignette' || key === 'midpoint' || key === 'feather') {
    const v = recipe.vignette
    return <FalloffProfile kind="vignette" amount={v?.amount ?? 0} midpoint={v?.midpoint ?? 50} feather={v?.feather ?? 50} color={paramColour('vignette')} />
  }
  if (key === 'rfeather') return <FalloffProfile kind="radial" feather={value} color={c} />
  const size = small ? 88 : 124 // the phone's corner is a quarter circle, a 124 px scope doesn't fit
  if (key === 'vibrance' || key === 'saturation') return <ColourScope ref={scope} size={size} />
  if (key in HSL_CENTERS) return <ColourScope ref={scope} size={size} band={{ hue: HSL_CENTERS[key as keyof typeof HSL_CENTERS], width: 40, color: c }} />
  if (LENS.includes(key)) return <LensGrid dist={recipe.lens?.dist ?? 0} corners={recipe.lens?.vig ?? 0} color={c} />
  if (key === 'lcaR' || key === 'lcaB') return <FringeSplit caR={recipe.lens?.caR ?? 0} caB={recipe.lens?.caB ?? 0} color={c} />
  if (PERSP.includes(key)) {
    const p = recipe.geometry?.persp
    return <KeystoneGrid v={p?.v ?? 0} h={p?.h ?? 0} rot={p?.rot ?? 0} asp={p?.asp ?? 0} sc={p?.sc ?? 100} color={c} />
  }
  return null
}
