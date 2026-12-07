// Edit mode's grade: the recipe (the bounded JSON a person or an AI produces, never pixels) and the CPU reference of
// the pipeline that renders it. Strictly per-pixel, so the renderer's WebGL2 shader (renderer/src/grade/gl.ts) is a
// 1:1 port: both consume `prepare()`'s output, and export renders full size with `render()` here.
//
// Order: linear in -> WB gains -> exposure (+ source baseline) -> highlight shoulder -> sRGB encode
//        -> tone LUT (base curve, tone sliders, recipe curve) -> HSL bands -> vibrance/saturation -> colour grade -> clamp
//
// No imports: the grade spike (scripts/grade-spike) runs this file directly under Node.

// ---------------------------------------------------------------- recipe

export type HslBand = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta'
export const HSL_BANDS: HslBand[] = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']
export const HSL_CENTERS: Record<HslBand, number> = { red: 0, orange: 30, yellow: 60, green: 120, aqua: 180, blue: 225, purple: 270, magenta: 315 }

export interface Wheel { hue: number; sat: number; lum?: number } // hue 0..360, sat 0..100, lum -100..100 (brightness of the range)

export interface Recipe {
  exposure?: number // EV, -4..4
  temp?: number // -100 (cool) .. 100 (warm), relative to as-shot
  tint?: number // -100 (green) .. 100 (magenta)
  contrast?: number // -100..100
  highlights?: number
  shadows?: number
  whites?: number
  blacks?: number
  vibrance?: number
  saturation?: number
  hsl?: Partial<Record<HslBand, { h?: number; s?: number; l?: number }>>
  /** `global`: one wheel over every tone (added to all three ranges). */
  grade?: { shadows?: Wheel; midtones?: Wheel; highlights?: Wheel; global?: Wheel; balance?: number }
  curve?: [number, number][] // 0..1 points in display space, applied after the sliders
  /** Per-channel curves (same points shape), applied after the master curve and the parametric regions. */
  curveR?: [number, number][]
  curveG?: [number, number][]
  curveB?: [number, number][]
  /** Parametric curve: how far each tonal region of the master curve is pushed, -100..100. */
  curvePara?: Partial<Record<ParaRegion, number>>
  // Detail and effects (need neighbouring pixels: blur passes on the GPU, sharp's blur on export).
  sharpen?: number // 0..100, fine detail
  /** 0..100: sharpen only edges (0 = everywhere); smooth skin and noise stay smooth. */
  sharpenMask?: number
  clarity?: number // -100..100, local (midtone) contrast; negative softens
  /** -100..100: fine detail (skin, muscle, fabric) between sharpening and clarity; negative smooths it. */
  texture?: number
  /** -100..100: cuts the flat, milky veil (haze, glare, a low-contrast scene); negative adds a soft haze. */
  dehaze?: number
  glow?: number // 0..100, bloom: bright areas bleed soft light (neon, dreamy)
  halation?: number // 0..100, film halation: a red-orange glow bleeding around bright highlights
  fringe?: number // 0..100, creative chromatic aberration: red and blue split apart toward the frame's edges
  flare?: number // 0..100, lens flare from a light source in the final frame
  /** The flare's light source in the final (cropped) frame, 0..1 (y down); unset = near the top right (FLARE_AT). */
  flareX?: number
  flareY?: number
  /** The flare's size, 0..100 (50 = as drawn; unset = 50). */
  flareSize?: number
  vignette?: Vignette
  grain?: Grain // omitted when amount is 0
  /** Tonal focus: keep one tonal range (e.g. the highlights) and darken / desaturate everything else. */
  focus?: Focus
  // Local tools, positions normalised to the photo as shown (x 0 left .. 1 right, y 0 top .. 1 bottom).
  local?: Radial[]
  spots?: Spot[]
  strokes?: Stroke[]
  /** ShotLab: rotate, flip, straighten and crop. Applied after grading, at output (see geometry.ts). */
  geometry?: Geometry
  /** ShotLab: manual lens corrections, in the photo's own (uncorrected) coordinates. Omitted when all zero. */
  lens?: Lens
  /** ShotLab: noise reduction before grading, 0..100. Unset = the base's default (RAW: colour 25); 0 is kept.
   *  `ai` = AI Denoise's Amount (1..100; unset = off), RAW (Bayer) only, computed per photo by the app.
   *  `fast` = Fast Denoise's Amount (1..100; unset = off): the GPU non-local-means filter, any photo or video frame. `ai` wins if both are set (the app sets one). */
  denoise?: { luma?: number; color?: number; ai?: number; fast?: number }
  /** ShotLab video: the clip's in/out points in seconds (sanitize keeps start < end; the app clamps them to the clip). Belongs to the clip, not to looks. */
  video?: { trim?: [number, number] }
  reason?: string
  /** Pipeline stamp: 2 = this RAW photo was first edited with highlight headroom (see HEADROOM). Belongs to the photo, not
   *  to looks or presets (lookOf drops it); the app sets it when it saves. Without it a RAW develops exactly as before. */
  pipeline?: 2
}

/** Darkens (negative) or lightens (positive) the edges. midpoint/feather 0..100. */
/** Film grain: strength, grain size and roughness (how much of the finer grain mixes in), each 0..100. */
export interface Grain { amount: number; size: number; roughness: number }
export interface Vignette { amount: number; midpoint?: number; feather?: number }

/**
 * ShotLab geometry, applied in this order to the graded photo: quarter turns clockwise, then mirror, then straighten
 * (the photo turned clockwise by `angle` about the frame's centre), then the crop: a rectangle in that straightened
 * frame, 0..1. Local edits (radials, spots, strokes) stay in the original photo's coordinates.
 */
export interface Geometry {
  rot?: 1 | 2 | 3
  flipH?: true
  flipV?: true
  /** Degrees, -45..45; positive turns the photo clockwise. */
  angle?: number
  crop?: { x: number; y: number; w: number; h: number }
  /** The crop tool's aspect lock (width / height in pixels); absent = free. */
  aspect?: number
  /** Perspective: keystone v / h (-100..100), rotate (degrees, -45..45), aspect (-100..100), scale (%, 50..150). Absent = none. */
  persp?: { v?: number; h?: number; rot?: number; asp?: number; sc?: number }
  /** Keep the crop inside the warped photo while the perspective changes (the Crop tool's toggle); absent = on when persp is set. */
  constrain?: boolean
}

/** A radial (elliptical by the frame's aspect: a circle in pixels) local adjustment. */
export interface Radial {
  x: number
  y: number
  /** Radius as a fraction of the photo's long edge, 0.01..1. */
  r: number
  /** Soft edge, 0 (hard) .. 100 (the whole radius fades). */
  feather?: number
  /** Adjust outside the circle instead (e.g. darken or blur the background around a subject). */
  invert?: boolean
  exposure?: number // EV, -4..4 (as the whole photo's)
  temp?: number // -100..100
  tint?: number // -100 (green) .. 100 (magenta)
  saturation?: number // -100..100
  clarity?: number // -100..100
  blur?: number // 0..100
  /** Colour wash: tints the area toward `hue` (0..360) by `colour` (0..100), keeping its brightness. */
  hue?: number
  colour?: number
  label?: string
  /** Hidden: kept in the recipe but not rendered or exported (the layer list's eye toggle). */
  off?: boolean
  /** Oval: stretch (the long axis is r * e, 1..8) and the long axis' angle in degrees (0 = horizontal, y down). */
  e?: number
  a?: number
  /** Match colour: only pixels near `mc` in colour, tolerance 0..100 (0 / unset = off). */
  match?: number
  /** The colour to match, in the working image's linear RGB (the app samples it at the centre: centreColour). */
  mc?: [number, number, number]
  /** Tone inside the area, -100..100: contrast around mid grey, the brights, the darks. */
  contrast?: number
  highlights?: number
  shadows?: number
  /** Stop at edges: only pixels reachable from the centre without crossing a strong edge (see edgeMask). Not for inverted radials. */
  edges?: boolean
  /** A selected area instead of a circle: where its taps flood out to (stopping at edges), plus or minus what's brushed.
   *  x, y, r, e, a and edges don't apply; feather softens its edge; invert takes everything else. */
  mask?: AreaMask
  /** A look inside the area only: `rc` the look's recipe, at `k` 0..100 of its strength (`id` names it for the app). */
  look?: { id: string; k: number; rc: Recipe }
  /** The rest of the whole-photo controls, for this area: added on top of the photo's own (hsl per band too); a grade
   *  replaces the photo's in the area. sharpen 0..100 adds to the photo's. */
  adj?: { whites?: number; blacks?: number; vibrance?: number; sharpen?: number; texture?: number; dehaze?: number; hsl?: Recipe['hsl']; grade?: Recipe['grade'] }
}

/** A brushed path into (or, `erase`, out of) a selected area: points 0..1, radius a fraction of the long edge. */
/** smart: it only paints onto colours like the one where the stroke started (it keeps to an arm, not the background). */
/** edges: it keeps to what its path reaches without crossing an edge. sens: its own sensitivity 0..100 for smart and
 *  edges (else the area's). Erase strokes can be smart too (they take out only what's like where they start). */
export interface AreaPaint { pts: [number, number][]; r: number; soft?: number; erase?: boolean; smart?: boolean; edges?: boolean; sens?: number }
/** What a selected area is made of: tap points with how readily the fill stops at an edge (0..100), then brushing. */
/** grad: a linear gradient, full strength at (x0, y0) fading to none at (x1, y1) (0..1 of the photo).
 *  seg: parts of the photo the subject segmenter found (SEG_PARTS indices): the area is wherever they are. */
/** rad: a radial in the mask (centre 0..1, r a fraction of the long edge, its own feather 0..100, stretch and angle). */
/** How a component joins what's already in the mask: add (the default, max), sub (take out) or int (keep only the overlap). */
export type MaskOp = 'add' | 'sub' | 'int'
/** The mask's own components that can carry an op (a part carries its own `op`). The first component in the mask always adds. */
export const MASK_COMPONENTS = ['seg', 'obj', 'grad', 'rad', 'taps', 'paint', 'sky', 'lum', 'col'] as const
export type MaskComponent = (typeof MASK_COMPONENTS)[number]
/** lum: cells whose sqrt-space brightness (0..1) is between lo and hi, edges softened by `soft` (0..1). */
export interface RangeLum { lo: number; hi: number; soft: number }
/** col: cells near a target colour `rgb` (0..1, the photo's sqrt-space grid colour), within `range` (0..1), edges softened by `soft` (0..1). */
export interface RangeCol { rgb: [number, number, number]; range: number; soft: number }
/** ops: how each component joins (absent = add; a range defaults to 'int' when other components exist, 'add' for 'add').
 *  lum / col: range masks. sky: a classical sky selection (computed from the photo, no pixels stored), sens 0..100. */
export interface AreaMask { taps?: AreaTap[]; sens?: number; paint?: AreaPaint[]; grad?: [number, number, number, number]; seg?: number[]; rad?: AreaRad; parts?: AreaPart[]; ops?: Partial<Record<MaskComponent, MaskOp>>; lum?: RangeLum; col?: RangeCol; sky?: { sens: number }; obj?: AreaObj; hide?: (MaskComponent | 'erase')[] }
/** hide: components (or 'erase', the take-away strokes) switched off for now, kept in the recipe; a part's own `off` does the same. */
/** One of the areas a combined area was made from: its mask as it was (with its Outside), merged into the new one (by `op`, default add). */
export type AreaPart = AreaMask & { invert?: boolean; op?: MaskOp; off?: true }
/** Whether a mask (or a part of it) uses the subject segmenter's map: its pixels change when the map arrives. */
/** A part that is just one radial or one gradient (what "add another radial / gradient" makes), else undefined. */
export function partShape(p: AreaPart): 'rad' | 'grad' | undefined {
  const ks = Object.keys(p).filter((k) => k !== 'sens' && k !== 'op' && k !== 'off')
  return !p.invert && ks.length === 1 && (ks[0] === 'rad' || ks[0] === 'grad') ? ks[0] : undefined
}
/** Whether the mask has a radial / gradient of its own (m.rad, m.grad, or one made as a part). */
export const hasShape = (m: AreaMask | undefined, kind: 'rad' | 'grad'): boolean => !!m && (!!m[kind] || !!m.parts?.some((p) => partShape(p) === kind))
/**
 * The mask with a radial or gradient added. The first of a kind is the legacy `rad` / `grad` (old recipes unchanged);
 * later ones are parts, each its own piece with its own op / hide. `areaMask` draws parts before `rad`, so a legacy rad
 * moves into the parts first (keeping its op / hide and its place in the draw order). Unchanged when the parts are full.
 */
export function addShape(m: AreaMask, kind: 'rad', shape: AreaRad): AreaMask
export function addShape(m: AreaMask, kind: 'grad', shape: [number, number, number, number]): AreaMask
export function addShape(m: AreaMask, kind: 'rad' | 'grad', shape: AreaRad | [number, number, number, number]): AreaMask {
  if (!hasShape(m, kind)) return { ...m, [kind]: shape }
  const parts: AreaPart[] = [...(m.parts ?? [])]
  if (parts.length + (m.rad ? 2 : 1) > MAX_AREA_PARTS) return m
  let rest = m
  if (m.rad) {
    const { rad, ops, hide, ...r } = m
    const { rad: o, ...o2 } = ops ?? {}, h = (hide ?? []).filter((k) => k !== 'rad')
    parts.push({ rad, ...(o ? { op: o } : {}), ...(hide?.includes('rad') ? { off: true as const } : {}) })
    rest = { ...r, ...(Object.keys(o2).length ? { ops: o2 } : {}), ...(h.length ? { hide: h } : {}) }
  }
  parts.push({ [kind]: shape })
  return { ...rest, parts }
}
export const maskUsesSeg = (m: AreaMask | undefined): boolean => !!m && (!!m.seg?.length || !!m.obj || !!m.parts?.some(maskUsesSeg))

/**
 * "Tap an object": the prompts for a small segmentation model (m: the model's id, so a swap is visible in the recipe),
 * never the mask itself. pts: [x, y, 1 = inside | 0 = outside] and box: [x0, y0, x1, y1], all 0..1 of the photo in the
 * same space as taps. The mask is rebuilt on the device from the prompts (see ObjMap); without the model it's skipped.
 */
export interface AreaObj { m: string; pts: [number, number, number][]; box?: [number, number, number, number] }
/** A model's answer for one AreaObj: row-major w x h over the whole photo; 128 is the model's 50% line, above is inside
 *  (one step = a twelfth of a logit, so edges stay crisp when it's sampled up). */
export interface ObjMap { w: number; h: number; data: Uint8Array }
/** The maps of the open photo's object prompts, by objKey; set by the app as the model answers. */
export const OBJ: { maps: Map<string, ObjMap> } = { maps: new Map() }
/** What identifies a prompt set (the same prompts on the same photo and model always give the same map). */
export const objKey = (o: AreaObj): string => `${o.m}|${o.pts.map((p) => p.join(',')).join(';')}|${o.box?.join(',') ?? ''}`
/** Hand over (or with null drop) the map for a prompt set; masks that use it are rebuilt (SEG.ver is the shared "masks changed" stamp). */
export function setObjMap(key: string, map: ObjMap | null): void {
  if (map) OBJ.maps.set(key, map)
  else OBJ.maps.delete(key)
  SEG.ver++
}
/** Forget every map (another photo opened). */
export function clearObjMaps(): void {
  OBJ.maps.clear()
  SEG.ver++
}
/** A tap point (0..1), with its own sensitivity 0..100 when it was given one (else the area's). */
export type AreaTap = [number, number, number?]
/** match / mc / edges: as a plain radial's (match colour, tolerance 0..100; stop at edges), applied to this radial alone. */
export type AreaRad = Pick<Radial, 'x' | 'y' | 'r' | 'feather' | 'e' | 'a' | 'match' | 'mc' | 'edges'>

/** What the subject segmenter (MediaPipe's selfie multiclass model) tells apart, by its class index. */
export const SEG_PARTS = ['background', 'hair', 'skin', 'face', 'clothes', 'other'] as const
/** Names an area or the AI can use for a set of parts. */
export const SEG_GROUPS: Record<string, number[]> = { person: [1, 2, 3, 4, 5], skin: [2, 3], body: [2], face: [3], hair: [1], clothes: [4], background: [0] }
/** The open photo's segmentation (class per pixel, row-major), set by the app once the model has run; `ver` changes with it. */
export interface SegMap { w: number; h: number; data: Uint8Array }
export const SEG: { map: SegMap | null; ver: number } = { map: null, ver: 0 }
export function setSeg(map: SegMap | null): void {
  SEG.map = map
  SEG.ver++
}
export const MAX_AREA_TAPS = 40
export const MAX_AREA_PAINT = 60
/** Areas one combined area can hold (each may itself be combined, two levels deep). */
export const MAX_AREA_PARTS = 8

/** Spot heal: replaces a small round area with a patch from a nearby source spot. */
/** Spot fix. 'heal' copies a nearby patch (sx, sy), colour-matched by `g`; 'fill' paints the area in from its own
 *  surroundings (best for flat areas: walls, sky, plain fabric). */
export interface Spot {
  x: number; y: number; r: number; sx: number; sy: number; mode?: 'heal' | 'fill'; g?: [number, number, number]; off?: boolean
  /** Oval: stretch (the long axis is r * e, 1..8) and the long axis' angle in degrees (0 = horizontal, y down). */
  e?: number; a?: number
}

/** A dodge (amount > 0, lighten) or burn (amount < 0, darken) brush stroke. Points normalised like Radial x/y. */
/** A dodge (amount > 0) or burn: one brushed path, plus `more` paths painted with the same brush (one painting session). */
export interface Stroke { pts: [number, number][]; more?: [number, number][][]; r: number; amount: number; soft?: number; off?: boolean }
export const MAX_STROKES = 40
/** Paths in one stroke beyond the first. */
export const MAX_STROKE_PATHS = 60
/** Exposure at a full-strength dodge or burn, in EV. */
export const DB_EV = 1.2
/** Strokes add up where they overlap: the mask holds 1/DB_STACK per full-strength layer, so up to this many layers
 *  build up (DB_STACK x DB_EV in all) before it tops out. */
export const DB_STACK = 4

export const MAX_LOCAL = 12
export const MAX_SPOTS = 24

/** Where a recipe came from, for the UI ("AI · claude-haiku-5-5"). */
export type FocusRange = 'shadows' | 'midtones' | 'highlights'
export interface Focus { range: FocusRange; darken: number; desat: number } // darken / desat 0..100

export interface RecipeMeta { by: 'user' | 'auto' | 'ai' | 'match'; model?: string; at: number }

/** Manual lens corrections, each -100..100 (0 = off, omitted). See lensGain / lensChannelPos / geometry.ts lensMap. */
export interface Lens {
  /** Distortion: + corrects barrel (pulls the edges out, so the frame crops in), - corrects pincushion. */
  dist?: number
  /** Lens vignetting: + brightens the corners (corrects falloff), - darkens them. */
  vig?: number
  /** Red/cyan fringe: moves the red channel's scale about the centre. */
  caR?: number
  /** Blue/yellow fringe: moves the blue channel's scale, the opposite way. */
  caB?: number
}
export const LENS_KEYS = ['dist', 'vig', 'caR', 'caB'] as const
/** Distortion 100 = a 25% change of radius at the corners. */
export const LENS_DIST = 0.25
/** Vignetting 100 gain strength (see lensGain). */
export const LENS_VIG = 0.8
/** Fringe 100 = a 0.4% change of radius (about 12 px at the corner of a 6000 px photo). */
export const LENS_CA = 0.004

/**
 * Squared distance from the photo's centre, 0 at the centre and 1 at the corners, with x and y in true pixels.
 * (nx, ny) is the whole-photo position 0..1; w, h the whole photo's size (only the aspect matters).
 */
export function lensR2(nx: number, ny: number, w: number, h: number): number {
  const dx = (nx - 0.5) * w, dy = (ny - 0.5) * h
  return (dx * dx + dy * dy) / ((w * w + h * h) * 0.25)
}

/** Lens vignetting correction gain (multiplies linear light). v is the slider / 100. Mirrored by the grade shader. */
export function lensGain(v: number, r2: number): number {
  const t = r2 + 0.5 * r2 * r2
  return v >= 0 ? 1 + LENS_VIG * v * t : 1 / (1 + LENS_VIG * -v * t)
}

/**
 * Where the grade pass reads the source for the red (c = 0) and blue (c = 2) channels at whole-photo position (nx, ny):
 * the position scaled about the centre by 1 + caR * LENS_CA (red) or 1 - caB * LENS_CA (blue). Green stays put.
 * ca is the slider / 100. Mirrored by the grade shader.
 */
export function lensChannelPos(ca: number, c: 0 | 2, nx: number, ny: number): [number, number] {
  const s = 1 + (c === 0 ? ca : -ca) * LENS_CA
  return [0.5 + (nx - 0.5) * s, 0.5 + (ny - 0.5) * s]
}

export const SLIDERS = ['exposure', 'temp', 'tint', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'vibrance', 'saturation'] as const
export type Slider = (typeof SLIDERS)[number]

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined

/** The four regions of the parametric curve, shadows to highlights (each a quarter of the tonal range). */
export const PARA_REGIONS = ['shadows', 'darks', 'lights', 'highlights'] as const
export type ParaRegion = (typeof PARA_REGIONS)[number]

/** Curve points from anything: clamped to 0..1, sorted, at most 16; an identity (or a single point) is no curve. */
export function cleanCurve(v: unknown): [number, number][] | undefined {
  if (!Array.isArray(v)) return undefined
  const pts = v
    .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2)
    .map((p) => [num(p[0], 0, 1) ?? 0, num(p[1], 0, 1) ?? 0] as [number, number])
    .sort((a, b) => a[0] - b[0])
    .slice(0, 16)
  return pts.length >= 2 && !pts.every(([a, b]) => Math.abs(a - b) < 1e-4) ? pts : undefined
}

/** The parametric curve's push at display value x (0..1): four smooth hats centred on the regions, summing to 1. */
export function paraShift(x: number, para: Partial<Record<ParaRegion, number>>): number {
  let d = 0
  PARA_REGIONS.forEach((r, i) => {
    const v = para[r]
    if (!v) return
    const t = Math.max(0, 1 - Math.abs(x - (i + 0.5) / 4) * 4)
    d += (v / 100) * 0.25 * (t * t * (3 - 2 * t))
  })
  return d
}

/** A recipe's area mask, checked and clamped (depth: how deep inside combined areas' parts it is). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sanMask(m: any, depth = 0): AreaMask {
  const op = (v: unknown): MaskOp | undefined => (v === 'sub' || v === 'int' || v === 'add' ? v : undefined)
  const pt = (q: any): q is [number, number] => Array.isArray(q) && q.length === 2
  const xy = (q: [number, number]): [number, number] => [num(q[0], 0, 1) ?? 0, num(q[1], 0, 1) ?? 0]
  const taps = Array.isArray(m.taps)
    ? (m.taps as any[]).filter((q) => Array.isArray(q) && (q.length === 2 || q.length === 3)).slice(0, MAX_AREA_TAPS).map((q): AreaTap => { const s = num(q[2], 0, 100); return s === undefined ? xy(q) : [...xy(q), s] })
    : []
  const paint = Array.isArray(m.paint)
    ? (m.paint as any[])
        .filter((q) => q && Array.isArray(q.pts))
        .slice(0, MAX_AREA_PAINT)
        .map((q): AreaPaint => ({ pts: (q.pts as any[]).filter(pt).slice(0, 400).map(xy), r: num(q.r, 0.003, 0.2) ?? 0.03, soft: num(q.soft, 0, 100) ?? 60, ...(q.erase === true ? { erase: true } : {}), ...(q.smart === true ? { smart: true } : {}), ...(q.edges === true ? { edges: true } : {}), ...(num(q.sens, 0, 100) !== undefined ? { sens: num(q.sens, 0, 100) } : {}) }))
        .filter((q) => q.pts.length)
    : []
  const gr = Array.isArray(m.grad) && m.grad.length === 4 ? (m.grad as any[]).map((v) => num(v, -0.5, 1.5) ?? 0.5) : null
  // parts by index or by name (the AI says "skin", "hair", "person"...)
  const seg = Array.isArray(m.seg)
    ? [...new Set((m.seg as unknown[]).flatMap((v) => (typeof v === 'number' && v >= 0 && v < SEG_PARTS.length ? [Math.round(v)] : typeof v === 'string' ? SEG_GROUPS[v] ?? (SEG_PARTS.indexOf(v as never) >= 0 ? [SEG_PARTS.indexOf(v as never)] : []) : [])))].sort()
    : []
  const ob = m.obj && typeof m.obj === 'object' && typeof m.obj.m === 'string' && /^[\w.-]{1,40}$/.test(m.obj.m) ? m.obj : null
  const r3 = (v: unknown): number => Math.round((num(v, 0, 1) ?? 0) * 1000) / 1000
  const opts = ob && Array.isArray(ob.pts) ? (ob.pts as any[]).filter((q) => Array.isArray(q) && q.length === 3).slice(0, MAX_AREA_TAPS).map((q): [number, number, number] => [r3(q[0]), r3(q[1]), q[2] === 0 || q[2] === false ? 0 : 1]) : []
  const ob4 = ob && Array.isArray(ob.box) && ob.box.length === 4 ? (ob.box as unknown[]).map(r3) : null
  const obj: AreaObj | null = ob && (opts.length || ob4) ? { m: ob.m, pts: opts, ...(ob4 ? { box: [Math.min(ob4[0], ob4[2]), Math.min(ob4[1], ob4[3]), Math.max(ob4[0], ob4[2]), Math.max(ob4[1], ob4[3])] as [number, number, number, number] } : {}) } : null
  const rd = m.rad && typeof m.rad === 'object' ? m.rad : null
  const rad: AreaRad | null = rd ? { x: num(rd.x, 0, 1) ?? 0.5, y: num(rd.y, 0, 1) ?? 0.5, r: num(rd.r, 0.01, 1) ?? 0.2, feather: num(rd.feather, 0, 100) ?? 60, ...(num(rd.e, 1, 8) ? { e: num(rd.e, 1, 8), a: num(rd.a, -180, 180) ?? 0 } : {}), ...(num(rd.match, 1, 100) && Array.isArray(rd.mc) && rd.mc.length === 3 ? { match: num(rd.match, 1, 100), mc: rd.mc.map((v: unknown) => num(v, 0, 64) ?? 0) as [number, number, number] } : {}), ...(rd.edges === true ? { edges: true } : {}) } : null
  // a combined area: each area it was made from, as its own mask (unioned before this one's taps and brushing)
  const parts = depth < 2 && Array.isArray(m.parts) ? (m.parts as unknown[]).filter((q): q is Record<string, unknown> => !!q && typeof q === 'object').slice(0, MAX_AREA_PARTS).map((q): AreaPart => ({ ...sanMask(q, depth + 1), ...(q.invert === true ? { invert: true } : {}), ...(op(q.op) && q.op !== 'add' ? { op: q.op as MaskOp } : {}), ...(q.off === true ? { off: true as const } : {}) })) : []
  const ops: Partial<Record<MaskComponent, MaskOp>> = {}
  if (m.ops && typeof m.ops === 'object') for (const k of MASK_COMPONENTS) { const o = op(m.ops[k]); if (o && (o !== 'add' || k === 'lum' || k === 'col')) ops[k] = o }
  const hide = Array.isArray(m.hide) ? [...new Set((m.hide as unknown[]).filter((k): k is MaskComponent | 'erase' => k === 'erase' || (MASK_COMPONENTS as readonly unknown[]).includes(k)))] : []
  const lm = m.lum && typeof m.lum === 'object' ? m.lum : null
  const lo = lm ? num(lm.lo, 0, 1) ?? 0 : 0, lum: RangeLum | null = lm ? { lo: Math.min(lo, num(lm.hi, 0, 1) ?? 1), hi: Math.max(lo, num(lm.hi, 0, 1) ?? 1), soft: num(lm.soft, 0, 1) ?? 0.1 } : null
  const cm = m.col && typeof m.col === 'object' && Array.isArray(m.col.rgb) && m.col.rgb.length === 3 ? m.col : null
  const col: RangeCol | null = cm ? { rgb: (cm.rgb as any[]).map((v) => num(v, 0, 1) ?? 0) as [number, number, number], range: num(cm.range, 0, 1) ?? 0.3, soft: num(cm.soft, 0, 1) ?? 0.3 } : null
  const sky = m.sky && typeof m.sky === 'object' ? { sens: num(m.sky.sens, 0, 100) ?? 50 } : null
  return { ...(taps.length ? { taps } : {}), sens: num(m.sens, 0, 100) ?? 50, ...(paint.length ? { paint } : {}), ...(gr ? { grad: gr as [number, number, number, number] } : {}), ...(seg.length ? { seg } : {}), ...(rad ? { rad } : {}), ...(parts.length ? { parts } : {}), ...(Object.keys(ops).length ? { ops } : {}), ...(lum ? { lum } : {}), ...(col ? { col } : {}), ...(sky ? { sky } : {}), ...(obj ? { obj } : {}), ...(hide.length ? { hide } : {}) }
}

/** Clamp an untrusted recipe (model output, request body) into range; drops unknown fields and neutral values. */
export function sanitize(r: unknown): Recipe {
  const x = (r ?? {}) as Record<string, any>
  const out: Recipe = {}
  const set = <K extends keyof Recipe>(k: K, v: Recipe[K] | undefined): void => {
    if (v !== undefined && v !== 0) out[k] = v
  }
  set('exposure', num(x.exposure, -4, 4))
  for (const k of SLIDERS) if (k !== 'exposure') set(k, num(x[k], -100, 100))
  if (x.hsl && typeof x.hsl === 'object') {
    const hsl: Recipe['hsl'] = {}
    for (const b of HSL_BANDS) {
      const v = x.hsl[b]
      if (!v || typeof v !== 'object') continue
      const e = { h: num(v.h, -100, 100), s: num(v.s, -100, 100), l: num(v.l, -100, 100) }
      if (e.h || e.s || e.l) hsl[b] = Object.fromEntries(Object.entries(e).filter(([, n]) => n)) as { h?: number; s?: number; l?: number }
    }
    if (Object.keys(hsl).length) out.hsl = hsl
  }
  if (x.grade && typeof x.grade === 'object') {
    const w = (g: any): Wheel | undefined => {
      if (!g || typeof g !== 'object') return undefined
      const sat = num(g.sat, 0, 100) ?? 0, lum = num(g.lum, -100, 100) ?? 0
      return sat || lum ? { hue: Math.round((((num(g.hue, -720, 720) ?? 0) % 360) + 360) % 360), sat, ...(lum ? { lum } : {}) } : undefined
    }
    const grade = { shadows: w(x.grade.shadows), midtones: w(x.grade.midtones), highlights: w(x.grade.highlights), global: w(x.grade.global), balance: num(x.grade.balance, -100, 100) }
    const kept = Object.fromEntries(Object.entries(grade).filter(([, v]) => v !== undefined && v !== 0))
    if (Object.keys(kept).length) out.grade = kept
  }
  for (const k of ['curve', 'curveR', 'curveG', 'curveB'] as const) {
    const c = cleanCurve(x[k])
    if (c) out[k] = c
  }
  if (x.curvePara && typeof x.curvePara === 'object') {
    const para = Object.fromEntries(PARA_REGIONS.flatMap((r) => { const v = num(x.curvePara[r], -100, 100); return v ? [[r, v]] : [] }))
    if (Object.keys(para).length) out.curvePara = para
  }
  set('sharpen', num(x.sharpen, 0, 100))
  set('sharpenMask', num(x.sharpenMask, 0, 100))
  set('clarity', num(x.clarity, -100, 100))
  set('texture', num(x.texture, -100, 100))
  set('dehaze', num(x.dehaze, -100, 100))
  set('glow', num(x.glow, 0, 100))
  set('halation', num(x.halation, 0, 100))
  set('fringe', num(x.fringe, 0, 100))
  set('flare', num(x.flare, 0, 100))
  if (out.flare) {
    // 0 is a position here, not a neutral value
    const fx = num(x.flareX, 0, 1), fy = num(x.flareY, 0, 1)
    if (fx !== undefined) out.flareX = fx
    if (fy !== undefined) out.flareY = fy
    const fs = num(x.flareSize, 0, 100)
    if (fs !== undefined && fs !== 50) out.flareSize = fs
  }
  if (x.focus && typeof x.focus === 'object' && ['shadows', 'midtones', 'highlights'].includes(x.focus.range)) {
    const darken = num(x.focus.darken, 0, 100) ?? 0, desat = num(x.focus.desat, 0, 100) ?? 0
    if (darken || desat) out.focus = { range: x.focus.range, darken, desat }
  }
  if (x.vignette && typeof x.vignette === 'object') {
    const amount = num(x.vignette.amount, -100, 100)
    if (amount) out.vignette = { amount, midpoint: num(x.vignette.midpoint, 0, 100) ?? 50, feather: num(x.vignette.feather, 0, 100) ?? 50 }
  }
  if (x.grain && typeof x.grain === 'object') {
    const amount = num(x.grain.amount, 0, 100)
    if (amount) out.grain = { amount, size: num(x.grain.size, 0, 100) ?? 50, roughness: num(x.grain.roughness, 0, 100) ?? 50 }
  }
  if (Array.isArray(x.local)) {
    const local = (x.local as any[])
      .filter((l) => l && typeof l === 'object')
      .map((l): Radial => {
        const o: Radial = { x: num(l.x, 0, 1) ?? 0.5, y: num(l.y, 0, 1) ?? 0.5, r: num(l.r, 0.01, 1) ?? 0.2, feather: num(l.feather, 0, 100) ?? 50 }
        if (l.invert === true) o.invert = true
        if (l.off === true) o.off = true
        const k = (key: 'exposure' | 'temp' | 'tint' | 'saturation' | 'clarity' | 'blur' | 'colour' | 'contrast' | 'highlights' | 'shadows' | 'match', lo: number, hi: number): void => {
          const v = num(l[key], lo, hi)
          if (v) o[key] = v
        }
        k('exposure', -4, 4)
        k('temp', -100, 100)
        k('tint', -100, 100)
        k('colour', 0, 100)
        if (o.colour) o.hue = Math.round((((num(l.hue, -720, 720) ?? 30) % 360) + 360) % 360)
        k('saturation', -100, 100)
        k('clarity', -100, 100)
        k('blur', 0, 100)
        k('contrast', -100, 100)
        k('highlights', -100, 100)
        k('shadows', -100, 100)
        k('match', 0, 100)
        // match needs its target colour
        if (o.match && Array.isArray(l.mc) && l.mc.length === 3) o.mc = [num(l.mc[0], 0, 64) ?? 0, num(l.mc[1], 0, 64) ?? 0, num(l.mc[2], 0, 64) ?? 0]
        else delete o.match
        if (l.edges === true) o.edges = true
        if (l.mask && typeof l.mask === 'object') {
          o.mask = sanMask(l.mask)
          delete o.edges
        }
        if (typeof l.label === 'string' && l.label.trim()) o.label = l.label.trim().slice(0, 60)
        // (from the AI a look may come by id alone: rc {} until the app fills it in from its looks)
        if (l.look && typeof l.look === 'object' && typeof l.look.id === 'string')
          o.look = { id: l.look.id.slice(0, 60), k: num(l.look.k, 0, 100) ?? 100, rc: l.look.rc && typeof l.look.rc === 'object' ? lookOf(sanitize(l.look.rc)) : {} }
        if (l.adj && typeof l.adj === 'object') {
          const a: NonNullable<Radial['adj']> = {}
          for (const [key, lo] of [['whites', -100], ['blacks', -100], ['vibrance', -100], ['sharpen', 0], ['texture', -100], ['dehaze', -100]] as const) {
            const v = num(l.adj[key], lo, 100)
            if (v) a[key] = v
          }
          const hg = sanitize({ hsl: l.adj.hsl, grade: l.adj.grade })
          if (hg.hsl) a.hsl = hg.hsl
          if (hg.grade) a.grade = hg.grade
          if (Object.keys(a).length) o.adj = a
        }
        const st = num(l.e, 1, 8)
        if (st !== undefined && st > 1.02) {
          o.e = st
          const an = num(l.a, -180, 180)
          if (an) o.a = an
        }
        return o
      })
      .slice(0, MAX_LOCAL)
    if (local.length) out.local = local
  }
  if (Array.isArray(x.spots)) {
    const spots = (x.spots as any[])
      .filter((p) => p && typeof p === 'object')
      .map((p): Spot => {
        const sp = { x: num(p.x, 0, 1) ?? 0.5, y: num(p.y, 0, 1) ?? 0.5, r: num(p.r, 0.003, 0.08) ?? 0.015 }
        const src = autoSource(sp)
        const o: Spot = { ...sp, sx: num(p.sx, 0, 1) ?? src.sx, sy: num(p.sy, 0, 1) ?? src.sy }
        if (p.mode === 'fill') o.mode = 'fill'
        if (p.off === true) o.off = true
        const e = num(p.e, 1, 8)
        if (e !== undefined && e > 1.02) {
          o.e = e
          const a = num(p.a, -180, 180)
          if (a) o.a = a
        }
        if (Array.isArray(p.g) && p.g.length === 3) o.g = [num(p.g[0], 0.4, 2.5) ?? 1, num(p.g[1], 0.4, 2.5) ?? 1, num(p.g[2], 0.4, 2.5) ?? 1]
        return o
      })
      .slice(0, MAX_SPOTS)
    if (spots.length) out.spots = spots
  }
  if (Array.isArray(x.strokes)) {
    const strokes = (x.strokes as any[])
      .filter((t) => t && typeof t === 'object' && Array.isArray(t.pts) && t.pts.length)
      .map((t): Stroke => {
        const path = (p: any[]): [number, number][] =>
          p
            .filter((q) => Array.isArray(q) && q.length === 2)
            .slice(0, 400)
            .map((q) => [num(q[0], 0, 1) ?? 0, num(q[1], 0, 1) ?? 0] as [number, number])
        const more = Array.isArray(t.more) ? (t.more as any[]).filter(Array.isArray).map(path).filter((p) => p.length).slice(0, MAX_STROKE_PATHS) : []
        return {
        pts: path(t.pts as any[]),
        ...(more.length ? { more } : {}),
        r: num(t.r, 0.003, 0.2) ?? 0.03,
        amount: num(t.amount, -100, 100) ?? 0,
        soft: num(t.soft, 0, 100) ?? 60,
        ...(t.off === true ? { off: true } : {})
        }
      })
      .filter((t) => t.pts.length && t.amount)
      .slice(0, MAX_STROKES)
    if (strokes.length) out.strokes = strokes
  }
  const geo = sanitizeGeometry(x.geometry)
  if (geo) out.geometry = geo
  if (x.denoise && typeof x.denoise === 'object') {
    // 0 is a choice here (it overrides the RAW default), so it is kept, unlike other neutral values.
    const l = num(x.denoise.luma, 0, 100), c = num(x.denoise.color, 0, 100)
    const d: NonNullable<Recipe['denoise']> = {}
    if (l !== undefined) d.luma = Math.round(l)
    if (c !== undefined) d.color = Math.round(c)
    const ai = num(x.denoise.ai, 0, 100)
    if (ai) d.ai = Math.round(ai)
    const fast = num(x.denoise.fast, 0, 100)
    if (fast) d.fast = Math.round(fast)
    if (Object.keys(d).length) out.denoise = d
  }
  if (x.lens && typeof x.lens === 'object') {
    const q: Lens = {}
    for (const k of LENS_KEYS) {
      const v = num(x.lens[k], -100, 100)
      if (v) q[k] = Math.round(v * 100) / 100
    }
    if (Object.keys(q).length) out.lens = q
  }
  const tr = x.video?.trim
  if (Array.isArray(tr) && typeof tr[0] === 'number' && typeof tr[1] === 'number' && Number.isFinite(tr[0]) && Number.isFinite(tr[1])) {
    const a = Math.max(0, tr[0]), b = Math.max(0, tr[1])
    if (a < b) out.video = { trim: [a, b] }
  }
  if (x.pipeline === 2) out.pipeline = 2
  if (typeof x.reason === 'string' && x.reason.trim()) out.reason = x.reason.trim().slice(0, 400)
  return out
}

/** Clamp untrusted geometry; null when it changes nothing. */
export function sanitizeGeometry(g: unknown): Geometry | null {
  if (!g || typeof g !== 'object') return null
  const x = g as Record<string, any>
  const out: Geometry = {}
  if (x.rot === 1 || x.rot === 2 || x.rot === 3) out.rot = x.rot
  if (x.flipH === true) out.flipH = true
  if (x.flipV === true) out.flipV = true
  const a = num(x.angle, -45, 45)
  if (a) out.angle = Math.round(a * 100) / 100
  const c = x.crop
  if (c && typeof c === 'object') {
    const cx = num(c.x, 0, 0.98) ?? 0, cy = num(c.y, 0, 0.98) ?? 0
    const cw = Math.min(1 - cx, num(c.w, 0.02, 1) ?? 1), ch = Math.min(1 - cy, num(c.h, 0.02, 1) ?? 1)
    const r4 = (v: number): number => Math.round(v * 1e4) / 1e4
    if (cx > 1e-4 || cy > 1e-4 || cw < 0.9999 || ch < 0.9999) out.crop = { x: r4(cx), y: r4(cy), w: r4(cw), h: r4(ch) }
  }
  const asp = num(x.aspect, 0.1, 10)
  if (asp) out.aspect = asp
  const pp = x.persp
  if (pp && typeof pp === 'object') {
    const q: NonNullable<Geometry['persp']> = {}
    const pv = num(pp.v, -100, 100), ph = num(pp.h, -100, 100), pr = num(pp.rot, -45, 45), pa = num(pp.asp, -100, 100), ps = num(pp.sc, 50, 150)
    if (pv) q.v = Math.round(pv * 100) / 100
    if (ph) q.h = Math.round(ph * 100) / 100
    if (pr) q.rot = Math.round(pr * 100) / 100
    if (pa) q.asp = Math.round(pa * 100) / 100
    if (ps && Math.abs(ps - 100) > 1e-6) q.sc = Math.round(ps * 100) / 100
    if (Object.keys(q).length) out.persp = q
  }
  if (x.constrain === false && out.persp) out.constrain = false
  return Object.keys(out).length ? out : null
}

/** A heal source next to the spot (about two radii away, toward the frame's centre so it stays inside the photo). */
export function autoSource(sp: { x: number; y: number; r: number }): { sx: number; sy: number } {
  const dx = sp.x < 0.5 ? 1 : -1
  return { sx: Math.min(1, Math.max(0, sp.x + dx * sp.r * 2.4)), sy: sp.y }
}

/** The look of a recipe without the per-photo corrections (exposure, white balance) or retouching. Presets store this. */
export function lookOf(r: Recipe): Recipe {
  const { exposure: _e, temp: _t, tint: _n, local: _l, spots: _s, strokes: _k, reason: _r, pipeline: _p, geometry: _g, lens: _ln, denoise: _d, video: _v, ...look } = r
  return look
}

/** A look at `k` (0..1) of its strength: every adjustment scaled toward neutral, curve points toward the diagonal. */
export function scaleLook(look: Recipe, k: number): Recipe {
  if (k >= 0.999) return look
  const n = (v: number | undefined): number | undefined => (v === undefined ? undefined : v * k)
  const out: Recipe = { ...look }
  for (const key of ['exposure', 'temp', 'tint', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'vibrance', 'saturation', 'sharpen', 'clarity', 'texture', 'dehaze', 'glow', 'halation', 'fringe', 'flare'] as const) out[key] = n(look[key])
  if (look.hsl) out.hsl = Object.fromEntries(Object.entries(look.hsl).map(([b, v]) => [b, { h: n(v?.h), s: n(v?.s), l: n(v?.l) }]))
  if (look.grade) {
    const w = (x: Wheel | undefined): Wheel | undefined => (x ? { hue: x.hue, sat: x.sat * k, ...(x.lum ? { lum: x.lum * k } : {}) } : undefined)
    out.grade = { shadows: w(look.grade.shadows), midtones: w(look.grade.midtones), highlights: w(look.grade.highlights), global: w(look.grade.global), balance: n(look.grade.balance) }
  }
  if (look.vignette) out.vignette = { ...look.vignette, amount: look.vignette.amount * k }
  if (look.grain) out.grain = { ...look.grain, amount: look.grain.amount * k }
  if (look.focus) out.focus = { ...look.focus, darken: look.focus.darken * k, desat: look.focus.desat * k }
  if (look.curve) out.curve = look.curve.map(([x, y]) => [x, x + (y - x) * k] as [number, number])
  return out
}

/** Apply a look on top of a photo's own corrections and retouching. A look's temp/tint are a colour shift added to the
 *  photo's white balance (warmer, rosier...), never a replacement for it. `wb` is the photo's corrected white balance
 *  before any look (pass it so switching looks doesn't stack their shifts). */
export function withLook(current: Recipe, look: Recipe, wb: { temp?: number; tint?: number } = current): Recipe {
  const keep: Recipe = {
    exposure: current.exposure,
    temp: (wb.temp ?? 0) + (look.temp ?? 0),
    tint: (wb.tint ?? 0) + (look.tint ?? 0),
    local: current.local,
    spots: current.spots,
    strokes: current.strokes,
    geometry: current.geometry,
    lens: current.lens,
    denoise: current.denoise,
    video: current.video,
    pipeline: current.pipeline
  }
  return sanitize({ ...lookOf(look), ...keep })
}

// ---------------------------------------------------------------- colour helpers

export const srgbToLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
export const linearToSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
const lum = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

/** temp/tint -> per-channel linear gains, normalised to keep luminance. ±100 temp is about 3.5x red/blue. */
export function wbGains(temp = 0, tint = 0): [number, number, number] {
  const t = temp / 100, n = tint / 100
  const r = Math.pow(2, 0.9 * t), g = Math.pow(2, -0.5 * n), b = Math.pow(2, -0.9 * t)
  const k = 1 / lum(r, g, b)
  return [r * k, g * k, b * k]
}

/** Inverse of wbGains (ratios only). */
export function gainsToTempTint(r: number, g: number, b: number): { temp: number; tint: number } {
  return { temp: Math.round((Math.log2(r / b) / 1.8) * 100), tint: Math.round((-Math.log2(g / Math.sqrt(r * b)) / 0.5) * 100) }
}

/** Monotone cubic (Fritsch–Carlson) through `pts`, sampled into a LUT. */
export function curveLut(pts: [number, number][] | undefined, size = 1024): Float32Array {
  const lut = new Float32Array(size)
  if (!pts || pts.length < 2) {
    for (let i = 0; i < size; i++) lut[i] = i / (size - 1)
    return lut
  }
  const p = pts[0][0] > 0 ? [[0, pts[0][1]] as [number, number], ...pts] : pts.slice()
  if (p[p.length - 1][0] < 1) p.push([1, p[p.length - 1][1]])
  const n = p.length, d: number[] = [], m: number[] = new Array(n).fill(0)
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]))
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  let seg = 0
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1)
    while (seg < n - 2 && x > p[seg + 1][0]) seg++
    const h = Math.max(1e-6, p[seg + 1][0] - p[seg][0]), t = clamp01((x - p[seg][0]) / h)
    const t2 = t * t, t3 = t2 * t
    lut[i] = clamp01((2 * t3 - 3 * t2 + 1) * p[seg][1] + (t3 - 2 * t2 + t) * h * m[seg] + (-2 * t3 + 3 * t2) * p[seg + 1][1] + (t3 - t2) * h * m[seg + 1])
  }
  return lut
}

/** A local's contrast / highlights / shadows (-1..1) on a display-space luminance: tone() without whites and blacks. */
export function localTone(y: number, contrast: number, highlights: number, shadows: number): number {
  return tone(y, { contrast: contrast * 100, highlights: highlights * 100, shadows: shadows * 100, whites: 0, blacks: 0 })
}

/** Tone sliders on one display-space value. */
function tone(x: number, r: { contrast: number; highlights: number; shadows: number; whites: number; blacks: number }): number {
  const bk = r.blacks / 100, wh = r.whites / 100
  const lo = bk < 0 ? -bk * 0.08 : 0, hi = wh > 0 ? 1 - wh * 0.12 : 1
  x = (x - lo) / (hi - lo)
  const lift = bk > 0 ? bk * 0.06 : 0, roof = wh < 0 ? 1 + wh * 0.1 : 1
  x = lift + clamp01(x) * (roof - lift)
  const ws = Math.pow(1 - x, 3) * x * 4.7, wl = Math.pow(x, 3) * (1 - x) * 4.7
  x += (r.shadows / 100) * 0.35 * ws + (r.highlights / 100) * 0.35 * wl
  const c = r.contrast / 100, mid = 0.46
  if (c !== 0) {
    const s = x < mid ? mid * Math.pow(clamp01(x / mid), 1 + Math.abs(c)) : 1 - (1 - mid) * Math.pow(clamp01((1 - x) / (1 - mid)), 1 + Math.abs(c))
    x = c > 0 ? s : x + (x - s) * 0.8
  }
  return clamp01(x)
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((((h % 360) + 360) % 360) / 360)
  if (s <= 0) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
  const f = (t: number): number => {
    t = ((t % 1) + 1) % 1
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p
  }
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)]
}
const hueDist = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}
/** A wheel as an RGB offset around grey (luminance-neutral), as the shader also gets it. */
export function wheelRgb(w: Wheel | undefined): [number, number, number] {
  if (!w || !(w.sat || w.lum)) return [0, 0, 0]
  const [r, g, b] = hslToRgb(w.hue, 1, 0.5), l = lum(r, g, b), k = (w.sat / 100) * 0.3, dl = ((w.lum ?? 0) / 100) * 0.12
  return [(r - l) * k + dl, (g - l) * k + dl, (b - l) * k + dl]
}

// ---------------------------------------------------------------- pipeline

/** Source-dependent starting point under the recipe. A camera JPEG already has the maker's tone curve; a linear RAW
 *  decode gets a baseline exposure and a gentle default film curve, as Lightroom's defaults do. */
/** ShotLab: `denoise` = the noise reduction a photo gets until its recipe says otherwise (RAW: colour 25, as Lightroom). */
export interface Base { ev: number; curve?: [number, number][]; denoise?: { luma: number; color: number } }
export const BASE_JPEG: Base = { ev: 0 }
export const BASE_RAW: Base = { ev: 1.0, curve: [[0, 0], [0.1, 0.075], [0.3, 0.32], [0.55, 0.62], [0.8, 0.87], [1, 1]], denoise: { luma: 0, color: 25 } }

/** The noise reduction in effect, 0..100 each: the recipe's, else the base's default. */
export function denoiseOf(rc: Recipe, base: Base): { luma: number; color: number } {
  return { luma: rc.denoise?.luma ?? base.denoise?.luma ?? 0, color: rc.denoise?.color ?? base.denoise?.color ?? 0 }
}


export const TONE_LUT_SIZE = 4096

/** A RAW's headroom: the working image keeps values up to this many times white (two stops), see the 'SDW2' format. */
export const HEADROOM = 4
/** Whether the recipe has any edit (a stamp or a reason alone is not one). */
export const hasEdits = (r: Recipe): boolean => Object.keys(r).some((k) => k !== 'reason' && k !== 'pipeline')
/** The headroom to develop a photo at: RAW with a stamped recipe, or with no edits yet, gets HEADROOM; everything else 1. */
export const headroomOf = (rc: Recipe, raw: boolean): number => (raw && (rc.pipeline === 2 || !hasEdits(rc)) ? HEADROOM : 1)

/** Everything the per-pixel stage needs, precomputed once per recipe. The shader gets exactly these as uniforms. */
export interface Prepared {
  /** ShotLab: noise reduction 0..1, luminance and colour (GPU only; see gl.ts FRAG_NR). */
  denoise: [number, number]
  /** ShotLab: Fast Denoise 0..1 (0 = off; GPU only, see gl.ts FRAG_NLM). Off while AI Denoise is on. */
  fast: number
  gains: [number, number, number] // WB x exposure, linear
  /** Highlight headroom of the image this is for (1 = none, else HEADROOM); the GPU takes it from the uploaded image instead. */
  headroom: number
  /** Wide-gamut image (working space 1): out-of-sRGB colours arrive as negative channels, applyPixel squeezes them for the stages and widens the result back; the output may leave 0..1 until gamutFit. The GPU takes it from the uploaded image. */
  wide: boolean
  /** Where the headroom shoulder starts (linear, after the gains): 0.8, lower as Highlights goes negative. */
  hiKnee: number
  /** The largest gain, so the shoulder can map headroom x gmax to white. */
  gmax: number
  toneLut: Float32Array // 3 x TONE_LUT_SIZE entries (rows R, G, B), display -> display
  bands: Float32Array // 8 x [centre, h, s, l]
  bandCount: number
  vib: number
  sat: number
  wheels: Float32Array // 3 x rgb: shadows, midtones, highlights
  /** Tonal focus: range kept (0 off, 2 shadows, 3 midtones, 4 highlights; the shader's show modes), darken 0..1, desat 0..1. */
  focus: [number, number, number]
  balance: number
  /** Radials, LOCAL_STRIDE floats each (6 vec4s): x, y, r, feather(0..1) | invert(0/1), exposure(EV), temp, saturation |
   *  clarity, blur, tint, stretch | colour wash r, g, b offsets (luminance-neutral, already scaled), angle (radians) |
   *  match colour sqrt(r, g, b), match sigma (0 = off) | contrast, highlights, shadows (-1..1), edges (0/1). */
  locals: Float32Array
  localCount: number
  /** Areas with a look or controls only a full grade has (areaRecipe): the visible local's index and that grade. */
  rich?: { i: number; p: Prepared }[]
  /** Each visible local's extra sharpening 0..1, texture and dehaze -1..1 (on top of the photo's). */
  lsharp: Float32Array
  ltex: Float32Array
  lhaze: Float32Array
  /** The photo's texture and dehaze, -1..1. */
  texture: number
  dehaze: number
  /** Selected areas (by visible local index; undefined for a circle): what areaMask builds them from. */
  areas?: (AreaMask & { invert: boolean; feather: number } | undefined)[]
  /** Spots, SPOT_STRIDE floats each: x, y, r, mode (0 heal, 1 fill) | sx, sy, stretch, angle (radians) | gain r, g, b, 0 (three vec4s). */
  spots: Float32Array
  spotCount: number
  sharpen: number // 0..1
  /** Sharpen only where the image has an edge, 0..1 (0 = everywhere). */
  smask: number
  clarity: number // -1..1
  vignette: [number, number, number] // amount -1..1, midpoint 0..1, feather 0..1
  /** Any blur-based step (sharpen, clarity, local clarity or blur): needs the detail passes. */
  detail: boolean
  /** Film grain: amount 0..1, size 0..1, roughness 0..1. */
  grain: [number, number, number]
  /** Lens corrections, each -1..1: distortion, vignetting, red/cyan fringe, blue/yellow fringe. */
  lens: [number, number, number, number]
  glow: number // 0..1
  halation: number // 0..1
  fringe: number // 0..1
  /** Lens flare: amount 0..1, light source x, y in the final frame (0..1, y down). */
  flare: [number, number, number]
  /** The flare's size as a multiplier on every radius (1 = as drawn). */
  flareSize: number
  /** CPU-only cache, filled on first applyPixel. */
  linLut?: Float32Array[]
}

export const LOCAL_STRIDE = 24
export const SPOT_STRIDE = 12

/** Where the flare's light source sits when the recipe doesn't say: near the top right of the final frame. */
export const FLARE_AT: [number, number] = [0.78, 0.2]

/** Match colour's tolerance (0..100) as the sigma of its Gaussian, in sqrt-RGB distance. */
export const matchSigma = (match: number): number => 0.04 + (match / 100) * 0.26

/**
 * "Show what this affects" mode (GradeGL.show[0]) for each setting with an eye. Shared: highlights / shadows use the colour
 * grade's ranges, temp and tint one neutral-tones view. Mode 11 (one local's weight, show[1] = its index among the visible
 * locals) belongs to no setting.
 */
export const SHOW_MODES: Record<string, number> = {
  exposure: 16, contrast: 15, highlights: 4, shadows: 2, whites: 5, blacks: 6, temp: 17, tint: 17, vibrance: 18, saturation: 19,
  sharpen: 8, clarity: 9, glow: 10, vignette: 7, halation: 12, fringe: 13, flare: 14, sharpenMask: 20
}

export function prepare(rc: Recipe, base: Base = BASE_JPEG, headroom = 1, space = 0): Prepared {
  const [gr, gg, gb] = wbGains(rc.temp, rc.tint)
  const ev = Math.pow(2, (rc.exposure ?? 0) + base.ev)
  const baseLut = curveLut(base.curve), BL = baseLut.length - 1
  const t = { contrast: rc.contrast ?? 0, highlights: rc.highlights ?? 0, shadows: rc.shadows ?? 0, whites: rc.whites ?? 0, blacks: rc.blacks ?? 0 }
  const lut = curveLut(rc.curve), L = lut.length - 1
  const chan = [rc.curveR, rc.curveG, rc.curveB].map((c) => (c ? curveLut(c) : null))
  const para = rc.curvePara
  // three rows (R, G, B): base, tone sliders, master curve, parametric regions, then the channel's own curve
  const toneLut = new Float32Array(TONE_LUT_SIZE * 3)
  for (let i = 0; i < TONE_LUT_SIZE; i++) {
    let v = lut[Math.round(tone(baseLut[Math.round((i / (TONE_LUT_SIZE - 1)) * BL)], t) * L)]
    if (para) v = clamp01(v + paraShift(v, para))
    for (let c = 0; c < 3; c++) toneLut[c * TONE_LUT_SIZE + i] = chan[c] ? chan[c]![Math.round(v * (chan[c]!.length - 1))] : v
  }
  const bands = new Float32Array(32)
  let bandCount = 0
  for (const b of HSL_BANDS) {
    const v = rc.hsl?.[b]
    if (!v || !(v.h || v.s || v.l)) continue
    bands.set([HSL_CENTERS[b], v.h ?? 0, v.s ?? 0, v.l ?? 0], bandCount * 4)
    bandCount++
  }
  // the global wheel is added to each range (their weights sum to 1)
  const gw = wheelRgb(rc.grade?.global)
  const wheels = new Float32Array([rc.grade?.shadows, rc.grade?.midtones, rc.grade?.highlights].flatMap((w) => wheelRgb(w).map((v, i) => v + gw[i]!)))
  const locals = new Float32Array(MAX_LOCAL * LOCAL_STRIDE)
  const ls = (rc.local ?? []).filter((l) => !l.off)
  ls.forEach((l, i) => {
    // (a selected area has no match colour: its mask is all its shape)
    const mt = !l.mask && l.match && l.mc ? l.mc : null
    // a selected area is a circle over everything, cut by its mask (the edge layer; areaMask, inverted there)
    const m = !!l.mask
    locals.set([
      m ? 0.5 : l.x, m ? 0.5 : l.y, m ? 1000 : l.r, m ? 0 : (l.feather ?? 50) / 100, l.invert && !m ? 1 : 0, l.exposure ?? 0, l.temp ?? 0, l.saturation ?? 0, l.clarity ?? 0, l.blur ?? 0, l.tint ?? 0, m ? 1 : l.e ?? 1, ...washRgb(l.hue, l.colour), m ? 0 : ((l.a ?? 0) * Math.PI) / 180,
      ...(mt ? mt.map((v) => Math.sqrt(Math.max(0, v))) : [0, 0, 0]), mt ? matchSigma(l.match!) : 0,
      // stop at edges grows from the centre, which an inverted radial leaves out, so it is off for those
      (l.contrast ?? 0) / 100, (l.highlights ?? 0) / 100, (l.shadows ?? 0) / 100, m || (l.edges && !l.invert) ? 1 : 0
    ], i * LOCAL_STRIDE)
  })
  const areas = ls.some((l) => l.mask) ? ls.map((l) => (l.mask ? { ...l.mask, invert: !!l.invert, feather: l.feather ?? 30 } : undefined)) : undefined
  const lsharp = new Float32Array(MAX_LOCAL), ltex = new Float32Array(MAX_LOCAL), lhaze = new Float32Array(MAX_LOCAL)
  ls.forEach((l, i) => {
    lsharp[i] = (l.adj?.sharpen ?? 0) / 100
    ltex[i] = (l.adj?.texture ?? 0) / 100
    lhaze[i] = (l.adj?.dehaze ?? 0) / 100
  })
  const rich = ls.flatMap((l, i) => (isRich(l) ? [{ i, p: prepare(areaRecipe(rc, l), base, headroom, space) }] : []))
  const spots = new Float32Array(MAX_SPOTS * SPOT_STRIDE)
  const sp = (rc.spots ?? []).filter((x) => !x.off)
  sp.forEach((p, i) => spots.set([p.x, p.y, p.r, p.mode === 'fill' ? 1 : 0, p.sx, p.sy, p.e ?? 1, ((p.a ?? 0) * Math.PI) / 180, ...(p.g ?? [1, 1, 1]), 0], i * SPOT_STRIDE))
  const v = rc.vignette
  // Stop-at-edges masks are cut from the whole photo, which a tiled export only has through captureWholeBlur (run with detail).
  const detail = !!rc.sharpen || !!rc.clarity || !!rc.glow || !!rc.halation || ls.some((l) => l.clarity || l.blur || l.mask || l.adj?.sharpen || l.adj?.texture || l.adj?.dehaze || (l.edges && !l.invert)) || !!rc.texture || !!rc.dehaze
  const dn = denoiseOf(rc, base)
  return {
    denoise: [dn.luma / 100, dn.color / 100],
    fast: rc.denoise?.ai ? 0 : (rc.denoise?.fast ?? 0) / 100,
    gains: [gr * ev, gg * ev, gb * ev],
    headroom,
    wide: space === 1,
    hiKnee: HI_KNEE + HI_KNEE_PULL * Math.min(0, rc.highlights ?? 0) / 100,
    gmax: Math.max(gr, gg, gb) * ev,
    toneLut,
    bands,
    bandCount,
    vib: (rc.vibrance ?? 0) / 100,
    sat: 1 + (rc.saturation ?? 0) / 100,
    wheels,
    focus: rc.focus ? [{ shadows: 2, midtones: 3, highlights: 4 }[rc.focus.range], rc.focus.darken / 100, rc.focus.desat / 100] : [0, 0, 0],
    balance: ((rc.grade?.balance ?? 0) / 100) * 0.25,
    locals,
    localCount: ls.length,
    ...(areas ? { areas } : {}),
    ...(rich.length ? { rich } : {}),
    lsharp,
    ltex,
    lhaze,
    texture: (rc.texture ?? 0) / 100,
    dehaze: (rc.dehaze ?? 0) / 100,
    spots,
    spotCount: sp.length,
    sharpen: (rc.sharpen ?? 0) / 100,
    smask: (rc.sharpenMask ?? 0) / 100,
    clarity: (rc.clarity ?? 0) / 100,
    vignette: v ? [v.amount / 100, (v.midpoint ?? 50) / 100, (v.feather ?? 50) / 100] : [0, 0.5, 0.5],
    detail,
    grain: rc.grain ? [rc.grain.amount / 100, rc.grain.size / 100, rc.grain.roughness / 100] : [0, 0.5, 0.5],
    lens: [(rc.lens?.dist ?? 0) / 100, (rc.lens?.vig ?? 0) / 100, (rc.lens?.caR ?? 0) / 100, (rc.lens?.caB ?? 0) / 100],
    glow: (rc.glow ?? 0) / 100,
    halation: (rc.halation ?? 0) / 100,
    fringe: (rc.fringe ?? 0) / 100,
    flare: [(rc.flare ?? 0) / 100, rc.flareX ?? FLARE_AT[0], rc.flareY ?? FLARE_AT[1]],
    flareSize: flareScale(rc.flareSize)
  }
}

// ---------------------------------------------------------------- local tools (CPU; the shader mirrors these)

/** Blur radii as fractions of the long edge, so preview (2048px) and export (full size) look alike. */
export const SIGMA_SMALL = 0.0004 // sharpen: ~0.8px at 2048, ~2.2px at 5600
export const SIGMA_LARGE = 0.008 // clarity and local blur: ~16px at 2048
export const SIGMA_MED = 0.0018 // texture: ~3.7px at 2048

/** 0..1 weight of radial `i` at pixel (px, py) of a w x h image. */
export function radialMask(p: Prepared, i: number, px: number, py: number, w: number, h: number): number {
  const L = p.locals, o = i * LOCAL_STRIDE
  const long = Math.max(w, h), R = L[o + 2] * long
  // Oval: distance in the radial's own axes, the long one stretched by e.
  const e = Math.max(1, L[o + 11]), ca = Math.cos(L[o + 15]), sa = Math.sin(L[o + 15])
  const dx = px - L[o] * w, dy = py - L[o + 1] * h
  const d = Math.hypot((dx * ca + dy * sa) / (R * e), (-dx * sa + dy * ca) / R)
  const f = L[o + 3]
  const m = f > 0 ? 1 - smooth(1 - f, 1, d) : d <= 1 ? 1 : 0
  return L[o + 4] ? 1 - m : m
}

/** A radial's colour wash as a luminance-neutral RGB offset in display space. */
export function washRgb(hue: number | undefined, colour: number | undefined): [number, number, number] {
  if (!colour) return [0, 0, 0]
  const [r, g, b] = hslToRgb(hue ?? 30, 1, 0.5), l = lum(r, g, b), k = (colour / 100) * 0.35
  return [(r - l) * k, (g - l) * k, (b - l) * k]
}

/** Stop-at-edges masks (edgeMask), one per visible local (undefined = none), all w x h over the whole photo. */
export interface MaskSet { w: number; h: number; layers: (Uint8Array | undefined)[] }

/** Bilinear read of a mask at normalised (nx, ny): texel centres and clamped edges, as the GPU's LINEAR filter. */
function maskAt(m: MaskSet, layer: Uint8Array, nx: number, ny: number): number {
  const fx = Math.min(m.w - 1, Math.max(0, nx * m.w - 0.5)), fy = Math.min(m.h - 1, Math.max(0, ny * m.h - 0.5))
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(m.w - 1, x0 + 1), y1 = Math.min(m.h - 1, y0 + 1), tx = fx - x0, ty = fy - y0
  const a = layer[y0 * m.w + x0] + (layer[y0 * m.w + x1] - layer[y0 * m.w + x0]) * tx
  const b = layer[y1 * m.w + x0] + (layer[y1 * m.w + x1] - layer[y1 * m.w + x0]) * tx
  return (a + (b - a) * ty) / 255
}

/** The match-colour factor of local `i` for linear colour c (1 when match is off). */
function matchW(p: Prepared, i: number, c: ArrayLike<number>): number {
  const L = p.locals, o = i * LOCAL_STRIDE, s = L[o + 19]
  if (!(s > 0)) return 1
  // (a headroom image's values above 1 count as white: the match colour is picked from the clamped sampler)
  const dr = Math.sqrt(clamp01(c[0])) - L[o + 16], dg = Math.sqrt(clamp01(c[1])) - L[o + 17], db = Math.sqrt(clamp01(c[2])) - L[o + 18]
  return Math.exp(-(dr * dr + dg * dg + db * db) / (2 * s * s))
}

/** Final weight of local `i` (the shader's localW): the radial, times the match on the pixel's linear source colour `c`,
 *  times its stop-at-edges mask. Without `c` / `masks` those parts are skipped. */
export function localWeight(p: Prepared, i: number, px: number, py: number, w: number, h: number, c?: ArrayLike<number>, masks?: MaskSet): number {
  let k = radialMask(p, i, px, py, w, h)
  if (k <= 0) return 0
  if (c) k *= matchW(p, i, c)
  const layer = masks?.layers[i]
  if (masks && layer && p.locals[i * LOCAL_STRIDE + 23] > 0.5) k *= maskAt(masks, layer, px / w, py / h)
  return k
}

/** Average linear colour of a small patch around normalised (x, y) of a w x h image: a local's match target. */
export function centreColour(sample: Sampler, w: number, h: number, x: number, y: number): [number, number, number] {
  // A 9x9 grid over about half a percent of the long edge, as the white balance picker: steadies noise and texture.
  const R = Math.max(2, Math.max(w, h) * 0.005), t = new Float32Array(3), acc: [number, number, number] = [0, 0, 0]
  for (let j = -4; j <= 4; j++)
    for (let i = -4; i <= 4; i++) {
      sample(Math.min(w - 1, Math.max(0, x * w + (i / 4) * R)), Math.min(h - 1, Math.max(0, y * h + (j / 4) * R)), t)
      acc[0] += t[0]
      acc[1] += t[1]
      acc[2] += t[2]
    }
  return [acc[0] / 81, acc[1] / 81, acc[2] / 81]
}

/** A W x H photo reduced to about `edge` px on its long side (box-averaged linear RGB, row-major), for whole-photo analysis. */
export interface Grid { w: number; h: number; W: number; H: number; rgb: Float32Array }
export function gridOf(sample: Sampler, W: number, H: number, edge = 256): Grid {
  const k = Math.max(1, Math.max(W, H) / edge)
  const w = Math.max(1, Math.round(W / k)), h = Math.max(1, Math.round(H / k)), sx = W / w, sy = H / h
  // Up to 4x4 samples per cell: enough to average out noise, and the cost stays flat at full size.
  const n = Math.min(4, Math.max(1, Math.ceil(Math.max(sx, sy)))), t = new Float32Array(3), rgb = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          sample((x + (i + 0.5) / n) * sx, (y + (j + 0.5) / n) * sy, t)
          r += t[0]
          g += t[1]
          b += t[2]
        }
      rgb.set([r / (n * n), g / (n * n), b / (n * n)], (y * w + x) * 3)
    }
  return { w, h, W, H, rgb }
}

/** Largest step between neighbouring grid cells (sqrt-space luminance + colour) a stop-at-edges area grows across. */
export const EDGE_STEP = 0.2

/**
 * Stop at edges for local `i`: flood fill from its centre over the cells of `g` where its radial (and match) weight is
 * above 0.02, never across a step above EDGE_STEP between neighbours, then softened by about a cell. The grid's box
 * average is the smoothing: gentle shading (muscle under skin) stays under the step, skin against a dark background or
 * clothing jumps over it. 0..255 per cell, row-major g.w x g.h.
 */
export function edgeMask(p: Prepared, i: number, g: Grid): Uint8Array {
  const am = p.areas?.[i]
  if (am) return areaMask(am, g)
  const { w, h, W, H, rgb } = g, o = i * LOCAL_STRIDE, n = w * h
  const Y = new Float32Array(n), C = new Float32Array(n * 3), open = new Uint8Array(n)
  for (let j = 0; j < n; j++) {
    const c = rgb.subarray(j * 3, j * 3 + 3), r = Math.sqrt(Math.max(0, c[0])), gr = Math.sqrt(Math.max(0, c[1])), b = Math.sqrt(Math.max(0, c[2]))
    const y = lum(r, gr, b)
    Y[j] = y
    C.set([r - y, gr - y, b - y], j * 3)
    open[j] = radialMask(p, i, ((j % w) + 0.5) * (W / w), (Math.floor(j / w) + 0.5) * (H / h), W, H) * matchW(p, i, c) > 0.02 ? 1 : 0
  }
  const step = (a: number, b: number): number => Math.abs(Y[a] - Y[b]) + Math.hypot(C[a * 3] - C[b * 3], C[a * 3 + 1] - C[b * 3 + 1], C[a * 3 + 2] - C[b * 3 + 2])
  const reach = new Float32Array(n), queue = new Int32Array(n)
  const seed = Math.min(h - 1, Math.max(0, Math.floor(p.locals[o + 1] * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(p.locals[o] * w)))
  let head = 0, tail = 0
  queue[tail++] = seed
  reach[seed] = 1
  while (head < tail) {
    const a = queue[head++], x = a % w
    for (const b of [x > 0 ? a - 1 : -1, x < w - 1 ? a + 1 : -1, a - w, a + w]) {
      if (b < 0 || b >= n || reach[b] || !open[b] || step(a, b) > EDGE_STEP) continue
      reach[b] = 1
      queue[tail++] = b
    }
  }
  // soften: a [1 2 1] blur each way
  const tmp = new Float32Array(n), out = new Uint8Array(n)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) tmp[y * w + x] = (reach[y * w + Math.max(0, x - 1)] + 2 * reach[y * w + x] + reach[y * w + Math.min(w - 1, x + 1)]) / 4
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) out[y * w + x] = Math.round(((tmp[Math.max(0, y - 1) * w + x] + 2 * tmp[y * w + x] + tmp[Math.min(h - 1, y + 1) * w + x]) / 4) * 255)
  return out
}

/** Per-pixel modifiers from the radials: linear gain multipliers, a saturation factor, extra clarity, blur mix, colour wash,
 *  and the local tone (contrast, highlights, shadows, -1..1 each, weighted and summed) applied after the grade. */
export interface Mods { gain: [number, number, number]; sat: number; clarity: number; blur: number; wash?: [number, number, number]; tone?: [number, number, number] }
/** `c` (the pixel's linear source colour) and `masks` feed match colour and stop at edges (see localWeight). */
export function localMods(p: Prepared, px: number, py: number, w: number, h: number, m: Mods, c?: ArrayLike<number>, masks?: MaskSet): Mods {
  m.gain[0] = m.gain[1] = m.gain[2] = 1
  m.sat = 1
  m.clarity = 0
  m.blur = 0
  if (!m.wash) m.wash = [0, 0, 0]
  m.wash[0] = m.wash[1] = m.wash[2] = 0
  if (!m.tone) m.tone = [0, 0, 0]
  m.tone[0] = m.tone[1] = m.tone[2] = 0
  const L = p.locals
  for (let i = 0; i < p.localCount; i++) {
    const k = localWeight(p, i, px, py, w, h, c, masks)
    if (k <= 0) continue
    const o = i * LOCAL_STRIDE
    const e = Math.pow(2, L[o + 5] * k)
    const t = (L[o + 6] / 100) * k
    const tn = (L[o + 10] / 100) * k
    const wr = Math.pow(2, 0.9 * t), wg = Math.pow(2, -0.5 * tn), wb = Math.pow(2, -0.9 * t), n = 1 / lum(wr, wg, wb)
    m.gain[0] *= e * wr * n
    m.gain[1] *= e * wg * n
    m.gain[2] *= e * wb * n
    m.sat *= 1 + (L[o + 7] / 100) * k
    m.clarity += (L[o + 8] / 100) * k
    m.blur += (L[o + 9] / 100) * k
    m.wash[0] += L[o + 12] * k
    m.wash[1] += L[o + 13] * k
    m.wash[2] += L[o + 14] * k
    m.tone[0] += L[o + 20] * k
    m.tone[1] += L[o + 21] * k
    m.tone[2] += L[o + 22] * k
  }
  m.blur = Math.min(1, m.blur)
  return m
}

/** Reads linear RGB at image pixel (x, y) into out (the caller clamps to the image). */
export type Sampler = (x: number, y: number, out: Float32Array) => void

export const FILL_SAMPLES = 16
const ringTmp = new Float32Array(3)

/** Spot fix at pixel (px, py) given its current linear colour c (changed in place). Mirrored by the grade shader.
 *  heal: the source pixel, colour-matched; fill: Shepard interpolation from a ring just outside the spot. */
export function spotPixel(p: Prepared, px: number, py: number, w: number, h: number, sample: Sampler, c: Float32Array): void {
  const long = Math.max(w, h), S = p.spots
  for (let i = 0; i < p.spotCount; i++) {
    const o = i * SPOT_STRIDE, R = S[o + 2] * long, cx = S[o] * w, cy = S[o + 1] * h
    // Oval: distance in the spot's own axes, the long one stretched by e.
    const e = Math.max(1, S[o + 6]), ca = Math.cos(S[o + 7]), sa = Math.sin(S[o + 7])
    const dx = px - cx, dy = py - cy
    const d = Math.hypot((dx * ca + dy * sa) / (R * e), (-dx * sa + dy * ca) / R)
    if (d >= 1) continue
    let r = 0, g = 0, b = 0
    if (S[o + 3] > 0.5) {
      let ws = 0
      for (let k = 0; k < FILL_SAMPLES; k++) {
        const a = (k / FILL_SAMPLES) * Math.PI * 2, lu = Math.cos(a) * R * e * 1.15, lv = Math.sin(a) * R * 1.15
        const rx = cx + lu * ca - lv * sa, ry = cy + lu * sa + lv * ca
        const dd = (px - rx) * (px - rx) + (py - ry) * (py - ry) + 1e-3 * R * R
        const wt = 1 / dd
        sample(rx, ry, ringTmp)
        r += ringTmp[0] * wt
        g += ringTmp[1] * wt
        b += ringTmp[2] * wt
        ws += wt
      }
      r /= ws
      g /= ws
      b /= ws
    } else {
      sample(px + (S[o + 4] - S[o]) * w, py + (S[o + 5] - S[o + 1]) * h, ringTmp)
      r = ringTmp[0] * S[o + 8]
      g = ringTmp[1] * S[o + 9]
      b = ringTmp[2] * S[o + 10]
    }
    const k = 1 - smooth(S[o + 3] > 0.5 ? 0.75 : 0.6, 1, d)
    c[0] += (r - c[0]) * k
    c[1] += (g - c[1]) * k
    c[2] += (b - c[2]) * k
    return
  }
}

/**
 * Finds a heal source for a spot: around it, the patch whose surroundings best match the spot's own surroundings
 * (so wall heals from wall, not from hair beside it), preferring calm patches; then the colour gain that matches the
 * copied patch to where it lands. `sample` reads linear RGB at image pixels of a w x h image.
 */
export function planSpot(sp: { x: number; y: number; r: number; sx?: number; sy?: number; e?: number; a?: number }, w: number, h: number, sample: Sampler, keepSource = false): { sx: number; sy: number; g: [number, number, number] } {
  const long = Math.max(w, h), R = Math.max(1.5, sp.r * long), cx = sp.x * w, cy = sp.y * h
  const t = new Float32Array(3)
  // Points in the spot's own (oval) shape: (u, v) on the unit circle -> image pixels around (x, y).
  const E = Math.max(1, sp.e ?? 1), an = ((sp.a ?? 0) * Math.PI) / 180, ca = Math.cos(an), sa = Math.sin(an)
  const at = (x: number, y: number, u: number, v: number): [number, number] => [x + u * R * E * ca - v * R * sa, y + u * R * E * sa + v * R * ca]
  const RING = 24
  const ring = (x: number, y: number): Float32Array => {
    const v = new Float32Array(RING * 2 * 3)
    for (let j = 0; j < 2; j++)
      for (let k = 0; k < RING; k++) {
        const a = (k / RING) * Math.PI * 2, s = j ? 1.6 : 1.15
        const [qx, qy] = at(x, y, Math.cos(a) * s, Math.sin(a) * s)
        sample(Math.min(w - 1, Math.max(0, qx)), Math.min(h - 1, Math.max(0, qy)), t)
        v.set([Math.sqrt(t[0]), Math.sqrt(t[1]), Math.sqrt(t[2])], (j * RING + k) * 3)
      }
    return v
  }
  const busy = (x: number, y: number): number => {
    let s = 0, s2 = 0
    const n = 13
    for (let k = 0; k < n; k++) {
      const a = k * 2.399963, rr = 0.85 * Math.sqrt((k + 0.5) / n)
      const [qx, qy] = at(x, y, Math.cos(a) * rr, Math.sin(a) * rr)
      sample(qx, qy, t)
      const l = Math.sqrt(lum(t[0], t[1], t[2]))
      s += l
      s2 += l * l
    }
    return Math.sqrt(Math.max(0, s2 / n - (s / n) * (s / n)))
  }
  const target = ring(cx, cy)
  const side = at(cx, cy, 0, 2.4)
  let best = { x: sp.sx !== undefined ? sp.sx * w : side[0], y: sp.sy !== undefined ? sp.sy * h : side[1], cost: Infinity }
  if (!keepSource) {
    const m = R * E * 1.7
    // Candidates on growing ovals of the spot's own shape: an oval's source sits beside it, never overlapping.
    for (const dist of [2.2, 3, 4, 5.5])
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2, [x, y] = at(cx, cy, Math.cos(a) * dist, Math.sin(a) * dist)
        if (x < m || y < m || x > w - m || y > h - m) continue
        const c = ring(x, y)
        let e = 0
        for (let i = 0; i < c.length; i++) e += Math.abs(c[i] - target[i])
        const cost = e / c.length + busy(x, y) * 1.5 + dist * 0.004
        if (cost < best.cost) best = { x, y, cost }
      }
  }
  // Colour match: ratio of the inner rings' linear means (target / source).
  const mean = (x: number, y: number): [number, number, number] => {
    const acc = [0, 0, 0]
    for (let k = 0; k < RING; k++) {
      const a = (k / RING) * Math.PI * 2, [qx, qy] = at(x, y, Math.cos(a) * 1.15, Math.sin(a) * 1.15)
      sample(Math.min(w - 1, Math.max(0, qx)), Math.min(h - 1, Math.max(0, qy)), t)
      acc[0] += t[0]
      acc[1] += t[1]
      acc[2] += t[2]
    }
    return [acc[0] / RING, acc[1] / RING, acc[2] / RING]
  }
  const a = mean(cx, cy), b = mean(best.x, best.y)
  // Trust the colour match only as far as the surroundings matched (a spot on an edge has a mixed ring, and a big
  // correction there just paints a blob), and never by much.
  const trust = keepSource || !Number.isFinite(best.cost) ? 0.6 : Math.max(0, Math.min(1, 1 - best.cost * 8))
  const g = [0, 1, 2].map((i) => {
    const ratio = Math.min(1.33, Math.max(0.75, (a[i] + 1e-4) / (b[i] + 1e-4)))
    return 1 + (ratio - 1) * trust
  }) as [number, number, number]
  return { sx: Math.min(1, Math.max(0, best.x / w)), sy: Math.min(1, Math.max(0, best.y / h)), g }
}

/**
 * Snaps an approximate spot onto the blemish near it: within a window around (x, y), the small round area that differs
 * most from the ring around it (a difference-of-means blob detector, at a few sizes), resized to fit. Vision models give
 * positions to within a few percent; marks are often under one percent of the frame. Returns the spot unchanged when
 * nothing nearby stands out. Also says whether the spot's surroundings are busy (fill would smear: heal instead).
 */
/** (found: a mark stood out near the given position; AI spots without one are dropped.) */
export function snapSpot(sp: { x: number; y: number; r: number }, w: number, h: number, sample: Sampler, reach = 0.035): { x: number; y: number; r: number; busy: boolean; found: boolean } {
  const long = Math.max(w, h), t = new Float32Array(3)
  const R0 = Math.max(2, sp.r * long), win = Math.max(R0 * 3, reach * long)
  const cx = sp.x * w, cy = sp.y * h
  // A box-averaged luminance grid around the spot: averaging over cells removes sensor noise, which would otherwise
  // swamp a small mark (and make plain wall look "busy").
  const cell = Math.max(1, Math.round(R0 / 4))
  const half = win + R0 * 1.5 * 2.4
  const x0 = cx - half, y0 = cy - half, n = Math.ceil((2 * half) / cell)
  const map = new Float32Array(n * n)
  const stride = cell > 4 ? 2 : 1
  for (let gy = 0; gy < n; gy++)
    for (let gx = 0; gx < n; gx++) {
      let acc = 0, cnt = 0
      for (let yy = 0; yy < cell; yy += stride)
        for (let xx = 0; xx < cell; xx += stride) {
          const px = x0 + gx * cell + xx, py = y0 + gy * cell + yy
          sample(Math.min(w - 1, Math.max(0, px)), Math.min(h - 1, Math.max(0, py)), t)
          acc += Math.sqrt(lum(t[0], t[1], t[2]))
          cnt++
        }
      map[gy * n + gx] = acc / cnt
    }
  // disc mean and ring (1.5..2.2 r) mean / sd at grid position (gx, gy), radius r in cells
  const stats = (gx: number, gy: number, r: number): { disc: number; ring: number; sd: number } => {
    let ds = 0, dn = 0, rs = 0, rs2 = 0, rn = 0
    const R = Math.ceil(r * 2.2)
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const x = gx + dx, y = gy + dy
        if (x < 0 || y < 0 || x >= n || y >= n) continue
        const d = Math.hypot(dx, dy), v = map[y * n + x]
        if (d <= r * 0.8) {
          ds += v
          dn++
        } else if (d >= r * 1.5 && d <= r * 2.2) {
          rs += v
          rs2 += v * v
          rn++
        }
      }
    const ring = rn ? rs / rn : 0
    return { disc: dn ? ds / dn : ring, ring, sd: rn ? Math.sqrt(Math.max(0, rs2 / rn - ring * ring)) : 1 }
  }
  const toGrid = (v: number, o: number): number => (v - o) / cell
  const gcx = toGrid(cx, x0), gcy = toGrid(cy, y0), gwin = win / cell
  let best = { gx: gcx, gy: gcy, r: R0 / cell, score: 0 }
  for (const k of [0.6, 1, 1.5]) {
    const r = Math.max(1, (R0 * k) / cell)
    for (let gy = Math.max(0, Math.floor(gcy - gwin)); gy <= Math.min(n - 1, Math.ceil(gcy + gwin)); gy++)
      for (let gx = Math.max(0, Math.floor(gcx - gwin)); gx <= Math.min(n - 1, Math.ceil(gcx + gwin)); gx++) {
        if ((gx - gcx) ** 2 + (gy - gcy) ** 2 > gwin * gwin) continue
        const px = x0 + (gx + 0.5) * cell, py = y0 + (gy + 0.5) * cell
        if (px < 0 || py < 0 || px >= w || py >= h) continue
        const st = stats(gx, gy, r)
        // How much the disc stands out from a calm ring: a mark on a wall scores high, an edge or hair does not.
        const score = Math.abs(st.disc - st.ring) / (0.008 + st.sd)
        if (score > best.score) best = { gx, gy, r, score }
      }
  }
  const found = best.score > 2
  const fin = stats(Math.round(found ? best.gx : gcx), Math.round(found ? best.gy : gcy), found ? best.r : R0 / cell)
  const px = found ? x0 + (best.gx + 0.5) * cell : cx, py = found ? y0 + (best.gy + 0.5) * cell : cy
  const rPx = found ? best.r * cell * 1.4 : R0
  return { x: px / w, y: py / h, r: Math.min(0.08, Math.max(0.003, rPx / long)), busy: fin.sd > 0.03, found }
}

/** Dodge (white = lighten) and burn (white = darken) masks as two SVGs of the same strokes, sized W x H pixels. The
 *  renderer rasterises them in the browser, export with librsvg: one definition, so preview and export agree. */
export function strokeSvgs(strokes: Stroke[] | undefined, W: number, H: number): { dodge: string; burn: string } {
  const long = Math.max(W, H)
  const svg = (sign: 1 | -1): string => {
    let body = ''
    let n = 0
    for (const s of strokes ?? []) {
      if (s.off || Math.sign(s.amount) !== sign) continue
      const width = Math.max(1, 2 * s.r * long)
      const blur = Math.max(0.01, s.r * long * ((s.soft ?? 60) / 100) * 0.6)
      // The blur's region is the whole mask: one sized to the stroke's box would be empty for a straight horizontal or
      // vertical drag, or a tap (a box with no height or width), and the stroke would vanish.
      body += `<filter id="f${n}" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="${blur.toFixed(2)}"/></filter>`
      // Each path adds onto the mask (plus-lighter), so going over an area again builds the effect up.
      for (const p of [s.pts, ...(s.more ?? [])]) {
        const pts = p.length === 1 ? [p[0], p[0]] : p
        body += `<polyline filter="url(#f${n})" style="mix-blend-mode:plus-lighter" fill="none" stroke="#fff" stroke-opacity="${(Math.abs(s.amount) / 100 / DB_STACK).toFixed(4)}" stroke-width="${width.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" points="${pts.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(' ')}"/>`
      }
      n++
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#000"/>${body}</svg>`
  }
  return { dodge: svg(1), burn: svg(-1) }
}

/** Halation's colour: the red-orange of light scattered back through film's red layer. */
export const HALATION: [number, number, number] = [1, 0.32, 0.08]
/** Halation's source: the parts brighter than this (max channel, display space) are blurred into its halo. */
export const HALATION_HI = 0.75

/** Ghost discs on the line from the light through the frame's centre: position along it (1 = the centre), radius (in
 *  frame heights), colour. */
export const FLARE_GHOSTS: [number, number, [number, number, number]][] = [
  [0.55, 0.035, [0.45, 0.85, 0.5]], [1.35, 0.05, [0.85, 0.5, 0.9]], [1.7, 0.08, [0.45, 0.6, 1]], [2.05, 0.03, [1, 0.75, 0.35]]
]

/**
 * Lens flare light (screen-blended, before its amount) at final-frame position (x, y), 0..1 y down, for a frame `aspect`
 * (width / height) with the light at (lx, ly): a warm glow, a faint horizontal streak and a few coloured ghosts. In frame
 * units, so it looks the same at any size and in every tile. Mirrored by the final shader.
 */
/** The flare's Size setting (0..100, 50 = as drawn) as a multiplier on its radii: 0.5x to 2x. */
export const flareScale = (size = 50): number => Math.pow(2, (size - 50) / 50)

export function flareLight(x: number, y: number, aspect: number, lx: number, ly: number, size = 1): [number, number, number] {
  const dx = ((x - lx) * aspect) / size, dy = (y - ly) / size, d2 = dx * dx + dy * dy
  const core = Math.exp(-d2 / (2 * 0.05 * 0.05)) + 0.35 * Math.exp(-Math.sqrt(d2) / 0.25)
  const streak = 0.3 * Math.exp(-(dy * dy) / (2 * 0.006 * 0.006)) * Math.exp(-Math.abs(dx) / 0.5)
  let r = (core + streak) * 1, g = (core + streak) * 0.82, b = (core + streak) * 0.6
  for (const [t, rad, col] of FLARE_GHOSTS) {
    const gx = ((x - (lx + (0.5 - lx) * t)) * aspect) / size, gy = (y - (ly + (0.5 - ly) * t)) / size, gd = Math.sqrt(gx * gx + gy * gy)
    const k = 0.14 * (1 - smooth(rad * 0.7, rad, gd))
    r += col[0] * k
    g += col[1] * k
    b += col[2] * k
  }
  return [r, g, b]
}

/** Source pixels the fringe reads beyond a pixel (add to the tile apron, as nrReach in gl.ts). The final shader pulls red in
 *  and pushes blue out by fringe * 0.008 * r^2 of the distance from the frame's centre (r^2 = 1 at the corners). */
export function fringeReach(p: Prepared, long: number): number {
  return p.fringe > 0 ? Math.ceil(p.fringe * 0.004 * long * 1.5) + 2 : 0
}

/** Source pixels the fringe correction reads beyond a tile: the channels move by up to LENS_CA * 0.5 of the width at the edge. */
export function lensReach(p: Prepared, long: number): number {
  return p.lens[2] || p.lens[3] ? Math.ceil(Math.max(Math.abs(p.lens[2]), Math.abs(p.lens[3])) * LENS_CA * 0.5 * long) + 2 : 0
}

/** Whether texture is on anywhere (the photo or an area): the final pass then needs the medium blur. */
export const hasTexture = (p: Prepared): boolean => p.texture !== 0 || p.ltex.some((v) => v !== 0)
/** Source pixels the medium blur (texture) reads beyond a tile (add to the tile apron). */
export function textureReach(p: Prepared, long: number): number {
  return hasTexture(p) ? Math.ceil(3 * SIGMA_MED * long) + 2 : 0
}

// ---------------------------------------------------------------- film grain (the shader mirrors these)

/** Integer hash (PCG): the same bits in the shader (uint) and here (Math.imul, >>> 0). */
export function pcg(v: number): number {
  const s = (Math.imul(v, 747796405) + 2891336453) >>> 0
  const w = Math.imul((s >>> ((s >>> 28) + 4)) ^ s, 277803737) >>> 0
  return ((w >>> 22) ^ w) >>> 0
}
/** A grain cell's random value, -1..1, from its integer coordinates (24 bits, so it is exact in a float32 too). */
export const cellNoise = (ix: number, iy: number): number => ((pcg((ix >>> 0) + pcg(iy >>> 0)) >>> 8) / 16777216) * 2 - 1
/** Grain cell size as a share of the output's long edge: 2.5 px to 8 px at 2048, whatever the real output size. */
export const grainCell = (size: number): number => 0.0012 + 0.0028 * size
/** Smooth value noise at a position given in cell units. */
function valueNoise(x: number, y: number): number {
  const fx = Math.floor(x), fy = Math.floor(y)
  const tx = smooth(0, 1, x - fx), ty = smooth(0, 1, y - fy)
  const a = cellNoise(fx, fy), b = cellNoise(fx + 1, fy), c = cellNoise(fx, fy + 1), d = cellNoise(fx + 1, fy + 1)
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty
}
/**
 * Grain (-1..1ish, zero mean) at a whole-output position. `u`, `v` are in long-edge units (output pixels / the output's
 * long edge, y down), so the pattern is the same at any output size and in every tile. Two octaves; roughness mixes the finer one.
 */
export function grainNoise(u: number, v: number, size: number, roughness: number): number {
  const k = 1 / grainCell(size)
  const w = 0.6 * roughness
  return (valueNoise(u * k, v * k) * (1 - w) + valueNoise(u * k * 2 + 17.3, v * k * 2 + 5.1) * w) * 1.7
}
/** How strongly grain shows at a display-space luminance: full in the midtones, a third in deep shadows and highlights. */
export const grainWeight = (y: number): number => 0.33 + 0.67 * (1 - (2 * y - 1) * (2 * y - 1))

/** Detail (sharpen, clarity, local blur, glow, halation) from the blurred copies, then the flare and the vignette. `bs`/`bl`
 *  may be null without detail; `hl` is the large blur of only the highlights (above HALATION_HI), for halation.
 *  `aspect` = the final frame's width / height (for the flare). The fringe needs neighbouring pixels of the graded image,
 *  so it is the GPU's alone. */
export function finishPixel(p: Prepared, nx: number, ny: number, d: Float32Array, bs: Float32Array | null, bl: Float32Array | null, m: Mods, aspect = 1, hl: Float32Array | null = null, outLong = 0): void {
  let r = d[0], g = d[1], b = d[2]
  if (bs && bl) {
    const y = lum(r, g, b), mid = 1 - (2 * y - 1) * (2 * y - 1)
    const sa = p.sharpen * 1.5, cl = (p.clarity + m.clarity) * 0.8 * mid
    r += sa * (r - bs[0]) + cl * (r - bl[0])
    g += sa * (g - bs[1]) + cl * (g - bl[1])
    b += sa * (b - bs[2]) + cl * (b - bl[2])
    if (m.blur > 0) {
      r += (bl[0] - r) * m.blur
      g += (bl[1] - g) * m.blur
      b += (bl[2] - b) * m.blur
    }
    if (p.glow > 0) {
      // Bloom: screen the large blur back in, weighted to its bright parts, so highlights bleed soft light.
      const k = p.glow * smooth(0.45, 0.95, lum(bl[0], bl[1], bl[2])) * 0.9
      r = 1 - (1 - r) * (1 - clamp01(bl[0]) * k)
      g = 1 - (1 - g) * (1 - clamp01(bl[1]) * k)
      b = 1 - (1 - b) * (1 - clamp01(bl[2]) * k)
    }
    if (p.halation > 0 && hl) {
      // Halation: the highlights' halo screened back in red-orange (it sits around them; inside they are white already).
      const k = p.halation * clamp01(lum(hl[0], hl[1], hl[2]) * 3)

      r = 1 - (1 - r) * (1 - HALATION[0] * k)
      g = 1 - (1 - g) * (1 - HALATION[1] * k)
      b = 1 - (1 - b) * (1 - HALATION[2] * k)
    }
  }
  if (p.flare[0] > 0) {
    const f = flareLight(nx, ny, aspect, p.flare[1], p.flare[2], p.flareSize), k = p.flare[0]
    r = 1 - (1 - r) * (1 - clamp01(f[0] * k))
    g = 1 - (1 - g) * (1 - clamp01(f[1] * k))
    b = 1 - (1 - b) * (1 - clamp01(f[2] * k))
  }
  const va = p.vignette[0]
  if (va) {
    // Elliptical with the frame, like Lightroom's: 0 at the centre, 1 at the corners' circle.
    const dx = (nx - 0.5) * 2, dy = (ny - 0.5) * 2
    const rr = Math.sqrt((dx * dx + dy * dy) / 2)
    const e = smooth(p.vignette[1], Math.min(1.4, p.vignette[1] + Math.max(0.05, p.vignette[2])), rr)
    if (va < 0) {
      const f = 1 + va * e
      r *= f
      g *= f
      b *= f
    } else {
      r += (1 - r) * va * e
      g += (1 - g) * va * e
      b += (1 - b) * va * e
    }
  }
  if (p.grain[0] > 0 && outLong > 0) {
    // Film grain, last: in long-edge units from the whole output's position (`outLong` = its long edge in pixels).
    const u = nx * (aspect >= 1 ? 1 : aspect), v = ny * (aspect >= 1 ? 1 / aspect : 1)
    const gn = grainNoise(u, v, p.grain[1], p.grain[2]) * p.grain[0] * 0.12 * grainWeight(lum(r, g, b))
    r += gn
    g += gn
    b += gn
  }
  if (p.wide) gamutFit(r, g, b, d)
  else {
    d[0] = clamp01(r)
    d[1] = clamp01(g)
    d[2] = clamp01(b)
  }
}

/** Linear (after the shoulder, 0..1) -> toned display value, at 16-bit steps: linearToSrgb + the tone LUT in one lookup.
 *  Built lazily, only for full-size CPU work. The shader computes the same thing directly. */
const LIN_STEPS = 65535
function linToTone(p: Prepared): Float32Array[] {
  if (p.linLut) return p.linLut
  const rows = [0, 1, 2].map((c) => {
    // a row equal to the one before (no channel curves) is shared
    for (let k = 0; k < c; k++) if (p.toneLut.subarray(k * TONE_LUT_SIZE, (k + 1) * TONE_LUT_SIZE).every((v, i) => v === p.toneLut[c * TONE_LUT_SIZE + i])) return k
    return c
  })
  const lut: Float32Array[] = []
  rows.forEach((k, c) => {
    if (k < c) return void (lut[c] = lut[k]!)
    const l = (lut[c] = new Float32Array(LIN_STEPS + 1))
    for (let i = 0; i <= LIN_STEPS; i++) l[i] = p.toneLut[c * TONE_LUT_SIZE + Math.round(clamp01(linearToSrgb(i / LIN_STEPS)) * (TONE_LUT_SIZE - 1))]
  })
  return (p.linLut = lut)
}
// soft shoulder above 0.8 so highlights roll off instead of clipping hard
const shoulder = (v: number): number => (v <= 0 ? 0 : v < 0.8 ? v : 0.8 + 0.2 * (1 - Math.exp(-(v - 0.8) / 0.2)))

// ---- Wide gamut (plan step 13): a RAW's working image is linear Rec.2020, the grade runs in sRGB terms
/** Linear Rec.2020 -> linear sRGB (D65), row-major. Colours outside sRGB come out with negative channels; they are kept. */
export const REC2020_TO_SRGB = [1.660491, -0.587641, -0.072850, -0.124550, 1.132900, -0.008349, -0.018151, -0.100579, 1.118730] as const
/** Linear sRGB -> linear Rec.2020 (D65), row-major (the inverse of the above; the decoder bakes the same one into its matrix). */
export const SRGB_TO_REC2020 = [0.627404, 0.329283, 0.043313, 0.069097, 0.919540, 0.011362, 0.016391, 0.088013, 0.895595] as const
/** Linear sRGB -> linear Display P3 (both D65), row-major. */
export const P3_FROM_SRGB = [0.8224621, 0.177538, 0, 0.0331941, 0.9668058, 0, 0.0170827, 0.0723974, 0.9105199] as const
/** The least chroma kept when squeezing a wide colour into sRGB (so widening back never divides by ~0 near black). */
export const WIDE_KMIN = 0.2
const mat = (m: readonly number[], r: number, g: number, b: number, o: Float32Array): void => {
  o[0] = m[0]! * r + m[1]! * g + m[2]! * b
  o[1] = m[3]! * r + m[4]! * g + m[5]! * b
  o[2] = m[6]! * r + m[7]! * g + m[8]! * b
}
/** Linear Rec.2020 -> linear sRGB into `o`, unclipped. */
export const rec2020ToSrgb = (r: number, g: number, b: number, o: Float32Array): void => mat(REC2020_TO_SRGB, r, g, b, o)
/** Linear sRGB -> linear Rec.2020 into `o`. */
export const srgbToRec2020 = (r: number, g: number, b: number, o: Float32Array): void => mat(SRGB_TO_REC2020, r, g, b, o)
/** Linear sRGB -> linear Display P3 into `o`. */
export const srgbToP3 = (r: number, g: number, b: number, o: Float32Array): void => mat(P3_FROM_SRGB, r, g, b, o)
const sgn = (v: number): number => (v < 0 ? -1 : 1)
/** sRGB transfer curve both ways, sign-preserving (a wide colour's negative channel keeps its sign). */
export const encodeSigned = (v: number): number => sgn(v) * linearToSrgb(Math.abs(v))
export const decodeSigned = (v: number): number => sgn(v) * srgbToLinear(Math.abs(v))
/**
 * Brings a display colour (encoded, maybe outside 0..1) into 0..1 by moving it straight toward its own grey until every
 * channel fits: the hue and lightness stay, only the chroma that does not fit goes. A colour already inside is untouched.
 * The shader's `outGamut` is the same. Returns the result in `o`.
 */
export function gamutFit(r: number, g: number, b: number, o: Float32Array | Float64Array, i = 0): void {
  const y = clamp01(lum(r, g, b))
  let t = 1
  for (const c of [r, g, b]) {
    if (c > 1) t = Math.min(t, (1 - y) / (c - y))
    else if (c < 0) t = Math.min(t, y / (y - c))
  }
  o[i] = clamp01(y + (r - y) * t)
  o[i + 1] = clamp01(y + (g - y) * t)
  o[i + 2] = clamp01(y + (b - y) * t)
}

/** Where the headroom shoulder starts, and how far a full negative Highlights pulls it down (0.8 -> 0.4). */
export const HI_KNEE = 0.8
export const HI_KNEE_PULL = 0.4
/**
 * The shoulder for an image with headroom (values above 1): identity up to `knee`, then an extended-Reinhard roll-off that
 * is monotonic, keeps the slope at the knee and lands exactly on 1 at `vmax` (the largest value the image can hold after
 * the gains). Above `vmax` it is held at 1. The shader's `shH` is the same formula.
 */
export function headroomShoulder(v: number, knee: number, vmax: number): number {
  if (v <= knee) return v < 0 ? 0 : v
  const s = 1 - knee, lw = Math.max(1, (vmax - knee) / s), t = (v - knee) / s
  return Math.min(1, knee + (s * (t + (t * t) / (lw * lw))) / (1 + t))
}
/**
 * Values above white only exist where the decoder rebuilt clipped channels, and their colour is a guess (often a tint:
 * a clipped window comes out pink). So above HI_NEUTRAL[0] the pixel is pulled toward its own luminance, fully by
 * HI_NEUTRAL[1] (largest channel, working-image units): detail stays, the cast goes. Headroom images only, before the gains.
 */
export const HI_NEUTRAL: [number, number] = [1, 1.75]
const shoulderOf = (p: Prepared, v: number): number => (p.headroom > 1 ? headroomShoulder(v, p.hiKnee, p.headroom * p.gmax) : shoulder(v))
const hsl = new Float64Array(3)
const rgb = new Float64Array(3)

/** One pixel, linear in, display-space out (0..1). Mirrored step for step by the fragment shader (renderer/src/grade/gl.ts). */
export function applyPixel(p: Prepared, r: number, g: number, b: number, out: Float32Array, o: number, m?: Mods): void {
  const L = linToTone(p)
  const gm = m?.gain, satMul = m?.sat ?? 1
  // wide gamut: toward the same luminance until nothing is negative; kw is the chroma left (the shader's `kw`)
  let kw = 1
  if (p.wide) {
    const mn = Math.min(r, g, b)
    if (mn < 0) {
      const n = Math.max(lum(r, g, b), 0)
      kw = Math.max(n / (n - mn), WIDE_KMIN)
      r = Math.max(n + (r - n) * kw, 0)
      g = Math.max(n + (g - n) * kw, 0)
      b = Math.max(n + (b - n) * kw, 0)
    }
  }
  if (p.headroom > 1) {
    const mx = Math.max(r, g, b)
    if (mx > HI_NEUTRAL[0]) {
      const k = smooth(HI_NEUTRAL[0], HI_NEUTRAL[1], mx), y = lum(r, g, b)
      r += (y - r) * k
      g += (y - g) * k
      b += (y - b) * k
    }
  }
  r = L[0]![Math.round(shoulderOf(p, r * p.gains[0] * (gm ? gm[0] : 1)) * LIN_STEPS)]!
  g = L[1]![Math.round(shoulderOf(p, g * p.gains[1] * (gm ? gm[1] : 1)) * LIN_STEPS)]!
  b = L[2]![Math.round(shoulderOf(p, b * p.gains[2] * (gm ? gm[2] : 1)) * LIN_STEPS)]!
  if (p.bandCount || p.vib || p.sat !== 1 || satMul !== 1) {
    rgbToHslInto(r, g, b, hsl)
    let h = hsl[0], s = hsl[1], l = hsl[2]
    let dh = 0, ds = 0, dl = 0
    for (let i = 0; i < p.bandCount; i++) {
      const w = Math.max(0, 1 - hueDist(h, p.bands[i * 4]) / 45)
      const ww = w * w * (3 - 2 * w)
      dh += p.bands[i * 4 + 1] * ww
      ds += p.bands[i * 4 + 2] * ww
      dl += p.bands[i * 4 + 3] * ww
    }
    h += dh * 0.5
    s *= 1 + ds / 100
    l = clamp01(l + (dl / 100) * 0.25 * Math.min(1, s * 2) * (1 - Math.abs(2 * l - 1)))
    const skin = Math.max(0, 1 - hueDist(h, 25) / 35)
    s *= 1 + p.vib * (1 - clamp01(s)) * (1 - 0.6 * skin)
    s = clamp01(s * p.sat * satMul)
    hslToRgbInto(h, s, l, rgb)
    r = rgb[0]
    g = rgb[1]
    b = rgb[2]
  }
  const y = lum(r, g, b) - p.balance
  const ms = 1 - smooth(0, 0.5, y), mh = smooth(0.5, 1, y), mm = 1 - ms - mh
  const w = p.wheels, wa = m?.wash
  r = clamp01(r + w[0] * ms + w[3] * mm + w[6] * mh)
  g = clamp01(g + w[1] * ms + w[4] * mm + w[7] * mh)
  b = clamp01(b + w[2] * ms + w[5] * mm + w[8] * mh)
  const fm = p.focus[0]
  if (fm) {
    // Tonal focus: outside the kept range, toward grey (desat) and darker (darken); 100/100 = the eye preview.
    const fw = fm === 2 ? ms : fm === 3 ? mm : mh, l = lum(r, g, b), d = p.focus[2], k = 1 - 0.78 * p.focus[1]
    const tr = (r + (l - r) * d) * k, tg = (g + (l - g) * d) * k, tb = (b + (l - b) * d) * k
    r = tr + (r - tr) * fw
    g = tg + (g - tg) * fw
    b = tb + (b - tb) * fw
  }
  const lt = m?.tone
  if (lt && (lt[0] || lt[1] || lt[2])) {
    // Local tone: the tone sliders' curves on the luminance, added back to every channel so the colour stays put.
    const l = lum(r, g, b), dl = localTone(l, lt[0], lt[1], lt[2]) - l
    r += dl
    g += dl
    b += dl
  }
  r = clamp01(r + (wa ? wa[0] : 0))
  g = clamp01(g + (wa ? wa[1] : 0))
  b = clamp01(b + (wa ? wa[2] : 0))
  if (kw < 1) {
    const y = lum(r, g, b)
    r = y + (r - y) / kw
    g = y + (g - y) / kw
    b = y + (b - y) / kw
  }
  out[o] = r
  out[o + 1] = g
  out[o + 2] = b
}

function rgbToHslInto(r: number, g: number, b: number, o: Float64Array): void {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2
  if (mx - mn < 1e-6) {
    o[0] = 0
    o[1] = 0
    o[2] = l
    return
  }
  const d = mx - mn
  o[0] = (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60
  o[1] = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  o[2] = l
}
function hue2(p: number, q: number, t: number): number {
  t -= Math.floor(t)
  return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p
}
function hslToRgbInto(h: number, s: number, l: number, o: Float64Array): void {
  if (s <= 0) {
    o[0] = o[1] = o[2] = l
    return
  }
  h = (((h % 360) + 360) % 360) / 360
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
  o[0] = hue2(p, q, h + 1 / 3)
  o[1] = hue2(p, q, h)
  o[2] = hue2(p, q, h - 1 / 3)
}

/** Interleaved linear RGB floats -> display-space RGB floats 0..1. */
export function render(lin: Float32Array, rc: Recipe, base: Base = BASE_JPEG): Float32Array {
  const p = prepare(rc, base), out = new Float32Array(lin.length)
  for (let i = 0; i < lin.length; i += 3) applyPixel(p, lin[i], lin[i + 1], lin[i + 2], out, i)
  return out
}

// ---------------------------------------------------------------- analysis (auto grade, AI context, match look)

export interface GradeStats {
  lumPct: Record<'p1' | 'p5' | 'p25' | 'p50' | 'p75' | 'p95' | 'p99', number> // display-space luminance percentiles (as decoded, before the base)
  logMeanLin: number // log2 geometric mean of linear luminance (trimmed)
  meanRGB: [number, number, number] // trimmed linear mean (grey-world)
  clipHigh: number // share of pixels with a channel at the top
  castHint: 'cool/blue' | 'warm/orange' | 'neutral-ish'
}

export function analyse(lin: Float32Array): GradeStats {
  const n = lin.length / 3, L = new Float32Array(n)
  let sr = 0, sg = 0, sb = 0, sc = 0, lsum = 0, hi = 0
  for (let i = 0, j = 0; j < n; i += 3, j++) {
    const r = lin[i], g = lin[i + 1], b = lin[i + 2], y = lum(r, g, b)
    L[j] = y
    if (Math.max(r, g, b) > 0.97) hi++
    if (y > 0.002 && y < 0.8) {
      sr += r
      sg += g
      sb += b
      sc++
      lsum += Math.log2(y)
    }
  }
  L.sort()
  const pct = (q: number): number => +linearToSrgb(L[Math.min(n - 1, Math.floor(q * n))]).toFixed(3)
  const meanRGB: [number, number, number] = sc ? [sr / sc, sg / sc, sb / sc] : [0.18, 0.18, 0.18]
  const rb = Math.log2(meanRGB[0] / meanRGB[2])
  return {
    lumPct: { p1: pct(0.01), p5: pct(0.05), p25: pct(0.25), p50: pct(0.5), p75: pct(0.75), p95: pct(0.95), p99: pct(0.99) },
    logMeanLin: sc ? lsum / sc : Math.log2(0.18),
    meanRGB,
    clipHigh: +(hi / n).toFixed(4),
    castHint: rb < -0.15 ? 'cool/blue' : rb > 0.6 ? 'warm/orange' : 'neutral-ish'
  }
}

const clampR = (v: number, lo = -100, hi = 100): number => Math.max(lo, Math.min(hi, Math.round(v)))

/** Algorithmic baseline: grey-world WB biased a little warm, exposure toward mid-grey, soft contrast. */
export function autoRecipe(s: GradeStats, base: Base): Recipe {
  const [r, g, b] = s.meanRGB
  const tt = gainsToTempTint(g / r, 1, g / b)
  const exp = Math.log2(0.18 / Math.pow(2, s.logMeanLin)) * 0.7 - base.ev
  return sanitize({
    exposure: +Math.max(-2, Math.min(2, exp)).toFixed(2),
    // Only part of the grey-world correction: a full one turns coloured-light scenes grey, and grey-world over-reads tint.
    temp: clampR(tt.temp * 0.85 + 12),
    tint: clampR(tt.tint * 0.5, -40, 40),
    shadows: 15,
    highlights: s.clipHigh > 0.01 ? -30 : -10,
    reason: 'Auto: neutralised the colour cast, a touch warm; exposure toward mid-grey.'
  })
}

/** Match look: keep the hero's creative look, solve exposure + WB per photo so brightness and colour land on the hero's. */
export function matchRecipe(hero: Recipe, heroS: GradeStats, tgtS: GradeStats): Recipe {
  const [hr, hg, hb] = wbGains(hero.temp, hero.tint)
  const h = heroS.meanRGB, t = tgtS.meanRGB
  const tt = gainsToTempTint((hr * h[0]) / t[0], (hg * h[1]) / t[1], (hb * h[2]) / t[2])
  const exposure = (hero.exposure ?? 0) + (heroS.logMeanLin - tgtS.logMeanLin) * 0.85
  return sanitize({ ...hero, exposure: +exposure.toFixed(2), temp: clampR(tt.temp), tint: clampR(tt.tint), reason: hero.reason })
}

/** A recipe in plain words, one line per change (the info panel, and the note written into exported files). */
export function summarize(rc: Recipe): string[] {
  const out: string[] = []
  const sg = (v: number, d = 0): string => `${v > 0 ? '+' : ''}${v.toFixed(d)}`
  const names: [keyof Recipe, string][] = [
    ['temp', 'Temp'], ['tint', 'Tint'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'],
    ['blacks', 'Blacks'], ['vibrance', 'Vibrance'], ['saturation', 'Saturation'], ['sharpen', 'Sharpen'], ['clarity', 'Clarity'], ['glow', 'Glow'],
    ['halation', 'Halation'], ['fringe', 'Fringe'], ['flare', 'Lens flare']

  ]
  if (rc.exposure) out.push(`Exposure ${sg(rc.exposure, 2)} EV`)
  for (const [k, n] of names) {
    const v = rc[k] as number | undefined
    if (v) out.push(`${n} ${sg(v)}`)
  }
  const bands = HSL_BANDS.filter((b) => { const v = rc.hsl?.[b]; return v && (v.h || v.s || v.l) })
  if (bands.length) out.push(`Colour mixer: ${bands.join(', ')}`)
  const wheels = (['shadows', 'midtones', 'highlights', 'global'] as const).filter((w) => rc.grade?.[w]?.sat || rc.grade?.[w]?.lum)
  if (wheels.length) out.push(`Colour grade: ${wheels.join(', ')}`)
  if (rc.curve || rc.curveR || rc.curveG || rc.curveB || rc.curvePara) out.push('Tone curve')
  if (rc.vignette?.amount) out.push(`Vignette ${sg(rc.vignette.amount)}`)
  if (rc.grain?.amount) out.push(`Grain ${sg(rc.grain.amount)}`)
  const ln = rc.lens
  if (ln?.dist) out.push(`Lens distortion ${sg(ln.dist)}`)
  if (ln?.vig) out.push(`Lens vignetting ${sg(ln.vig)}`)
  if (ln?.caR || ln?.caB) out.push('Lens fringe fix')
  if (rc.focus) out.push(`Tonal focus: ${rc.focus.range} (darken ${Math.round(rc.focus.darken)}, desaturate ${Math.round(rc.focus.desat)})`)
  const n = (k: number, one: string, many: string): void => { if (k) out.push(`${k} ${k === 1 ? one : many}`) }
  n(rc.local?.length ?? 0, 'radial adjustment', 'radial adjustments')
  n(rc.spots?.length ?? 0, 'spot fix', 'spot fixes')
  n(rc.strokes?.length ?? 0, 'dodge & burn stroke', 'dodge & burn strokes')
  return out
}

/**
 * White balance picker: the Temp / Tint that make a patch of linear camera RGB neutral (what the photographer says is
 * white or grey). Null when the patch can't be trusted: too dark to read, or a channel clipped (a blown white reads
 * as neutral whatever the light was).
 */
export function neutralFrom(rgb: [number, number, number]): { temp: number; tint: number } | null {
  const [r, g, b] = rgb
  if (Math.max(r, g, b) >= 0.97) return null
  if (lum(r, g, b) < 0.004 || Math.min(r, g, b) <= 0) return null
  const t = gainsToTempTint(g / r, 1, g / b)
  return { temp: Math.max(-100, Math.min(100, t.temp)), tint: Math.max(-100, Math.min(100, t.tint)) }
}

/** The colour part of a recipe: what a 3D LUT can carry (no local tools, no neighbourhood effects). */
export function colourOnly(rc: Recipe): Recipe {
  const { local: _l, spots: _s, strokes: _k, lens: _ln, vignette: _v, grain: _gr, sharpen: _sh, clarity: _c, glow: _g, halation: _h, fringe: _f, flare: _fl, flareX: _fx, flareY: _fy, reason: _r, ...rest } = rc
  return rest
}

/**
 * A 3D LUT (.cube) of a recipe's colour: display-space input (sRGB / Rec.709 footage, JPEGs) to the graded output,
 * through the same per-pixel pipeline as photos (white balance, exposure, tone, curve, mixer, grade, Tonal focus).
 * Vignette, sharpening, clarity, glow, halation, fringe, flare and local tools need neighbouring pixels or a position,
 * so a LUT can't hold them.
 */
export function cubeLut(rc: Recipe, size = 33, title = 'ShotLab look'): string {
  const p = prepare(colourOnly(rc), BASE_JPEG)
  const n = Math.max(2, Math.min(65, Math.round(size)))
  const out = new Float32Array(3)
  const lin = new Float32Array(n).map((_, i) => srgbToLinear(i / (n - 1)))
  const lines = [`TITLE "${title.replace(/"/g, "'").slice(0, 60)}"`, `# Made with ShotLab`, `LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  // Red changes fastest, then green, then blue (the .cube convention).
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        applyPixel(p, lin[r], lin[g], lin[b], out, 0)
        lines.push(`${out[0].toFixed(6)} ${out[1].toFixed(6)} ${out[2].toFixed(6)}`)
      }
  return lines.join('\n') + '\n'
}

/** How far apart (sqrt-space luminance + colour) neighbouring cells may be for a selection to grow across, by sensitivity. */
export const selStep = (sens: number): number => 0.035 + (1 - sens / 100) * 0.25

/**
 * A selected area over grid `g`, the union of its parts: subject parts, a gradient and a radial, then the taps, each
 * flooding out over cells no further than selStep from their neighbour and 2.5x that from the tapped colour (so it doesn't
 * creep along a slow gradient). A tap joins what is already in the mask (those parts, the brushing, earlier taps): its
 * fill stops where that red begins rather than running on through it (unless the tap is on it), and the seam between
 * them closes. Then each brushed path in order (adds lift the mask, erases cut it); softened by `feather`; inverted
 * last. 0..255, row-major g.w x g.h.
 */
/** Per grid: each mask component's own field (what it draws alone) and each stroke's cells, so dragging one piece's handle
 *  only recomputes that piece (areaMask merges the rest from here, byte for byte as if drawn in place). */
const FIELDS = new WeakMap<Grid, Map<string, Float32Array>>()
const STROKES = new WeakMap<Grid, Map<string, { j: Int32Array; k: Float32Array }>>()
const OIDS = new WeakMap<object, number>()
let oids = 0
const oid = (o: object): number => OIDS.get(o) ?? (OIDS.set(o, ++oids), oids)
function perGrid<V>(w: WeakMap<Grid, Map<string, V>>, g: Grid): Map<string, V> {
  let c = w.get(g)
  if (!c) w.set(g, (c = new Map()))
  if (c.size >= 64) c.clear()
  return c
}

/** The grid's luminance and chroma (gamma-encoded), once per grid. */
const YC = new WeakMap<Grid, { Y: Float32Array; C: Float32Array }>()
function lumChroma(g: Grid): { Y: Float32Array; C: Float32Array } {
  let r = YC.get(g)
  if (r) return r
  const { w, h, rgb } = g, n = w * h, Y = new Float32Array(n), C = new Float32Array(n * 3)
  for (let j = 0; j < n; j++) {
    const r = Math.sqrt(Math.max(0, rgb[j * 3])), gr = Math.sqrt(Math.max(0, rgb[j * 3 + 1])), b = Math.sqrt(Math.max(0, rgb[j * 3 + 2]))
    const y = lum(r, gr, b)
    Y[j] = y
    C[j * 3] = r - y
    C[j * 3 + 1] = gr - y
    C[j * 3 + 2] = b - y
  }
  YC.set(g, (r = { Y, C }))
  return r
}

export function areaMask(m: AreaMask & { invert?: boolean; feather?: number }, g: Grid): Uint8Array {
  // pieces switched off in the Layers sheet are skipped (they stay in the recipe). If the first piece is one of them, a
  // later subtract / intersect has nothing to cut or keep until a piece that adds comes, so those are skipped too.
  if (m.hide?.length || m.parts?.some((p) => p.off)) {
    const parts = m.parts ?? [], k: AreaMask & { invert?: boolean; feather?: number } = { ...m, hide: undefined, parts: undefined }
    const has = (c: MaskComponent): boolean => { const v = m[c]; return !!v && (!Array.isArray(v) || v.length > 0) }
    const items: (MaskComponent | number)[] = []
    for (const c of ['seg', 'obj', 'grad', 'rad', 'taps', 'paint', 'sky', 'lum', 'col'] as const) {
      if (c === 'rad') parts.forEach((_, i) => items.push(i))
      if (has(c)) items.push(c)
    }
    const off = (it: MaskComponent | number): boolean => (typeof it === 'number' ? !!parts[it].off : !!m.hide?.includes(it))
    const opOf = (it: MaskComponent | number): MaskOp => (typeof it === 'number' ? parts[it].op : m.ops?.[it]) ?? (it === 'lum' || it === 'col' ? 'int' : 'add')
    let lead = items.length > 0 && off(items[0])
    const keepParts: AreaPart[] = []
    for (const it of items) {
      const drop = off(it) || (lead && opOf(it) !== 'add')
      if (!off(it) && opOf(it) === 'add') lead = false
      if (typeof it === 'number') { if (!drop) keepParts.push(parts[it]) } else if (drop) delete k[it]
    }
    if (m.hide?.includes('erase') && k.paint) k.paint = k.paint.filter((q) => !q.erase)
    if (keepParts.length) k.parts = keepParts
    m = k
  }
  const { w, h } = g, n = w * h, long = Math.max(w, h)
  const { Y, C } = lumChroma(g)
  const step = (a: number, b: number): number => Math.abs(Y[a] - Y[b]) + Math.hypot(C[a * 3] - C[b * 3], C[a * 3 + 1] - C[b * 3 + 1], C[a * 3 + 2] - C[b * 3 + 2])
  const T = selStep(m.sens ?? 50)
  const v = new Float32Array(n)
  const fields = perGrid(FIELDS, g), strokes = perGrid(STROKES, g)
  const field = (key: string, make: (dst: Float32Array) => void): Float32Array => {
    let f = fields.get(key)
    if (!f) (make((f = new Float32Array(n))), fields.set(key, f))
    return f
  }
  // How components join: the first one in the mask always adds (drawn straight into v, as before ops existed); a later
  // one with an op is drawn into its own field and merged: sub takes it out of v, int keeps only the overlap.
  const ops = m.ops ?? {}
  let had = false
  const begin = (op: MaskOp | undefined): Float32Array => {
    const o = had && op && op !== 'add' ? op : undefined
    had = true
    return o ? new Float32Array(n) : v
  }
  const finish = (dst: Float32Array, op: MaskOp | undefined): void => {
    if (dst === v) return
    for (let j = 0; j < n; j++) v[j] = op === 'sub' ? v[j] * (1 - dst[j]) : v[j] * dst[j]
  }
  // a cached field joins the mask like `begin` + `finish` do for one drawn in place (a max into v, or taken out / kept)
  const merge = (f: Float32Array, op: MaskOp | undefined): void => {
    const o = had && op && op !== 'add' ? op : undefined
    had = true
    if (o === 'sub') for (let j = 0; j < n; j++) v[j] = v[j] * (1 - f[j])
    else if (o === 'int') for (let j = 0; j < n; j++) v[j] = v[j] * f[j]
    else for (let j = 0; j < n; j++) if (f[j] > v[j]) v[j] = f[j]
  }
  // the segmenter's parts: every cell whose class is one of them (nearest pixel of the map; feather softens it after)
  const sm = m.seg?.length ? SEG.map : null
  if (sm && m.seg) {
    const seg = m.seg
    merge(field(`seg:${SEG.ver}:${seg.join()}`, (dst) => {
      const want = new Uint8Array(SEG_PARTS.length)
      for (const c of seg) want[c] = 1
      for (let y = 0; y < h; y++) {
        const sy = Math.min(sm.h - 1, Math.floor(((y + 0.5) / h) * sm.h))
        for (let x = 0; x < w; x++) if (want[sm.data[sy * sm.w + Math.min(sm.w - 1, Math.floor(((x + 0.5) / w) * sm.w))]]) dst[y * w + x] = 1
      }
    }), ops.seg)
  }
  // a tapped object: the model's map for these prompts, sampled bilinearly over the whole photo (so any grid size, export
  // or zoom region reads it the same way). With no map yet (model not downloaded, other device) the component is skipped.
  const om = m.obj ? OBJ.maps.get(objKey(m.obj)) : undefined
  if (om) {
    merge(field(`obj:${oid(om)}`, (dst) => {
    for (let y = 0; y < h; y++) {
      const fy = Math.min(om.h - 1, Math.max(0, ((y + 0.5) / h) * om.h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(om.h - 1, y0 + 1), ty = fy - y0
      for (let x = 0; x < w; x++) {
        const fx = Math.min(om.w - 1, Math.max(0, ((x + 0.5) / w) * om.w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(om.w - 1, x0 + 1), tx = fx - x0
        const a = om.data[y0 * om.w + x0] * (1 - tx) + om.data[y0 * om.w + x1] * tx, b = om.data[y1 * om.w + x0] * (1 - tx) + om.data[y1 * om.w + x1] * tx
        const s = a * (1 - ty) + b * ty
        dst[y * w + x] = Math.max(dst[y * w + x], Math.min(1, Math.max(0, (s - 128) / 12 + 0.5)))
      }
    }
    }), ops.obj)
  }
  // a gradient: full at its start line, none past its end (in the grid's own pixels, so the angle survives the aspect)
  if (m.grad) {
    const [x0, y0, x1, y1] = m.grad, ax = x0 * w, ay = y0 * h, dx = x1 * w - ax, dy = y1 * h - ay, L2 = dx * dx + dy * dy || 1
    merge(field(`grad:${m.grad.join()}`, (dst) => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) dst[y * w + x] = Math.max(dst[y * w + x], 1 - smooth(0, 1, ((x + 0.5 - ax) * dx + (y + 0.5 - ay) * dy) / L2))
    }), ops.grad)
  }
  // a combined area's parts, each its own mask as it was (its edge feathered with this area's, below)
  for (const p of m.parts ?? []) {
    const pk = { ...p, feather: 0, op: undefined }
    merge(field(`part:${JSON.stringify(pk)}`, (dst) => {
      const pm = areaMask(pk, g)
      for (let j = 0; j < n; j++) dst[j] = pm[j] / 255
    }), p.op)
  }
  // a radial, drawn as radialMask draws one (an oval: r across, e times that along angle a)
  if (m.rad) {
    const out = begin(ops.rad)
    const { x: rx, y: ry, r, feather = 60, e = 1, a = 0, match, mc, edges } = m.rad, R = Math.max(0.5, r * long), E = Math.max(1, e), f = feather / 100
    // match colour / stop at edges: the radial is drawn into its own field first, then cut by them (recomputed from its own centre)
    const mt = match && mc ? match : 0, dst = mt || edges ? new Float32Array(n) : out
    const ca = Math.cos((a * Math.PI) / 180), sa = Math.sin((a * Math.PI) / 180)
    // (only the oval's box can be above 0: outside it d > 1, so nothing is drawn there either way)
    const hx = Math.hypot(R * E * ca, R * sa) + 1, hy = Math.hypot(R * E * sa, R * ca) + 1
    const y0 = Math.max(0, Math.floor(ry * h - hy)), y1 = Math.min(h - 1, Math.ceil(ry * h + hy)), x0 = Math.max(0, Math.floor(rx * w - hx)), x1 = Math.min(w - 1, Math.ceil(rx * w + hx))
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - rx * w, dy = y + 0.5 - ry * h, d = Math.hypot((dx * ca + dy * sa) / (R * E), (-dx * sa + dy * ca) / R)
        const k = f > 0 ? 1 - smooth(1 - f, 1, d) : d <= 1 ? 1 : 0
        if (k > dst[y * w + x]) dst[y * w + x] = k
      }
    if (dst !== out) {
      const open = new Uint8Array(n), s = matchSigma(mt || 0), t = mc ? mc.map((c) => Math.sqrt(Math.max(0, c))) : [0, 0, 0]
      for (let j = 0; j < n; j++) {
        if (dst[j] <= 0) continue
        if (mt) {
          const dr = Math.sqrt(clamp01(g.rgb[j * 3])) - t[0], dg = Math.sqrt(clamp01(g.rgb[j * 3 + 1])) - t[1], db = Math.sqrt(clamp01(g.rgb[j * 3 + 2])) - t[2]
          dst[j] *= Math.exp(-(dr * dr + dg * dg + db * db) / (2 * s * s))
        }
        open[j] = dst[j] > 0.02 ? 1 : 0
      }
      if (edges) {
        // flood from the centre over the open cells, never across a step above EDGE_STEP, softened by a [1 2 1] blur each way
        const reach = new Float32Array(n), q = new Int32Array(n)
        const seed = Math.min(h - 1, Math.max(0, Math.floor(ry * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(rx * w)))
        let head = 0, tail = 0
        q[tail++] = seed
        reach[seed] = open[seed]
        while (head < tail) {
          const c = q[head++], x = c % w
          for (const b of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
            if (b < 0 || b >= n || reach[b] || !open[b] || step(c, b) > EDGE_STEP) continue
            reach[b] = 1
            q[tail++] = b
          }
        }
        const tmp = new Float32Array(n)
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) tmp[y * w + x] = (reach[y * w + Math.max(0, x - 1)] + 2 * reach[y * w + x] + reach[y * w + Math.min(w - 1, x + 1)]) / 4
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) reach[y * w + x] = (tmp[Math.max(0, y - 1) * w + x] + 2 * tmp[y * w + x] + tmp[Math.min(h - 1, y + 1) * w + x]) / 4
        for (let j = 0; j < n; j++) dst[j] *= reach[j]
      }
      for (let j = 0; j < n; j++) if (dst[j] > out[j]) out[j] = dst[j]
    }
    finish(out, ops.rad)
  }
  // brushing: a soft disc stamped along each path (about three stamps per radius), cells in the grid's own pixels. A smart
  // stroke (adding or erasing) keeps to colours like where it began (`smart`) and/or to what its path reaches without
  // crossing an edge (`edges`), by its own sensitivity or the area's.
  const cover = new Float32Array(n), seen = new Uint8Array(n), queue = new Int32Array(n)
  const paint = (dst: Float32Array): void => {
    for (const pa of m.paint ?? []) {
      const R = Math.max(0.75, pa.r * long), hard = 1 - (pa.soft ?? 60) / 100, Tp = pa.sens === undefined ? T : selStep(pa.sens)
      const sk = `${JSON.stringify(pa)}|${Tp}`, hit = strokes.get(sk)
      if (hit) {
        for (let t = 0; t < hit.j.length; t++) {
          const j = hit.j[t], k = hit.k[t]
          dst[j] = pa.erase ? Math.min(dst[j], 1 - k) : Math.max(dst[j], k)
        }
        continue
      }
      const cell = (u: number, v: number): number => Math.min(h - 1, Math.max(0, Math.floor(v))) * w + Math.min(w - 1, Math.max(0, Math.floor(u)))
      const s0 = cell(pa.pts[0][0] * w, pa.pts[0][1] * h)
      const touched: number[] = [], centres: number[] = []
      const stamp = (cx: number, cy: number): void => {
        centres.push(cell(cx, cy))
        for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(h - 1, Math.ceil(cy + R)); y++)
          for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(w - 1, Math.ceil(cx + R)); x++) {
            const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / R
            if (d >= 1) continue
            const j = y * w + x
            const k = (d <= hard ? 1 : 1 - smooth(hard, 1, d)) * (pa.smart ? 1 - smooth(Tp, Tp * 2, step(s0, j)) : 1)
            if (!cover[j] && k > 0) touched.push(j)
            if (k > cover[j]) cover[j] = k
          }
      }
      const pts = pa.pts
      stamp(pts[0][0] * w, pts[0][1] * h)
      for (let s = 1; s < pts.length; s++) {
        const ax = pts[s - 1][0] * w, ay = pts[s - 1][1] * h, bx = pts[s][0] * w, by = pts[s][1] * h
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (R / 3)))
        for (let t = 1; t <= steps; t++) stamp(ax + ((bx - ax) * t) / steps, ay + ((by - ay) * t) / steps)
      }
      if (pa.edges) {
        // only what the path reaches inside the stroke without crossing an edge
        let head = 0, tail = 0
        for (const c of centres) if (cover[c] > 0 && !seen[c]) ((seen[c] = 1), (queue[tail++] = c))
        while (head < tail) {
          const a = queue[head++], x = a % w
          for (const b of [x > 0 ? a - 1 : -1, x < w - 1 ? a + 1 : -1, a - w, a + w]) {
            if (b < 0 || b >= n || seen[b] || cover[b] <= 0 || step(a, b) > Tp) continue
            seen[b] = 1
            queue[tail++] = b
          }
        }
      }
      const sj = Int32Array.from(touched), sv = new Float32Array(touched.length)
      for (let t = 0; t < sj.length; t++) {
        const j = sj[t], k = pa.edges && !seen[j] ? 0 : cover[j]
        sv[t] = k
        dst[j] = pa.erase ? Math.min(dst[j], 1 - k) : Math.max(dst[j], k)
        cover[j] = 0
        seen[j] = 0
      }
      strokes.set(sk, { j: sj, k: sv })
    }
  }
  if (m.taps?.length) {
    // `has`: what is in the mask before the taps (and, as each one floods, the taps before it); `tv`: the taps' own fill
    // (a tap that subtracts / intersects floods over the photo alone: nothing in the mask stops it)
    const td = begin(ops.taps), has = td === v ? v.slice() : new Float32Array(n), tv = new Float32Array(n)
    if (td === v && !ops.paint) paint(has)
    const reach = new Uint8Array(n), queue = new Int32Array(n)
    for (const [tx, ty, ts] of m.taps) {
      // a tap can have its own sensitivity (set after placing it); else the area's
      const Tt = ts === undefined ? T : selStep(ts)
      const seed = Math.min(h - 1, Math.max(0, Math.floor(ty * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(tx * w)))
      // a tap on red that's already there fills out as it always did; one beside it stops where the red begins
      const free = has[seed] >= 0.5
      reach.fill(0)
      let head = 0, tail = 0
      queue[tail++] = seed
      reach[seed] = 1
      while (head < tail) {
        const a = queue[head++], x = a % w
        for (const b of [x > 0 ? a - 1 : -1, x < w - 1 ? a + 1 : -1, a - w, a + w]) {
          if (b < 0 || b >= n || reach[b] || (!free && has[b] >= 0.5) || step(a, b) > Tt || step(seed, b) > Tt * 2) continue
          reach[b] = 1
          queue[tail++] = b
        }
      }
      for (let j = 0; j < n; j++) if (reach[j]) tv[j] = has[j] = 1
    }
    // close small holes and seams (a highlight inside the thing tapped; the edge line between its fill and the red next to
    // it): grow it all by a few cells and shrink it back, keeping what that adds only next to the taps' fill
    const k = Math.max(2, Math.round(long / 128)), tmp = new Float32Array(n), near = new Float32Array(n)
    const pass = (src: Float32Array, dst: Float32Array, grow: boolean, dx: number, dy: number): void => {
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let r = src[y * w + x]
          for (let t = 1; t <= k; t++) {
            const xa = Math.min(w - 1, Math.max(0, x + dx * t)), ya = Math.min(h - 1, Math.max(0, y + dy * t)), xb = Math.min(w - 1, Math.max(0, x - dx * t)), yb = Math.min(h - 1, Math.max(0, y - dy * t))
            r = grow ? Math.max(r, src[ya * w + xa], src[yb * w + xb]) : Math.min(r, src[ya * w + xa], src[yb * w + xb])
          }
          dst[y * w + x] = r
        }
    }
    pass(tv, tmp, true, 1, 0)
    pass(tmp, near, true, 0, 1)
    pass(has, tmp, true, 1, 0)
    pass(tmp, has, true, 0, 1)
    pass(has, tmp, false, 1, 0)
    pass(tmp, has, false, 0, 1)
    for (let j = 0; j < n; j++) td[j] = Math.max(td[j], tv[j], Math.min(has[j], near[j]))
    finish(td, ops.taps)
  }
  // (a brushing layer with an op only holds its adds: an erase has nothing to cut in a fresh field)
  if (m.paint?.length) {
    const dst = begin(ops.paint)
    paint(dst)
    finish(dst, ops.paint)
  }
  // classical sky, then the range masks last (a range keeps only the overlap with the rest unless told to add)
  if (m.sky) {
    const sens = m.sky.sens
    merge(field(`sky:${sens}`, (dst) => skyField(dst, Y, C, w, h, sens, step)), ops.sky)
  }
  if (m.lum) {
    const { lo, hi, soft } = m.lum, wd = Math.max(0.001, soft * 0.5), op = ops.lum ?? (had ? 'int' : undefined)
    merge(field(`lum:${lo},${hi},${soft}`, (dst) => {
      for (let j = 0; j < n; j++) dst[j] = Math.max(dst[j], smooth(lo - wd, lo, Y[j]) * (1 - smooth(hi, hi + wd, Y[j])))
    }), op)
  }
  if (m.col) {
    const t = m.col.rgb, ty = lum(t[0], t[1], t[2]), tr = t[0] - ty, tg = t[1] - ty, tb = t[2] - ty
    const R = 0.02 + m.col.range * 0.9, wd = 0.01 + m.col.soft * 0.3, op = ops.col ?? (had ? 'int' : undefined)
    merge(field(`col:${t.join()},${m.col.range},${m.col.soft}`, (dst) => {
      for (let j = 0; j < n; j++) {
        // chroma distance (so shade of the same colour still counts), a little brightness so a grey target means a grey of
        // that brightness; near-greys have almost no chroma, so they land together instead of flickering across the edge
        const d = Math.hypot(C[j * 3] - tr, C[j * 3 + 1] - tg, C[j * 3 + 2] - tb) + 0.3 * Math.abs(Y[j] - ty)
        dst[j] = Math.max(dst[j], 1 - smooth(R - wd * 0.2, R + wd, d))
      }
    }), op)
  }
  // soften: a [1 2 1] pass each way for the cells' stair steps, then the feather: three box blurs each way, up to about 3%
  // of the long edge wide at 100 (squared, so low feathers stay crisp)
  const tmp = new Float32Array(n)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) tmp[y * w + x] = (v[y * w + Math.max(0, x - 1)] + 2 * v[y * w + x] + v[y * w + Math.min(w - 1, x + 1)]) / 4
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) v[y * w + x] = (tmp[Math.max(0, y - 1) * w + x] + 2 * tmp[y * w + x] + tmp[Math.min(h - 1, y + 1) * w + x]) / 4
  const fr = Math.round(((m.feather ?? 30) / 100) ** 2 * long * 0.03)
  for (let k = 0; fr > 0 && k < 3; k++) {
    boxBlur(v, tmp, w, h, fr, true)
    boxBlur(tmp, v, w, h, fr, false)
  }
  const out = new Uint8Array(n)
  for (let j = 0; j < n; j++) out[j] = Math.round((m.invert ? 1 - v[j] : v[j]) * 255)
  return out
}

/**
 * Classical sky into `dst` (no model): seeds are bright, smooth cells in the top 40% of the photo that are blue-ish (or
 * almost colourless and very bright, for overcast); they flood out across cells that change by less than a step and
 * aren't textured, and the result fades out going down (nothing past the lower third of the photo is sky).
 * Weak on purpose: it is good on clean skies, and loses ground to haze at the horizon, busy clouds, blue walls or water
 * (the vertical fade keeps those mostly out), and it leaves tree and wire edges soft rather than cutting them.
 */
function skyField(dst: Float32Array, Y: Float32Array, C: Float32Array, w: number, h: number, sens: number, step: (a: number, b: number) => number): void {
  const n = w * h, T = selStep(sens) * 0.6
  // texture: the biggest change to the cell's right or lower neighbour (leaves, wires and buildings are high)
  const tex = new Float32Array(n)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const j = y * w + x
      tex[j] = Math.max(x < w - 1 ? step(j, j + 1) : 0, y < h - 1 ? step(j, j + w) : 0)
    }
  const seen = new Uint8Array(n), queue = new Int32Array(n)
  let tail = 0
  for (let y = 0; y < Math.floor(h * 0.4); y++)
    for (let x = 0; x < w; x++) {
      const j = y * w + x, blue = C[j * 3 + 2] - C[j * 3] > 0.03, grey = Math.hypot(C[j * 3], C[j * 3 + 1], C[j * 3 + 2]) < 0.06 && Y[j] > 0.75
      if (Y[j] > 0.45 && tex[j] < T * 0.4 && (blue || grey)) ((seen[j] = 1), (queue[tail++] = j))
    }
  for (let head = 0; head < tail; head++) {
    const a = queue[head], x = a % w
    dst[a] = 1
    for (const b of [x > 0 ? a - 1 : -1, x < w - 1 ? a + 1 : -1, a - w, a + w]) {
      if (b < 0 || b >= n || seen[b] || Y[b] < 0.25 || tex[b] > T * 0.8 || step(a, b) > T) continue
      seen[b] = 1
      queue[tail++] = b
    }
  }
  for (let y = 0; y < h; y++) {
    const k = 1 - smooth(0.5, 0.9, (y + 0.5) / h)
    for (let x = 0; x < w; x++) dst[y * w + x] *= k
  }
}

/** A running-sum box blur of radius r along each row (or each column), edges clamped: src -> dst, both w x h. */
function boxBlur(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, rows: boolean): void {
  const len = rows ? w : h, lines = rows ? h : w, d = 2 * r + 1
  const st = rows ? 1 : w
  for (let l = 0; l < lines; l++) {
    const b = rows ? l * w : l, last = len - 1
    let s = 0
    for (let i = -r; i <= r; i++) s += src[b + Math.min(last, Math.max(0, i)) * st]
    for (let i = 0; i < len; i++) {
      dst[b + i * st] = s / d
      s += src[b + Math.min(last, i + r + 1) * st] - src[b + Math.max(0, i - r) * st]
    }
  }
}

/** An area that needs its own full grade (a look, or controls the per-pixel area adjustments don't have). */
export const isRich = (l: Radial): boolean => !!(l.look || l.adj?.whites || l.adj?.blacks || l.adj?.vibrance || l.adj?.hsl || l.adj?.grade)

/**
 * The whole recipe as it applies inside area `l`: its look (if any) in place of the photo's, then its extra controls on
 * top. The areas themselves stay (their per-pixel adjustments apply in both grades), without their looks and extras.
 */
export function areaRecipe(rc: Recipe, l: Radial): Recipe {
  const local = rc.local?.map(({ look: _l, adj: _a, ...x }) => x)
  let a: Recipe = { ...rc, local }
  if (l.look) a = { ...withLook(a, scaleLook(l.look.rc, l.look.k / 100), a), local, focus: rc.focus }
  const d = l.adj
  if (!d) return a
  for (const k of ['whites', 'blacks', 'vibrance'] as const) if (d[k]) a[k] = Math.max(-100, Math.min(100, (a[k] ?? 0) + d[k]!))
  if (d.hsl) {
    const hsl = { ...a.hsl }
    for (const [b, v] of Object.entries(d.hsl) as [HslBand, { h?: number; s?: number; l?: number }][]) {
      const o = hsl[b] ?? {}
      hsl[b] = { h: (o.h ?? 0) + (v.h ?? 0), s: (o.s ?? 0) + (v.s ?? 0), l: (o.l ?? 0) + (v.l ?? 0) }
    }
    a.hsl = hsl
  }
  if (d.grade) a.grade = d.grade
  return a
}
