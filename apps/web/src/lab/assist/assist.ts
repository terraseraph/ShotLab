/**
 * The AI tools' orchestration (ShotDrop: src/main/core/grade.ts, aiGrade / aiEdit / aiRefine / aiRetouch / aiLooks /
 * aiSuggest / withPins), in the browser. Each step renders a 1024 px preview of the photo with the GPU pipeline
 * (optionally with a coordinate grid, the current local tools outlined, and the photographer's pins), asks the model
 * (llm.ts) and saves the result like any other edit. Crop, rotation and AI Denoise belong to the photo and are never
 * changed by the AI.
 */
import { BASE_JPEG, BASE_RAW, centreColour, planSpot, prepare, snapSpot, type Radial, type Recipe, type Sampler, type Spot } from '@shotlab/grade'
import { GradeGL, parseWorking, strokeMask } from '@shotlab/grade/gl'
import { entry } from '../library'
import * as edits from '../edits'
import { aiWorkingImage, linearSampler, shrinkLinear, statsOf, toSdw1, workingImage, type Linear16 } from '../decode'
import { DEFAULT_LOOK, grader, type PinTool } from './llm'
import { notFound, pickMask, wantsObject } from './object'
import { SAM_ID } from '../ai/sam-model'
import { samState } from '../ai/sam'
import { LOOKS } from '@shotlab/grade/looks'

export interface Pin {
  x: number
  y: number
  note: string
}
type Source = 'raw' | 'jpeg' | 'video'

const source = (id: number): Source => {
  const k = entry(id).photo.kind
  return k === 'raw' ? 'raw' : k === 'video' ? 'video' : 'jpeg'
}
const baseOf = (id: number) => (entry(id).photo.kind === 'raw' ? BASE_RAW : BASE_JPEG)
/** What the model is told about the file (ShotLab doesn't read EXIF yet). */
const exif = (id: number): Record<string, unknown> => {
  const p = entry(id).photo
  return { file: p.name, modified: p.modified ? new Date(p.modified).toISOString() : undefined }
}

/** The working image the editor shows: with AI Denoise blended in when it's on and ready. */
async function shown(id: number, rc: Recipe): Promise<Linear16> {
  const amt = rc.denoise?.ai ?? 0
  return (amt ? await aiWorkingImage(id, amt, false) : null) ?? (await workingImage(id))
}

/** Saves an AI result, keeping what belongs to the photo (crop and rotation, noise reduction incl. AI Denoise). */
async function save(id: number, rc: Recipe, model: string): Promise<edits.GradeState> {
  const cur = (await edits.get(id)).recipe
  return edits.set(id, { ...rc, geometry: cur.geometry, lens: cur.lens, denoise: cur.denoise }, { by: 'ai', model })
}
/** A fresh grade keeps this photo's retouching (local tools). */
const keepRetouch = (cur: Recipe, rc: Recipe): Recipe => ({ ...rc, local: cur.local, spots: cur.spots, strokes: cur.strokes })

let gl: { gl: GradeGL; canvas: HTMLCanvasElement } | null = null

/** The photo at 1024 px with all of `rc` applied, as base64 JPEG; optionally a grid, tool outlines and pins on top. */
async function preview(id: number, rc: Recipe, o: { grid?: boolean; tools?: boolean; pins?: Pin[] } = {}): Promise<string> {
  const img = shrinkLinear(await shown(id, rc), 1024)
  if (!gl) {
    const canvas = document.createElement('canvas')
    gl = { gl: new GradeGL(canvas), canvas }
  }
  const work = parseWorking(toSdw1(img))
  gl.gl.setImage(work)
  gl.gl.setMask(await strokeMask(rc.strokes, work.width, work.height))
  gl.gl.draw(prepare(rc, baseOf(id)))
  const W = gl.canvas.width, H = gl.canvas.height
  const out = document.createElement('canvas')
  out.width = W
  out.height = H
  const c = out.getContext('2d')!
  c.drawImage(gl.canvas, 0, 0)
  annotate(c, W, H, o.tools ? rc : null, !!o.grid, o.pins)
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error("Couldn't make the preview for the AI")
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** A faint labelled 10% grid (x 0..1 left to right, y top to bottom), the current tools outlined and numbered (L1..
 *  radials, S1.. spots, D1/B1.. dodge/burn), and the photographer's pins (magenta P1..), as ShotDrop draws them. */
function annotate(c: CanvasRenderingContext2D, W: number, H: number, tools: Recipe | null, grid: boolean, pins?: Pin[]): void {
  const long = Math.max(W, H)
  const label = (x: number, y: number, t: string, colour: string, size = 12, bold = false): void => {
    c.font = `${bold ? 'bold ' : ''}${size}px sans-serif`
    c.lineWidth = 2
    c.strokeStyle = 'rgba(0,0,0,0.6)'
    c.strokeText(t, x, y)
    c.fillStyle = colour
    c.fillText(t, x, y)
  }
  const oval = (x: number, y: number, rx: number, ry: number, deg: number, colour: string, dash: number[], width = 2): void => {
    c.save()
    c.beginPath()
    c.ellipse(x, y, Math.max(1, rx), Math.max(1, ry), (deg * Math.PI) / 180, 0, Math.PI * 2)
    c.setLineDash(dash)
    c.lineWidth = width
    c.strokeStyle = colour
    c.stroke()
    c.restore()
  }
  if (grid) {
    c.save()
    c.strokeStyle = 'rgba(255,255,255,0.35)'
    c.lineWidth = 1
    for (let i = 1; i < 10; i++) {
      const x = (W * i) / 10, y = (H * i) / 10
      c.beginPath()
      c.moveTo(x, 0)
      c.lineTo(x, H)
      c.moveTo(0, y)
      c.lineTo(W, y)
      c.stroke()
    }
    c.restore()
    for (let i = 1; i < 10; i++) {
      const t = (i / 10).toFixed(1)
      label((W * i) / 10 + 3, 14, `x${t}`, 'rgba(255,255,255,0.85)')
      label(3, (H * i) / 10 - 3, `y${t}`, 'rgba(255,255,255,0.85)')
    }
  }
  tools?.local?.forEach((l, i) => {
    const m = l.mask
    if (m?.grad) {
      // a gradient: its start (solid) and end (dashed) points joined
      const [x0, y0, x1, y1] = m.grad
      c.save()
      c.strokeStyle = '#f2b134'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(x0 * W, y0 * H)
      c.lineTo(x1 * W, y1 * H)
      c.stroke()
      c.restore()
      oval(x0 * W, y0 * H, 5, 5, 0, '#f2b134', [])
      oval(x1 * W, y1 * H, 5, 5, 0, '#f2b134', [3, 3])
      label(x0 * W + 6, y0 * H - 6, `L${i + 1}`, '#f2b134', 12, true)
    } else if (m) {
      // a selection: its tap points
      for (const [tx, ty] of m.taps ?? []) oval(tx * W, ty * H, 5, 5, 0, '#f2b134', [])
      const [tx, ty] = m.taps?.[0] ?? [l.x, l.y]
      label(tx * W + 6, ty * H - 6, `L${i + 1} (selection)`, '#f2b134', 12, true)
    } else {
      oval(l.x * W, l.y * H, l.r * long * (l.e ?? 1), l.r * long, l.a ?? 0, '#f2b134', l.invert ? [8, 5] : [])
      label(l.x * W + 4, l.y * H - 4, `L${i + 1}`, '#f2b134', 12, true)
    }
  })
  tools?.spots?.forEach((sp, i) => {
    const R = Math.max(4, sp.r * long)
    oval(sp.x * W, sp.y * H, R * (sp.e ?? 1), R, sp.a ?? 0, '#5ba7f7', [])
    if (sp.mode !== 'fill' && sp.sx !== undefined && sp.sy !== undefined) {
      c.save()
      c.setLineDash([3, 3])
      c.strokeStyle = '#5ba7f7'
      c.beginPath()
      c.moveTo(sp.x * W, sp.y * H)
      c.lineTo(sp.sx * W, sp.sy * H)
      c.stroke()
      c.restore()
      oval(sp.sx * W, sp.sy * H, R * (sp.e ?? 1), R, sp.a ?? 0, '#5ba7f7', [3, 3])
    }
    label(sp.x * W + 6, sp.y * H + 4, `S${i + 1}`, '#5ba7f7', 12, true)
  })
  tools?.strokes?.forEach((st, i) => {
    const col = st.amount > 0 ? '#ffffff' : '#ff6b6b'
    c.save()
    c.setLineDash([4, 3])
    c.lineWidth = 2
    c.strokeStyle = col
    c.beginPath()
    st.pts.forEach(([x, y], j) => (j ? c.lineTo(x * W, y * H) : c.moveTo(x * W, y * H)))
    c.stroke()
    c.restore()
    label(st.pts[0]![0] * W + 4, st.pts[0]![1] * H - 4, `${st.amount > 0 ? 'D' : 'B'}${i + 1}`, col, 12, true)
  })
  pins?.forEach((p, i) => {
    const x = p.x * W, y = p.y * H
    oval(x, y, 16, 16, 0, '#ff2bd6', [], 3)
    c.beginPath()
    c.arc(x, y, 3, 0, Math.PI * 2)
    c.fillStyle = '#ff2bd6'
    c.fill()
    label(x + 19, y + 5, `P${i + 1}`, '#ff2bd6', 16, true)
  })
}

/** AI positions are approximate: snap spots onto the actual marks (dropping ones with no mark, unless kept), and give
 *  heal spots a matching source and colour match, from the working image. */
async function planSpots(id: number, spots: Spot[] | undefined, keepUnfound = false): Promise<Spot[] | undefined> {
  if (!spots?.length) return spots
  const img = await workingImage(id)
  const sample: Sampler = linearSampler(img)
  const out: Spot[] = []
  for (const s of spots) {
    const snap = snapSpot(s, img.width, img.height, sample, keepUnfound ? 0.012 : undefined)
    if (!snap.found && !keepUnfound) continue
    const at: Spot = snap.found ? { ...s, x: snap.x, y: snap.y, r: snap.r, mode: s.mode === 'fill' && !snap.busy ? 'fill' : undefined } : s
    out.push(at.mode === 'fill' ? at : { ...at, ...planSpot(at, img.width, img.height, sample) })
  }
  return out.length ? out : undefined
}

/** Areas from the model: match colour gets its target read from the photo, a selection or gradient its dot. */
async function planLocals(id: number, local: Radial[] | undefined): Promise<Radial[] | undefined> {
  if (!local?.length) return local
  const needs = local.some((l) => l.match && !l.mc)
  const img = needs ? await workingImage(id) : null
  const sample: Sampler | null = img ? linearSampler(img) : null
  return local.map((l) => {
    let o = l
    if (l.mask?.grad) {
      const [x0, y0, x1, y1] = l.mask.grad
      o = { ...o, x: Math.min(1, Math.max(0, (x0 + x1) / 2)), y: Math.min(1, Math.max(0, (y0 + y1) / 2)) }
    } else if (l.mask?.taps?.length) o = { ...o, x: l.mask.taps[0][0], y: l.mask.taps[0][1] }
    if (o.match && !o.mc && img && sample) o = { ...o, mc: centreColour(sample, img.width, img.height, o.x, o.y) }
    // a look named by id: its recipe from the app's looks (an unknown id is dropped)
    if (o.look && !Object.keys(o.look.rc).length) {
      const lk = LOOKS.find((x) => x.id === o.look!.id)
      o = lk ? { ...o, look: { ...o.look, rc: lk.recipe } } : { ...o, look: undefined }
    }
    // a painted area's dot: where its first stroke starts
    if (o.mask?.paint?.length && !o.mask.taps?.length && !o.mask.grad) o = { ...o, x: o.mask.paint[0].pts[0][0], y: o.mask.paint[0].pts[0][1] }
    return o
  })
}

async function ctx(id: number) {
  return { stats: await statsOf(id), exif: exif(id), source: source(id) }
}

export async function aiGrade(id: number, o: { model?: string; look?: string }): Promise<edits.GradeState> {
  const cur = (await edits.get(id)).recipe
  // The model sees the as-shot rendering (base only): enough to judge colour and tone.
  const jpeg = await preview(id, { denoise: cur.denoise })
  const r = await grader.grade({ modelId: o.model, jpeg, ...(await ctx(id)), current: cur, look: o.look || DEFAULT_LOOK })
  return save(id, keepRetouch(cur, r.recipe), r.model)
}

export async function aiLooks(id: number, o: { model?: string; theme?: string }) {
  const cur = (await edits.get(id)).recipe
  return grader.looks({ modelId: o.model, jpeg: await preview(id, cur), ...(await ctx(id)), current: cur, theme: o.theme?.trim().slice(0, 80) || undefined })
}

export async function aiSuggest(id: number, o: { model?: string }) {
  const cur = (await edits.get(id)).recipe
  return grader.suggest({ modelId: o.model, jpeg: await preview(id, cur), ...(await ctx(id)), current: cur })
}

/** Local edits by coordinates, replacing earlier ones; with passes > 1 the model reviews its own result. */
export async function aiRetouch(id: number, o: { model?: string; note?: string; look?: string; passes?: number; pins?: Pin[] }): Promise<edits.GradeState & { passes: number }> {
  const start = (await edits.get(id)).recipe
  const note = [o.note ?? '', pinText(o.pins)].filter(Boolean).join('\n')
  const c = { ...(await ctx(id)), note, look: o.look ?? DEFAULT_LOOK }
  const apply = async (cur: Recipe, t: Recipe): Promise<Recipe> => ({
    ...cur,
    vignette: t.vignette ?? cur.vignette,
    sharpen: t.sharpen ?? cur.sharpen,
    clarity: t.clarity ?? cur.clarity,
    texture: t.texture ?? cur.texture,
    dehaze: t.dehaze ?? cur.dehaze,
    local: await planLocals(id, t.local),
    spots: await planSpots(id, t.spots),
    strokes: t.strokes,
    reason: t.reason ?? cur.reason
  })
  let rc = start, model = '', done = 0
  const passes = Math.min(3, Math.max(1, o.passes ?? 2))
  for (let n = 0; n < passes; n++) {
    const review = n > 0
    const jpeg = await preview(id, rc, { grid: true, tools: review, pins: o.pins })
    const r = await grader.retouch({ modelId: o.model, jpeg, ...c, current: rc, review })
    model = r.model
    done++
    if (review && r.recipe.reason === undefined && !r.recipe.local && !r.recipe.spots && !r.recipe.strokes && !r.recipe.vignette) break
    rc = await apply(rc, r.recipe)
    if (review && r.done) break
  }
  return { ...(await save(id, rc, model)), passes: done }
}

/** A whole-photo grade, then retouching (with review passes). One button for both. */
export async function aiEdit(id: number, o: { model?: string; look?: string; note?: string; passes?: number; pins?: Pin[] }): Promise<edits.GradeState & { passes: number }> {
  const g = await aiGrade(id, { model: o.model, look: o.look })
  const r = await aiRetouch(id, { model: o.model, note: o.note, look: o.look, passes: o.passes })
  const first = (t?: string): string | undefined => t?.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? t
  const reason = [first(g.recipe.reason), r.recipe.reason !== g.recipe.reason ? first(r.recipe.reason) : undefined].filter(Boolean).join(' ')
  if (o.pins?.length) return { ...(await withPins(id, r.recipe, { model: o.model, note: o.note ?? '', pins: o.pins }, reason)), passes: r.passes }
  return { ...(await save(id, { ...r.recipe, reason }, r.meta?.model ?? '')), passes: r.passes }
}

/** The AI bar's request text when only pins were given: pins get placed on the current edit. */
const PIN_ONLY = 'Make the changes noted at the pins'

/** Conversation turn: change the current edit as asked (first turn with nothing edited yet: a full AI edit). */
export async function aiRefine(id: number, o: { model?: string; look?: string; note: string; history?: string[]; pins?: Pin[] }): Promise<edits.GradeState & { object?: { area: number; needsModel: boolean } }> {
  const current = (await edits.get(id)).recipe
  // "select the red chair": only a description, no pin: the model finds the thing itself
  if (!o.pins?.length && wantsObject(o.note)) return withPins(id, current, { ...o, pins: [] }, '')
  const edited = Object.keys(current).some((k) => k !== 'reason' && k !== 'geometry' && k !== 'denoise')
  if (!edited) return aiEdit(id, { model: o.model, look: o.look, note: o.note, passes: 1, pins: o.pins })
  if (o.pins?.length && o.note.trim() === PIN_ONLY) return withPins(id, current, o, '')
  const jpeg = await preview(id, current, { grid: true, tools: true })
  const r = await grader.refine({ modelId: o.model, jpeg, ...(await ctx(id)), current, note: o.note, look: o.look ?? DEFAULT_LOOK, history: o.history ?? [] })
  // Spots the model added or moved snap onto marks; ones it kept stay exactly where they were.
  const same = (a: Spot, b: Spot): boolean => Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4
  const kept = (r.recipe.spots ?? []).filter((s) => current.spots?.some((c) => same(c, s))).map((s) => current.spots!.find((c) => same(c, s))!)
  const fresh = await planSpots(id, (r.recipe.spots ?? []).filter((s) => !current.spots?.some((c) => same(c, s))))
  const spots = [...kept, ...(fresh ?? [])]
  const after = { ...r.recipe, spots: spots.length ? spots : undefined, local: await planLocals(id, r.recipe.local) }
  if (o.pins?.length) return withPins(id, after, o, r.recipe.reason ?? '')
  return save(id, after, r.model)
}

/** A local tool at each pin: the model says which tool and how strong, the pin says where. */
async function withPins(id: number, rc: Recipe, o: { model?: string; note: string; pins?: Pin[] }, before: string): Promise<edits.GradeState & { object?: { area: number; needsModel: boolean } }> {
  const pins = o.pins ?? []
  const jpeg = await preview(id, rc, { grid: true, pins })
  let tools: PinTool[] = [], objects: PinTool[] = [], missed: string[] = [], why = '', model = ''
  try {
    const r = await grader.pins({ modelId: o.model, jpeg, ...(await ctx(id)), current: rc, pins, request: o.note.trim() === PIN_ONLY ? '' : o.note })
    tools = r.tools
    objects = r.objects
    missed = r.missed
    why = r.reason
    model = r.model
  } catch (e) {
    // The words in the comments still say a lot: fall back to them rather than failing the whole request.
    console.warn(`[ai] pins: ${(e as Error).message}`)
  }
  const local = [...(rc.local ?? [])], strokes = [...(rc.strokes ?? [])], newSpots: Spot[] = [], done: string[] = []
  const num = (v: unknown, lo: number, hi: number, d: number): number => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d)
  // "Describe it": object areas use the Object model when it's on the device, otherwise taps on the positive points
  // (never a download without a tap: Edit shows the consent card). `made` is the first object area, to show its mask.
  const sam = samState().cached ? SAM_ID : null
  let made = -1, needsModel = false
  const adjust = (l: Radial, t: PinTool): void => {
    if (t.invert === true) l.invert = true
    for (const [k, lo, hi] of [['contrast', -100, 100], ['highlights', -100, 100], ['shadows', -100, 100], ['exposure', -2, 2], ['temp', -100, 100], ['tint', -100, 100], ['saturation', -100, 100], ['clarity', -100, 100], ['blur', 0, 100], ['colour', 0, 100]] as const) {
      const v = (t as unknown as Record<string, unknown>)[k]
      if (v !== undefined && Number.isFinite(Number(v)) && Number(v) !== 0) (l as unknown as Record<string, unknown>)[k] = num(v, lo, hi, 0)
    }
    if (l.colour) l.hue = Math.round(num(t.hue, 0, 360, 30))
  }
  const addObject = (t: PinTool, label: string): boolean => {
    if (!t.pick || local.length >= 12) return false
    const [x0, y0, x1, y1] = t.pick.box
    const l: Radial = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: 0.2, feather: 15, label: label || t.pick.label || 'Object', mask: pickMask(t.pick, sam) }
    adjust(l, t)
    if (made < 0) made = local.length
    if (!sam) needsModel = true
    local.push(l)
    return true
  }
  pins.forEach((p, i) => {
    const t = tools.find((x) => x.pin === i + 1) ?? guessPinTool(p.note, i + 1)
    if (!t) return void done.push(`P${i + 1}: not sure what to change`)
    const label = (t.label || p.note || t.tool).slice(0, 60)
    if (t.tool === 'spot') {
      newSpots.push({ x: p.x, y: p.y, r: num(t.r, 0.004, 0.06, 0.015), sx: p.x, sy: p.y, mode: t.mode === 'fill' ? 'fill' : undefined } as Spot)
    } else if (t.tool === 'object') {
      if (!addObject(t, label)) return void done.push(`P${i + 1}: ${notFound(label)}`)
    } else if (t.tool === 'radial' || t.tool === 'select') {
      if (local.length >= 12) return void done.push(`P${i + 1}: too many areas already`)
      const l: Radial =
        t.tool === 'select'
          ? ({ x: p.x, y: p.y, r: 0.2, feather: 30, label, mask: { taps: [[p.x, p.y]], sens: num(t.sens, 0, 100, 50) } } as Radial)
          : ({ x: p.x, y: p.y, r: num(t.r, 0.02, 1, 0.12), feather: 65, label } as Radial)
      adjust(l, t)
      local.push(l)
    } else {
      const r = num(t.r, 0.005, 0.1, 0.03), amt = num(t.amount, 10, 60, 30)
      strokes.push({ pts: [[Math.max(0, p.x - r * 0.6), p.y], [Math.min(1, p.x + r * 0.6), p.y]], r, amount: t.tool === 'burn' ? -amt : amt, soft: 80 })
    }
    done.push(`P${i + 1}: ${t.tool === 'spot' ? 'spot fix' : t.tool === 'select' || t.tool === 'object' ? 'selected area' : t.tool}${label && label !== t.tool ? ` (${label})` : ''}`)
  })
  for (const t of objects) if (addObject(t, '')) done.push(`selected ${t.pick!.label || 'object'}`)
  for (const m of missed) done.push(notFound(m))
  if (!pins.length && !objects.length && !missed.length) done.push(notFound(o.note.replace(/^\s*(please\s+)?(select|mask|isolate|cut\s*out|outline)\s+/i, '')))
  if (needsModel) done.push("The Object model isn't downloaded, so this used a plain tap selection: download it under Select object for a cleaner outline.")
  const planned = (await planSpots(id, newSpots, true)) ?? []
  const spots = [...(rc.spots ?? []), ...planned].slice(0, 24)
  const reason = [before, done.join('; ') + '.', why].filter(Boolean).join(' ').trim()
  const saved = await save(id, { ...rc, local: local.length ? local : undefined, spots: spots.length ? spots : undefined, strokes: strokes.length ? strokes : undefined, reason }, model || 'pins')
  return made >= 0 ? { ...saved, object: { area: made, needsModel } } : saved
}

/** The photographer's pins as lines for the model (the preview shows them as magenta P1, P2...). */
function pinText(pins?: Pin[]): string {
  if (!pins?.length) return ''
  return [
    'They pointed at places on the photo (magenta numbered pins P1, P2... drawn on the image; x 0 left .. 1 right, y 0 top .. 1 bottom):',
    ...pins.map((p, i) => `- P${i + 1} at x ${p.x.toFixed(3)}, y ${p.y.toFixed(3)}: ${p.note.trim() ? `"${p.note.trim()}"` : '(no comment: use the request)'}`),
    "Apply each pin's change at that place (a radial, spot or dodge/burn centred there), sized to the thing under the pin."
  ].join('\n')
}

/** A pin's tool from the words of its comment, when the model gave none for it. */
function guessPinTool(note: string, pin: number): PinTool | null {
  const n = note.toLowerCase()
  const has = (...w: string[]): boolean => w.some((x) => n.includes(x))
  if (has('remove', 'mark', 'blemish', 'spot', 'dust', 'pimple', 'scratch', 'stain', 'clean', 'get rid', 'erase')) return { pin, tool: 'spot', r: 0.015, label: note }
  const t: PinTool = { pin, tool: 'radial', r: 0.15, label: note }
  let any = false
  if (has('around', 'background', 'behind', 'everything else')) t.invert = true
  if (has('darker', 'darken', 'too bright', 'dim', 'shadow')) (t.exposure = -0.5), (any = true)
  if (has('brighter', 'lighten', 'lift', 'too dark', 'light up')) (t.exposure = 0.5), (any = true)
  if (has('warmer', 'warm')) (t.temp = 25), (any = true)
  if (has('cooler', 'cool', 'colder')) (t.temp = -25), (any = true)
  if (has('blur', 'soft focus', 'out of focus')) (t.blur = 50), (any = true)
  if (has('soften', 'smooth')) (t.clarity = -40), (any = true)
  if (has('sharpen', 'sharper', 'crisp', 'detail', 'definition')) (t.clarity = 35), (any = true)
  if (has('desaturate', 'less colour', 'less color', 'muted')) (t.saturation = -40), (any = true)
  else if (has('colour', 'color', 'saturat', 'pop', 'vivid')) (t.saturation = 30), (any = true)
  if (has('glow')) (t.exposure = (t.exposure ?? 0) + 0.3), (t.clarity = -25), (any = true)
  return any ? t : null
}
