import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { Shot } from '@shared/types'
import { BASE_JPEG, BASE_RAW, MAX_LOCAL, SEG_GROUPS, hasShape, partShape, OBJ, clearObjMaps, objKey, centreColour, denoiseOf, SHOW_MODES, HSL_BANDS, HSL_CENTERS, lookOf, neutralFrom, prepare, sanitize, scaleLook, withLook, type Focus, type FocusRange, type HslBand, type AreaMask, type AreaObj, type AreaPart, type AreaRad, type AreaTap, type Radial, type Recipe, type RecipeMeta, type Wheel } from '@shared/grade'
import { api, aiEnabled, desktop, exportWhere, type AiState, type GradeJob, type GradeState, type Preset, type Version } from '../api'
import { GradeGL, parseWorking, strokeMask, workingSampler, type Working } from '../grade/gl'
import { Icon } from './Icon'
import { Slider } from './edit/Slider'
import { Eye, type EyeState } from './edit/Eye'
import { ChipDial, type DialParam } from './edit/Dial'
import { Assistant, type AssistantHandle, type Chip, type Turn } from './edit/Assistant'
import { HScroll } from './edit/HScroll'
import { LooksPanel, POP_KEY, withVignette, type AiLook, type WB } from './edit/LooksPanel'
import { LOOKS, TONES, withPop, type Tone } from '@shared/looks'
import { DEFAULT_KIND, EditsPanel, SaveKind, type PresetKind } from './edit/EditsPanel'
import { RetouchOverlay, RetouchPanel, setSlot, shapesOf, slotOf, type Adding, type Brush, type MaskItem, type Sel } from './edit/Retouch'
import { ensureSeg, recipeNeedsSeg, setSegPhoto } from '../lab/segment'
import { headroomFor, toSdw1, type Linear16 } from '../lab/decode'
import { AreaActsCard, AreaSecondary, AreasCard, NewAreaCard } from './edit/AreaLevels'
import { AreaLooks, AreaPicker, MaskBar, MaskCombine, MaskTools, SEG_PART_CHOICES, areaEdits, areaKind, areaName, maskRows, nextAreaName, setRowOp, useMaskThumbs, type MaskRow, type NewArea } from './edit/Areas'
import { Bulk } from './edit/Bulk'
import { ObjectCard, samLine, useSamOnDemand } from './edit/ObjectSelect'
import { MASK_COLOURS, MASK_TOOLS, MaskBusy, MaskHint, MaskLegend, MaskTop, OpSwitch, PartsGrid, Sv, TOOL, ToolRow, useMaskColour, type HintId, type MaskToolId } from './edit/MaskUi'
import { LayersList, dropLayer, layerPieces, toggleLayer, type LayerPiece } from './edit/Layers'
import { syncObjMaps } from '../lab/ai/sam'
import { MiniMap } from './edit/MiniMap'
import { Timeline, VideoXCard, useClip } from './edit/Clip'
import { Versions } from './edit/Versions'
import { PinOverlay, type Pin } from './edit/PinOverlay'
import { CropOverlay, CropPanel, CropRow, cropConstrainTool, cropParams, type CropSeg } from './edit/Crop'
import { RenderTiles } from './edit/Tiles'
import { AiDenoise, useDenoiseChip } from './edit/AiDenoise'
// ShotLab: phone adjustment area and touch gestures
import { MobileAdjust, MobileLocal, localTool } from './edit/MobileTools'
import { Stars } from './edit/Stars'
import { FLARE_AT } from '@shared/grade'
import { BandBars, CurveGraph, DetailPatch, FlareHandle, GradeWheel, MfChips, TempTint, ToneHist } from './edit/StackBits'
import { PATCH_KEYS, paramGraph } from './edit/ParamGraph'
import { CurveHistUnderlay, HueRangeRing, ToneFocusGraph, ToneRangeGraph } from './edit/graphs/tone-graphs'
import { ExportEstimate } from './edit/graphs/scope-ExportEstimate'
import { HeadroomMeter } from './edit/graphs/scope-HeadroomMeter'
import type { ColourScopeHandle } from './edit/graphs/scope-ColourScope'
import { MenuStack, StackTools, Chev, STACK_HUE, TOOL_HUE, type StackLevel, type StackTool } from './edit/MenuStack'
import { ParamIcon, paramColour } from './edit/ParamIcon'
import { IM_GROUPS, ImBottom, ImDrawer, ImHistory, ImGestureTip, ImStrip, SLIDER_GROUPS, fmtP, type HistoryItem, type ImGroupId, type SliderPos } from './edit/Immersive'
import { useTouchGestures } from './edit/Touch'
import { touches } from './edit/gesture'
import { SwipeList } from './edit/SwipeList'
import { FullscreenButton } from '../Fullscreen'
import { Player, RecordingPill, RecordingsSheet, type ReplayOpts } from './edit/Replay'
import { Recorder, endScene, recordings, replayState, type Recording, type Scene } from '../lab/replay'
import { subscribe as aiSubscribe } from '../lab/ai/ai'
import { DEFAULT_EXPORT, DEFAULT_WATERMARK, expandName, FORMAT_EXT, FORMAT_MIME, FORMATS, spacesFor, targetSize, type Corner, type ExportFormat, type ResizeMode, type SharpenAmount, type SharpenTarget } from '../lab/export-options'
import type { OutSpace } from '@shotlab/grade'
import { ExportOptionsPanel, FormatSeg, useExportOptions } from './edit/ExportOptions'
import { fullSizeOf } from '../lab/detail'
import { geoView, lensMap, vignetteMap } from '@shotlab/grade/geometry'
import { useDetail } from './edit/DetailLayer'
import './Edit.css'
import './edit/Editor.css'

interface Props {
  shot: Shot | null
  toast: (text: string, tone?: 'error' | 'info') => void
  onEdited: (id: number, edited: boolean) => void
  /** Phone layout: photo on top, a sheet over its lower part, the tool dock at the bottom. */
  mobile?: boolean
  onClose?: () => void
  /** The photos of this shot's session, for batch apply / export. */
  sessionShots?: Shot[]
  /** A photo's number of versions changed (the filmstrip badge). */
  onVersions?: (id: number, count: number) => void
  /** Photos ticked in the filmstrip: Batch can apply the look to exactly these. */
  chosenShots?: Shot[]
  /** Pick / reject / clear this photo (the culling flag). */
  onFlag?: (flag: -1 | 0 | 1) => void
  /** Set this photo's star rating (0 clears). */
  onRate?: (rating: number) => void
  /** The photo's ISO, when known (a high one suggests AI Denoise). */
  iso?: number
}

const LOOK_KEY = 'shotdrop.edit.look'
const MODEL_KEY = 'shotdrop.edit.model'
const CONSENT_KEY = 'shotdrop.edit.aiConsent'
const TOOL_KEY = 'shotdrop.edit.tool'
const VIEW_KEY = 'shotdrop.edit.view'
const CLIP_KEY = 'shotdrop.edit.clipboard'
const NO_EDIT: Recipe = {}
const DEFAULT_LOOK = 'Boudoir: warm, flattering skin tones, soft contrast, gentle highlights.'

const store = {
  get: (k: string, d: string): string => {
    try {
      return localStorage.getItem(k) ?? d
    } catch {
      return d
    }
  },
  set: (k: string, v: string): void => {
    try {
      localStorage.setItem(k, v)
    } catch {
      /* not remembered */
    }
  }
}

type Tool = 'looks' | 'adjust' | 'light' | 'colour' | 'detail' | 'areas' | 'local' | 'crop' | 'edits' | 'export' | 'ai'
const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: 'looks', label: 'Looks', icon: 'M4 6h11v11H4zM9 3h11v11' },
  { id: 'light', label: 'Light', icon: 'M12 4v2M12 18v2M4 12h2M18 12h2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z' },
  { id: 'colour', label: 'Colour', icon: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z' },
  { id: 'detail', label: 'Detail', icon: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4' },
  // ShotLab: Areas (desktop): parts of the photo with their own adjustments; Local keeps retouching there
  { id: 'areas', label: 'Areas', icon: 'M5 3l14 8-6 2-2 6zM3 21h18' },
  { id: 'local', label: 'Retouch', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z' },
  // ShotLab
  { id: 'crop', label: 'Crop', icon: 'M7 3v14h14M3 7h14v14' },
  { id: 'edits', label: 'Edits', icon: 'M4 6h2M10 6h10M4 12h2M10 12h10M4 18h2M10 18h10' },
  { id: 'export', label: 'Export', icon: 'M12 15V4M8 8l4-4 4 4M5 13v6h14v-6' }
]
/** ShotLab (phones): the AI gets its own tab in place of Export (Export lives in the top bar). */
const AI_TOOL = { id: 'ai' as Tool, label: 'Auto', icon: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z' }
/** The desktop rail: the phone's EDIT root (same names, order, icons and colours; Export is the top bar's button). */
const railIcon = (id: ImGroupId): string => IM_GROUPS.find((g) => g.id === id)!.icon
const RAIL: { id: Tool; label: string; icon: string; hue: string }[] = [
  { id: 'looks', label: 'Looks', icon: railIcon('looks'), hue: TOOL_HUE.looks },
  { id: 'adjust', label: 'Adjust', icon: railIcon('detail'), hue: TOOL_HUE.adjust },
  { id: 'areas', label: 'Areas', icon: 'M5 3l14 8-6 2-2 6z', hue: TOOL_HUE.areas },
  { id: 'local', label: 'Retouch', icon: railIcon('retouch'), hue: TOOL_HUE.retouch },
  { id: 'crop', label: 'Crop', icon: railIcon('crop'), hue: TOOL_HUE.crop },
  { id: 'ai', label: 'Auto', icon: railIcon('ai'), hue: TOOL_HUE.ai },
  { id: 'edits', label: 'Edits', icon: 'M4 6h16M4 12h16M4 18h10', hue: TOOL_HUE.edits }
]
/** A tool's colour (the sheet's title and icon): its rail colour; Export has the phone's EXPORT blue. */
const toolHue = (t: Tool): string => RAIL.find((r) => r.id === (t === 'light' || t === 'colour' || t === 'detail' ? 'adjust' : t))?.hue ?? STACK_HUE.export
const PIN_KEY = 'shotdrop.edit.pinOutlines'
const ADJ_NAMES: Record<SliderGroup, string> = { light: 'Light', colour: 'Colour', detail: 'Detail', effects: 'Effects', curve: 'Curve' }
/** What the Adjust tab Detail keeps; the Effects tab has the rest of the old "Detail & effects" panel. */
const TF_NOTE = 'Keeps one tonal range in full colour and sinks the rest toward dark grey. Highlights gives a lit-only, low-key look.'
/** ShotLab: the phone editor: 'new' (the strip, curved slider and group bar) or 'classic' (the dock and sheets). */
const PHONE_UI_KEY = 'shotlab.edit.phoneEditor'
const SLIDER_POS_KEY = 'shotlab.edit.sliderPos'
const ADJ_TAB_KEY = 'shotlab.edit.adjustTab'
/** What the LOOK level (new phone editor) edits: the photo's look, or one area's look (stage 3 reuses the level for areas). */
type LookTarget = { kind: 'photo' } | { kind: 'area'; i: number }
type SliderGroup = 'light' | 'colour' | 'detail' | 'effects' | 'curve'
const CURVE_ICON = 'M4 20C11 20 9 4 20 4'
const TAB_ICON: Record<SliderGroup, string> = { light: 'tLight', colour: 'tColour', detail: 'tDetail', effects: 'tEffects', curve: 'tCurve' }
const CURVE_CH = [{ id: 'curve' as const, label: 'RGB', color: '#e9e9ef' }, { id: 'curveR' as const, label: 'R', color: '#ff5a5f' }, { id: 'curveG' as const, label: 'G', color: '#3ecf7a' }, { id: 'curveB' as const, label: 'B', color: '#6aa8ff' }]
const SWIPE_KEY = 'shotlab.edit.swipeUsed'
const TIP_KEY = 'shotlab.edit.gestureTipShown'
const IM_HIST_KEY = 'shotlab.edit.imHistogram'
/** How far the new phone editor zooms out below fit. */
const MIN_ZOOM_OUT = 0.55
const CLIPW_KEY = 'shotlab.edit.clipWarnings'
/** Settings whose sliding shows the clipping warning by itself (they push the ends of the range). */
const CLIP_KEYS = ['exposure', 'highlights', 'shadows', 'whites', 'blacks', 'contrast']
// AI Denoise is suggested (a glowing button) on high-ISO RAWs until it's pressed once for that photo.
const DN_SEEN_KEY = 'shotlab.edit.denoiseSeen'
const DN_ISO = 3200
const TITLES: Record<Tool, string> = { looks: 'Looks', adjust: 'Adjust', light: 'Light', colour: 'Colour', detail: 'Detail & effects', areas: 'Areas', local: 'Retouch', crop: 'Crop & rotate', edits: 'All edits', export: 'Export', ai: 'Auto' }

const pm = (v: number): string => `${v > 0 ? '+' : ''}${v.toFixed(2)}`
const TEMP_TRACK = 'linear-gradient(90deg,#4a7fd4,#d8d8d8,#e3b23c)'
const TINT_TRACK = 'linear-gradient(90deg,#4caf6a,#d8d8d8,#c255c9)'

/**
 * Edit mode. The photo fills the stage; a dock (left rail on desktop, bottom bar on phones) opens one tool sheet at a
 * time; the AI assistant is a separate panel over the photo that stays open alongside any sheet. Live GPU preview of a
 * linear working image; every change autosaves and can be undone.
 */
export function Edit({ shot, toast, onEdited, mobile = false, onClose, sessionShots = [], chosenShots = [], onFlag, onRate, onVersions, iso }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const glRef = useRef<GradeGL | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [work, setWork] = useState<Working | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [recipe, setRecipe] = useState<Recipe>({})
  const recipeRef = useRef<Recipe>({})
  recipeRef.current = recipe
  const [meta, setMeta] = useState<RecipeMeta | null>(null)
  const [before, setBefore] = useState(false)
  const [splitOn, setSplitOn] = useState(false)
  /** Preview zoom: scale (1 = fit) and pan offset in stage pixels; Space held = pan with the mouse. */
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 })
  const [spaceDown, setSpaceDown] = useState(false)
  // the photo eases back into its allowed range after an over-pan (a CSS transition on the zoom layer)
  const [spring, setSpring] = useState(false)
  const springT = useRef(0)
  const pan = useRef<{ x: number; y: number; zx: number; zy: number } | null>(null)
  const [split, setSplit] = useState(50)
  const [dragging, setDragging] = useState(false)
  const [beforeUrl, setBeforeUrl] = useState<string | null>(null)
  const [hist, setHist] = useState<{ bins: number[]; clipped: number; crushed: number } | null>(null)
  const [showHist, setShowHist] = useState(true)
  /** A look card under the pointer, shown on the photo until the pointer leaves (not applied). */
  const [hoverLook, setHoverLook] = useState<{ name: string; recipe: Recipe } | null>(null)
  /** The new phone editor's Looks sheet: a tapped look is previewed and waits for "Use this look". */
  const [lookPend, setLookPend] = useState<{ id: string; look: Recipe; full?: boolean; name: string; recipe: Recipe } | null>(null)
  const patchRef = useRef<HTMLCanvasElement>(null)
  const mixRef = useRef<HTMLDivElement>(null)
  /** The MASK card's ⓘ legend. */
  const [maskInfo, setMaskInfo] = useState(false)
  /** The photo as shot, for the patch's Before half (decoded from beforeUrl). */
  const beforeImg = useRef<HTMLImageElement | null>(null)
  /** The Detail tab's patch: the preview canvas' centre at 3x, as shot on the left and edited on the right. */
  const drawPatch = (): void => {
    const pc = patchRef.current, cv = canvas.current
    const g = pc?.getContext('2d')
    if (!pc || !g || !cv || !cv.width) return
    const hw = pc.width / 2, sw = hw / 3, sh = pc.height / 3
    g.drawImage(cv, cv.width / 2 - sw, (cv.height - sh) / 2, sw, sh, 0, 0, hw, pc.height)
    g.drawImage(cv, cv.width / 2, (cv.height - sh) / 2, sw, sh, hw, 0, hw, pc.height)
    // ponytail: Before is the uncropped photo at load, so after a crop or rotate its centre can drift from After's.
    const b = beforeImg.current
    if (b?.complete && b.naturalWidth) {
      const fx = b.naturalWidth / cv.width, fy = b.naturalHeight / cv.height
      g.drawImage(b, b.naturalWidth / 2 - sw * fx, (b.naturalHeight - sh * fy) / 2, sw * fx, sh * fy, 0, 0, hw, pc.height)
    }
  }
  useEffect(() => {
    if (!beforeUrl) return void (beforeImg.current = null)
    const i = new Image()
    i.onload = () => drawPatch()
    i.src = beforeUrl
    beforeImg.current = i
  }, [beforeUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  // The helper graphs that read the preview: the colour scope (only mounted while its value is slid / selected) and the export
  // size estimate (only while the Export UI is open). Both must be fed in the same task as a draw: a WebGL canvas without
  // preserveDrawingBuffer is blank once presented, so the estimate reads a 2D copy.
  const scopeH = useRef<ColourScopeHandle | null>(null)
  const estCv = useRef<HTMLCanvasElement | null>(null)
  const [estSrc, setEstSrc] = useState<HTMLCanvasElement | null>(null)
  const [estRev, setEstRev] = useState(0)
  const estOn = useRef(false)
  const copyEst = (): void => {
    const cv = canvas.current
    if (!estOn.current || !cv || !cv.width) return
    const c = (estCv.current ??= document.createElement('canvas'))
    c.width = cv.width
    c.height = cv.height
    c.getContext('2d')!.drawImage(cv, 0, 0)
    setEstSrc(c)
    setEstRev((n) => n + 1)
  }
  /** Draws the preview once and hands that frame to the scope and the estimate (for when one of them has just appeared). */
  const probe = useRef<() => void>(() => undefined)
  const scopeRef = useCallback((h: ColourScopeHandle | null): void => {
    scopeH.current = h
    if (h) probe.current()
  }, [])
  // desktop: the graph of a value, under the Dial's ruler or the slider last touched
  const [deskK, setDeskK] = useState('')
  const deskG = (p: DialParam | undefined, area = false): React.ReactNode => (p ? paramGraph(p.key, p.value, recipe, scopeRef, area) : null)
  /** Top bar "Save preset": the name being typed (null = closed) and whether it keeps the whole edit. */
  const [presetName, setPresetName] = useState<string | null>(null)
  const [presetKind, setPresetKind] = useState<PresetKind>(DEFAULT_KIND)
  /** Preview shows only what one edit touches (eye in the Edits panel): a mode for the shader, and its label. */
  const [show, setShow] = useState<{ mode: number; hue: number; label: string } | null>(null)
  const [pinOutlines, setPinOutlines] = useState(() => store.get(PIN_KEY, '0') === '1')
  const [busy, setBusy] = useState<'ai' | 'auto' | 'export' | 'saveas' | 'share' | 'looks' | 'suggest' | null>(null)
  const [tool, setToolState] = useState<Tool | null>(() => {
    // desktop: the old Light / Colour / Detail tools are tabs of Adjust now
    const t = store.get(TOOL_KEY, mobile ? 'light' : 'adjust')
    const m = !mobile && (t === 'light' || t === 'colour' || t === 'detail') ? 'adjust' : t
    return ((mobile ? TOOLS.some((x) => x.id === m) : RAIL.some((x) => x.id === m) || m === 'export') || (m === 'ai' && aiEnabled) ? m : null) as Tool | null
  })
  /** Desktop sheet header: the ⓘ drawer (a tool's how-to) is open. */
  const [sheetInfo, setSheetInfo] = useState(false)
  const [view, setViewState] = useState<'dial' | 'sliders'>(() => (store.get(VIEW_KEY, 'dial') === 'sliders' ? 'sliders' : 'dial'))
  const [dialSel, setDialSel] = useState<Record<string, string>>({ light: 'exposure', colour: 'temp', detail: 'sharpen', effects: 'glow' })
  const aiBar = useRef<AssistantHandle>(null)
  const [turns, setTurns] = useState<(Turn & { before: Recipe })[]>([])
  const [applied, setApplied] = useState<string | null>(null)
  const [lookRec, setLookRec] = useState<Recipe>({})
  const [strength, setStrength] = useState(100)
  // ShotLab: how much of a look's own vignette to keep (remembered, like Colour pop).
  const [lookVig, setLookVig] = useState(() => {
    try {
      const v = Number(localStorage.getItem('shotlab.edit.lookVignette') ?? 100)
      return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100
    } catch {
      return 100
    }
  })
  // ShotLab: Colour pop 0..100 (50 = normal), remembered; the LOOK level's value and the Looks sheet's thumbnails.
  const [pop, setPopState] = useState(() => {
    try {
      const v = Number(localStorage.getItem(POP_KEY))
      return localStorage.getItem(POP_KEY) === null || !Number.isFinite(v) ? 50 : Math.min(100, Math.max(0, v))
    } catch {
      return 50
    }
  })
  // White balance bookkeeping for looks: the photo's corrected WB, the applied look's shift, and the colour (tone) shift.
  const [wb, setWb] = useState<WB>({ temp: 0, tint: 0 })
  const [lookShift, setLookShift] = useState<WB>({ temp: 0, tint: 0 })
  const [tone, setTone] = useState<Tone>(TONES[0])
  /** White balance picker: the next click on the photo sets Temp / Tint so that spot is neutral. */
  const [picking, setPicking] = useState(false)
  /** Pins for the AI: places pointed at on the photo, each with a comment; `pointing` = the next click drops one. */
  const [pins, setPins] = useState<Pin[]>([])
  const [pointing, setPointing] = useState(false)
  const [pinEdit, setPinEdit] = useState<number | null>(null)
  const [presets, setPresets] = useState<Preset[]>([])
  const [aiLooks, setAiLooks] = useState<AiLook[]>([])
  /** AI-suggested requests for this photo (chips in the AI bar). */
  const [aiChips, setAiChips] = useState<Chip[]>([])
  const [sel, setSel] = useState<Sel>(null)
  const [adding, setAdding] = useState<Adding>(null)
  // Dodge & burn marks start hidden: the photo shows the effect, not a tangle of lines (the eye / M shows them).
  const [brush0, setBrush0] = useState<Brush>({ size: 3, strength: 30, soft: 60, marks: false })
  // Painting a mask gets its own, bigger brush (a 3% dodge brush is a thin line on an arm).
  const [maskBrush, setMaskBrush] = useState<Brush>({ size: 9, strength: 30, soft: 60, marks: false })
  const maskPainting = adding === 'paint' || adding === 'erase'
  // Mask mode: Brush and Erase each Smart or not (Smart: keep to Colour like the stroke's start and / or stop at Edges), the
  // sensitivity new taps and smart strokes get, and the tap or stroke picked to adjust (its dot or sparkle on the photo).
  const [maskModes, setMaskModes] = useState<Record<'paint' | 'erase', { on: boolean; col: boolean; edge: boolean }>>({ paint: { on: false, col: true, edge: false }, erase: { on: false, col: true, edge: false } })
  const [maskSens, setMaskSens] = useState(50)
  const [maskItem, setMaskItem] = useState<MaskItem | null>(null)
  // Radial tool: the swatch was tapped, so the next tap on the photo re-picks the active radial's match colour
  const [repick, setRepick] = useState(false)
  // the area whose ⋯ menu the Areas sheet opens with (from the small ⋯ by the bottom-bar area button)
  // Range mask: which tab is open (Luminance or Colour)
  const [rangeTab, setRangeTab] = useState<'lum' | 'col'>('lum')
  const brush = maskPainting ? maskBrush : brush0
  const setBrush = maskPainting ? setMaskBrush : setBrush0
  // ShotLab: phones: "More" opens a tool's full panel instead of the quick chips + ruler; the Local tool's selected parameter.
  const [more, setMore] = useState(false)
  // ShotLab: the new phone editor (see edit/Immersive): which group, which setting in each, which drawer is open,
  // where the slider sits, and the values of settings switched off (a second tap on a setting brings them back).
  const [phoneUi, setPhoneUiState] = useState<'new' | 'classic'>(() => (store.get(PHONE_UI_KEY, 'new') === 'classic' ? 'classic' : 'new'))
  const setPhoneUi = (v: 'new' | 'classic'): void => {
    setPhoneUiState(v)
    store.set(PHONE_UI_KEY, v)
  }
  const im = mobile && phoneUi === 'new'
  const [imGroup, setImGroup] = useState<ImGroupId>('light')
  // The stacked menu: at the EDIT root (nothing chosen: no strip, no dial) or inside a level (Adjust tab = imGroup; Crop's
  // Perspective / Lens levels = cropSeg). The Adjust tab is remembered.
  const [imRoot, setImRoot] = useState(true)
  const [adjTab, setAdjTab] = useState<SliderGroup>(() => { const v = store.get(ADJ_TAB_KEY, mobile ? 'light' : store.get(TOOL_KEY, 'light')); return v === 'colour' || v === 'detail' || v === 'effects' || v === 'curve' ? v : 'light' })
  const [imSel, setImSel] = useState<Record<SliderGroup, string>>({ light: 'exposure', colour: 'temp', detail: 'sharpen', effects: 'glow', curve: 'pShadows' })
  // Colour's Mixer and Grade levels (which one is open, its channel / range), the Curve tab's channel and whether its graph is being dragged, AI Denoise's note
  const [adjSub, setAdjSub] = useState<null | 'mixer' | 'grade'>(null)
  const [mixCh, setMixCh] = useState<'h' | 's' | 'l'>('s')
  const [gradeW, setGradeW] = useState<'shadows' | 'midtones' | 'highlights' | 'global'>('global')
  const [curveCh, setCurveCh] = useState<'curve' | 'curveR' | 'curveG' | 'curveB'>('curve')
  const [curveDrag, setCurveDrag] = useState(false)
  // Crop group (phone editor): which of Crop | Perspective | Lens the strip shows, and the chosen setting in each
  const [lookSel, setLookSel] = useState('strength')
  const [lookNaming, setLookNaming] = useState<string | null>(null)
  const [imAsk, setImAsk] = useState(false)
  const [cropSeg, setCropSeg] = useState<CropSeg>('crop')
  const [cropSel, setCropSel] = useState<Record<CropSeg, string>>({ crop: 'straighten', persp: 'pv', lens: 'ldist' })
  const [imDrawer, setImDrawer] = useState<null | 'edits' | 'looks' | 'ai' | 'versions' | 'arealook' | 'layers'>(null)
  const [imPos, setImPosState] = useState<SliderPos>(() => { const v = store.get(SLIDER_POS_KEY, 'right'); return v === 'center' || v === 'left' ? v : 'right' })
  const [imSliding, setImSliding] = useState(false)
  // The EXPORT and PHOTO stacks (top-bar Export hold / ▾, and ⋯): they replace the EDIT stack until you go back.
  const [ovl, setOvl] = useState<null | 'x' | 'x-size' | 'x-finish' | 'x-wm' | 'x-batch' | 'x-more' | 'p' | 'p-view' | 'p-rate'>(null)
  const [xSel, setXSel] = useState('')
  const holdX = useRef<{ t?: ReturnType<typeof setTimeout>; fired: boolean }>({ fired: false })
  useEffect(() => setImAsk(false), [ovl])
  // A tap on the photo dims the strip and the Edits button; choosing a group or a setting brings them back.
  const [imDim, setImDim] = useState(false)
  // The zoom minimap shows while zooming or panning and fades a moment after (the new phone editor: less clutter).
  const [mmIdle, setMmIdle] = useState(false)
  const [dnSeen, setDnSeen] = useState<number[]>(() => {
    try {
      return JSON.parse(store.get(DN_SEEN_KEY, '[]')) as number[]
    } catch {
      return []
    }
  })
  const [imHist, setImHist] = useState(() => store.get(IM_HIST_KEY, '0') === '1')
  // ShotLab: every control hidden, just the photo (screenshots); a tap anywhere brings them back
  const [imClean, setImClean] = useState(false)
  // ShotLab: the subject segmenter, loaded and run on each photo as it opens (Select subject areas use its labels)
  const [segState, setSegState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [segVer, setSegVer] = useState(0)
  // ShotLab: Select object (a small SAM model): its state, and whether a tap adds (+) or takes out (-)
  const sam = useSamOnDemand(adding === 'mobj')
  const [maskColour, cycleMaskColour, setMaskColour] = useMaskColour()
  // the one + Add | − Take away switch: what the next piece, tap or stroke does
  const [takeAway, setTakeAway] = useState(false)
  // ShotLab: clipping warnings on the preview (blown highlights red, crushed shadows blue)
  // warn (the default: a note while a tone setting blows out or crushes part of the photo), stripes while sliding, always, off
  type ClipMode = 'warn' | 'slide' | 'on' | 'off'
  const [clipMode, setClipModeState] = useState<ClipMode>(() => { const v = store.get(CLIPW_KEY, 'warn'); return v === 'slide' || v === 'on' || v === 'off' ? v : 'warn' })
  const setClipMode = useCallback((m: ClipMode) => (setClipModeState(m), store.set(CLIPW_KEY, m)), [])
  const clipOn = clipMode === 'on'
  // J and the histogram's CLIP: always on, or off
  const toggleClip = useCallback(() => setClipModeState((m) => { const n = m === 'on' ? 'warn' : 'on'; store.set(CLIPW_KEY, n); return n }), [])
  // shown by itself while a tone setting is slid or swiped (set further down, where the slider state is)
  const [clipAuto, setClipAuto] = useState(false)
  const clipShown = clipOn || (clipMode === 'slide' && clipAuto)
  const histAt = useRef(0)
  const [clipNote, setClipNote] = useState(false)
  const [noteKick, setNoteKick] = useState(0)
  const notePinned = useRef(false)
  useEffect(() => {
    setMmIdle(false)
    const t = setTimeout(() => setMmIdle(true), 1200)
    return () => clearTimeout(t)
  }, [zoom.s, zoom.x, zoom.y])
  // The gesture tip: by itself the first few times the editor opens, and from ⋯ › Gestures any time.
  const [imTip, setImTip] = useState(false)
  const closeTip = useCallback(() => setImTip(false), [])
  useEffect(() => setImDim(false), [imGroup, imSel])
  useEffect(() => { if (imDrawer !== 'looks') setLookPend(null) }, [imDrawer])
  useEffect(drawPatch, [hist, imGroup, imSel, adjSub, tool, adjTab]) // eslint-disable-line react-hooks/exhaustive-deps
  const offVals = useRef<Record<string, number>>({})
  // Areas: the bar, strip and gestures edit the selected area (a local) instead of the whole photo.
  const [areaMode, setAreaMode] = useState(false)
  // The stacked menu's Areas levels: the list (AREAS), NEW AREA, or inside the chosen area (AREA n, its Adjust or its Look); MASK is `adding`.
  const [areaView, setAreaView] = useState<'list' | 'new' | 'area' | 'look' | 'acts'>('list')
  // Desktop Areas panel: Layers list, the area's Look picker and its ⋯ actions open inline
  const [deskLayers, setDeskLayers] = useState(false)
  const [deskLook, setDeskLook] = useState(false)
  const [deskActs, setDeskActs] = useState(false)
  const areaTabs = useRef<Record<number, SliderGroup>>({})
  const areaOff = useRef<Record<number, Record<string, number>>>({})
  const [, bumpOff] = useState(0)
  const [localParam, setLocalParam] = useState('exposure')
  const [maskVer, setMaskVer] = useState(0)
  const [ai, setAi] = useState<AiState | null>(null)
  const [model, setModel] = useState(() => store.get(MODEL_KEY, ''))
  const [look, setLook] = useState(() => store.get(LOOK_KEY, DEFAULT_LOOK))
  const [consent, setConsent] = useState<null | { provider: string; resolve: (ok: boolean) => void }>(null)
  // ShotLab: the export choices (format, quality, size, metadata, sharpening, name, watermark), saved in lab/export-options
  const { opts: xo, set: setXo, formats: xoFormats } = useExportOptions()
  const format: ExportFormat = xo.format
  /** The photo's versions (one implicit "Edit" until a second is added). */
  const [versions, setVersions] = useState<Version[]>([])
  const [versionBusy, setVersionBusy] = useState(false)
  /** Videos: the clip's state (frame shown, key frames) and a running export's progress. */
  const [videoJob, setVideoJob] = useState<GradeJob | null>(null)
  /** The top bar's Export menu (format, Save as, copy / paste settings, batch). */
  const [exportMenu, setExportMenu] = useState(false)
  const exportWrap = useRef<HTMLDivElement>(null)
  /** Desktop top bar: the ⋯ menu (the phone's PHOTO card entries) and the Versions popover it opens. */
  const [deskMore, setDeskMore] = useState<null | 'menu' | 'versions'>(null)
  const moreWrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!deskMore) return
    const off = (e: PointerEvent): void => {
      if (!moreWrap.current?.contains(e.target as Node)) setDeskMore(null)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        setDeskMore(null)
      }
    }
    window.addEventListener('pointerdown', off)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', off)
      window.removeEventListener('keydown', esc, true)
    }
  }, [deskMore])
  /** Export preview: downscaled JPEG data URL for Clarity recordings. */
  const [exportPreview, setExportPreview] = useState<string | null>(null)
  /** Share preview: brief preview shown before native share sheet on mobile. */
  const [sharePreview, setSharePreview] = useState(false)
  useEffect(() => {
    if (!exportMenu) return
    const off = (e: PointerEvent): void => {
      if (!exportWrap.current?.contains(e.target as Node)) setExportMenu(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        setExportMenu(false)
      }
    }
    window.addEventListener('pointerdown', off)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', off)
      window.removeEventListener('keydown', esc, true)
    }
  }, [exportMenu])
  
  // Generate export preview when export tool is shown or export menu opens
  useEffect(() => {
    if ((tool === 'export' || exportMenu) && work && shotId !== null) {
      void generateExportPreview()
    } else if (!exportMenu) {
      setExportPreview(null)
    }
  }, [tool, imDrawer, exportMenu, format, work, recipe])
  
  const shotId = shot?.id ?? null
  // HDR (gain-map) export is only for photos with highlight headroom: a RAW on the new pipeline
  const [hdrStops, setHdrStops] = useState(0)
  const hdrOk = hdrStops > 0
  useEffect(() => {
    let live = true
    setHdrStops(0)
    if (shotId != null) void headroomFor(shotId).then((h) => live && setHdrStops(h > 1 ? Math.log2(h) : 0)).catch(() => undefined)
    return () => void (live = false)
  }, [shotId])
  // The photo's full pixel size, then the size an export would write (after crop and resize), shown under Size in Export
  const [fullDim, setFullDim] = useState<{ w: number; h: number } | null>(null)
  const exportOpen = tool === 'export' || !!ovl?.startsWith('x')
  useEffect(() => {
    let live = true
    setFullDim(null)
    if (exportOpen && shotId != null && work) void fullSizeOf(shotId, work).then((d) => live && setFullDim(d)).catch(() => undefined)
    return () => void (live = false)
  }, [exportOpen, shotId, work])
  const cropped = useMemo(() => {
    if (!fullDim) return null
    const v = geoView(recipe.geometry, fullDim.w, fullDim.h, 'final', recipe.lens)
    return { w: v?.w ?? fullDim.w, h: v?.h ?? fullDim.h }
  }, [fullDim, recipe.geometry, recipe.lens])
  const idRef = useRef(shotId)
  idRef.current = shotId
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Undo / redo: recipes as saved. `saved` is what the server has; edits since then are "pending".
  const saved = useRef<Recipe>({})
  const undoStack = useRef<Recipe[]>([])
  const redoStack = useRef<Recipe[]>([])
  const [, bumpHistory] = useState(0)

  const setTool = (t: Tool | null): void => {
    setToolState(t)
    setShow(null)
    setMore(false) // ShotLab
    setSheetInfo(false)
    store.set(TOOL_KEY, t ?? '')
    if (t !== 'local') setAdding(null)
  }
  const setView = (v: 'dial' | 'sliders'): void => {
    setViewState(v)
    store.set(VIEW_KEY, v)
  }
  /** A full preset (the whole edit) is applied: no strength slider; taking it off restores the edit from before it. */
  const [appliedFull, setAppliedFull] = useState(false)
  const beforePreset = useRef<Recipe | null>(null)
  /** The applied full preset brought its own local edits (so taking it off restores the photo's). */
  const presetLocal = useRef(false)
  /** The one Reset all (⋯ menu, after its confirm): the recipe and everything that shadows it. */
  const resetEverything = (): void => {
    update(() => ({}))
    resetLook({})
    offVals.current = {}
    areaOff.current = {}
    setSel(null)
    setImAsk(false)
    setImRoot(true)
  }
  const resetLook = (r: Recipe): void => {
    setAppliedFull(false)
    beforePreset.current = null
    setWb({ temp: r.temp ?? 0, tint: r.tint ?? 0 })
    setLookShift({ temp: 0, tint: 0 })
    setTone(TONES[0])
    setApplied(null)
    setLookRec({})
    setStrength(100)
  }

  // GL context lives as long as the canvas. The canvas unmounts while no shot is selected (e.g. switching days), so a
  // new one needs its own context; the old one would keep drawing to a detached canvas.
  // If the browser drops the context anyway (too many live contexts, GPU reset), it's rebuilt when restored and the
  // photo re-uploaded (glGen), instead of the preview staying black.
  const hasShot = !!shot
  const [glGen, setGlGen] = useState(0)
  /** The working image currently uploaded to glRef's context. */
  const glImage = useRef<Working | null>(null)
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    try {
      glRef.current = new GradeGL(c)
      glRef.current.enableP3() // a wide-gamut screen gets a Display P3 canvas (exports and the export preview stay sRGB)
    } catch (e) {
      setErr((e as Error).message)
    }
    const lost = (e: Event): void => e.preventDefault() // allow a restore
    const restored = (): void => setGlGen((g) => g + 1)
    c.addEventListener('webglcontextlost', lost)
    c.addEventListener('webglcontextrestored', restored)
    return () => {
      c.removeEventListener('webglcontextlost', lost)
      c.removeEventListener('webglcontextrestored', restored)
      glRef.current?.dispose()
      glRef.current = null
      glImage.current = null
    }
  }, [hasShot, glGen])
  // The phone editor centres the photo in the stage: the zoom layer takes the photo's aspect (--ar), sits --py down (a
  // landscape photo is shorter than the stage; it glides as the menus grow) and the zoom pivot stays at the stage's
  // centre (--oy, in the layer's own coordinates), so pinch and pan keep their maths.
  useEffect(() => {
    const c = canvas.current, st = stage.current
    if (!c || !st) return
    const set = (): void => {
      const sh = st.clientHeight
      const ph = c.width && c.height ? Math.min(sh, st.clientWidth / (c.width / c.height)) : sh
      const py = Math.max(0, (sh - ph) / 2)
      if (c.width && c.height) st.style.setProperty('--ar', String(c.width / c.height))
      st.style.setProperty('--py', `${py}px`)
      st.style.setProperty('--oy', `${sh / 2 - py}px`)
    }
    set()
    const mo = new MutationObserver(set), ro = new ResizeObserver(set)
    mo.observe(c, { attributes: true, attributeFilter: ['width', 'height'] })
    ro.observe(st)
    return () => (mo.disconnect(), ro.disconnect())
  }, [hasShot, glGen])

  useEffect(() => {
    api.aiState().then(setAi).catch(() => undefined)
    api.presets().then(setPresets).catch(() => undefined)
  }, [])

  /** A shot that is just a video file: one grade for the whole clip, edited on the frame under the timeline. */
  const isVideo = !!shot?.files.some((f) => f.kind === 'video') && !shot?.files.some((f) => f.kind === 'raw' || f.kind === 'jpeg')
  // Load the working image and the saved recipe for each shot.
  useEffect(() => {
    clearTimeout(saveTimer.current)
    setWork(null)
    setErr(null)
    setHist(null)
    setRecipe({})
    setMeta(null)
    setAiLooks([])
    setAiChips([])
    setShow(null)
    setPins([])
    setPointing(false)
    setPinEdit(null)
    setZoom({ s: 1, x: 0, y: 0 })
    setHoverLook(null)
    setPresetName(null)
    setPicking(false)
    setSel(null)
    setAdding(null)
    setBeforeUrl(null)
    setTurns([])
    resetLook({})
    saved.current = {}
    undoStack.current = []
    redoStack.current = []
    if (shotId === null) return
    const ctl = new AbortController()
    const raw = !!shot?.files.some((f) => f.kind === 'raw')
    const vid = !!shot?.files.some((f) => f.kind === 'video') && !shot?.files.some((f) => f.kind === 'raw' || f.kind === 'jpeg')
    setLoading(raw ? 'Developing RAW…' : vid ? 'Reading the video…' : 'Loading…')
    api.versions(shotId).then((v) => !ctl.signal.aborted && setVersions(v)).catch(() => setVersions([]))
    Promise.all([vid ? clip.open(shotId, ctl.signal).then((img) => parseWorking(toSdw1(img))) : api.working(shotId, ctl.signal).then(parseWorking), api.grade(shotId)])
      .then(([w, g]) => {
        if (ctl.signal.aborted) return
        setRecipe(g.recipe)
        saved.current = g.recipe
        setMeta(g.meta)
        resetLook(g.recipe)
        const gl = glRef.current
        if (gl) {
          gl.setImage(w)
          glImage.current = w
          // The "Original" side of the compare slider: the photo as shot (no edits), snapshotted once per photo.
          gl.draw(prepare(NO_EDIT, w.raw ? BASE_RAW : BASE_JPEG))
          setBeforeUrl(gl.canvas.toDataURL('image/jpeg', 0.92))
        }
        setWork(w)
        // Desktop RAW: open on the quick image, then swap in the fully developed one (same recipe, only sharper). The
        // swap re-uploads the texture and every size-keyed memo (geo, vignette, masks, detail) follows `work`.
        if (raw) {
          const id = shotId
          void api.upgradedWorking(id, ctl.signal).then((buf) => {
            if (!buf || ctl.signal.aborted || idRef.current !== id) return
            const up = parseWorking(buf)
            if (glRef.current) {
              glRef.current.setImage(up)
              glImage.current = up
            }
            setWork(up)
          }).catch(() => undefined)
        }
      })
      .catch((e) => !ctl.signal.aborted && setErr((e as Error).message))
      .finally(() => !ctl.signal.aborted && setLoading(null))
    return () => ctl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotId])

  // ShotLab: AI Denoise. Once the photo's AI result is ready the working image becomes the blend, and follows Amount.
  const aiAmount = recipe.denoise?.ai ?? 0
  const [aiTick, setAiTick] = useState(0)
  useEffect(() => aiSubscribe(() => setAiTick((n) => n + 1)), [])
  /** Amount the uploaded working image was made with (0 = plain). */
  const aiShown = useRef(0)
  useEffect(() => {
    aiShown.current = 0
  }, [shotId])
  useEffect(() => {
    if (shotId === null || !work || (aiAmount === 0 && aiShown.current === 0)) return
    let live = true
    const id = shotId
    const t = setTimeout(() => {
      void api.workingFor(id, aiAmount).then((buf) => {
        if (!live || !buf || idRef.current !== id) return
        const w = parseWorking(buf)
        if (glRef.current) {
          glRef.current.setImage(w)
          glImage.current = w
        }
        aiShown.current = aiAmount
        setWork(w)
      })
    }, 80)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotId, aiAmount, aiTick, !!work])

  const base = work?.raw ? BASE_RAW : BASE_JPEG
  const shown = before ? NO_EDIT : hoverLook?.recipe ?? recipe
  const prepared = useMemo(() => prepare(shown, base), [shown, base])
  // ShotLab geometry: the Crop tool shows the whole straightened frame; Local and the pickers need the photo as it is
  // (their overlays work in the photo's own coordinates); everything else shows the final crop.
  // ShotLab: Retouch shows the crop too (its handles follow the geometry); picking and pins work on the whole photo.
  const geoMode = tool === 'crop' ? 'frame' : picking || pointing ? null : 'final'
  const geoKey = JSON.stringify(recipe.geometry ?? null) + JSON.stringify(recipe.lens ?? null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const geo = useMemo(() => (work && geoMode ? geoView(recipe.geometry, work.width, work.height, geoMode, recipe.lens) : null), [work, geoMode, geoKey])
  // The vignette always sits on the final crop, even when the canvas shows the whole frame (Crop) or photo (Local).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const vig = useMemo(() => (work ? vignetteMap(recipe.geometry, work.width, work.height, geoMode ?? 'source') : null), [work, geoMode, geoKey])

  // Full-detail zoom: only for the plain graded final view (not Before, split, "show what this affects", clipping stripes,
  // a hovered look, or the whole-frame / whole-photo views, which differ from what the full-size render would draw).
  const detail = useDetail({ shotId, enabled: !isVideo && !before && !splitOn && !show && !clipShown && !hoverLook && geoMode === 'final', recipe, zoom, work, preview: canvas })

  // A new context (after a remount or a restore) needs the photo uploaded again.
  useEffect(() => {
    if (work && glRef.current && glImage.current !== work) {
      glRef.current.setImage(work)
      glImage.current = work
    }
  }, [work, glGen, hasShot])

  // Draw on every change; the histogram follows a frame later so slider drags stay smooth.
  useEffect(() => {
    if (!work || !glRef.current) return
    glRef.current.show = show ? [show.mode, show.hue] : [0, 0]
    glRef.current.maskColour = maskColour
    glRef.current.clip = clipShown
    glRef.current.draw(prepared, geo, undefined, vig)
    if (show) return
    const measure = (): void => {
      const g = glRef.current
      if (!g) return
      // the stripes would count themselves: measure a plain draw, then put them back
      if (clipShown) {
        g.clip = false
        g.draw(prepared, geo, undefined, vig)
      }
      drawPatch()
      if (canvas.current) scopeH.current?.draw(canvas.current)
      copyEst()
      setHist(g.histogram())
      if (clipShown) {
        g.clip = true
        g.draw(prepared, geo, undefined, vig)
      }
      histAt.current = performance.now()
    }
    if (clipAuto && performance.now() - histAt.current > 160) measure()
    const t = setTimeout(measure, 120)
    return () => clearTimeout(t)
  }, [prepared, work, maskVer, glGen, show, geo, vig, clipShown, segVer, clipAuto, maskColour])
  const xOpen = !isVideo && (im ? ovl !== null && ovl.startsWith('x') : tool === 'export')
  estOn.current = xOpen
  probe.current = (): void => {
    const g = glRef.current, cv = canvas.current
    if (!g || !cv || !work || show || clipShown) return
    g.draw(prepared, geo, undefined, vig)
    scopeH.current?.draw(cv)
    copyEst()
  }
  useEffect(() => { if (xOpen) probe.current() }, [xOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  // The subject segmenter loads only when something needs it: the Parts tool is open, or an area uses its parts (the
  // assistant naming parts makes such an area). Export and zoom render wait for it themselves (lab/segment ensureSeg).
  const needSeg = !isVideo && (adding === 'mseg' || recipeNeedsSeg(recipe))
  useEffect(() => {
    setSegPhoto(isVideo ? null : (work as Parameters<typeof setSegPhoto>[0])) // video: static areas only (no per-frame object masks yet)
    setSegState('loading')
    setSegVer((v) => v + 1)
  }, [work, isVideo])
  useEffect(() => {
    if (!work || !needSeg) return
    let live = true
    ensureSeg()
      .then(() => {
        if (!live) return
        setSegState('ready')
        setSegVer((v) => v + 1)
      })
      .catch((e) => {
        console.warn(`[segment] ${(e as Error).message}`)
        if (live) setSegState('failed')
      })
    return () => {
      live = false
    }
  }, [work, needSeg])

  // Select object: another photo has other maps; then every prompt set in the recipe gets its map (decoded on this device
  // once the model is here: the encoder's embeddings are cached per photo).
  useEffect(() => {
    clearObjMaps()
  }, [shot?.id])
  const objs = useMemo(() => {
    const out: AreaObj[] = []
    const walk = (m?: AreaMask): void => {
      if (m?.obj) out.push(m.obj)
      m?.parts?.forEach(walk)
    }
    for (const l of recipe.local ?? []) if (!l.off) walk(l.mask)
    return out
  }, [recipe.local])
  const objSig = objs.map(objKey).join('|')
  useEffect(() => {
    if (work) syncObjMaps(work, objs, () => setSegVer((v) => v + 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [work, objSig, sam.cached])

  // Dodge & burn: rasterise the strokes into the mask texture whenever they change.
  const strokesKey = JSON.stringify(recipe.strokes ?? [])
  useEffect(() => {
    if (!work || !glRef.current) return
    let live = true
    void strokeMask(recipe.strokes, work.width, work.height).then((m) => {
      if (!live || !glRef.current) return
      glRef.current.setMask(m)
      setMaskVer((v) => v + 1)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokesKey, work, glGen])

  // Reads the working image for heal source search.
  const sampler = useMemo(() => (work ? { sample: workingSampler(work), w: work.width, h: work.height } : null), [work])
  /** A new mask radial at x, y: Match colour (sampled at its centre) and Stop at edges start on. */
  const newRad = (x: number, y: number): AreaRad => ({ x, y, r: 0.2, feather: 60, edges: true, ...(sampler ? { match: 30, mc: centreColour(sampler.sample, sampler.w, sampler.h, x, y) } : {}) })

  // ---- saving and history
  const same = (a: Recipe, b: Recipe): boolean => JSON.stringify(a) === JSON.stringify(b)
  const record = (prev: Recipe): void => {
    undoStack.current.push(prev)
    if (undoStack.current.length > 100) undoStack.current.shift()
    redoStack.current = []
    bumpHistory((n) => n + 1)
  }
  const persist = useCallback(
    (rc: Recipe) => {
      if (shotId === null) return
      clearTimeout(saveTimer.current)
      const id = shotId
      let waits = 0
      const save = (): void => {
        // A finger is down: a second one may still cancel the action it started, so nothing is saved (or made undoable) yet.
        if (touches.down() && waits++ < 120) return void (saveTimer.current = setTimeout(save, 350))
        if (!same(rc, saved.current)) record(saved.current)
        saved.current = rc
        api
          .saveGrade(id, rc)
          .then((g) => {
            if (idRef.current === id) setMeta(g.meta)
            onEdited(id, !!g.meta)
          })
          .catch((e) => toast(`Couldn't save the edit: ${(e as Error).message}`, 'error'))
      }
      saveTimer.current = setTimeout(save, 350)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shotId, onEdited, toast]
  )
  const update = useCallback(
    (fn: (r: Recipe) => Recipe) => {
      setRecipe((r) => {
        const n = sanitize({ ...fn(r), reason: undefined })
        persist(n)
        return n
      })
    },
    [persist]
  )
  /** ShotLab: the AI bar's Denoise chip (status, and a click that toggles it). */
  const denoiseChip = useDenoiseChip(shotId, recipe, update)
  /** Video: the clip, its timeline and export. Each frame replaces the working image (graded live like a photo). */
  const clip = useClip({
    shotId, shotName: shot?.name ?? 'video', recipe, update, mobile: !!mobile, toast,
    show: (img: Linear16) => {
      const w = parseWorking(toSdw1(img))
      glRef.current?.setImage(w)
      glImage.current = w
      setWork(w)
    },
    flush: async () => { clearTimeout(saveTimer.current); if (shotId !== null) await api.saveGrade(shotId, recipeRef.current) },
    gl: () => glRef.current
  })
  /** A recipe the server already saved (AI, Auto): one undo step. */
  const takeSaved = (rc: Recipe, m: RecipeMeta | null): void => {
    clearTimeout(saveTimer.current)
    if (!same(rc, saved.current)) record(saved.current)
    saved.current = rc
    setRecipe(rc)
    setMeta(m)
    setSel(null)
    if (shotId !== null) onEdited(shotId, true)
  }
  /** Jump to a recipe (undo / redo / undo an AI turn) and save it now. */
  const jumpTo = (rc: Recipe): void => {
    if (shotId === null) return
    clearTimeout(saveTimer.current)
    saved.current = rc
    setRecipe(rc)
    setSel(null)
    setApplied(null)
    const id = shotId
    api.saveGrade(id, rc).then((g) => idRef.current === id && setMeta(g.meta)).catch((e) => toast((e as Error).message, 'error'))
  }
  const undo = (): void => {
    const cur = recipeRef.current
    // An edit still waiting to save is the first thing to undo.
    const target = !same(cur, saved.current) ? saved.current : undoStack.current.pop()
    if (!target) return
    redoStack.current.push(cur)
    bumpHistory((n) => n + 1)
    jumpTo(target)
  }
  const redo = (): void => {
    const target = redoStack.current.pop()
    if (!target) return
    undoStack.current.push(recipeRef.current)
    bumpHistory((n) => n + 1)
    jumpTo(target)
  }
  const canUndo = undoStack.current.length > 0 || !same(recipe, saved.current)
  const canRedo = redoStack.current.length > 0

  // ---- slider helpers
  const setNum = (k: keyof Recipe, v: number): void => {
    // Moving Temp or Tint by hand redefines the corrected white balance under any look or colour shift.
    if (k === 'temp') setWb((w) => ({ ...w, temp: v - lookShift.temp - tone.temp }))
    if (k === 'tint') setWb((w) => ({ ...w, tint: v - lookShift.tint - tone.tint }))
    update((r) => ({ ...r, [k]: v }))
  }
  /** Drops a pin for the AI where the photo was clicked (zoom-aware: the canvas' box is the zoomed one). */
  const dropPin = (e: React.PointerEvent): void => {
    const c = canvas.current
    if (!c || !work || pins.length >= 9) return
    const box = c.getBoundingClientRect(), a = work.width / work.height
    const dw = box.width / box.height > a ? box.height * a : box.width, dh = dw / a
    const x = (e.clientX - box.left - (box.width - dw) / 2) / dw, y = (e.clientY - box.top - (box.height - dh) / 2) / dh
    if (x < 0 || y < 0 || x > 1 || y > 1) return
    setPins((l) => [...l, { x, y, note: '' }])
    setPinEdit(pins.length)
  }

  /**
   * White balance from a click: averages a small patch of the unedited working image there, finds the Temp / Tint that
   * make it neutral, and keeps any look or colour shift on top (so a warm look stays warm; with none, the spot is grey).
   */
  const pickWhite = (e: React.PointerEvent): void => {
    const c = canvas.current
    if (!c || !work || !sampler) return
    const box = c.getBoundingClientRect(), a = work.width / work.height
    const dw = box.width / box.height > a ? box.height * a : box.width, dh = dw / a
    const x = ((e.clientX - box.left - (box.width - dw) / 2) / dw) * work.width
    const y = ((e.clientY - box.top - (box.height - dh) / 2) / dh) * work.height
    if (x < 0 || y < 0 || x >= work.width || y >= work.height) return
    // A 9x9 grid over about half a percent of the long edge: steadies sensor noise and fine texture.
    const R = Math.max(2, Math.max(work.width, work.height) * 0.005), t = new Float32Array(3), acc: [number, number, number] = [0, 0, 0]
    let n = 0, clipped = false
    for (let j = -4; j <= 4; j++)
      for (let i = -4; i <= 4; i++) {
        sampler.sample(x + (i / 4) * R, y + (j / 4) * R, t)
        if (Math.max(t[0], t[1], t[2]) >= 0.97) clipped = true
        acc[0] += t[0]
        acc[1] += t[1]
        acc[2] += t[2]
        n++
      }
    const wbn = clipped ? null : neutralFrom([acc[0] / n, acc[1] / n, acc[2] / n])
    if (!wbn) {
      toast(clipped ? 'That spot is blown out, so its colour can’t be read. Pick a white or grey with some detail.' : 'That spot is too dark to read. Pick a brighter white or grey.', 'error')
      return
    }
    setPicking(false)
    setWb(wbn)
    const clampT = (v: number): number => Math.max(-100, Math.min(100, Math.round(v)))
    update((r) => ({ ...r, temp: clampT(wbn.temp + lookShift.temp + tone.temp), tint: clampT(wbn.tint + lookShift.tint + tone.tint) }))
    toast(`White balance set from that spot: Temp ${wbn.temp > 0 ? '+' : ''}${wbn.temp}, Tint ${wbn.tint > 0 ? '+' : ''}${wbn.tint}`)
  }
  const setHsl = (b: HslBand, ch: 'h' | 's' | 'l', v: number): void => update((r) => ({ ...r, hsl: { ...r.hsl, [b]: { ...r.hsl?.[b], [ch]: v } } }))
  const setWheel = (w: 'shadows' | 'midtones' | 'highlights', p: Partial<Wheel>): void =>
    update((r) => ({ ...r, grade: { ...r.grade, [w]: { hue: 30, sat: 0, ...r.grade?.[w], ...p } } }))
  const setFocus = (f: Partial<Focus> | null): void =>
    update((r) => {
      if (!f) {
        const n = { ...r }
        delete n.focus
        return n
      }
      return { ...r, focus: { range: 'highlights', darken: 60, desat: 80, ...r.focus, ...f } }
    })
  const FOCUS_MODE: Record<FocusRange, number> = { shadows: 2, midtones: 3, highlights: 4 }
  const setVignette = (p: Partial<{ amount: number; midpoint: number; feather: number }>): void =>
    update((r) => ({ ...r, vignette: { amount: r.vignette?.amount ?? 0, midpoint: r.vignette?.midpoint ?? 50, feather: r.vignette?.feather ?? 50, ...p } }))
  // Film grain: any setting moves the whole thing; no amount means no grain at all (the recipe key goes away).
  const setGrain = (p: Partial<{ amount: number; size: number; roughness: number }>): void =>
    update((r) => {
      const g = { amount: r.grain?.amount ?? 0, size: r.grain?.size ?? 50, roughness: r.grain?.roughness ?? 50, ...p }
      const { grain: _g, ...rest } = r
      return g.amount ? { ...rest, grain: g } : rest
    })
  // ShotLab: noise reduction in effect (the recipe's, else the base's default) and the default itself.
  const dn = denoiseOf(recipe, base)
  const dnBase = { luma: base.denoise?.luma ?? 0, color: base.denoise?.color ?? 0 }
  const setDenoise = (d: Partial<{ luma: number; color: number }>): void => update((r) => ({ ...r, denoise: { ...denoiseOf(r, base), ...d } }))
  /** Eye toggles: show what an edit affects (shader show modes; labels are shared with the Edits panel). */
  const eyeFor = (mode: number, hueC: number, label: string): EyeState => ({
    on: show?.label === label,
    toggle: () => setShow((s) => (s?.label === label ? null : { mode, hue: hueC, label }))
  })
  const num = (k: keyof Recipe, label: string, min = -100, max = 100, extra: Partial<DialParam> = {}): DialParam => ({
    key: k,
    label,
    value: (recipe[k] as number | undefined) ?? 0,
    min,
    max,
    onChange: (v) => setNum(k, v),
    // Sharpen, clarity, glow and halation only have something to show once they're on.
    eye: SHOW_MODES[k] && (![8, 9, 10, 12].includes(SHOW_MODES[k]) || (recipe[k] as number | undefined)) ? eyeFor(SHOW_MODES[k], 0, label.toLowerCase()) : undefined,
    ...extra
  })
  const params: Record<'light' | 'colour' | 'detail', DialParam[]> = {
    light: [
      num('exposure', 'Exposure', -4, 4, { step: 0.05, fmt: pm }),
      num('contrast', 'Contrast'),
      num('highlights', 'Highlights'),
      num('shadows', 'Shadows'),
      num('whites', 'Whites'),
      num('blacks', 'Blacks')
    ],
    colour: [num('temp', 'Temp', -100, 100, { track: TEMP_TRACK }), num('tint', 'Tint', -100, 100, { track: TINT_TRACK }), num('vibrance', 'Vibrance'), num('saturation', 'Saturation')],
    detail: [
      num('sharpen', 'Sharpen', 0, 100),
      // ShotLab: sharpen only edges (its eye shows where, white on black); only while there's sharpening
      ...(recipe.sharpen ? [num('sharpenMask', 'Masking', 0, 100, { sub: true })] : []),
      num('texture', 'Texture'),
      num('clarity', 'Clarity'),
      num('dehaze', 'Dehaze'),
      num('glow', 'Glow', 0, 100),
      num('halation', 'Halation', 0, 100),
      num('fringe', 'Fringe', 0, 100),
      { key: 'vignette', label: 'Vignette', value: recipe.vignette?.amount ?? 0, min: -100, max: 100, onChange: (v) => setVignette({ amount: v }), eye: eyeFor(7, 0, 'vignette') },
      { key: 'midpoint', label: 'Midpoint', value: recipe.vignette?.midpoint ?? 50, min: 0, max: 100, reset: 50, onChange: (v) => setVignette({ midpoint: v }) },
      { key: 'feather', label: 'Vignette feather', value: recipe.vignette?.feather ?? 50, min: 0, max: 100, reset: 50, onChange: (v) => setVignette({ feather: v }) },
      { key: 'grain', label: 'Grain', value: recipe.grain?.amount ?? 0, min: 0, max: 100, onChange: (v) => setGrain({ amount: v }) },
      ...(recipe.grain
        ? [
            { key: 'grainSize', label: 'Size', value: recipe.grain.size, min: 0, max: 100, reset: 50, onChange: (v: number) => setGrain({ size: v }), sub: true },
            { key: 'grainRough', label: 'Roughness', value: recipe.grain.roughness, min: 0, max: 100, reset: 50, onChange: (v: number) => setGrain({ roughness: v }), sub: true }
          ]
        : []),
      // ShotLab: noise reduction (reset = the photo's default: RAW gets colour 25)
      { key: 'nrLuma', label: 'Noise', value: dn.luma, min: 0, max: 100, reset: dnBase.luma, onChange: (v) => setDenoise({ luma: v }) },
      { key: 'nrColor', label: 'Colour noise', value: dn.color, min: 0, max: 100, reset: dnBase.color, onChange: (v) => setDenoise({ color: v }) }
    ]
  }

  // Tonal focus as sliders: which range to keep (Off / Shadows / Midtones / Highlights), then how dark and grey the rest goes.
  const RANGES = ['shadows', 'midtones', 'highlights'] as const
  const fr = recipe.focus
  const focusParams: DialParam[] = [
    { key: 'focus', label: 'Tonal focus', value: fr ? RANGES.indexOf(fr.range) + 1 : 0, min: 0, max: 3, reset: 0, fmt: (v) => ['Off', 'Shadows', 'Midtones', 'Highlights'][Math.round(v)], onChange: (v) => setFocus(v < 0.5 ? null : { range: RANGES[Math.round(v) - 1] }), eye: fr ? eyeFor(FOCUS_MODE[fr.range], 0, `${fr.range} (focus)`) : undefined },
    ...(fr
      ? [
          { key: 'focusDarken', label: 'Darken rest', value: fr.darken, min: 0, max: 100, reset: 60, onChange: (v: number) => setFocus({ darken: v }), sub: true },
          { key: 'focusDesat', label: 'Grey rest', value: fr.desat, min: 0, max: 100, reset: 80, onChange: (v: number) => setFocus({ desat: v }), sub: true }
        ]
      : [])
  ]
  // ShotLab: the new phone editor's groups. Moving a setting by hand forgets it was "switched off".
  const imLocal = localTool({ brush, setBrush, sampler, recipe, update, sel, setSel, adding, setAdding, noLocal: im, onEditMask: (i) => pickerActs.onEditMask(i) })
  const areasOn = im ? areaMode : !mobile && tool === 'areas'
  const areaI = areasOn && sel?.kind === 'local' && recipe.local?.[sel.i] ? sel.i : null
  const areaThumbs = useMaskThumbs(!mobile && tool === 'areas' ? recipe.local ?? [] : [], sampler)
  // building a selected area: taps select, the brush adds or erases (the photo takes one finger; no swipes)
  const areaBuilding = areasOn && (adding === 'select' || adding === 'paint' || adding === 'erase' || adding === 'mrad' || adding === 'mgrad' || adding === 'mseg' || adding === 'mrange' || adding === 'mobj' || adding === 'mhand')
  useEffect(() => (setDeskLayers(false), setDeskLook(false), setDeskActs(false)), [areaI, areaBuilding])
  // Which Areas level is in front (MASK while a mask is built; a chosen area that is gone drops back to the list)
  const aLv: 'list' | 'new' | 'area' | 'look' | 'acts' | 'mask' = areaBuilding ? 'mask' : areaView === 'new' ? 'new' : areaI === null ? 'list' : areaView === 'list' ? 'area' : areaView
  // AREA n is the area's Adjust: it always sits on one of the area's tabs (its remembered one)
  useEffect(() => {
    if (areaMode && aLv === 'area' && areaI !== null && !['light', 'colour', 'detail'].includes(imGroup)) setImGroup(areaTabs.current[areaI] ?? 'light')
  }, [areaMode, aLv, areaI, imGroup])
  const imOff = (): Record<string, number> => (areaI !== null ? (areaOff.current[areaI] ??= {}) : offVals.current)
  const imWrap = (p: DialParam): DialParam => ({ ...p, onChange: (v) => { delete imOff()[p.key]; p.onChange(v) } })
  // Colour > Mixer: the 8 bands of the chosen channel; Colour > Grade: the chosen range's Hue, Amount and Lum, and Balance
  const mixTrack = (b: HslBand): string => {
    const c = HSL_CENTERS[b]
    return mixCh === 'h' ? `linear-gradient(90deg, ${hue(c - 30)}, ${hue(c)}, ${hue(c + 30)})` : mixCh === 's' ? `linear-gradient(90deg, ${hue(c, 0)}, ${hue(c, 90)})` : `linear-gradient(90deg, ${hue(c, 60, 15)}, ${hue(c, 60, 50)}, ${hue(c, 60, 85)})`
  }
  // inside an area the Mixer and Grade are its own (adj.hsl, adj.grade); on the photo they're the recipe's
  const inArea = areaMode && areaI !== null
  const aL0 = inArea ? recipe.local![areaI!] : null
  const hslSrc = inArea ? aL0?.adj?.hsl : recipe.hsl
  const gradeSrc = inArea ? aL0?.adj?.grade : recipe.grade
  const mixList: DialParam[] = HSL_BANDS.map((b) => ({ key: b, label: BAND_LABEL[b], value: hslSrc?.[b]?.[mixCh] ?? 0, min: -100, max: 100, track: mixTrack(b), onChange: (v: number) => (inArea ? setAdj({ hsl: { ...hslSrc, [b]: { ...hslSrc?.[b], [mixCh]: v } } }) : setHsl(b, mixCh, v)), eye: inArea ? undefined : eyeFor(1, HSL_CENTERS[b], `${BAND_LABEL[b].toLowerCase()} (mixer)`) }))
  const gWheel = gradeSrc?.[gradeW]
  const setGW = (p: Partial<Wheel>): void => (inArea ? setAdj({ grade: { ...gradeSrc, [gradeW]: { hue: 30, sat: 0, ...gradeSrc?.[gradeW], ...p } } }) : update((r) => ({ ...r, grade: { ...r.grade, [gradeW]: { hue: 30, sat: 0, ...r.grade?.[gradeW], ...p } } })))
  const gradeList: DialParam[] = [
    { key: 'hue', label: 'Hue', value: gWheel?.hue ?? 30, min: 0, max: 360, reset: 30, track: 'linear-gradient(90deg,hsl(0 70% 50%),hsl(60 70% 50%),hsl(120 70% 50%),hsl(180 70% 50%),hsl(240 70% 50%),hsl(300 70% 50%),hsl(360 70% 50%))', fmt: (v: number) => `${Math.round(v)}°`, onChange: (v: number) => setGW({ hue: v }), eye: gradeW === 'global' || inArea ? undefined : eyeFor(gradeW === 'shadows' ? 2 : gradeW === 'midtones' ? 3 : 4, 0, `${gradeW} (grade)`) },
    { key: 'gAmount', label: 'Amount', value: gWheel?.sat ?? 0, min: 0, max: 100, onChange: (v: number) => setGW({ sat: v }) },
    { key: 'gLum', label: 'Lum', value: gWheel?.lum ?? 0, min: -100, max: 100, onChange: (v: number) => setGW({ lum: v }) },
    { key: 'balance', label: 'Balance', value: gradeSrc?.balance ?? 0, min: -100, max: 100, onChange: (v: number) => (inArea ? setAdj({ grade: { ...gradeSrc, balance: v } }) : update((r) => ({ ...r, grade: { ...r.grade, balance: v } }))) }
  ]
  // Curve tab: the parametric regions (shadows to highlights) on top of the points
  const paraP: DialParam[] = (['shadows', 'darks', 'lights', 'highlights'] as const).map((k) => ({
    key: `p${k[0]!.toUpperCase()}${k.slice(1)}`, label: k[0]!.toUpperCase() + k.slice(1), value: recipe.curvePara?.[k] ?? 0, min: -100, max: 100,
    onChange: (v: number) => update((r) => {
      const p = { ...r.curvePara, [k]: v }
      for (const q of Object.keys(p) as (keyof typeof p)[]) if (!p[q]) delete p[q]
      const n = { ...r }
      if (Object.keys(p).length) n.curvePara = p
      else delete n.curvePara
      return n
    })
  }))
  // Effects: Flare (its Size only while it's on; the source is a dot on the photo)
  const flareP: DialParam[] = [
    num('flare', 'Flare', 0, 100),
    ...(recipe.flare ? [{ key: 'flareSize', label: 'Flare size', value: recipe.flareSize ?? 50, min: 0, max: 100, reset: 50, sub: true, onChange: (v: number) => update((r) => ({ ...r, flareSize: v })) }] : [])
  ]
  // Detail: AI Denoise's Amount, only while it's on
  const dnKey = recipe.denoise?.ai ? 'ai' : 'fast'
  const aiP: DialParam[] = denoiseChip?.on ? [{ key: 'aiDn', label: 'Denoise', value: recipe.denoise?.[dnKey] ?? 50, min: 1, max: 100, reset: 50, onChange: (v: number) => update((r) => ({ ...r, denoise: { ...r.denoise, [dnKey]: Math.max(1, v) } })) }] : []
  const imWhole: Record<SliderGroup, DialParam[]> = {
    light: params.light.map(imWrap),
    colour: params.colour.map(imWrap),
    detail: [...params.detail.filter((p) => ['sharpen', 'sharpenMask', 'texture', 'clarity', 'dehaze', 'nrLuma', 'nrColor'].includes(p.key)), ...aiP].map(imWrap),
    curve: paraP.map(imWrap),
    // Vignette's Midpoint and Feather only while there is a vignette, grouped under it (like Tonal focus's two).
    effects: [
      ...params.detail.filter((p) => ['glow', 'halation', 'fringe', 'vignette'].includes(p.key)),
      ...(recipe.vignette?.amount ? params.detail.filter((p) => p.key === 'midpoint' || p.key === 'feather').map((p) => ({ ...p, sub: true })) : []),
      ...params.detail.filter((p) => ['grain', 'grainSize', 'grainRough'].includes(p.key)),
      ...flareP,
      // Tonal focus itself is a setting (chips on the card); its two values only while it's on
      ...focusParams.filter((p) => p.key !== 'focus').map((p) => ({ ...p, sub: false, label: p.key === 'focusDarken' ? 'Focus darken' : 'Focus grey', eye: p.key === 'focusDarken' && fr ? eyeFor(FOCUS_MODE[fr.range], 0, `${fr.range} (focus)`) : undefined }))
    ].map(imWrap)
  }
  // Every area setting's eye shows the area itself in red (what any of them affects); not for a hidden area.
  const areaEye = areaI !== null && !recipe.local?.[areaI]?.off ? eyeFor(11, (recipe.local ?? []).slice(0, areaI).filter((x) => !x.off).length, `area-${areaI}`) : undefined
  // The area's extra controls (the ones only a full grade or the final pass has): whites, blacks, vibrance, sharpen.
  const areaL = areaI !== null ? recipe.local![areaI] : null
  const setArea = (patch: (l: Radial) => Partial<Radial>): void => {
    if (areaI === null) return
    update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === areaI ? { ...l, ...patch(l) } : l)) }))
  }
  const setAdj = (patch: NonNullable<Radial['adj']>): void =>
    setArea((l) => {
      const a = { ...l.adj, ...patch }
      for (const k of Object.keys(a) as (keyof typeof a)[]) if (a[k] === undefined || a[k] === 0) delete a[k]
      return { adj: Object.keys(a).length ? a : undefined }
    })
  const adjP = (key: 'whites' | 'blacks' | 'vibrance' | 'sharpen' | 'texture' | 'dehaze', label: string, min = -100): DialParam => ({
    key, label, value: areaL?.adj?.[key] ?? 0, min, max: 100, onChange: (v) => setAdj({ [key]: v || undefined })
  })
  const areaAll = areaL ? [...imLocal.params, adjP('whites', 'Whites'), adjP('blacks', 'Blacks'), adjP('vibrance', 'Vibrance'), adjP('sharpen', 'Sharpen', 0), adjP('texture', 'Texture'), adjP('dehaze', 'Dehaze')] : []
  // An area's settings in the same groups as the whole photo's (Effects becomes Shape); its Wash hue only with a wash.
  const areaGroup = (keys: string[]): DialParam[] =>
    keys
      .flatMap((k) => areaAll.filter((p) => p.key === k))
      .filter((p) => p.key !== 'hue' || recipe.local?.[areaI ?? 0]?.colour)
      .map((p) => imWrap({ ...p, ...(p.key === 'hue' || p.key === 'angle' ? { sub: true } : {}), ...(areaEye ? { eye: areaEye } : {}) }))
  const imParams0: Record<SliderGroup, DialParam[]> =
    areaI !== null
      ? { light: areaGroup(['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']), colour: areaGroup(['temp', 'tint', 'vibrance', 'saturation', 'wash', 'hue', 'match']), detail: areaGroup(['sharpen', 'texture', 'clarity', 'dehaze', 'blur']), effects: [], curve: [] }
      : areaMode
        ? { light: [], colour: [], detail: [], effects: [], curve: [] }
        : imWhole
  // inside Mixer or Grade the Colour group's list is that level's values
  const sub = adjSub && imGroup === 'colour' && (!areaMode || aLv === 'area') ? adjSub : null
  const imParams: Record<SliderGroup, DialParam[]> = sub ? { ...imParams0, colour: sub === 'mixer' ? mixList : gradeList } : imParams0
  const isSliderGroup = (g: ImGroupId): g is SliderGroup => (SLIDER_GROUPS as string[]).includes(g)
  const imSelOf = (g: SliderGroup): string => (imParams[g].some((p) => p.key === imSel[g]) ? imSel[g] : imParams[g][0]?.key ?? '')
  const ov = im && ovl !== null
  const atRoot = im && (imRoot || ov) && !areaMode
  // an area's levels show a value only inside its Adjust (and Look); AREAS, NEW AREA, AREA n and MASK have none of their own
  const imCurP = !ov && !atRoot && (!areaMode || aLv === 'area') && isSliderGroup(imGroup) ? imParams[imGroup].find((p) => p.key === imSelOf(imGroup)) ?? null : null
  const cropList = im && !ov && imGroup === 'crop' && !atRoot && work ? cropParams(cropSeg, work.width, work.height, recipe, update) : []
  const cropCur = cropList.find((p) => p.key === cropSel[cropSeg]) ?? cropList[0] ?? null
  // LOOK level: Strength, Pop and Vignette as values. A full preset has none of them (it is the whole edit).
  const lookParams = (t: LookTarget): DialParam[] => {
    const pct = (v: number): string => `${Math.round(v)}%`
    if (t.kind === 'area') {
      const cur = recipe.local?.[t.i]?.look
      return cur ? [{ key: 'strength', label: 'Strength', value: cur.k, min: 0, max: 100, reset: 100, fmt: pct, onChange: (k) => update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === t.i && l.look ? { ...l, look: { ...l.look, k } } : l)) })) }] : []
    }
    if (!applied || applied === 'natural' || appliedFull) return []
    return [
      { key: 'strength', label: 'Strength', value: strength, min: 0, max: 100, reset: 100, fmt: pct, onChange: (v) => applyStrength(v) },
      ...(LOOKS.some((l) => l.id === applied) ? [{ key: 'pop', label: 'Pop', value: pop, min: 0, max: 100, reset: 50, fmt: (v: number) => (v === 0 ? 'Off' : v === 50 ? 'Normal' : `${Math.round(v)}`), onChange: (v: number) => setPop(v) }] : []),
      ...(lookRec.vignette ? [{ key: 'vignette', label: 'Vignette', value: lookVig, min: 0, max: 100, reset: 100, fmt: (v: number) => (v === 0 ? 'Off' : pct(v)), onChange: (v: number) => applyLookVig(v) }] : [])
    ]
  }
  const lookList = !im || atRoot || ov ? [] : areaMode ? (aLv === 'look' && areaI !== null ? lookParams({ kind: 'area', i: areaI }) : []) : imGroup === 'looks' ? lookParams({ kind: 'photo' }) : []
  const lookCur = lookList.find((p) => p.key === lookSel) ?? lookList[0] ?? null
  // EXPORT: Quality, Size and the watermark's Size and Opacity are values on the strip and dial
  const xLossy = xo.format === 'jpeg' || xo.format === 'webp' || xo.format === 'avif'
  const xLong = cropped ? Math.max(cropped.w, cropped.h) : 8000
  const xRs = xo.resize
  const xWm = xo.watermark
  const setWm = (p: Partial<NonNullable<typeof xWm>>): void => setXo({ watermark: { ...(xWm ?? DEFAULT_WATERMARK), ...p } })
  const xList: DialParam[] = !ov ? [] : ovl === 'x' ? (isVideo ? (clip.canExport ? [{ key: 'xquality', label: 'Quality', value: clip.vx.quality, min: 1, max: 100, reset: 75, fmt: (v) => String(Math.round(v)), onChange: (v) => clip.setVx({ quality: Math.round(v) }) }] : []) : xLossy ? [{ key: 'xquality', label: 'Quality', value: xo.quality, min: 1, max: 100, reset: DEFAULT_EXPORT.quality, fmt: (v) => String(Math.round(v)), onChange: (v) => setXo({ quality: Math.round(v) }) }] : [])
    : ovl === 'x-size' ? (xRs.mode === 'none' ? [] : [{ key: 'xsize', label: 'Size', value: xRs.value, min: xRs.mode === 'long' ? 100 : xRs.mode === 'mp' ? 0.5 : 5, max: xRs.mode === 'long' ? xLong : xRs.mode === 'mp' ? 100 : 100, step: xRs.mode === 'long' ? 10 : xRs.mode === 'mp' ? 0.5 : 1, reset: xRs.mode === 'long' ? Math.min(2048, xLong) : xRs.mode === 'mp' ? 8 : 50, fmt: (v: number) => (xRs.mode === 'long' ? `${Math.round(v)} px` : xRs.mode === 'mp' ? `${v} MP` : `${Math.round(v)}%`), onChange: (value: number) => setXo({ resize: { ...xRs, value } }) }])
    : ovl === 'x-wm' && xWm ? [
        { key: 'xwmsize', label: 'Size', value: xWm.sizePct, min: 1, max: 10, step: 0.5, reset: 3, fmt: (v) => `${v}%`, onChange: (sizePct) => setWm({ sizePct }) },
        { key: 'xwmop', label: 'Opacity', value: Math.round(xWm.opacity * 100), min: 10, max: 100, step: 5, reset: 60, fmt: (v) => `${Math.round(v)}%`, onChange: (v) => setWm({ opacity: v / 100 }) }
      ] : []
  const xCur = xList.find((p) => p.key === xSel) ?? xList[0] ?? null
  /** A second tap on the chosen setting: off (back to its reset value), and on again (to the value it had). */
  const imToggle = (key: string): void => {
    const raw = (areaI !== null ? areaAll : [...params.light, ...params.colour, ...params.detail, ...paraP, ...flareP, ...aiP]).find((p) => p.key === key)
    if (!raw) return
    const r = raw.reset ?? 0, off = imOff()
    if (raw.value !== r) {
      off[key] = raw.value
      raw.onChange(r)
    } else if (off[key] !== undefined) {
      const v = off[key]!
      delete off[key]
      raw.onChange(v)
    } else return
    navigator.vibrate?.(12)
    bumpOff((n) => n + 1)
  }

  // "N changed" per tool, and what a section's Reset clears.
  const changed: Record<Tool, number> = {
    looks: (applied && applied !== 'natural' ? 1 : 0) + (tone.id !== TONES[0].id ? 1 : 0),
    adjust: 0,
    light: params.light.filter((x) => x.value !== (x.reset ?? 0)).length,
    colour: params.colour.filter((x) => x.value !== 0).length + Object.keys(recipe.hsl ?? {}).length + Object.keys(recipe.grade ?? {}).length,
    detail: (recipe.sharpen ? 1 : 0) + (recipe.texture ? 1 : 0) + (recipe.dehaze ? 1 : 0) + (recipe.clarity ? 1 : 0) + (recipe.glow ? 1 : 0) + (recipe.halation ? 1 : 0) + (recipe.fringe ? 1 : 0) + (recipe.flare ? 1 : 0) + (recipe.vignette?.amount ? 1 : 0) + (recipe.grain ? 1 : 0) + (recipe.focus ? 1 : 0) + (dn.luma !== dnBase.luma ? 1 : 0) + (dn.color !== dnBase.color ? 1 : 0),
    local: (mobile ? recipe.local?.length ?? 0 : 0) + (recipe.spots?.length ?? 0) + (recipe.strokes?.length ?? 0),
    areas: recipe.local?.length ?? 0,
    crop: (['rot', 'flipH', 'flipV', 'angle', 'crop'] as const).filter((k) => recipe.geometry?.[k]).length + (recipe.lens ? 1 : 0),
    edits: 0,
    export: 0,
    ai: 0
  }
  changed.adjust = changed.light + changed.colour + changed.detail + CURVE_CH.filter((c) => recipe[c.id]).length
  changed.edits = changed.looks + changed.light + changed.colour + changed.detail + changed.local + changed.crop
  const resetTool = (t: Tool): void => {
    if (t === 'adjust') return resetTab(adjTab)
    if (t === 'looks') {
      applyTone(TONES[0], true)
      if (applied) applyLook(applied, lookRec)
      return
    }
    update((r) => {
      const n = { ...r }
      if (t === 'light') for (const k of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'] as const) delete n[k]
      if (t === 'colour') for (const k of ['temp', 'tint', 'vibrance', 'saturation', 'hsl', 'grade'] as const) delete n[k]
      if (t === 'detail') for (const k of ['sharpen', 'sharpenMask', 'texture', 'dehaze', 'clarity', 'glow', 'halation', 'fringe', 'flare', 'flareX', 'flareY', 'vignette', 'grain', 'focus', 'denoise'] as const) delete n[k]
      if (t === 'local') for (const k of mobile ? (['local', 'spots', 'strokes'] as const) : (['spots', 'strokes'] as const)) delete n[k]
      if (t === 'areas') delete n.local
      if (t === 'crop') {
        delete n.geometry
        delete n.lens
      }
      return n
    })
    if (t === 'colour') resetLook({})
    if (t === 'local') setSel(null)
  }

  // ---- looks
  /** ShotLab: AI Denoise belongs to the photo, not to a look or preset: with it on, a preset's noise settings don't replace it. */
  const keepAi = (d: Recipe['denoise'], cur: Recipe): Recipe['denoise'] => (cur.denoise?.ai ? cur.denoise : d)
  const lookWith = (l: Recipe, k: number, t: Tone, vig = lookVig): Recipe => {
    const s = withVignette(scaleLook(l, k), vig)
    return { ...s, temp: (s.temp ?? 0) + t.temp, tint: (s.tint ?? 0) + t.tint }
  }
  /** Clicking a look applies it; clicking the applied look again takes it off (back to Natural, keeping the colour). */
  const applyLook = (id: string, l: Recipe, full = false): void => {
    const off = applied === id
    if (full && !off) {
      // The whole edit: light, white balance, colour, effects, radials. This photo's spot fixes and dodge & burn stay.
      if (!appliedFull) beforePreset.current = recipeRef.current
      presetLocal.current = !!(l.local || l.spots || l.strokes)
      setApplied(id)
      setAppliedFull(true)
      setLookRec({})
      setStrength(100)
      setLookShift({ temp: 0, tint: 0 })
      setTone(TONES[0])
      setWb({ temp: l.temp ?? 0, tint: l.tint ?? 0 })
      update((r) => sanitize({ ...l, local: l.local ?? r.local, spots: l.spots ?? r.spots, strokes: l.strokes ?? r.strokes, geometry: r.geometry, lens: r.lens, denoise: keepAi(l.denoise ?? r.denoise, r) }))
      return
    }
    if (off && appliedFull) {
      const b = beforePreset.current
      beforePreset.current = null
      setApplied(null)
      setAppliedFull(false)
      if (b) {
        setWb({ temp: b.temp ?? 0, tint: b.tint ?? 0 })
        update((r) => sanitize(presetLocal.current ? { ...b, geometry: r.geometry, lens: r.lens, denoise: keepAi(b.denoise, r) } : { ...b, local: r.local, spots: r.spots, strokes: r.strokes, geometry: r.geometry, lens: r.lens, denoise: keepAi(b.denoise, r) }))
      }
      return
    }
    setAppliedFull(false)
    beforePreset.current = null
    const next = off ? {} : l
    setApplied(off ? null : id)
    setLookRec(next)
    setStrength(100)
    setLookShift({ temp: next.temp ?? 0, tint: next.tint ?? 0 })
    update((r) => withLook(r, lookWith(next, 1, tone), wb))
  }
  const applyStrength = (v: number): void => {
    setStrength(v)
    const s = scaleLook(lookRec, v / 100)
    setLookShift({ temp: s.temp ?? 0, tint: s.tint ?? 0 })
    update((r) => withLook(r, lookWith(lookRec, v / 100, tone), wb))
  }
  /** ShotLab: the applied look's vignette, 0..100% of the look's own. */
  const applyLookVig = (v: number): void => {
    setLookVig(v)
    try {
      localStorage.setItem('shotlab.edit.lookVignette', String(v))
    } catch {
      /* not remembered */
    }
    update((r) => withLook(r, lookWith(lookRec, strength / 100, tone, v), wb))
  }
  /** The applied look, changed (Colour pop): same strength and colour shift. */
  const relook = (l: Recipe): void => {
    setLookRec(l)
    const s = scaleLook(l, strength / 100)
    setLookShift({ temp: s.temp ?? 0, tint: s.tint ?? 0 })
    update((r) => withLook(r, lookWith(l, strength / 100, tone), wb))
  }
  /** Colour pop: built-in looks keep their character but accent colours stay vivid; live on the applied look. */
  const setPop = (v: number): void => {
    setPopState(v)
    try {
      localStorage.setItem(POP_KEY, String(v))
    } catch {
      /* not remembered */
    }
    const l = LOOKS.find((x) => x.id === applied)
    if (l && !appliedFull) relook(withPop(l.recipe, l.group, v / 50))
  }
  /** The LOOK level's Reset this: Strength 100%, Pop normal, Vignette 100% (the look itself stays). */
  const resetLookValues = (): void => {
    const l = LOOKS.find((x) => x.id === applied)
    const rec = l ? withPop(l.recipe, l.group, 1) : lookRec
    try {
      localStorage.setItem(POP_KEY, '50')
      localStorage.setItem('shotlab.edit.lookVignette', '100')
    } catch {
      /* not remembered */
    }
    setPopState(50)
    setLookVig(100)
    setStrength(100)
    setLookRec(rec)
    const sh = scaleLook(rec, 1)
    setLookShift({ temp: sh.temp ?? 0, tint: sh.tint ?? 0 })
    delete offVals.current.look
    update((r) => withLook(r, lookWith(rec, 1, tone, 100), wb))
  }
  /** Same for colour: clicking the chosen colour again goes back to the corrected white balance. */
  const applyTone = (t: Tone, force = false): void => {
    const next = !force && tone.id === t.id ? TONES[0] : t
    setTone(next)
    update((r) => ({ ...r, temp: wb.temp + lookShift.temp + next.temp, tint: wb.tint + lookShift.tint + next.tint }))
  }

  // ---- AI
  const askConsent = (provider: string): Promise<boolean> => {
    if (store.get(CONSENT_KEY, '').split(',').includes(provider)) return Promise.resolve(true)
    return new Promise((resolve) => setConsent({ provider, resolve }))
  }
  // ---- versions: switch / add / rename / delete. The edit on screen is saved first; the new one loads like a fresh photo's.
  const flushSave = async (): Promise<void> => {
    clearTimeout(saveTimer.current)
    if (shotId !== null) await api.saveGrade(shotId, recipeRef.current)
  }
  const showVersion = (g: GradeState): void => {
    setRecipe(g.recipe)
    saved.current = g.recipe
    setMeta(g.meta)
    resetLook(g.recipe)
    undoStack.current = []
    redoStack.current = []
    bumpHistory((n) => n + 1)
    setTurns([])
    setSel(null)
    setAdding(null)
    setShow(null)
    if (shotId !== null) onEdited(shotId, !!g.meta)
  }
  const versionAction = async (fn: () => Promise<{ versions: Version[]; state?: GradeState } | Version[]>, done?: string): Promise<void> => {
    if (shotId === null) return
    const id = shotId
    setVersionBusy(true)
    try {
      await flushSave()
      const r = await fn()
      if (idRef.current !== id) return
      const list = Array.isArray(r) ? r : r.versions
      setVersions(list)
      onVersions?.(id, list.length)
      if (!Array.isArray(r) && r.state) showVersion(r.state)
      if (done) toast(done)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setVersionBusy(false)
    }
  }
  const exportAllVersions = async (): Promise<void> => {
    if (shotId === null) return
    try {
      await flushSave()
      let j = await api.exportVersions(shotId, { format, quality: 90 })
      setVideoJob(j)
      while (j.status === 'running') {
        await new Promise((r) => setTimeout(r, 800))
        j = await api.gradeJob(j.id)
        setVideoJob(j)
      }
      if (j.failed) toast(`${j.done - j.failed} of ${j.total} exported; ${j.errors[0] ?? ''}`, 'error')
      else toast(`Exported ${j.total} versions${exportWhere()}`)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setVideoJob(null)
    }
  }

  /** The edit's colour as a .cube LUT: desktop Save dialog, or a download in a browser. */
  const saveCube = async (): Promise<void> => {
    if (!shot) return
    const name = `${shot.name} look`
    try {
      if (desktop?.saveAs) {
        const file = await desktop.saveAs(`${name}.cube`)
        if (!file) return
        const r = await api.saveCube({ recipe: recipeRef.current, name, file })
        toast(`Saved ${r.path.split(/[\\/]/).pop()}`)
        void desktop.reveal(r.path)
        return
      }
      const text = await api.cubeText(recipeRef.current, name)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
      a.download = `${name}.cube`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  const pickModel = async (): Promise<string | null> => {
    const m = ai?.models.find((x) => x.id === model) ?? ai?.models[0]
    if (!m || !(await askConsent(m.provider))) return null
    return m.id
  }
  const nextTurn = useRef(1)
  const ask = async (text: string, full: boolean, passes: number): Promise<void> => {
    if (shotId === null) return
    const m = await pickModel()
    if (!m) return
    const id = shotId, turnId = nextTurn.current++
    const beforeRc = recipeRef.current
    // Save what's on screen first so the AI starts from it.
    clearTimeout(saveTimer.current)
    await api.saveGrade(id, beforeRc).catch(() => undefined)
    const sentPins = pins.length ? pins.map((p) => ({ x: p.x, y: p.y, note: p.note })) : undefined
    const pinLabel = sentPins ? ` · 📍${sentPins.map((p, i) => `${i + 1}${p.note ? ` ${p.note}` : ''}`).join(', ')}` : ''
    setTurns((t) => [...t, { id: turnId, ask: (full ? (text && text !== 'Auto edit' ? `Auto edit: ${text}` : 'Auto edit') : text) + pinLabel, before: beforeRc }])
    setBusy('ai')
    try {
      const history = turns.filter((t) => !t.undone && t.reply).map((t) => t.ask)
      const g = full ? await api.aiEdit(id, { model: m, note: text === 'Auto edit' ? '' : text, look, passes, pins: sentPins }) : await api.aiRefine(id, { model: m, note: text, look, history, pins: sentPins })
      if (idRef.current !== id) return
      if (full) resetLook(g.recipe)
      takeSaved(g.recipe, g.meta)
      const ob = 'object' in g ? g.object : undefined
      setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, reply: g.recipe.reason || 'Done.', ...(ob?.needsModel && { needsModel: true }) } : x)))
      // an area made from a description: select it and keep its mask on show for a few seconds, so it can be fixed with taps
      if (ob) {
        setSel({ kind: 'local', i: ob.area })
        const vi = (g.recipe.local ?? []).slice(0, ob.area).filter((x) => !x.off).length
        setShow({ mode: 11, hue: vi, label: 'object-new' })
        setTimeout(() => setShow((s) => (s?.label === 'object-new' ? null : s)), 5000)
      }
      if (sentPins) {
        setPins([])
        setPointing(false)
        setPinEdit(null)
      }
    } catch (e) {
      setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, error: (e as Error).message } : x)))
    } finally {
      setBusy(null)
    }
  }
  const undoTurn = (turnId: number): void => {
    const t = turns.find((x) => x.id === turnId)
    if (!t) return
    record(recipeRef.current)
    jumpTo(t.before)
    // Undoing a turn also undoes the ones after it (they built on it).
    setTurns((all) => all.map((x) => (x.id >= turnId ? { ...x, undone: true } : x)))
  }
  const runAuto = async (): Promise<void> => {
    if (shotId === null) return
    const id = shotId, turnId = nextTurn.current++
    setTurns((t) => [...t, { id: turnId, ask: 'Quick fix', before: recipeRef.current }])
    setBusy('auto')
    try {
      const g = await api.autoGrade(id)
      if (idRef.current !== id) return
      resetLook(g.recipe)
      takeSaved(g.recipe, g.meta)
      setTurns((t) => t.map((x) => (x.id === turnId ? { ...x, reply: g.recipe.reason || 'Done.' } : x)))
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }
  const savePreset = (name: string, { full, local }: PresetKind): void =>
    void api
      .addPreset(name, recipe, full, local)
      .then((p) => {
        setPresets((l) => [...l, p])
        setApplied(`preset-${p.id}`)
        if (full) {
          setAppliedFull(true)
          beforePreset.current = null
          setLookRec({})
        } else {
          setAppliedFull(false)
          setLookRec(p.recipe)
        }
        toast(`Saved "${p.name}" to Looks › My looks${full ? ' (the whole edit)' : ''}`)
      })
      .catch((e) => toast((e as Error).message, 'error'))
  const runSuggest = async (): Promise<void> => {
    if (shotId === null) return
    const m = await pickModel()
    if (!m) return
    const id = shotId
    setBusy('suggest')
    try {
      const r = await api.aiSuggest(id, { model: m })
      if (idRef.current === id) setAiChips(r.chips)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }
  const runLooks = async (theme?: string): Promise<void> => {
    if (shotId === null) return
    const m = await pickModel()
    if (!m) return
    const id = shotId
    setBusy('looks')
    try {
      const r = await api.aiLooks(id, { model: m, theme })
      if (idRef.current === id) setAiLooks(r.looks)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(null)
    }
  }

  // ---- export preview for Clarity recordings
  const generateExportPreview = async (): Promise<void> => {
    if (!work || shotId === null) return
    try {
      // Render with the same pipeline as export (working size), then scale down to ~512 px on a separate 2D canvas:
      // a canvas holding a WebGL context can't also hand out a 2D one.
      const geo = geoView(recipe.geometry, work.width, work.height, 'final', recipe.lens)
      const glCanvas = document.createElement('canvas')
      const offGl = new GradeGL(glCanvas)
      try {
        offGl.setImage(work)
        offGl.setMask(await strokeMask(recipe.strokes, work.width, work.height))
        offGl.draw(prepare(recipe, base), geo)
        const w = glCanvas.width, h = glCanvas.height
        if (!w || !h) return
        const full = document.createElement('canvas')
        full.width = w
        full.height = h
        full.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(offGl.readPixels().buffer as ArrayBuffer), w, h), 0, 0)
        const k = Math.min(512 / Math.max(w, h), 1)
        const small = document.createElement('canvas')
        small.width = Math.max(1, Math.round(w * k))
        small.height = Math.max(1, Math.round(h * k))
        const g = small.getContext('2d')!
        g.imageSmoothingQuality = 'high'
        g.drawImage(full, 0, 0, small.width, small.height)
        setExportPreview(small.toDataURL('image/jpeg', 0.85))
        full.width = full.height = small.width = small.height = 0
      } finally {
        offGl.dispose()
        glCanvas.width = glCanvas.height = 0
      }
    } catch (e) {
      console.warn('Failed to generate export preview:', e)
    }
  }

  // ---- export, save as, copy / paste
  const runExport = async (): Promise<void> => {
    if (shotId === null) return
    setBusy('export')
    clearTimeout(saveTimer.current)
    try {
      await api.saveGrade(shotId, recipe)
      const r = await api.exportGrade(shotId, { format, quality: 90 })
      toast(`${r.downloaded ? 'Downloaded' : 'Saved'} ${r.path.split(/[\\/]/).pop()}${r.downloaded ? '' : ' to Edited'}${shot?.sync &&Object.keys(shot.sync).length ? ' · syncing' : ''}${r.note ? `. ${r.note}` : ''}`)
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }
  /** ShotLab: share the developed photo to another app (the system share sheet). Rendering can outlast the tap's
   * permission to open the sheet; then a "Share" button appears for a second tap. */
  const canShare = typeof navigator !== 'undefined' && typeof (navigator as Navigator & { canShare?: unknown }).canShare === 'function'
  const [shareReady, setShareReady] = useState<File | null>(null)
  const [dnPop, setDnPop] = useState(false)
  useEffect(() => setDnPop(false), [shotId])
  useEffect(() => setShareReady(null), [shotId])
  const shareFile = async (file: File): Promise<void> => {
    try {
      await navigator.share({ files: [file], title: file.name })
      setShareReady(null)
    } catch (e) {
      const n = (e as Error).name
      if (n === 'AbortError') return setShareReady(null) // closed the share sheet
      if (n === 'NotAllowedError') return setShareReady(file) // the tap expired while rendering: ask for another
      toast(`Couldn't share: ${(e as Error).message}`, 'error')
    }
  }
  const runShare = async (): Promise<void> => {
    if (shotId === null || !shot) return
    // Generate preview for Clarity recordings before sharing
    if (!exportPreview) await generateExportPreview()
    setSharePreview(true)
    await new Promise(r => setTimeout(r, 300)) // Brief delay to show preview in recordings
    clearTimeout(saveTimer.current)
    setBusy('share')
    try {
      await api.saveGrade(shotId, recipe)
      // Apps take JPEG; a TIFF edit is shared as a JPEG.
      const blob = await api.gradeBlob(shotId, 'jpeg')
      const file = new File([blob], `${shot.name}_edit.jpg`, { type: 'image/jpeg' })
      const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean }
      if (!nav.canShare?.({ files: [file] })) {
        toast('This browser can’t share photos to apps; downloading instead')
        const href = URL.createObjectURL(blob)
        Object.assign(document.createElement('a'), { href, download: file.name }).click()
        setTimeout(() => URL.revokeObjectURL(href), 30_000)
        return
      }
      setBusy(null)
      await shareFile(file)
    } catch (e) {
      toast(`Share failed: ${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
      setSharePreview(false)
    }
  }
  /** Save as: desktop app gets the native Save dialog; browsers download (Share is its own action). */
  const runSaveAs = async (): Promise<void> => {
    if (shotId === null || !shot) return
    let name = `${shot.name}_edit.${FORMAT_EXT[format]}`
    clearTimeout(saveTimer.current)
    try {
      await api.saveGrade(shotId, recipe)
      if (desktop?.saveAs) {
        const file = await desktop.saveAs(name)
        if (!file) return
        setBusy('saveas')
        const r = await api.saveGradeAs(shotId, { format, quality: 90, file })
        toast(`Saved ${r.path.split(/[\\/]/).pop()}`)
        void desktop.reveal(r.path)
        return
      }
      setBusy('saveas')
      // ShotLab: rendered here on the GPU, not fetched from a server.
      const blob = await api.gradeBlob(shotId, format)
      // A canvas that couldn't take the size writes JPEG: name the file for what it is.
      const real = FORMATS.find((f) => FORMAT_MIME[f] === blob.type) ?? format
      if (real !== format) name = name.replace(/\.\w+$/, `.${FORMAT_EXT[real]}`)
      const href = URL.createObjectURL(blob)
      Object.assign(document.createElement('a'), { href, download: name }).click()
      setTimeout(() => URL.revokeObjectURL(href), 30_000)
      toast(`Saved ${name}`)
    } catch (e) {
      toast(`Save as failed: ${(e as Error).message}`, 'error')
    } finally {
      setBusy(null)
    }
  }
  const copySettings = (): void => {
    const r = recipeRef.current
    store.set(CLIP_KEY, JSON.stringify({ ...lookOf(r), exposure: r.exposure, temp: r.temp, tint: r.tint }))
    toast('Copied this edit (not its retouching)')
  }
  const pasteSettings = (): void => {
    let clip: Recipe | null = null
    try {
      clip = JSON.parse(store.get(CLIP_KEY, 'null')) as Recipe | null
    } catch {
      clip = null
    }
    if (!clip) return toast('Nothing copied yet', 'error')
    update((r) => ({ ...clip, local: r.local, spots: r.spots, strokes: r.strokes, geometry: r.geometry, lens: r.lens, denoise: r.denoise }))
    resetLook(clip)
    toast('Pasted the copied edit')
  }

  // ---- keyboard: \ hold to compare, Y split, Alt+1..6 tools, Ctrl+Z / Ctrl+Shift+Z, Ctrl+Shift+C / V, A assistant, Esc
  const zoomRef = useRef({ toggle: (): void => undefined, step: (_f: number): void => undefined })
  zoomRef.current = { toggle: () => (zoom.s > 1 ? setZoom({ s: 1, x: 0, y: 0 }) : zoomTo(2)), step: (f: number) => zoomTo(zoom.s * f) }
  /** The rail's tools, in order: Alt+1…7 index them (phones' classic dock keeps TOOLS). */
  const railTools = mobile ? TOOLS : RAIL.filter((t) => !(isVideo && (t.id === 'local' || t.id === 'ai')) && !(t.id === 'ai' && !aiEnabled))
  const keyRef = useRef({ undo, redo, copySettings, pasteSettings, setTool, tool, picking, pointing, railTools })
  keyRef.current = { undo, redo, copySettings, pasteSettings, setTool, tool, picking, pointing, railTools }
  useEffect(() => {
    const typing = (e: KeyboardEvent): boolean => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select')
    const down = (e: KeyboardEvent): void => {
      if (replayState.playing) return
      const k = keyRef.current
      if (e.key === '\\' && !typing(e)) return setBefore(true)
      if (typing(e)) return
      const mod = e.ctrlKey || e.metaKey
      const stop = (): void => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') return (k.undo(), stop())
      if (mod && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y')) return (k.redo(), stop())
      if (mod && e.shiftKey && e.key.toLowerCase() === 'c') return (k.copySettings(), stop())
      if (mod && e.shiftKey && e.key.toLowerCase() === 'v') return (k.pasteSettings(), stop())
      if (e.altKey && /^Digit[1-7]$/.test(e.code)) {
        const t = k.railTools[Number(e.code.slice(5)) - 1]?.id
        if (!t) return
        k.setTool(k.tool === t ? null : t)
        return stop()
      }
      if (mod || e.altKey) return
      if (e.key === 'y' || e.key === 'Y') return (setSplitOn((v) => !v), setZoom({ s: 1, x: 0, y: 0 }), stop())
      if (e.key === 'z' || e.key === 'Z') return (zoomRef.current.toggle(), stop())
      if (e.key === '=' || e.key === '+') return (zoomRef.current.step(1.5), stop())
      if (e.key === '-' || e.key === '_') return (zoomRef.current.step(1 / 1.5), stop())
      if ((e.key === 'm' || e.key === 'M') && k.tool === 'local') return (setBrush0((b) => ({ ...b, marks: b.marks === false })), stop())
      if (e.key === 'a' || e.key === 'A') return (aiBar.current?.focus(), stop())
      // the stacked menu (edit/MenuStack) pops a level on Esc by itself
      if (e.key === 'Escape' && document.querySelector('.mstack .mstrip, .mstack .mpocket')) return
      if (e.key === 'Escape' && k.picking) return (setPicking(false), stop())
      if (e.key === 'Escape' && k.pointing) return (setPointing(false), setPinEdit(null), stop())
      if (e.key === 'w' || e.key === 'W') return (setPicking((v) => !v), stop())
      if (e.key === 'j' || e.key === 'J') return (setClipModeState((m) => { const n = m === 'on' ? 'warn' : 'on'; store.set(CLIPW_KEY, n); return n }), stop())
      if (e.key === 'Escape' && k.tool) return (k.setTool(null), stop())
    }
    const up = (e: KeyboardEvent): void => {
      if (e.key === '\\') setBefore(false)
    }
    // Capture phase, so Esc closes a sheet before the app's Esc leaves Edit.
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // ---- zoom & pan
  const MAX_ZOOM = 8
  const OVERPAN = 0.35
  /** Keep the photo covering the stage: the pan can't drag an edge further in than the zoom allows. */
  // ShotLab: the new phone editor zooms out below fit too, so the whole photo can sit clear of the slider and controls
  const minZoom = im ? MIN_ZOOM_OUT : 1
  // ShotLab (new phone editor): the photo can also be panned past its edges by OVERPAN of the stage, at any zoom, so the
  // part being worked on can leave the controls. `soft` (mid-gesture): beyond that it gives rubber-band resistance; on
  // release the plain clamp springs it back.
  const clampZoom = (z: { s: number; x: number; y: number }, soft = false): { s: number; x: number; y: number } => {
    const r = stage.current?.getBoundingClientRect()
    const s = Math.min(MAX_ZOOM, Math.max(minZoom, z.s))
    if (!im) {
      if (!r || Math.abs(s - 1) <= 0.001) return { s: 1, x: 0, y: 0 }
      if (s < 1) return { s, x: 0, y: 0 }
      const mx = ((s - 1) * r.width) / 2, my = ((s - 1) * r.height) / 2
      return { s, x: Math.max(-mx, Math.min(mx, z.x)), y: Math.max(-my, Math.min(my, z.y)) }
    }
    if (!r) return { s: 1, x: 0, y: 0 }
    const lim = (v: number, dim: number): number => {
      const m = Math.max(0, (s - 1) * dim / 2) + OVERPAN * dim, over = Math.abs(v) - m
      if (over <= 0) return v
      return Math.sign(v) * (m + (soft ? 0.2 * dim * (1 - Math.exp(-over / (0.2 * dim))) : 0))
    }
    return { s: Math.abs(s - 1) <= 0.001 ? 1 : s, x: lim(z.x, r.width), y: lim(z.y, r.height) }
  }
  /** Zoom to `s`, keeping the point under (cx, cy) (client pixels; default the centre) where it is. */
  const zoomTo = (s: number, cx?: number, cy?: number): void =>
    setZoom((z) => {
      const r = stage.current?.getBoundingClientRect()
      if (!r) return z
      const px = (cx ?? r.left + r.width / 2) - (r.left + r.width / 2), py = (cy ?? r.top + r.height / 2) - (r.top + r.height / 2)
      const s2 = Math.min(MAX_ZOOM, Math.max(minZoom, s)), k = s2 / z.s
      return clampZoom({ s: s2, x: px - (px - z.x) * k, y: py - (py - z.y) * k })
    })
  // Wheel / trackpad pinch zooms toward the pointer (a native listener: React's wheel events can't stop page zoom).
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const wheel = (e: WheelEvent): void => {
      if (splitOn || !work) return
      e.preventDefault()
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      setZoom((z) => {
        const r = el.getBoundingClientRect()
        const px = e.clientX - (r.left + r.width / 2), py = e.clientY - (r.top + r.height / 2)
        const s2 = Math.min(MAX_ZOOM, Math.max(minZoom, z.s * f)), k = s2 / z.s
        return clampZoom({ s: s2, x: px - (px - z.x) * k, y: py - (py - z.y) * k })
      })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitOn, work, hasShot])
  // Space held: drag pans (in any tool).
  useEffect(() => {
    const typing = (e: KeyboardEvent): boolean => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select')
    const down = (e: KeyboardEvent): void => {
      if (replayState.playing) return
      if (e.code === 'Space' && !typing(e) && !e.repeat) {
        setSpaceDown(true)
        e.preventDefault()
      }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space') setSpaceDown(false)
    }
    const blur = (): void => setSpaceDown(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])
  const startPan = (e: React.PointerEvent): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pan.current = { x: e.clientX, y: e.clientY, zx: zoom.x, zy: zoom.y }
  }
  // ShotLab: touch: pinch / two-finger pan, double-tap Fit <-> 100%, and with an adjustment open swipe left / right for the
  // value and up / down for the parameter (Snapseed style).
  const swipeTool = tool === 'light' || tool === 'colour' || tool === 'detail' ? tool : null
  const touch = useTouchGestures({
    onRelease: () => {
      // fingers up: spring back from an over-pan
      setSpring(true)
      setZoom((z) => clampZoom(z))
      clearTimeout(springT.current)
      springT.current = window.setTimeout(() => setSpring(false), 360)
    },
    onGrab: () => (clearTimeout(springT.current), setSpring(false)),
    enabled: mobile && !!work && !splitOn,
    zoom,
    setZoom,
    clampZoom,
    stage: () => stage.current,
    handPan: () => adding === 'mhand' && areaBuilding,
    canDoubleTap: () => !picking && !pointing && tool !== 'crop' && !((tool === 'local' || tool === 'areas') && adding && adding !== 'mhand'),
    onTap: (cx, cy) => {
      if (adding === 'mhand') return setMaskItem(null) // the Hand tool: a tap on the empty photo lets go of the marker
      if (im && areaMode && !adding && !imDrawer) {
        const i = areaAt(cx, cy)
        if (i !== null) {
          if (i !== areaI) navigator.vibrate?.(8)
          if (aLv === 'list' || aLv === 'new') setAreaView('area')
          return setSel({ kind: 'local', i })
        }
      }
      if (im && !atRoot && isSliderGroup(imGroup) && !imDrawer && !adding) setImDim((d) => !d)
    },
    onDoubleTap: (cx, cy) => {
      if (Math.abs(zoom.s - 1) > 0.001 || Math.abs(zoom.x) + Math.abs(zoom.y) > 0.5) return setZoom({ s: 1, x: 0, y: 0 })
      const r = stage.current?.getBoundingClientRect()
      if (!r || !work) return
      const a = work.width / work.height, dw = r.width / r.height > a ? r.height * a : r.width
      zoomTo(Math.max(2, work.width / dw), cx, cy)
    },
    swipe: () => {
      if (im) {
        const g = imGroup
        if (ov) return xCur && !imDrawer ? { params: xList, sel: xCur.key, setSel: setXSel } : null
        if (imDrawer || maskInfo || picking || pointing || areaBuilding || atRoot) return null
        if (areaMode) {
          if (aLv === 'look') return lookCur ? { params: lookList, sel: lookCur.key, setSel: setLookSel } : null
          if (aLv !== 'area') return null
        }
        // Retouch: a swipe on the photo adjusts the selected spot, local or stroke (not while placing or painting).
        if (g === 'retouch') return !adding && imLocal.params.length ? { params: imLocal.params, sel: imLocalP?.key ?? '', setSel: setLocalParam } : null
        if (g === 'crop') return cropCur && !areaMode ? { params: cropList, sel: cropCur.key, setSel: (k) => setCropSel((c) => ({ ...c, [cropSeg]: k })) } : null
        if (g === 'looks') return lookCur ? { params: lookList, sel: lookCur.key, setSel: setLookSel } : null
        if (!isSliderGroup(g) || !imParams[g].length) return null
        return { params: imParams[g], sel: imSelOf(g), setSel: (k) => (setShow(null), setImSel((s) => ({ ...s, [g]: k }))) }
      }
      return swipeTool && !more && !picking && !pointing ? { params: params[swipeTool], sel: dialSel[swipeTool], setSel: (k) => (setShow(null), setDialSel((s) => ({ ...s, [swipeTool]: k }))) } : null
    }
  })

  // ShotLab: action recordings (⋯ › Record actions): the editor's state as it changes plus the raw touches, played back
  // as a clean take for app videos. Only the editor is recorded; leaving it (or switching photo) stops and saves.
  const edRoot = useRef<HTMLDivElement>(null)
  const [recOpen, setRecOpen] = useState(false)
  const [recSince, setRecSince] = useState<number | null>(null)
  const [playing, setPlaying] = useState<{ rec: Recording; opts: ReplayOpts; before: Scene } | null>(null)
  const recorder = useRef<{ r: Recorder; shotId: number; shotName: string; name?: string } | null>(null)
  const scene: Scene = {
    recipe, zoom, tool, more, view, dialSel, before, splitOn, split, show, sel, adding, localParam, picking,
    applied, strength, appliedFull, imGroup, imRoot, cropSeg, imSel, imDrawer, imSliding, imDim, imClean, imHist, exportMenu, areaMode,
    // the stacked menus (phone) and the desktop panel's own levels, so playback opens and closes them as recorded
    adjTab, adjSub, mixCh, gradeW, curveCh, lookSel, lookPend, lookNaming, imAsk, cropSel, ovl, xSel, areaView, takeAway, maskModes, maskSens, maskItem, repick, rangeTab, maskInfo, sheetInfo, imTip, deskLayers, deskLook, deskActs,
    hud: touch.hud
  }
  const sceneRef = useRef(scene)
  sceneRef.current = scene
  useEffect(() => {
    recorder.current?.r.observe(scene)
  })
  const setters: Record<string, (v: never) => void> = {
    recipe: setRecipe, zoom: setZoom, tool: setToolState, more: setMore, view: setViewState, dialSel: setDialSel, before: setBefore,
    splitOn: setSplitOn, split: setSplit, show: setShow, sel: setSel, adding: setAdding, localParam: setLocalParam, picking: setPicking,
    applied: setApplied, strength: setStrength, appliedFull: setAppliedFull, imGroup: setImGroup, imRoot: setImRoot, cropSeg: setCropSeg, imSel: setImSel, imDrawer: setImDrawer,
    imSliding: setImSliding, imDim: setImDim, imClean: setImClean, imHist: setImHist, exportMenu: setExportMenu,
    areaMode: setAreaMode,
    adjTab: setAdjTab, adjSub: setAdjSub, mixCh: setMixCh, gradeW: setGradeW, curveCh: setCurveCh, lookSel: setLookSel, lookPend: setLookPend, lookNaming: setLookNaming, imAsk: setImAsk, cropSel: setCropSel, ovl: setOvl, xSel: setXSel, areaView: setAreaView, takeAway: setTakeAway, maskModes: setMaskModes, maskSens: setMaskSens, maskItem: setMaskItem, repick: setRepick, rangeTab: setRangeTab, maskInfo: setMaskInfo, sheetInfo: setSheetInfo, imTip: setImTip, deskLayers: setDeskLayers, deskLook: setDeskLook, deskActs: setDeskActs,
    hud: touch.force
  }
  /** Sets editor state from a recording (the recipe too, but never saved: playback doesn't touch the photo's edit). */
  const applyScene = (p: Scene): void => {
    for (const [k, v] of Object.entries(p)) setters[k]?.(v as never)
  }
  /** Records a new take, or (from) carries on one: the editor goes to where that take ended, and recording continues. */
  const startRecording = (from?: Recording): void => {
    const root = edRoot.current
    if (!root || !shot || !work) return
    setRecOpen(false)
    setOvl(null) // the ⋯ card it was started from closes, so the take starts on the photo
    if (from) {
      if (from.shotId !== shot.id) return toast(`Recorded on ${from.shotName}: open that photo to carry it on`)
      applyScene({ ...endScene(from), exportMenu: false })
    }
    setExportMenu(false)
    recorder.current = { r: new Recorder(root, from), shotId: shot.id, shotName: shot.name, name: from && !from.unfinished ? from.name : undefined }
    setRecSince(Date.now() - (from?.dur ?? 0))
  }
  const stopRecording = useCallback(async (quiet = false): Promise<void> => {
    const c = recorder.current
    recorder.current = null
    setRecSince(null)
    if (!c) return
    const n = (await recordings.list()).filter((x) => x.shotId === c.shotId && x.id !== c.r.id).length + 1
    const rec = c.r.stop({ name: c.name ?? `Take ${n}`, shotId: c.shotId, shotName: c.shotName })
    if (!rec || rec.dur < 300) {
      // (and the copy saved while it ran goes)
      await recordings.remove(c.r.id)
      return quiet ? undefined : toast('Recording too short; nothing saved')
    }
    await recordings.save(rec)
    if (!quiet) toast(`Saved "${rec.name}": play it from Record actions`, 'info')
  }, [toast])
  // Leaving the editor or switching photo ends the recording.
  useEffect(() => () => void stopRecording(true), [shotId, stopRecording])
  // While recording, the take so far is saved every few seconds and when the page is hidden or closed: a reload or a
  // crash keeps it (marked unfinished in Recordings) instead of losing it.
  useEffect(() => {
    if (recSince === null) return
    const save = (): void => {
      const c = recorder.current, rec = c?.r.snapshot({ name: c.name ?? 'Unfinished take', shotId: c.shotId, shotName: c.shotName })
      if (rec && rec.dur >= 300) void recordings.save(rec)
    }
    const hidden = (): void => void (document.visibilityState === 'hidden' && save())
    const t = setInterval(save, 5000)
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', save)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', save)
    }
  }, [recSince])
  const playRecording = (rec: Recording, opts: ReplayOpts): void => {
    if (rec.shotId !== shotId) return toast(`Recorded on ${rec.shotName}: open that photo to play it`)
    if (!work) return
    setRecOpen(false)
    // the ⋯ card it was started from closes (a take that never recorded the menus would otherwise play under it),
    // and closing the player doesn't bring it back
    setOvl(null)
    setPlaying({ rec, opts, before: { ...sceneRef.current, exportMenu: false, ovl: null } })
  }
  const closePlayer = (): void => {
    if (playing) applyScene(playing.before)
    setPlaying(null)
  }
  const openRecordings = (): void => {
    setExportMenu(false)
    if (recorder.current) void stopRecording()
    else setRecOpen(true)
  }

  // ShotLab: the swipe gestures explain themselves when a swipeable tool opens, until they've been used a few times.
  const [swipeHint, setSwipeHint] = useState(false)
  const swipeOn = mobile && !im && !!work && !!swipeTool && !more
  // ShotLab: the new phone editor keeps the classic tool state in step (the Crop and Retouch overlays, the geometry view).
  useEffect(() => {
    if (!im) return
    const t: Tool = (imGroup === 'retouch' && !atRoot) || areaMode ? 'local' : imGroup === 'crop' && !atRoot ? 'crop' : imGroup === 'light' ? 'light' : imGroup === 'colour' ? 'colour' : 'detail'
    if (tool !== t) setTool(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [im, imGroup, areaMode, atRoot])
  useEffect(() => {
    if (!im) setAreaMode(false)
  }, [im])
  useEffect(() => {
    if (!mobile && tool !== 'areas' && tool !== 'local') setAdding(null)
    if (!mobile && (tool === 'areas' ? sel?.kind !== 'local' : tool === 'local' && sel?.kind === 'local')) setSel(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool])
  const buildShow = areaBuilding && sel?.kind === 'local' && recipe.local?.[sel.i] && !recipe.local[sel.i].off ? (recipe.local ?? []).slice(0, sel.i).filter((x) => !x.off).length : -1
  // the red mask stays on for the whole of mask mode (a finished drag clears its own highlight: put it back)
  const showGone = !show
  useEffect(() => {
    if (buildShow >= 0) setShow({ mode: 11, hue: buildShow, label: 'mask-mode' })
    // leaving mask mode clears only its own highlight (an area's eye, or a drag's, stays)
    else setShow((s) => (s?.label === 'mask-mode' ? null : s))
  }, [buildShow, showGone])
  // the area's own options (its shape: sensitivity, feather, size) show it in red by themselves; leaving them clears it
  const shapeOpen = im && areaMode && imGroup === 'effects' && areaI !== null && !areaBuilding && !recipe.local?.[areaI]?.off
  const shapeVis = shapeOpen ? (recipe.local ?? []).slice(0, areaI!).filter((x) => !x.off).length : -1
  useEffect(() => {
    if (shapeVis >= 0) setShow({ mode: 11, hue: shapeVis, label: `area-${areaI}` })
    else setShow((s) => (s?.label.startsWith('area-') ? null : s))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapeVis])
  // an area's eye goes off when another area (or none) is picked
  useEffect(() => setShow((s) => (s?.label.startsWith('area-') && s.label !== `area-${areaI}` ? null : s)), [areaI])
  /** Leave the Areas levels (back to the EDIT root), or open them on the list of areas. */
  const setScope = (on: boolean): void => {
    setAreaMode(on)
    setAdding(null)
    setShow(null)
    setAdjSub(null)
    setSel(null)
    if (!on) return setImRoot(true)
    setImGroup('light')
    setAreaView('list')
  }
  /** The area under a tap on the photo (screen point): the strongest weight there, the last on top; null for none. */
  const areaAt = (cx: number, cy: number): number | null => {
    const c = canvas.current, ls = recipe.local ?? []
    if (!c || !work || !ls.length) return null
    const box = c.getBoundingClientRect(), a = c.width / c.height
    const dw = box.width / box.height > a ? box.height * a : box.width, dh = dw / a
    let u = (cx - box.left - (box.width - dw) / 2) / dw, v = (cy - box.top - (box.height - dh) / 2) / dh
    if (u < 0 || v < 0 || u > 1 || v > 1) return null
    if (geo) {
      const m = geo.m, z = m[2] * u + m[5] * v + m[8]
      ;[u, v] = lensMap(recipe.lens, work.width, work.height, (m[0] * u + m[3] * v + m[6]) / z, (m[1] * u + m[4] * v + m[7]) / z)
    }
    let best: number | null = null, bw = 0.3
    ls.forEach((l, i) => {
      if (l.off) return
      const vi = ls.slice(0, i).filter((x) => !x.off).length
      const w = glRef.current?.areaWeight(prepared, vi, u, v) ?? 0
      if (w >= bw) [best, bw] = [i, w]
    })
    return best
  }
  /** Start a new area: brushes and taps go into mask mode, a radial lands in the middle, a gradient waits for a drag,
   *  a subject (segmenter parts) is made at once and shown in red for a moment. */
  const newArea = (how: NewArea): void => {
    setImDrawer(null)
    if (im) setAreaMode(true)
    if (!isSliderGroup(imGroup)) setImGroup('light')
    setSel(null)
    if (how === 'subject') {
      // the Parts tile: an empty area, with the Parts tool open to pick what goes in it
      const ls = recipe.local ?? []
      update((r) => ({ ...r, local: [...(r.local ?? []), { x: 0.5, y: 0.5, r: 0.2, feather: 15, label: nextAreaName('Subject', ls), mask: { sens: 50 } }] }))
      setSel({ kind: 'local', i: ls.length })
      freshArea.current = ls.length
      setAdding('mseg')
      return
    }
    if (how === 'sky') {
      const ls = recipe.local ?? []
      update((r) => ({ ...r, local: [...(r.local ?? []), { x: 0.5, y: 0.2, r: 0.2, feather: 15, label: nextAreaName('Sky', ls), mask: { sens: 50, sky: { sens: 50 } } }] }))
      setSel({ kind: 'local', i: ls.length })
      // into MASK with Parts open (Sky is lit in it)
      freshArea.current = ls.length
      setAdding('mseg')
      return
    }
    if (how === 'lum' || how === 'col') {
      // Select by range: make the area with that range already on it, then open the Range controls
      const ls = recipe.local ?? []
      const rgb = (sampler ? centreColour(sampler.sample, sampler.w, sampler.h, 0.5, 0.5) : [0.2, 0.2, 0.2]).map((v) => Math.sqrt(Math.max(0, v))) as [number, number, number]
      const mask: AreaMask = how === 'lum' ? { sens: 50, lum: { lo: 0.35, hi: 0.65, soft: 0.3 } } : { sens: 50, col: { range: 0.3, soft: 0.3, rgb } }
      update((r) => ({ ...r, local: [...(r.local ?? []), { x: 0.5, y: 0.5, r: 0.2, feather: 15, label: nextAreaName('Range', ls), mask }] }))
      setSel({ kind: 'local', i: ls.length })
      setRangeTab(how)
      freshArea.current = ls.length
      setAdding('mrange')
      return
    }
    if (how === 'radial') {
      // a radial mask in the middle, MASK open on Radial (Cancel takes the area away again)
      const ls = recipe.local ?? []
      update((r) => ({ ...r, local: [...(r.local ?? []), { x: 0.5, y: 0.5, r: 0.2, feather: 30, label: nextAreaName('Radial', ls), mask: { sens: 50, rad: newRad(0.5, 0.5) } }] }))
      setSel({ kind: 'local', i: ls.length })
      freshArea.current = ls.length
      setAdding('mrad')
    } else if (how === 'gradient') {
      // a fade across the middle, MASK open on Gradient (drag its handles, or a new fade on empty photo)
      const ls = recipe.local ?? []
      update((r) => ({ ...r, local: [...(r.local ?? []), { x: 0.5, y: 0.5, r: 0.2, feather: 0, label: nextAreaName('Gradient', ls), mask: { grad: [0.5, 0.25, 0.5, 0.7] } }] }))
      setSel({ kind: 'local', i: ls.length })
      freshArea.current = ls.length
      setAdding('mgrad')
    } else if (how === 'brush') {
      // the Brush tile: Brush with Smart off
      setMaskModes((m) => ({ ...m, paint: { ...m.paint, on: false } }))
      setAdding('paint')
    } else if (how === 'smart') {
      // the "Smart brush" tile: Brush with Smart on
      setMaskModes((m) => ({ ...m, paint: { ...m.paint, on: true, col: m.paint.col || !m.paint.edge } }))
      setAdding('paint')
    } else setAdding(how === 'object' ? 'mobj' : how)
  }
  // Mask mode: what the area was when it began (Cancel puts it back; a new area is removed), and its own undo / redo.
  const maskS = useRef<{ i: number | null; before?: AreaMask; n0: number } | null>(null)
  // an area the Parts / Range tile just made: Cancel takes it away again (its index)
  const freshArea = useRef<number | null>(null)
  const maskPast = useRef<(AreaMask | undefined)[]>([])
  const maskFuture = useRef<(AreaMask | undefined)[]>([])
  const maskLast = useRef<string | undefined>(undefined)
  const maskApplying = useRef(false)
  const [maskDrag, setMaskDrag] = useState(false)
  // the mask tool to go back to from Subject's parts
  const lastMaskTool = useRef<Adding>('select')
  const [, bumpMask] = useState(0)
  const buildI = areaBuilding && sel?.kind === 'local' && recipe.local?.[sel.i] ? sel.i : null
  const buildMask = buildI !== null ? recipe.local![buildI].mask : undefined
  // a picked tap or stroke belongs to the mask being built (a new area's first one stays picked as the area appears)
  const prevBuild = useRef<number | null>(null)
  useEffect(() => {
    if (!areaBuilding || (prevBuild.current !== null && prevBuild.current !== buildI)) setMaskItem(null)
    prevBuild.current = buildI
  }, [buildI, areaBuilding])
  useEffect(() => {
    if (!areaBuilding) {
      maskS.current = null
      return
    }
    if (!maskS.current) {
      const fresh = buildI !== null && freshArea.current === buildI
      freshArea.current = null
      maskS.current = fresh ? { i: null, n0: buildI } : { i: buildI, before: buildMask, n0: recipe.local?.length ?? 0 }
      maskPast.current = []
      maskFuture.current = []
      maskLast.current = JSON.stringify(buildMask ?? null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaBuilding])
  const maskKey = JSON.stringify(buildMask ?? null)
  useEffect(() => {
    if (!areaBuilding || !maskS.current) return
    if (maskApplying.current) {
      maskApplying.current = false
      maskLast.current = maskKey
      return
    }
    // a handle being dragged is one step, taken when it's let go
    if (maskLast.current !== maskKey && !maskDrag && !imSliding) {
      maskPast.current.push(maskLast.current ? (JSON.parse(maskLast.current) as AreaMask | null) ?? undefined : undefined)
      maskFuture.current = []
      maskLast.current = maskKey
      bumpMask((n) => n + 1)
    }
  }, [maskKey, areaBuilding, maskDrag, imSliding])
  const setBuildMask = (m: AreaMask | undefined): void => {
    if (buildI === null) return
    maskApplying.current = true
    if (m === undefined && maskS.current?.i === null) {
      // undoing the first stroke of a new area: the area goes
      update((r) => ({ ...r, local: (r.local ?? []).filter((_, j) => j !== buildI) }))
      setSel(null)
    } else update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === buildI ? { ...l, mask: m } : l)) }))
    bumpMask((n) => n + 1)
  }
  const maskUndo = (): void => {
    if (!maskPast.current.length) return
    histMove.current = true
    maskFuture.current.push(buildMask)
    setBuildMask(maskPast.current.pop())
  }
  const maskRedo = (): void => {
    if (!maskFuture.current.length) return
    histMove.current = true
    maskPast.current.push(buildMask)
    setBuildMask(maskFuture.current.pop())
  }
  const maskCancel = (): void => {
    const ms = maskS.current
    if (ms) {
      if (ms.i === null) {
        // a new area: everything made since mask mode began goes
        update((r) => ({ ...r, local: (r.local ?? []).slice(0, ms.n0) }))
        setSel(null)
      } else update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === ms.i ? { ...l, mask: ms.before } : l)) }))
      setAreaView(ms.i === null ? 'list' : 'area')
    }
    setAdding(null)
  }
  useEffect(() => {
    if (!swipeOn || Number(store.get(SWIPE_KEY, '0')) >= 3) return setSwipeHint(false)
    setSwipeHint(true)
    const t = setTimeout(() => setSwipeHint(false), 5000)
    return () => clearTimeout(t)
  }, [swipeOn, swipeTool])
  const hasWork = !!work
  useEffect(() => {
    if (!im || !hasWork || Number(store.get(TIP_KEY, '0')) >= 3) return
    store.set(TIP_KEY, String(Number(store.get(TIP_KEY, '0')) + 1))
    setImTip(true)
  }, [im, hasWork])
  const swiping = !!touch.hud
  const clipSlide = im && (imSliding || touch.hud?.mode === 'val') && CLIP_KEYS.includes(imCurP?.key ?? '')
  useEffect(() => setClipAuto(clipSlide), [clipSlide])
  useEffect(() => {
    if (clipSlide) return setClipNote(true)
    const t = setTimeout(() => !notePinned.current && setClipNote(false), 3000)
    return () => clearTimeout(t)
  }, [clipSlide, noteKick])
  // The minimap also goes as soon as something is edited or a swipe adjusts (it's only for zooming and panning).
  useEffect(() => setMmIdle(true), [recipe, swiping])
  useEffect(() => {
    if (swiping) setImTip(false)
    if (!swiping) return
    setSwipeHint(false)
    store.set(SWIPE_KEY, String(Number(store.get(SWIPE_KEY, '0')) + 1))
  }, [swiping])

  // ---- compare split
  const splitAt = (e: React.PointerEvent): number => {
    const r = stage.current!.getBoundingClientRect()
    return Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100))
  }

  const by = meta?.by === 'ai' ? `AI · ${meta.model?.split('/').pop()}` : meta?.by === 'auto' ? 'Auto' : meta?.by === 'match' ? 'Matched' : meta ? 'Edited' : null
  const edited = Object.keys(recipe).some((k) => k !== 'reason' && k !== 'pipeline')

  // A new piece: it takes the switch's op, is lit for a moment and announced; what Undo / Redo bring back is left alone
  const seenPieces = useRef<{ i: number | null; ids: string[] } | null>(null)
  const histMove = useRef(false)
  const freshTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [freshPiece, setFreshPiece] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [flash, setFlash] = useState<string | null>(null)
  // an Object piece waits (not counted, no toast) until the model's mask for its points is in
  const objWait = (m?: AreaMask): boolean => adding === 'mobj' && sam.cached && !sam.failed && !!m?.obj && !OBJ.maps.has(objKey(m.obj))
  const pcs0 = layerPieces(buildMask).filter((x) => !(x.at === 'obj' && objWait(buildMask)))
  const pieceKey = pcs0.map((x) => x.id).join(',')
  useEffect(() => {
    if (!areaBuilding) {
      seenPieces.current = null
      setTakeAway(false)
      return
    }
    const prev = seenPieces.current, ids = pieceKey ? pieceKey.split(',') : []
    seenPieces.current = { i: buildI, ids }
    if (histMove.current) {
      histMove.current = false
      return
    }
    if (!prev || (prev.i !== null && prev.i !== buildI)) return
    const p = [...pcs0].reverse().find((x) => !prev.ids.includes(x.id))
    if (!p || buildI === null) return
    const op = takeAway && !p.first && p.at !== 'erase' ? 'sub' : p.op
    const row = op !== p.op ? maskRows(buildMask).find((x) => x.id === p.id) : undefined
    if (row) update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === buildI && l.mask ? { ...l, mask: setRowOp(l.mask, row, 'sub') } : l)) }))
    // no toast over the photo: the pill pulses and the hint line says it for a moment
    setFlash(p.at === 'erase' ? '− Took a bit out' : op === 'sub' ? `− Took out ${p.name}` : op === 'int' ? `∩ Kept only ${p.name}` : `+ Added ${p.name}`)
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), 1500)
    setFreshPiece(p.id)
    clearTimeout(freshTimer.current)
    freshTimer.current = setTimeout(() => setFreshPiece(null), 2200)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pieceKey, areaBuilding, buildI])
  if (!shot)
    return (
      <div className={`ed ed-none ${mobile ? 'mobile' : ''}`}>
        <p className="ed-none-t">No photo to edit here. Choose one in the filmstrip, or switch its filter back to All.</p>
      </div>
    )
  const savedEdit = shot.edits?.[0]

  const dock = (
    <nav className="ed-dock" aria-label="Edit tools">
      {(mobile ? [...TOOLS.filter((t) => t.id !== 'export' && t.id !== 'areas').map((t) => (t.id === 'local' ? { ...t, label: 'Local' } : t)), ...(aiEnabled ? [AI_TOOL] : [])] : railTools).filter((t) => !(isVideo && t.id === 'local')).map((t, i) => (
        <button key={t.id} className={`ed-tool ${tool === t.id ? 'on' : ''}`} style={mobile ? undefined : ({ ['--c' as string]: (t as (typeof RAIL)[number]).hue } as React.CSSProperties)} onClick={() => setTool(tool === t.id ? null : t.id)} aria-pressed={tool === t.id} title={`${t.label}${mobile ? '' : ` (Alt+${i + 1})`}`}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d={t.icon} />
          </svg>
          <span>{t.label}</span>
          {changed[t.id] > 0 && <i className="ed-dot" />}
        </button>
      ))}
    </nav>
  )

  /** The AI bar: under the photo on desktop; on phones, the AI tab's sheet (inline). */
  const assistant = (inline: boolean): React.ReactNode =>
    aiEnabled ? (
      <Assistant
            ref={aiBar}
            ai={ai}
            onKeys={setAi}
            model={model}
            onModel={(m) => {
              setModel(m)
              store.set(MODEL_KEY, m)
            }}
            look={look}
            onLook={(l) => {
              setLook(l)
              store.set(LOOK_KEY, l)
            }}
            turns={turns}
            busy={busy === 'ai' || busy === 'auto'}
            ready={!!work}
            onAsk={(t, full, passes) => void ask(t, full, passes)}
            onAuto={() => void runAuto()}
            pins={isVideo ? undefined : pins}
            pointing={pointing}
            onPoint={isVideo ? undefined : () => {
              setPointing((v) => !v)
              setPinEdit(null)
            }}
            onPinEdit={(i) => setPinEdit(i)}
            onPinRemove={(i) => {
              setPins((l) => l.filter((_, j) => j !== i))
              setPinEdit(null)
            }}
            denoise={shot && !inline ? denoiseChip : undefined}
            suggested={aiChips}
            suggesting={busy === 'suggest'}
            onSuggest={() => void runSuggest()}
            onUndo={undoTurn}
            mobile={mobile}
            inline={inline}
            toast={toast}
          />
    ) : null

  const moreBtn = (
    <button key="more" className="mt-act more" onClick={() => setMore(true)}>
      More
    </button>
  )
  /** ShotLab: phones: the quick adjustment area (chips + ruler) for Light, Colour, Detail and Local; "More" opens the full panel. */
  const quick = mobile && !more && (tool === 'light' || tool === 'colour' || tool === 'detail' || tool === 'local')
  // The Tonal focus section and the Colour mixer + grade, shared by the classic panels and the new editor's drawers.
  const tonalFocus = (
    <section className="tf">
      <div className="tf-h">
        <span>Tonal focus</span>
        {recipe.focus && <Eye eye={eyeFor(FOCUS_MODE[recipe.focus.range], 0, `${recipe.focus.range} (focus)`)} className="sl-eye" />}
      </div>
      <div className="seg tf-range" role="radiogroup" aria-label="Tonal range to keep">
        {(['off', 'shadows', 'midtones', 'highlights'] as const).map((r) => {
          const on = r === 'off' ? !recipe.focus : recipe.focus?.range === r
          return (
            <button key={r} role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={() => setFocus(r === 'off' ? null : { range: r })}>
              {r === 'off' ? 'Off' : r[0].toUpperCase() + r.slice(1)}
            </button>
          )
        })}
      </div>
      {recipe.focus && (
        <div className="ed-sliders tf-sliders">
          <Slider label="Darken the rest" value={recipe.focus.darken} min={0} max={100} reset={60} onChange={(v) => setFocus({ darken: v })} />
          <Slider label="Desaturate the rest" value={recipe.focus.desat} min={0} max={100} reset={80} onChange={(v) => setFocus({ desat: v })} />
        </div>
      )}
      {mobile && <p className="tf-note">{TF_NOTE}</p>}
    </section>
  )
  const slidersOf = (ps: DialParam[]): React.ReactNode => ps.map((x) => <Slider key={x.key} label={x.label} value={x.value} min={x.min} max={x.max} step={x.step} reset={x.reset} fmt={x.fmt} track={x.track} onChange={x.onChange} eye={x.eye} icon={x.key} onActive={() => setDeskK(x.key)} graph={deskK === x.key ? deskG(x, inArea) : null} />)
  // Desktop Colour tab: the phone's Mixer (bands bars, channel chips, the 8 bands) and Grade (Global/Shadows/Midtones/Highlights, wheel, Hue/Amount/Lum, Balance)
  const mixerGrade = (
    <>
      <Group title="Mixer" icon="mixer" hue={STACK_HUE.mixer} dot={Object.keys(hslSrc ?? {}).length > 0}>
        <BandBars bands={mixList.map((p) => ({ key: p.key, label: p.label, value: p.value }))} sel="" onPick={(k) => mixRef.current?.querySelector<HTMLInputElement>(`input[aria-label="${BAND_LABEL[k as HslBand]}"]`)?.focus()} />
        <MfChips label="Mixer channel" value={mixCh} options={[{ id: 'h', label: 'Hue', icon: 'hue' }, { id: 's', label: 'Saturation', icon: 'saturation' }, { id: 'l', label: 'Luminance', icon: 'gLum' }]} onPick={setMixCh} />
        <div className="ed-sliders" ref={mixRef}>{slidersOf(mixList)}</div>
      </Group>
      <Group title="Grade" icon="grade" hue={STACK_HUE.grade} dot={Object.keys(gradeSrc ?? {}).length > 0}>
        <MfChips label="Tonal range" value={gradeW} options={[{ id: 'global', label: 'Global', icon: 'global' }, { id: 'shadows', label: 'Shadows', icon: 'shadows' }, { id: 'midtones', label: 'Midtones', icon: 'midtones' }, { id: 'highlights', label: 'Highlights', icon: 'highlights' }]} onPick={setGradeW} />
        <div className="mf-row">
          <GradeWheel hue={gWheel?.hue ?? 30} amount={gWheel?.sat ?? 0} lum={gWheel?.lum ?? 0} />
        </div>
        <div className="ed-sliders">{slidersOf(gradeList)}</div>
      </Group>
    </>
  )
  // Classic phone panels (not the new phone editor): the old accordions
  const mobileMixerGrade = (
    <>
      <Group title="Colour mixer" count={Object.keys(recipe.hsl ?? {}).length}>
        <Mixer recipe={recipe} onChange={setHsl} eye={(b) => eyeFor(1, HSL_CENTERS[b], `${BAND_LABEL[b].toLowerCase()} (mixer)`)} />
      </Group>
      <Group title="Colour grade" count={Object.keys(recipe.grade ?? {}).length}>
        {(['shadows', 'midtones', 'highlights'] as const).map((w) => (
          <WheelRow key={w} label={w[0].toUpperCase() + w.slice(1)} wheel={recipe.grade?.[w]} onChange={(p) => setWheel(w, p)} eye={eyeFor(w === 'shadows' ? 2 : w === 'midtones' ? 3 : 4, 0, `${w} (grade)`)} />
        ))}
        <Slider label="Balance" value={recipe.grade?.balance ?? 0} onChange={(v) => update((r) => ({ ...r, grade: { ...r.grade, balance: v } }))} />
      </Group>
    </>
  )
  // While building a selected area, the strip has only what the tool in use needs: Brush size, then Sensitivity (Tap, or a
  // Smart brush / erase: the picked tap's or stroke's own, else what the next one gets), the mask's Feather (its whole
  // edge), and Softness last; the Radial tool its radial's size and feather. All change the mask after the fact.
  const bl = buildI !== null ? recipe.local![buildI] : null
  const setBuild = (patch: (l: Radial) => Partial<Radial>): void => update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === buildI ? { ...l, ...patch(l) } : l)) }))
  const bm = bl?.mask
  // the radial the Radial tool's sliders move: the picked one, else the last
  const rads = bm ? shapesOf(bm, 'rad') : [], radAct = (maskItem?.kind === 'rad' ? rads.find(([, pi]) => pi === maskItem.pi) : undefined) ?? rads[rads.length - 1]
  const brad = radAct?.[0]
  const setRad = (p: Partial<NonNullable<AreaMask['rad']>>): void => setBuild((l) => (slotOf(l.mask, radAct?.[1])?.rad ? { mask: setSlot(l.mask, radAct?.[1], (q) => ({ ...q, rad: { ...q.rad!, ...p } })) } : {}))
  // the picked tap or stroke, if it's still there (undo can take it away)
  const pickedTap = maskItem?.kind === 'tap' ? bm?.taps?.[maskItem.i] : undefined
  const pickedPaint = maskItem?.kind === 'paint' ? bm?.paint?.[maskItem.i] : undefined
  const brushMode = adding === 'paint' || adding === 'erase' ? maskModes[adding] : null
  const sensFor = adding === 'select' ? pickedTap : adding === 'mhand' ? pickedTap ?? pickedPaint : brushMode ? pickedPaint : undefined
  const showSens = adding !== 'mrange' && (adding === 'select' || !!brushMode?.on || !!sensFor)
  const sensP: DialParam = {
    key: 'sens', label: 'Sensitivity', value: sensFor ? (Array.isArray(sensFor) ? sensFor[2] : sensFor.sens) ?? bm?.sens ?? 50 : maskSens, min: 0, max: 100, reset: 50, fmt: (v: number) => `${Math.round(v)}`,
    onChange: (v: number) => {
      setMaskSens(v)
      const it = maskItem
      if (it && sensFor)
        setBuild((l) => ({ mask: { ...l.mask, ...(it.kind === 'tap' ? { taps: (l.mask?.taps ?? []).map((t, k): AreaTap => (k === it.i ? [t[0], t[1], v] : t)) } : { paint: (l.mask?.paint ?? []).map((p, k) => (k === it.i ? { ...p, sens: v } : p)) }) } }))
    }
  }
  const featherP: DialParam[] = bm ? [{ key: 'feather', label: 'Feather', value: bl!.feather ?? 30, min: 0, max: 100, reset: 30, fmt: (v: number) => `${Math.round(v)}`, onChange: (v: number) => setBuild(() => ({ feather: v })) }] : []
  const maskEdge: DialParam[] = [...(showSens ? [sensP] : []), ...featherP]
  const radParams: DialParam[] = adding === 'mrad' && brad
    ? [
        { key: 'size', label: 'Radial size', value: Math.round(brad.r * 100), min: 1, max: 100, reset: 20, fmt: (v: number) => `${v}%`, onChange: (v: number) => setRad({ r: v / 100 }) },
        { key: 'rfeather', label: 'Radial feather', value: brad.feather ?? 60, min: 0, max: 100, reset: 60, fmt: (v: number) => `${Math.round(v)}`, onChange: (v: number) => setRad({ feather: v }) },
        ...(brad.match ? [{ key: 'rmatch', label: 'Match', value: Math.round(brad.match), min: 1, max: 100, reset: 30, fmt: (v: number) => `${Math.round(v)}`, onChange: (v: number) => setRad({ match: v }) }] : [])
      ]
    : []
  const brushP = (k: string): DialParam[] => (maskPainting ? imLocal.params.filter((x) => x.key === k) : [])
  // Range (Luminance or Colour): its own sliders, in the strip; Colour has them once a colour is picked
  const rl = bm?.lum, rc = bm?.col
  const setLum = (p: Partial<NonNullable<AreaMask['lum']>>): void => setBuild((l) => ({ mask: { ...l.mask, lum: { lo: 0.35, hi: 0.65, soft: 0.3, ...l.mask?.lum, ...p } } }))
  const setCol = (p: Partial<NonNullable<AreaMask['col']>>): void => setBuild((l) => (l.mask?.col ? { mask: { ...l.mask, col: { ...l.mask.col, ...p } } } : {}))
  const pct = (v: number): string => `${Math.round(v)}`
  const rangeParams: DialParam[] =
    adding !== 'mrange' ? []
    : rangeTab === 'lum' ? (rl ? [
        { key: 'rlo', label: 'From', value: Math.round(rl.lo * 100), min: 0, max: 100, reset: 35, fmt: pct, onChange: (v: number) => setLum({ lo: Math.min(v / 100, rl.hi) }) },
        { key: 'rhi', label: 'To', value: Math.round(rl.hi * 100), min: 0, max: 100, reset: 65, fmt: pct, onChange: (v: number) => setLum({ hi: Math.max(v / 100, rl.lo) }) },
        { key: 'rsoft', label: 'Smooth', value: Math.round(rl.soft * 100), min: 0, max: 100, reset: 30, fmt: pct, onChange: (v: number) => setLum({ soft: v / 100 }) }
      ] : [])
    : rc ? [
        { key: 'rrange', label: 'Range', value: Math.round(rc.range * 100), min: 0, max: 100, reset: 30, fmt: pct, onChange: (v: number) => setCol({ range: v / 100 }) },
        { key: 'rsoft', label: 'Smooth', value: Math.round(rc.soft * 100), min: 0, max: 100, reset: 30, fmt: pct, onChange: (v: number) => setCol({ soft: v / 100 }) }
      ] : []
  const buildParams = !areaBuilding ? [] : [...brushP('bsize'), ...radParams, ...rangeParams, ...maskEdge, ...brushP('bsoft')]
  const buildP = buildParams.find((x) => x.key === localParam) ?? buildParams[0] ?? null
  const imLocalP = imGroup === 'retouch' && !atRoot ? imLocal.params.find((x) => x.key === localParam) ?? imLocal.params[0] ?? null : null
  const nAreas = recipe.local?.length ?? 0
  const SPARK = 'M12 1l2.6 7.4L22 11l-7.4 2.6L12 21l-2.6-7.4L2 11l7.4-2.6z'
  type MaskTool = 'select' | 'paint' | 'erase' | 'mrad' | 'mgrad' | 'mseg' | 'mhand'
  // The tool row's lit tool (Smart is Brush with Smart on), and the ones that wait for the area to exist
  const activeTool: MaskToolId = adding === 'mhand' ? 'hand' : adding === 'mobj' ? 'object' : adding === 'paint' || adding === 'erase' ? (maskModes[adding].on ? 'smart' : 'paint') : adding === 'mrad' || adding === 'mgrad' || adding === 'mseg' || adding === 'mrange' ? adding : 'select'
  const toolOff = (id: MaskToolId): boolean => buildI === null && (id === 'mrad' || id === 'mgrad' || id === 'mseg' || id === 'mrange')
  // Brush / Erase: Smart, and with it what it keeps to (Colour, Edges). Both off turns Smart off.
  const setMode = (p: Partial<{ on: boolean; col: boolean; edge: boolean }>): void => {
    if (!brushMode || (adding !== 'paint' && adding !== 'erase')) return
    const k = adding, n = { ...maskModes[k], ...p }
    if (p.on && !n.col && !n.edge) n.col = true
    if (!n.col && !n.edge) n.on = false
    setMaskModes({ ...maskModes, [k]: n })
  }
  const modeChip = (label: string, on: boolean, onClick: () => void, spark = false) => (
    <button key={label} className={`mt-tool mt-mode ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on}>
      {spark && <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path d={SPARK} fill="currentColor" /></svg>}
      {label}
    </button>
  )
  // The one context line under the tools: the + Add | − Take away switch, and what Smart keeps to (Colour, Edges)
  const takeOff = buildI === null
  const tapsOp = bm?.taps?.length ? maskRows(bm).find((r) => r.id === 'taps')?.op : undefined
  const onOp = (take: boolean): void => {
    // Tap is one piece (all its taps share one + or −): it can't take away from a piece that adds
    if (adding === 'select' && tapsOp && (tapsOp === 'sub') !== take) return toast('Taps are one piece, so they all add or all take away. Use Brush to take away, or change the Tap piece in Layers.')
    setTakeAway(take)
    if (adding === 'paint' || adding === 'erase') {
      const to = take ? 'erase' : 'paint', from = take ? 'paint' : 'erase'
      setMaskModes((m) => ({ ...m, [to]: { ...m[from] } }))
      pickMaskTool(to)
    }
  }
  // Hand: the picked marker's Delete, and + / − (object points, and the piece it belongs to)
  const hit = adding === 'mhand' || ((adding === 'mrad' || adding === 'mgrad') && (maskItem?.kind === 'rad' || maskItem?.kind === 'grad')) ? maskItem : null
  const hitRow = hit ? maskRows(bm).find((r) => r.id === (hit.kind === 'tap' ? 'taps' : hit.kind === 'paint' ? 'paint' : hit.kind === 'obj' ? 'obj' : hit.pi !== undefined ? `p${hit.pi}` : hit.kind)) : undefined
  const hitHere = !!hit && (hit.kind === 'tap' ? !!bm?.taps?.[hit.i] : hit.kind === 'paint' ? !!bm?.paint?.[hit.i] : hit.kind === 'obj' ? !!bm?.obj?.pts[hit.i] : hit.kind === 'rad' ? !!slotOf(bm, hit.pi)?.rad : !!slotOf(bm, hit.pi)?.grad)
  const hitTake = !hit ? false : hit.kind === 'obj' ? bm?.obj?.pts[hit.i]?.[2] === 0 : hit.kind === 'paint' ? !!bm?.paint?.[hit.i]?.erase : hitRow?.op === 'sub'
  const hitFlip = (take: boolean): void => {
    if (!hit || !hitHere || take === hitTake) return
    if (hit.kind === 'obj') return setBuild((l) => ({ mask: { ...l.mask, obj: l.mask?.obj && { ...l.mask.obj, pts: l.mask.obj.pts.map((p, k): [number, number, number] => (k === hit.i ? [p[0], p[1], take ? 0 : 1] : p)) } } }))
    if (hit.kind === 'paint') return setBuild((l) => ({ mask: { ...l.mask, paint: (l.mask?.paint ?? []).map((p, k) => (k === hit.i ? (take ? { ...p, erase: true } : (({ erase: _e, ...q }) => q)(p)) : p)) } }))
    if (hitRow && !hitRow.first) setOp(hitRow, take ? 'sub' : 'add')
  }
  const hitDelete = (): void => {
    if (!hit) return
    setMaskItem(null)
    setBuild((l) => {
      const { taps, obj, paint, rad, grad, ...rest } = l.mask ?? { sens: 50 }
      const m: AreaMask = { ...rest }
      // a radial / gradient made as a part goes with its part
      if (hit.pi !== undefined && (hit.kind === 'rad' || hit.kind === 'grad')) { const ps = (rest.parts ?? []).filter((_, k) => k !== hit.pi); if (ps.length) m.parts = ps; else delete m.parts }
      if (hit.kind === 'tap') { const t = (taps ?? []).filter((_, k) => k !== hit.i); if (t.length) m.taps = t } else if (taps) m.taps = taps
      if (hit.kind === 'paint') { const t = (paint ?? []).filter((_, k) => k !== hit.i); if (t.length) m.paint = t } else if (paint) m.paint = paint
      if (hit.kind === 'obj') { const t = (obj?.pts ?? []).filter((_, k) => k !== hit.i); if (t.length || obj?.box) m.obj = { ...obj!, pts: t } } else if (obj) m.obj = obj
      if ((hit.kind !== 'rad' || hit.pi !== undefined) && rad) m.rad = rad
      if ((hit.kind !== 'grad' || hit.pi !== undefined) && grad) m.grad = grad
      return { mask: m }
    })
  }
  const ctxChips: React.ReactNode[] = adding === 'mhand' ? [
    <OpSwitch key="op" label="The selected marker" take={hitTake} disabled={!hitHere || (hit?.kind !== 'obj' && hit?.kind !== 'paint' && (!hitRow || hitRow.first))} onChange={hitFlip} />,
    <button key="del" className="mt-act" onClick={hitDelete} disabled={!hitHere} aria-label="Delete the selected marker" title="Delete">
      <Icon name="trash" size={16} />
    </button>
  ] : [
    // Radial / Gradient with one picked: + / − flips that piece (the first piece always adds) and the next ones
    hitHere && hit?.kind !== 'tap' && hitRow && !hitRow.first
      ? <OpSwitch key="op" take={hitTake} onChange={(t) => (hitFlip(t), setTakeAway(t))} />
      : <OpSwitch key="op" take={takeAway} disabled={takeOff} onChange={onOp} />,
    // desktop has room for the picked piece's Delete in the row (the phone's is on the MASK header)
    ...(!im && hitHere ? [<button key="del" className="mt-act" onClick={hitDelete} aria-label="Delete the selected marker" title="Delete"><Icon name="trash" size={16} /></button>] : []),
    ...(brushMode?.on ? [modeChip('Colour', brushMode.col, () => setMode({ col: !brushMode.col })), modeChip('Edges', brushMode.edge, () => setMode({ edge: !brushMode.edge }))] : [])
  ]
  // The mask's tools: the Radial tool brings a radial (centred) if the mask has none; Subject swaps the row for its parts.
  const pickMaskTool = (id: MaskTool): void => {
    if (id !== 'mseg') lastMaskTool.current = id
    setMaskItem(null)
    setRepick(false)
    if (id === 'mrad' && !hasShape(bm, 'rad')) setBuild((l) => ({ mask: { ...l.mask, rad: newRad(0.5, 0.5) } }))
    setAdding(id)
  }
  // a subject part toggles: all its classes in the mask, or none of them
  const segOn = (id: string): boolean => SEG_GROUPS[id].every((c) => bm?.seg?.includes(c))
  const segToggle = (id: string): void =>
    setBuild((l) => {
      const on = segOn(id), seg = [...new Set([...(l.mask?.seg ?? []).filter((c) => !(on && SEG_GROUPS[id].includes(c))), ...(on ? [] : SEG_GROUPS[id])])].sort()
      return { mask: { ...l.mask, seg: seg.length ? seg : undefined } }
    })
  // Sky needs no model (it's found from the photo's colours); the person parts wait for the on-device model
  const skyToggle = (): void => setBuild((l) => {
    const { sky: _s, ...rest } = l.mask ?? { sens: 50 }
    return { mask: l.mask?.sky ? rest : { ...rest, sky: { sens: rest.sens ?? 50 } } }
  })
  // Parts: round icon buttons, each in its own colour (the subject's parts, Sky, and Object… which opens the Object tool)
  const partsList = ['person', 'face', 'hair', 'skin', 'body', 'clothes', 'background', 'sky', 'object'].map((id) => ({ id, title: id === 'sky' ? 'Sky' : id === 'object' ? 'Object…' : SEG_PART_CHOICES.find((p) => p.id === id)!.title }))
  const partOn = (id: string): boolean => (id === 'sky' ? !!bm?.sky : id === 'object' ? !!bm?.obj : segOn(id))
  const partsGrid = <PartsGrid parts={partsList} on={partOn} disabled={(id) => id !== 'sky' && id !== 'object' && segState !== 'ready'} onToggle={(id) => (id === 'sky' ? skyToggle() : id === 'object' ? setAdding('mobj') : segToggle(id))} />
  // How each piece of the mask combines (Add / Subtract / Intersect); a Range is a piece too
  const combRows = maskRows(bm)
  const setOp = (r: MaskRow, op: 'add' | 'sub' | 'int'): void => setBuild((l) => (l.mask ? { mask: setRowOp(l.mask, r, op) } : {}))
  const openRange = (tab: 'lum' | 'col'): void => {
    setRangeTab(tab)
    if (tab === 'lum' && !bm?.lum) setBuild((l) => ({ mask: { ...l.mask, lum: { lo: 0.35, hi: 0.65, soft: 0.3 } } }))
    setMaskItem(null)
    setAdding('mrange')
  }
  const removeRange = (): void => setBuild((l) => {
    const { [rangeTab]: _r, ops, ...rest } = l.mask ?? { sens: 50 }
    const o = { ...ops }
    delete o[rangeTab]
    return { mask: { ...rest, ...(Object.keys(o).length ? { ops: o } : {}) } }
  })
  // the eyedropper: a tap on the photo picks the colour (in the grid's sqrt space)
  const pickRangeColour = (x: number, y: number): void => {
    if (adding === 'mrad') {
      if (!sampler || !repick || !brad?.match) return
      setRepick(false)
      return setRad({ mc: centreColour(sampler.sample, sampler.w, sampler.h, x, y) })
    }
    if (!sampler || rangeTab !== 'col') return
    const c = centreColour(sampler.sample, sampler.w, sampler.h, x, y).map((v) => Math.sqrt(Math.max(0, v))) as [number, number, number]
    setBuild((l) => ({ mask: { ...l.mask, col: { range: 0.3, soft: 0.3, ...l.mask?.col, rgb: c } } }))
  }
  const swatch = rc ? `rgb(${rc.rgb.map((v) => Math.round(v * 255)).join(',')})` : undefined
  const rangeTabs = (['lum', 'col'] as const).map((t) => (
    <button key={t} className={`mt-tool mt-mode ${rangeTab === t ? 'on' : ''}`} onClick={() => (t === 'lum' ? openRange('lum') : setRangeTab('col'))} aria-pressed={rangeTab === t}>
      {t === 'col' && swatch && <i className="rg-sw" style={{ background: swatch }} />}
      {t === 'lum' ? 'Luminance' : 'Colour'}
    </button>
  ))
  const rangeHere = rangeTab === 'lum' ? !!rl : !!rc
  const rangeRemove = rangeHere && <button key="rm" className="mt-act" onClick={removeRange} aria-label={`Remove the ${rangeTab === 'lum' ? 'luminance' : 'colour'} range`}>Remove</button>
  // the Range's graph: the histogram with the picked band lit (Luminance), the hue ring (Colour)
  const rangeGraph = adding === 'mrange' && (rangeTab === 'lum' ? (rl && hist && hist.bins.length > 0 ? <ToneRangeGraph bins={hist.bins} lum={rl} /> : null) : rc ? <HueRangeRing col={rc} /> : null)
  // The Radial tool's options for the active radial: Match colour (its colour is sampled at its centre; tap the swatch, then the
  // photo, to re-pick) and Stop at edges. Each is the radial's own, so it follows the radial as it moves or resizes.
  const matchOn = !!brad?.match, edgesOn = !!brad?.edges
  const toggleMatch = (): void => {
    setRepick(false)
    if (matchOn) return setRad({ match: undefined, mc: undefined })
    if (!brad || !sampler) return
    setRad({ match: 30, mc: centreColour(sampler.sample, sampler.w, sampler.h, brad.x, brad.y) })
  }
  const swatchRad = brad?.mc ? `rgb(${brad.mc.map((v) => Math.round(Math.sqrt(Math.max(0, Math.min(1, v))) * 255)).join(',')})` : undefined
  // (in the row next to + Add / − Take away, short labels; the accessible names stay "Match colour" / "Stop at edges")
  const radOpts = adding === 'mrad' && brad && [
    <button key="match" className={`mt-tool mt-mode ro ${matchOn ? 'on' : ''}`} style={{ ['--c' as string]: TOOL.mrad.c }} onClick={toggleMatch} aria-pressed={matchOn} disabled={!sampler} aria-label="Match colour" title="Only where the colour is like the one under the radial's centre (Match on the dial: how close)">
      <i className="rg-sw" style={{ background: 'conic-gradient(#f55,#fc5,#5d7,#5bf,#a7f,#f55)' }} />
      Match
    </button>,
    matchOn && (
      <button key="sw" className={`mt-tool mt-mode ro sw ${repick ? 'on' : ''}`} style={{ ['--c' as string]: TOOL.mrad.c }} onClick={() => setRepick(!repick)} aria-pressed={repick} aria-label="Match colour swatch: tap it, then tap the photo to pick again" title="Tap, then tap the photo to re-pick">
        <i className="rg-sw" style={{ background: swatchRad }} />
        {repick && 'Tap photo'}
      </button>
    ),
    <button key="edges" className={`mt-tool mt-mode ro ${edgesOn ? 'on' : ''}`} style={{ ['--c' as string]: '#3ecf7a' }} onClick={() => setRad({ edges: edgesOn ? undefined : true })} aria-pressed={edgesOn} aria-label="Stop at edges" title="Fill out from the radial's centre and stop where an edge is">
      <Sv d="M4 20L10 4l4 10 6-4M4 20h16" size={13} />
      Edges
    </button>
  ]
  // Layers: the pieces of the area being built (the chips at the top of the photo) and, in the Layers sheet, every area's
  const pcs = layerPieces(bm).filter((x) => !(x.at === 'obj' && objWait(bm)))
  const tapClash = !!tapsOp && (tapsOp === 'sub') !== takeAway
  const tapClashMsg = 'Taps are one piece, so they all add or all take away. Use Brush to take away, or change the Tap piece in Layers.'
  // A tool from the row (Smart is Brush with Smart on, and Erase when Take away is on; Range opens its own controls)
  const pickTool = (id: MaskToolId): void => {
    if (id === 'hand') return pickMaskTool('mhand')
    if (id === 'select' && adding === 'select') return
    if (id === 'select' && tapClash) return toast(tapClashMsg)
    if (id === 'mrange') return openRange(rangeTab)
    if (id === 'object') {
      setMaskItem(null)
      lastMaskTool.current = 'mobj'
      return setAdding('mobj')
    }
    if (id === 'paint' || id === 'smart') {
      const k = takeAway ? 'erase' : 'paint'
      setMaskModes((m) => ({ ...m, [k]: id === 'smart' ? { ...m[k], on: true, col: m[k].col || !m[k].edge } : { ...m[k], on: false } }))
      return pickMaskTool(k)
    }
    pickMaskTool(id)
  }
  // The hint pill: the tool in use and what it does; Object coaches and reports the model
  const hintTool: HintId = adding === 'mhand' ? 'hand' : adding === 'mobj' ? 'object' : adding === 'erase' ? 'erase' : activeTool
  const objPts = bm?.obj?.pts.length ?? 0, samMsg = samLine(sam)
  // with Take away on, a tap in an Object piece that adds marks what to leave out of it; with none yet it starts one that takes away
  const objOut = takeAway && !!bm?.obj && maskRows(bm).find((r) => r.id === 'obj')?.op !== 'sub'
  const handLine = ((): string | undefined => {
    const it = maskItem
    if (adding !== 'mhand' || !it) return undefined
    const n = it.i + 1
    if (it.kind === 'tap') return bm?.taps?.[it.i] ? `Tap point ${n} of Tap layer` : undefined
    if (it.kind === 'obj') return bm?.obj?.pts[it.i] ? `Object point ${n} (${bm.obj.pts[it.i][2] ? 'adds' : 'leaves out'}) of Object layer` : undefined
    if (it.kind === 'paint') return bm?.paint?.[it.i] ? `Smart stroke ${n} of Brush layer` : undefined
    const sh = slotOf(bm, it.pi)?.[it.kind as 'rad' | 'grad']
    return sh ? `${maskRows(bm).find((r) => r.id === (it.pi !== undefined ? `p${it.pi}` : it.kind))?.label ?? (it.kind === 'rad' ? 'Radial' : 'Gradient')} layer: drag a handle` : undefined
  })()
  const hintLine: string | undefined =
    handLine ? handLine : adding === 'mobj'
      ? samMsg && (sam.failed || sam.error || !sam.cached || sam.downloading !== null) ? samMsg : objOut ? 'Tap what to leave out' : objPts === 0 ? (takeAway ? 'Tap the thing to take away' : 'Tap the thing you want') : objPts === 1 ? 'Got it. Tap a missed bit to add it' : 'Too much? Switch to − Take away and tap it'
      : adding === 'mrange' && rangeTab === 'col' ? 'tap the photo to pick the colour' : undefined
  const hintBusy = adding === 'mobj' && sam.cached && sam.busy > 0 ? 'Finding its outline…' : null
  const maskHintEl = <MaskHint row tool={hintTool} line={hintLine} flash={flash} busy={hintBusy} colour={maskColour} onColour={setMaskColour} />
  const maskBusyEl = hintBusy ? <MaskBusy busy={hintBusy} /> : null
  const maskTopEl = <MaskTop name={buildI !== null ? areaName(recipe.local![buildI], buildI) : 'New area'} colour={maskColour} onColour={cycleMaskColour} pieces={pcs} fresh={freshPiece} onOpen={() => setImDrawer('layers')} onChip={(p) => buildI !== null && editPiece(buildI, p)} />
  // the line under the tools: Tools (from Parts), the + Add | − Take away switch, and what Smart keeps to
  // the tool's how-to is behind the card's ⓘ; the pill shows only live messages (coaching, "+ Added", busy)
  const maskPill = !!(flash || hintLine || hintBusy)
  const maskCtx = (
    <>
      {ctxChips}
      {maskPill ? maskHintEl : radOpts}
    </>
  )
  // What the Areas list does (the phone's sheet and the desktop panel)
  const pickerActs = {
    locals: recipe.local ?? [],
    sel: areaI,
    thumbs: areaThumbs,
    full: (recipe.local?.length ?? 0) >= MAX_LOCAL,
    onToggle: (i: number) => update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i ? { ...l, off: !l.off || undefined } : l)) })),
    onRename: (i: number, name: string) => update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i ? { ...l, label: name } : l)) })),
    onEditMask: (i: number) => {
      const l = recipe.local![i]
      setImDrawer(null)
      if (im) {
        setAreaMode(true)
        if (!isSliderGroup(imGroup)) setImGroup('light')
      }
      setSel({ kind: 'local', i })
      // every area opens mask mode: a plain radial becomes a mask holding that radial (Cancel, or undoing it, puts it back)
      if (!l.mask) {
        maskS.current = { i, before: undefined, n0: recipe.local?.length ?? 0 }
        maskPast.current = []
        maskFuture.current = []
        maskLast.current = 'null'
        update((r) => ({ ...r, local: (r.local ?? []).map((x, j) => (j === i ? { ...x, mask: { sens: 50, rad: { x: x.x, y: x.y, r: x.r, feather: x.feather ?? 60, ...(x.e ? { e: x.e, a: x.a ?? 0 } : {}) } } } : x)) }))
        return setAdding('mrad')
      }
      setAdding(l.mask.taps?.length ? 'select' : l.mask.paint?.length || l.mask.seg?.length ? 'paint' : hasShape(l.mask, 'grad') ? 'mgrad' : hasShape(l.mask, 'rad') ? 'mrad' : 'paint')
    },
    onInvert: (i: number) => update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i ? { ...l, invert: !l.invert } : l)) })),
    onDuplicate: (i: number) => {
      const l = recipe.local![i]
      update((r) => ({ ...r, local: [...(r.local ?? []), { ...l, label: `${areaName(l, i)} copy` }] }))
    },
    onDelete: (i: number) => {
      update((r) => ({ ...r, local: (r.local ?? []).filter((_, j) => j !== i) }))
      if (areaI !== null && areaI >= i) setSel(areaI === i ? null : { kind: 'local', i: areaI - 1 })
    },
    onNew: newArea,
    // One area from several: the first picked keeps its adjustments (and name, look, Feather); every one's mask goes in
    // as a part, as it was (a plain radial as its circle, an Outside one still outside). One edit, so one undo step.
    onCombine: (picked: number[]) => {
      const ls = recipe.local ?? [], keep = picked[0], drop = new Set(picked.slice(1))
      if (picked.length < 2 || picked.some((i) => !ls[i])) return
      const part = (l: Radial): AreaPart => ({
        ...(l.mask ?? { sens: 50, rad: { x: l.x, y: l.y, r: l.r, feather: l.feather ?? 60, ...(l.e ? { e: l.e, a: l.a ?? 0 } : {}) } }),
        ...(l.invert ? { invert: true } : {})
      })
      const a = ls[keep]
      const merged: Radial = { ...a, label: areaName(a, keep), invert: undefined, edges: undefined, match: undefined, mc: undefined, off: undefined, feather: a.mask ? a.feather ?? 30 : 30, mask: { sens: a.mask?.sens ?? 50, parts: picked.map((i) => part(ls[i])) } }
      const at = keep - picked.slice(1).filter((i) => i < keep).length
      update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === keep ? merged : l)).filter((_, j) => !drop.has(j)) }))
      setSel({ kind: 'local', i: at })
      toast(`Combined ${picked.length} areas into ${merged.label}`, 'info')
    },
    subject: segState
  }
  // One tap on an area goes straight into its mask (the bottom-bar area button, a row of the Areas or Layers sheets)
  const openMask = (i: number): void => {
    if (areaBuilding && buildI === i) return setImDrawer(null)
    // another area's mask: close this one first (as Done does), then open that one
    if (areaBuilding) {
      setAdding(null)
      setImDrawer(null)
      return void setTimeout(() => pickerActs.onEditMask(i), 80)
    }
    pickerActs.onEditMask(i)
  }
  // The Layers sheet: pick an area, or a piece of one (its tool opens, on that area's mask)
  const editPiece = (i: number, p: LayerPiece): void => {
    const part = typeof p.at === 'number' ? recipe.local![i].mask?.parts?.[p.at] : undefined, sh = part ? partShape(part) : p.at === 'rad' || p.at === 'grad' ? p.at : undefined
    const tool: Adding = p.at === 'seg' || p.at === 'sky' ? 'mseg' : p.at === 'obj' ? 'mobj' : sh === 'grad' ? 'mgrad' : sh === 'rad' ? 'mrad' : p.at === 'taps' ? 'select' : p.at === 'erase' ? 'erase' : p.at === 'lum' || p.at === 'col' ? 'mrange' : 'paint'
    const go = (): void => {
      if (p.at === 'lum' || p.at === 'col') setRangeTab(p.at)
      setTakeAway(p.at === 'erase' || (p.op === 'sub' && tool !== 'paint'))
      // a radial or gradient layer becomes the picked one (its handles and sliders)
      setMaskItem(sh ? { kind: sh, i: 0, ...(typeof p.at === 'number' ? { pi: p.at } : {}) } : null)
      if (tool !== 'mseg' && tool !== 'mrange') lastMaskTool.current = tool
      setImDrawer(null)
      setAdding(tool)
    }
    if (areaBuilding && buildI === i) return go()
    // another area's mask: close this one first (as Done does), then open that one
    if (areaBuilding) {
      setAdding(null)
      setImDrawer(null)
      return void setTimeout(() => (pickerActs.onEditMask(i), go()), 80)
    }
    pickerActs.onEditMask(i)
    go()
  }
  const setPieces = (i: number, f: (m: AreaMask) => AreaMask): void => update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === i && l.mask ? { ...l, mask: f(l.mask) } : l)) }))
  const layersList = (
    <LayersList
      locals={recipe.local ?? []}
      sel={areaI}
      dot={MASK_COLOURS[maskColour].css}
      full={pickerActs.full}
      onArea={openMask}
      onInvert={pickerActs.onInvert}
      onAreaEye={pickerActs.onToggle}
      onRename={pickerActs.onRename}
      onDuplicate={pickerActs.onDuplicate}
      onDelete={(i) => {
        if (i === buildI) setAdding(null)
        pickerActs.onDelete(i)
      }}
      onPiece={editPiece}
      onPieceEye={(i, p) => setPieces(i, (m) => toggleLayer(m, p))}
      onPieceOp={(i, p, op) => setPieces(i, (m) => { const r = maskRows(m).find((x) => x.id === p.id); return r ? setRowOp(m, r, op) : m })}
      onPieceDelete={(i, p) => setPieces(i, (m) => dropLayer(m, p))}
      onNew={() => (setImDrawer(null), setAreaView('new'))}
    />
  )
  const areaActsEl = areaI === null || !areaL ? null : (
    <AreaActsCard
      name={areaName(areaL, areaI)}
      outside={!!areaL.invert}
      showOn={!!areaEye?.on}
      shown={!!areaEye}
      full={nAreas >= MAX_LOCAL}
      onSide={(out) => out !== !!areaL.invert && pickerActs.onInvert(areaI)}
      onShow={() => areaEye?.toggle()}
      onHide={() => pickerActs.onToggle(areaI)}
      onRename={(n) => pickerActs.onRename(areaI, n)}
      onDuplicate={() => (pickerActs.onDuplicate(areaI), toast(`Duplicated as ${areaName(areaL, areaI)} copy`, 'info'))}
      onDelete={() => (pickerActs.onDelete(areaI), setAreaView('list'))}
    />
  )
  const areaMixer = areaL ? (
    <>
      <p className="ap-lead">The colour mixer and grade for <b>{areaName(areaL, areaI!)}</b> only. They add to the photo's own.</p>
      <Group title="Colour mixer" count={Object.keys(areaL.adj?.hsl ?? {}).length}>
        <Mixer recipe={{ hsl: areaL.adj?.hsl }} onChange={(b, ch, v) => setAdj({ hsl: { ...areaL.adj?.hsl, [b]: { ...areaL.adj?.hsl?.[b], [ch]: v } } })} eye={() => areaEye ?? eyeFor(0, 0, 'none')} />
      </Group>
      <Group title="Colour grade" count={Object.keys(areaL.adj?.grade ?? {}).length}>
        {(['shadows', 'midtones', 'highlights'] as const).map((w) => (
          <WheelRow key={w} label={w[0].toUpperCase() + w.slice(1)} wheel={areaL.adj?.grade?.[w]} onChange={(p) => setAdj({ grade: { ...areaL.adj?.grade, [w]: { hue: 30, sat: 0, ...areaL.adj?.grade?.[w], ...p } } })} eye={areaEye ?? eyeFor(0, 0, 'none')} />
        ))}
        <Slider label="Balance" value={areaL.adj?.grade?.balance ?? 0} onChange={(v) => setAdj({ grade: { ...areaL.adj?.grade, balance: v } })} />
      </Group>
    </>
  ) : null
  // ShotLab: the desktop's Areas tool. The list of areas (new ones too), then the chosen area's look and controls; while a
  // mask is built, its tools and Cancel / undo / redo / Done take the top of the panel.
  const areasPanel = (
    <div className="ar">
      <div className="ar-bar">
        {areaL && !areaBuilding ? (
          <button className="ap-back" onClick={() => setSel(null)} aria-label="Back to the areas">
            <Icon name="prev" size={13} /> Areas
          </button>
        ) : <span />}
        <button className="mf-chip ma-layers" onClick={() => setDeskLayers((v) => !v)} aria-expanded={deskLayers} aria-label="Layers: every area and its pieces">
          Layers
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h10" /></svg>
        </button>
      </div>
      {deskLayers && <div className="imd-panel ar-layers">{layersList}</div>}
      {areaBuilding && (
        <section className="ar-mask" style={{ ['--c' as string]: STACK_HUE.mask }}>
          <div className="mf-head"><span className="lab"><i />Mask</span></div>
          <MaskTop name={buildI !== null ? areaName(recipe.local![buildI], buildI) : 'New area'} colour={maskColour} onColour={cycleMaskColour} pieces={pcs} fresh={freshPiece} onChip={(p) => buildI !== null && editPiece(buildI, p)} />
          <MaskHint inline tool={hintTool} line={hintLine} flash={flash} busy={hintBusy} colour={maskColour} onColour={setMaskColour} />
          <ToolRow noLabel tools={MASK_TOOLS} active={activeTool} disabled={toolOff} onPick={pickTool} />
          {(ctxChips.length > 0 || radOpts) && <div className="ar-modes">{ctxChips}{radOpts}</div>}
          {adding === 'mobj' && <ObjectCard />}
          {adding === 'mseg' && partsGrid}
          {adding === 'mrange' && <div className="ar-modes ar-range" role="group" aria-label="Range">{rangeTabs}{rangeRemove}</div>}
          {rangeGraph}
          <MaskCombine rows={combRows} onOp={setOp} />
          <div className="ed-sliders">
            {buildParams.map((x) => (
              <Slider key={x.key} label={x.label} value={x.value} min={x.min} max={x.max} step={x.step} reset={x.reset} fmt={x.fmt} onChange={x.onChange} graph={x.key === 'rfeather' ? deskG(x) : null} />
            ))}
          </div>
          <div className="ar-mask-b">
            <button className="tb" onClick={maskCancel}>Cancel</button>
            <button className="tb" onClick={maskUndo} disabled={!maskPast.current.length} title="Undo the last mask step">Undo</button>
            <button className="tb" onClick={maskRedo} disabled={!maskFuture.current.length}>Redo</button>
            <button className="tb primary" onClick={() => (setAdding(null), setAreaView(buildI !== null ? 'area' : 'list'))}>Done</button>
          </div>
        </section>
      )}
      {!areaBuilding && !areaL && (
        <AreaPicker
          {...pickerActs}
          newOnly={false}
          newCard={<NewAreaCard full={nAreas >= MAX_LOCAL} subject={needSeg ? segState : 'ready'} onPick={newArea} />}
          onPick={(i) => {
            setAdding(null)
            setSel({ kind: 'local', i })
          }}
        />
      )}
      {adding === 'gradient' && <p className="rt-hint">Drag across the photo: full where you start, fading out where you let go.</p>}
      {!areaBuilding && !sam.cached && areaL?.mask?.obj && <ObjectCard needed />}
      {areaL && !areaBuilding && (
        <>
          <p className="ar-name">{areaName(areaL, areaI!)}</p>
          <AreaSecondary hasLook={!!areaL.look} onMask={() => openMask(areaI!)} onLook={() => setDeskLook((v) => !v)} onMore={() => setDeskActs((v) => !v)} />
          {deskActs && areaActsEl}
          {deskLook && <AreaLooks area={areaL} index={areaI!} recipe={recipe} work={work} base={base} onLook={(look) => setArea(() => ({ look }))} />}
          {([['light', 'Light'], ['colour', 'Colour'], ['detail', 'Detail']] as const).map(([g, title]) => (
            <Group key={g} title={title} count={imParams[g].filter((x) => x.value !== (x.reset ?? 0)).length} open={g === 'light'}>
              <div className="ed-sliders">
                {imParams[g].map((x) => (
                  <Slider key={x.key} label={x.label} value={x.value} min={x.min} max={x.max} step={x.step} reset={x.reset} fmt={x.fmt} track={x.track} onChange={x.onChange} eye={x.eye} icon={x.key} />
                ))}
              </div>
              {g === 'colour' && areaMixer}
            </Group>
          ))}
        </>
      )}
    </div>
  )
  // Export: the size estimate (under the format / quality) and the HDR headroom meter (by the HDR option); only built while Export is open
  const xOut = xOpen && cropped ? targetSize(cropped.w, cropped.h, xo.resize) : null
  const estEl = xOut && estSrc ? <ExportEstimate source={estSrc} format={xo.format} quality={xo.quality} outW={xOut.w} outH={xOut.h} bits={xo.bits} rev={estRev} /> : null
  const hdrEl = xOpen && hdrOk ? <HeadroomMeter stops={xo.hdr ? hdrStops : 0} /> : null
  const adjChanged = (g: SliderGroup): boolean => imParams[g].some((p) => p.value !== (p.reset ?? 0))
  const resetAll = (ps: DialParam[]) => (): void => ps.forEach((p) => p.value !== (p.reset ?? 0) && p.onChange(p.reset ?? 0))
  // Reset this (an Adjust tab): everything the tab holds, including the settings behind the values (grain, tonal focus,
  // noise and its AI, masking, flare). Done on the recipe, not value by value, so a sub-value can't bring its parent back.
  const TAB_KEYS: Record<SliderGroup, (keyof Recipe)[]> = {
    light: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
    colour: ['temp', 'tint', 'vibrance', 'saturation', 'hsl', 'grade'],
    detail: ['sharpen', 'sharpenMask', 'texture', 'dehaze', 'clarity', 'denoise'],
    effects: ['glow', 'halation', 'fringe', 'flare', 'flareX', 'flareY', 'flareSize', 'vignette', 'grain', 'focus'],
    curve: ['curve', 'curveR', 'curveG', 'curveB', 'curvePara']
  }
  const resetTab = (g: SliderGroup): void => {
    update((r) => {
      const n = { ...r }
      for (const k of TAB_KEYS[g]) delete n[k]
      return n
    })
    if (g === 'colour') resetLook({})
    for (const k of Object.keys(offVals.current)) if (imWhole[g].some((p) => p.key === k)) delete offVals.current[k]
    bumpOff((n) => n + 1)
  }
  const tabChanged = (g: SliderGroup): boolean => TAB_KEYS[g].some((k) => recipe[k] !== undefined) || adjChanged(g)
  const sheetBody = (t: Tool | SliderGroup): React.ReactNode => {
    if (quick && (t === 'light' || t === 'colour' || t === 'detail'))
      return (
        <MobileAdjust
          params={params[t]}
          sel={dialSel[t]}
          onSel={(k) => (setShow(null), setDialSel((s) => ({ ...s, [t]: k })))}
          hint={t === 'colour' && picking ? 'Tap something white or grey on the photo.' : undefined}
          lead={
            t === 'colour' ? (
              <button className={`mt-act ${picking ? 'on' : ''}`} disabled={!work} onClick={() => setPicking((v) => !v)} aria-pressed={picking}>
                Pick WB
              </button>
            ) : undefined
          }
          actions={
            <>
              {changed[t] > 0 && (
                <button className="mt-act" onClick={() => resetTool(t)}>
                  Reset all
                </button>
              )}
              {moreBtn}
            </>
          }
        />
      )
    if (quick && t === 'local')
      return <MobileLocal brush={brush} setBrush={setBrush} sampler={sampler} recipe={recipe} update={update} sel={sel} setSel={setSel} adding={adding} setAdding={setAdding} param={localParam} setParam={setLocalParam} more={moreBtn} />
    if (t === 'ai') return assistant(true)
    if (t === 'adjust')
      return (
        <>
          <div className="mf-tabs ed-adj-tabs" role="tablist" aria-label="Adjust" style={{ ['--c' as string]: TOOL_HUE.adjust }}>
            {(SLIDER_GROUPS as SliderGroup[]).map((g) => (
              <button key={g} role="tab" aria-selected={g === adjTab} className={g === adjTab ? 'on' : ''} onClick={() => (setShow(null), setAdjTab(g), store.set(ADJ_TAB_KEY, g))}>
                {g === adjTab && <motion.span layoutId="mf-tab-hl" className="hl" transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.18 }} />}
                <ParamIcon k={TAB_ICON[g]} size={16} color={g === adjTab ? 'currentColor' : undefined} />
                <span className="t">{ADJ_NAMES[g]}</span>
                {tabChanged(g) && <i className="dot" />}
              </button>
            ))}
          </div>
          {sheetBody(adjTab)}
        </>
      )
    if (t === 'curve')
      return (
        <div className="ed-curve">
          <MfChips label="Curve channel" value={curveCh} options={CURVE_CH} onPick={setCurveCh} />
          <CurveHistUnderlay bins={hist?.bins ?? []} colour={curveCh === 'curve' ? '#fff' : CURVE_CH.find((c) => c.id === curveCh)!.color}>
            <CurveGraph
              key={curveCh}
              value={recipe[curveCh]}
              color={CURVE_CH.find((c) => c.id === curveCh)!.color}
              onDrag={setCurveDrag}
              onChange={(pts) => update((r) => { const n = { ...r }; if (pts) n[curveCh] = pts; else delete n[curveCh]; return n })}
            />
          </CurveHistUnderlay>
          <div className="ed-sliders">
            {imWhole.curve.map((x) => (
              <Slider key={x.key} label={x.label} value={x.value} min={x.min} max={x.max} step={x.step} reset={x.reset} fmt={x.fmt} track={x.track} onChange={x.onChange} eye={x.eye} icon={x.key} />
            ))}
          </div>
        </div>
      )
    if (t === 'crop') return work ? <CropPanel w={work.width} h={work.height} recipe={recipe} update={update} compact={mobile} /> : null
    if (t === 'light' || t === 'colour' || t === 'detail' || t === 'effects') {
      // phones keep the old three panels ("Detail & effects" in one); the desktop's Adjust tabs split the effects off
      const list = mobile ? params[t as 'light'] : imWhole[t]
      return (
        <>
          {/* ShotLab */}
          {t === 'light' && !mobile && hist && hist.bins.length > 0 && <ToneHist bins={hist.bins} sel={view === 'dial' ? dialSel.light! : ''} />}
          {t === 'detail' && !mobile && (
            <>
              <div className="mf-row">
                <DetailPatch ref={patchRef} />
              </div>
              {denoiseChip && (
                <>
                  <div className="mf-dn-head">
                    Denoise
                    {denoiseChip.status && <span className="st">{denoiseChip.busy && <span className="spin" />}{denoiseChip.status}</span>}
                  </div>
                  {denoiseChip.panel}
                </>
              )}
            </>
          )}
          {t === 'detail' && mobile && shot && <AiDenoise shotId={shot.id} recipe={recipe} update={update} />}
          {t === 'effects' && !mobile && (
            <>
              <div className="mf-row">
                <DetailPatch ref={patchRef} />
              </div>
              <MfChips label="Tonal focus" value={fr ? fr.range : 'off'} options={[{ id: 'off', label: 'Off', icon: 'none' }, { id: 'shadows', label: 'Shadows', icon: 'shadows' }, { id: 'midtones', label: 'Mids', icon: 'midtones' }, { id: 'highlights', label: 'Highlights', icon: 'highlights' }]} onPick={(r) => setFocus(r === 'off' ? null : { range: r })} />
              {fr && hist && hist.bins.length > 0 && <ToneFocusGraph bins={hist.bins} focus={fr} balance={recipe.grade?.balance ?? 0} />}
            </>
          )}
          {t === 'colour' && (
            <div className="wb-pick-row">
              <button className={`tb wb-pick ${picking ? 'on' : ''}`} disabled={!work} onClick={() => setPicking((v) => !v)} aria-pressed={picking} title="Click something on the photo that should be white or grey (W)">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="m2 22 1-1h3l9-9M3 21v-3l9-9M14.5 5.5l4 4M17 3a2.1 2.1 0 0 1 3 3l-2 2-3-3 2-2Z" />
                </svg>
                {picking ? 'Click a white or grey spot…' : 'Pick white balance'}
                <span className="key">W</span>
              </button>
            </div>
          )}
          {view === 'dial' ? (
            <ChipDial params={list} sel={dialSel[t]} onSel={(k) => setDialSel((s) => ({ ...s, [t]: k }))} graph={deskG(list.find((x) => x.key === dialSel[t]) ?? list[0])} />
          ) : (
            <div className="ed-sliders">
              {list.map((x) => (
                <Slider key={x.key} label={x.label} value={x.value} min={x.min} max={x.max} step={x.step} reset={x.reset} fmt={x.fmt} track={x.track} onChange={x.onChange} eye={x.eye} icon={x.key} onActive={() => setDeskK(x.key)} graph={deskK === x.key ? deskG(x) : null} />
              ))}
            </div>
          )}
          {t === 'detail' && !mobile && shot && <AiDenoise extras shotId={shot.id} recipe={recipe} update={update} />}
          {t === 'detail' && mobile && tonalFocus}
          {t === 'colour' && !mobile && mixerGrade}
          {t === 'colour' && mobile && mobileMixerGrade}
        </>
      )
    }
    if (t === 'looks')
      return (
        <LooksPanel
          compact={mobile}
          work={work}
          base={base}
          recipe={recipe}
          applied={applied}
          presets={presets}
          aiLooks={aiLooks}
          aiBusy={busy === 'looks'}
          aiReady={!!work && !!ai?.models.length}
          wb={wb}
          lookShift={lookShift}
          tone={tone.id}
          onTone={(x) => applyTone(x)}
          onPreview={(x) => setHoverLook(x ?? (lookPend ? { name: lookPend.name, recipe: lookPend.recipe } : null))}
          onApply={(id, l, full) => applyLook(id, l, full)}
          // new phone editor: a tapped look is previewed; "Use this look" applies it, closes the sheet and opens LOOK
          pend={im && imDrawer === 'looks' ? lookPend : undefined}
          onPend={im && imDrawer === 'looks' ? (x) => (setLookPend(x), setHoverLook({ name: x.name, recipe: x.recipe })) : undefined}
          onCancelPend={() => (setLookPend(null), setHoverLook(null))}
          onConfirmPend={() => { if (!lookPend) return; applyLook(lookPend.id, lookPend.look, lookPend.full); setLookPend(null); setHoverLook(null); setImDrawer(null); goLook() }}
          pop={pop}
          onPop={setPop}
          browse={im}
          strength={strength}
          onStrength={appliedFull ? undefined : applyStrength}
          vignette={lookVig}
          onVignette={appliedFull || !lookRec.vignette ? undefined : applyLookVig}
          onSuggest={(t) => void runLooks(t)}
          onSave={savePreset}
          onDelete={(pid) => void api.deletePreset(pid).then(() => setPresets((l) => l.filter((x) => x.id !== pid)))}
        />
      )
    if (t === 'edits') {
      const lookName = applied && applied !== 'natural'
        ? (LOOKS.find((l) => l.id === applied)?.name ?? presets.find((x) => `preset-${x.id}` === applied)?.name ?? aiLooks[Number(applied.replace('ai-', ''))]?.name ?? 'Look')
        : null
      return (
        <EditsPanel
          recipe={recipe}
          update={update}
          size={work ? [work.width, work.height] : undefined}
          params={params}
          look={lookName ? { name: lookName, onRemove: () => applyLook(applied!, lookRec, appliedFull), strength: appliedFull ? undefined : strength, onStrength: appliedFull ? undefined : applyStrength } : null}
          tone={tone.id !== TONES[0].id ? { name: tone.name, onRemove: () => applyTone(TONES[0], true) } : null}
          setHsl={setHsl}
          setWheel={setWheel}
          sel={sel}
          onLocal={(s) => {
            setSel(s)
            setTool('local')
          }}
          onSavePreset={savePreset}
          show={show?.label ?? null}
          onShow={(s) => setShow(s)}
        />
      )
    }
    if (t === 'local') return <RetouchPanel brush={brush} setBrush={setBrush} sampler={sampler} recipe={recipe} update={update} sel={sel} setSel={setSel} adding={adding} setAdding={setAdding} noLocal={!mobile} />
    if (t === 'areas') return areasPanel
    if (isVideo)
      return (
        <div className="ed-export">
          <VideoXCard c={clip} />
          {mobile && <p className="ep-foot-note">One edit for the whole clip: colour, tone, look, areas and crop. Retouch, AI Denoise and HDR are photo-only.</p>}
          <button className="tb" onClick={() => void saveCube()} title="For Premiere, DaVinci Resolve, CapCut, Final Cut or a monitor">Save look as .cube LUT</button>
          <div className="ed-export-row two">
            <button className="tb" onClick={copySettings} title="Ctrl+Shift+C">Copy settings</button>
            <button className="tb" onClick={pasteSettings} title="Ctrl+Shift+V">Paste settings</button>
          </div>
        </div>
      )
    return (
      <div className="ed-export">
        {exportPreview && (
          <div className="ed-export-preview" data-clarity-unmask="true">
            <img src={exportPreview} alt="Export preview" />
          </div>
        )}
        <ExportOptionsPanel opts={xo} set={setXo} formats={xoFormats} compact={mobile} hdrOk={hdrOk} srcSize={cropped} estimate={estEl} headroom={hdrEl} />
        <div className="ed-export-row two">
          <button className="tb ep-saveas" disabled={!work || !!busy} onClick={() => void runSaveAs()} title={desktop ? 'Choose where to save this photo' : 'Download this photo'}>
            {busy === 'saveas' ? <span className="spin" /> : 'Save to device'}
          </button>
          <button className="tb primary ep-export" disabled={!work || !!busy} onClick={() => void runExport()} title="Full size, developed on this device, into the Edited folder beside the photo (or a download)">
            {busy === 'export' ? <><span className="spin dark" /> Exporting…</> : 'Export'}
          </button>
        </div>
        {mobile && (
          <p className="ep-foot-note">
            {/* ShotLab copy: export renders here and saves through the open source. */}
            Export develops the full-size photo on this device into an <b>Edited</b> folder beside the original, or downloads it when the photos were opened as files.{savedEdit ? ' A copy is already there; exporting replaces it.' : ''}
          </p>
        )}
        {/* ShotLab */}
        <RenderTiles />
        <div className="ed-export-row two">
          <button className="tb" onClick={copySettings} title="Ctrl+Shift+C">Copy settings</button>
          <button className="tb" onClick={pasteSettings} title="Ctrl+Shift+V">Paste settings</button>
        </div>
        <button className="tb" onClick={() => void saveCube()} title="This edit's colour as a LUT, for video apps (Premiere, Resolve, CapCut) or a monitor">Save look as .cube LUT</button>
        <Bulk
          shot={shot}
          sessionShots={sessionShots}
          chosen={chosenShots}
          format={format}
          toast={toast}
          flush={async () => {
            clearTimeout(saveTimer.current)
            await api.saveGrade(shot.id, recipeRef.current)
          }}
          onApplied={() => undefined}
        />
      </div>
    )
  }

  // Desktop sheet header: the tool's how-to lives behind its ⓘ (no static captions on the panels)
  const sheetInfoText: string | null =
    tool === 'adjust' && adjTab === 'effects' ? TF_NOTE
    : tool === 'local' ? 'Spot fix: click a mark or blemish and ShotLab finds a matching patch nearby. Drag the dashed outline to choose where the patch comes from, and the blue dot to stretch it into an oval. Dodge and Burn: paint on the photo to lighten or darken; each stroke can be removed from the list.'
    : tool === 'crop' ? 'Drag the frame or its corners on the photo; hold Shift to keep the aspect. Local edits stay put when you crop.'
    : tool === 'export' ? (isVideo ? 'One edit for the whole clip: colour, tone, look, areas and crop. Retouch, AI Denoise and HDR are photo-only.' : `Export develops the full-size photo on this device into an Edited folder beside the original, or downloads it when the photos were opened as files.${savedEdit ? ' A copy is already there; exporting replaces it.' : ''}`)
    : null
  const adjCount = (g: SliderGroup): number => imWhole[g].filter((p) => p.value !== (p.reset ?? 0)).length + (g === 'curve' ? CURVE_CH.filter((c) => recipe[c.id]).length : 0) + (g === 'effects' && fr ? 1 : 0)
  const hdrN = tool === 'adjust' ? adjCount(adjTab) : tool ? changed[tool] : 0
  const hdrIcon = tool ? (RAIL.find((r) => r.id === tool) ?? TOOLS.find((r) => r.id === tool))?.icon : undefined
  const sheet = (
    <AnimatePresence initial={false} mode="wait">
      {tool && (
        <motion.aside
          key={tool}
          style={mobile ? undefined : ({ ['--c' as string]: toolHue(tool) } as React.CSSProperties)}
          className={`ed-sheet t-${tool} ${quick ? 'quick' : ''} ${mobile && (tool === 'ai' || tool === 'crop') ? 'bare' : ''}`}
          initial={mobile ? { y: 24, opacity: 0 } : { x: 16, opacity: 0 }}
          animate={mobile ? { y: 0, opacity: 1 } : { x: 0, opacity: 1 }}
          exit={mobile ? { y: 24, opacity: 0 } : { x: 16, opacity: 0 }}
          transition={{ duration: 0.14, ease: [0.2, 0.8, 0.2, 1] }}
        >
          <header className="ed-sheet-h">
            {mobile && more && (
              <button className="ed-mini" onClick={() => setMore(false)} aria-label="Back to the quick controls" title="Back to the quick controls">
                ‹ Quick
              </button>
            )}
            {!mobile && hdrIcon && (
              <svg className="ed-sheet-i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={hdrIcon} /></svg>
            )}
            <span className="ed-sheet-t">{mobile ? TITLES[tool] : (RAIL.find((r) => r.id === tool)?.label ?? TITLES[tool])}</span>
            {hdrN > 0 && <span className="ed-count" title={`${hdrN} changed`} aria-label={`${hdrN} changed`}>{hdrN}</span>}
            <span className="ed-sheet-sp" />
            {(tool === 'light' || tool === 'colour' || tool === 'detail' || (tool === 'adjust' && adjTab !== 'curve')) && (
              <div className="seg ed-view" role="radiogroup" aria-label="Control style">
                <button role="radio" aria-checked={view === 'dial'} className={view === 'dial' ? 'on' : ''} onClick={() => setView('dial')} title="Dial">Dial</button>
                <button role="radio" aria-checked={view === 'sliders'} className={view === 'sliders' ? 'on' : ''} onClick={() => setView('sliders')} title="All sliders">Sliders</button>
              </div>
            )}
            {!mobile && sheetInfoText && (
              <button className={`inf ${sheetInfo ? 'on' : ''}`} onClick={() => setSheetInfo((v) => !v)} aria-expanded={sheetInfo} aria-label="What this means" title="What this means">i</button>
            )}
            {hdrN > 0 && tool !== 'export' && tool !== 'edits' && (mobile ? (
              <button className="ed-mini" onClick={() => resetTool(tool)} title={`Reset ${TITLES[tool].toLowerCase()}`}>
                Reset
              </button>
            ) : (
              <button className="ed-mini rst" onClick={() => resetTool(tool)} aria-label="Reset this" title="Reset this">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5" /></svg>
              </button>
            ))}
            <button className="ed-mini" onClick={() => setTool(null)} aria-label="Close" title="Close (Esc)">
              <Icon name="close" size={13} />
            </button>
          </header>
          {!mobile && sheetInfo && sheetInfoText && <p className="ed-info" role="note">{sheetInfoText}</p>}
          <div className="ed-sheet-b">{sheetBody(tool)}</div>
        </motion.aside>
      )}
    </AnimatePresence>
  )

  // ShotLab: the new phone editor's bottom panel and drawer
  const groupName: Record<SliderGroup, string> = { light: 'Light', colour: 'Colour', detail: 'Detail', effects: 'Effects', curve: 'Curve' }
  const imAll = [...(Object.keys(imWhole) as SliderGroup[]).flatMap((g) => imWhole[g].map((p) => ({ group: groupName[g], p }))), ...(fr ? [{ group: groupName.effects, p: focusParams[0]! }] : [])]
  const imEditCount = imAll.filter(({ p }) => p.value !== (p.reset ?? 0)).length + (recipe.local ?? []).filter((l) => areaEdits(l)).length + (recipe.spots?.length ?? 0) + (recipe.strokes?.length ?? 0) + (applied && applied !== 'natural' ? 1 : 0)
  // Retouch: the tools and the selected item's actions sit above the slider; its settings go in the strip.
  const imTop =
    imGroup === 'retouch' && !atRoot ? (
      // One row, so the photo never jumps: the tools, or the selected item's actions with a way back to the tools.
      <div className="imb-rt">
        <div className="imb-rt-row">
          {sel ? (
            <>
              <button className="mt-act" onClick={() => setSel(null)} aria-label="Back to the tools">
                <Icon name="prev" size={14} /> Tools
              </button>
              {imLocal.actions}
            </>
          ) : (
            imLocal.tools
          )}
          {(adding === 'dodge' || adding === 'burn' || (recipe.strokes?.length ?? 0) > 0) && (
            <button className={`mt-act rt-marks-eye ${brush.marks !== false ? 'on' : ''}`} onClick={() => setBrush({ ...brush, marks: brush.marks === false })} aria-pressed={brush.marks !== false} aria-label="Show the dodge and burn strokes" title="Show the dodge & burn strokes">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{brush.marks === false && <path d="M4 20 20 4" />}</svg>
            </button>
          )}
          {imLocal.items.length > 0 && <span className="mt-sep" aria-hidden />}
          {imLocal.items}
        </div>
      </div>
    ) : imGroup === 'crop' && !atRoot && work ? (
      <CropRow w={work.width} h={work.height} recipe={recipe} update={update} />
    ) : undefined
  // ---- the stacked menu (new phone editor, whole-photo mode): EDIT root > Adjust (tabs) / Retouch / Crop > Perspective / Lens
  const goRoot = (): void => (setShow(null), setAdjSub(null), setAreaMode(false), setAdding(null), setSel(null), setImRoot(true))
  const goAdjust = (tab: SliderGroup = adjTab): void => (setShow(null), setAdjSub(null), setImRoot(false), setImGroup(tab))
  const pickTab = (g: SliderGroup): void => {
    setShow(null)
    // an area remembers its own last tab; the photo's is saved
    if (areaMode) {
      if (areaI !== null) areaTabs.current[areaI] = g
    } else (setAdjTab(g), store.set(ADJ_TAB_KEY, g))
    setAdjSub(null)
    setImGroup(g)
  }
  const goRetouch = (): void => (setShow(null), setImRoot(false), setImGroup('retouch'))
  const goLook = (): void => (setShow(null), setImRoot(false), setImGroup('looks'), setLookSel('strength'), setLookNaming(null))
  const goCrop = (): void => (setShow(null), setImRoot(false), setImGroup('crop'), setCropSeg('crop'))
  // Reset this (CROP): rotate, flip, straighten, crop and aspect; Perspective and Lens have their own.
  const rg = recipe.geometry
  const cropChanged = !!(rg && (rg.rot || rg.flipH || rg.flipV || rg.angle || rg.crop || rg.aspect))
  const resetCrop = (): void =>
    update((r) => {
      const n = { ...r }
      const g = r.geometry
      if (g?.persp) n.geometry = { persp: g.persp, ...(g.constrain !== undefined ? { constrain: g.constrain } : {}) }
      else delete n.geometry
      return n
    })
  const icon = (id: ImGroupId): string => (id === 'curve' ? CURVE_ICON : IM_GROUPS.find((g) => g.id === id)!.icon)
  const rootTools: StackTool[] = ([
    { key: 'looks', label: 'Looks', icon: icon('looks'), color: TOOL_HUE.looks, onClick: () => setImDrawer('looks'), sheet: true, has: !!(applied && applied !== 'natural') },
    { key: 'adjust', label: 'Adjust', icon: icon('detail'), color: TOOL_HUE.adjust, onClick: () => goAdjust(), opens: true, has: (SLIDER_GROUPS as SliderGroup[]).some(adjChanged) },
    { key: 'areas', label: 'Areas', icon: 'M5 3l14 8-6 2-2 6z', color: TOOL_HUE.areas, onClick: () => setScope(true), opens: true, has: nAreas > 0 },
    { key: 'retouch', label: 'Retouch', icon: icon('retouch'), color: TOOL_HUE.retouch, onClick: goRetouch, opens: true, has: (recipe.spots?.length ?? 0) + (recipe.strokes?.length ?? 0) > 0 },
    { key: 'crop', label: 'Crop', icon: icon('crop'), color: TOOL_HUE.crop, onClick: goCrop, opens: true, has: changed.crop > 0 },
    { key: 'ai', label: 'Auto', icon: icon('ai'), color: TOOL_HUE.ai, onClick: () => setImDrawer('ai'), sheet: true },
    { key: 'edits', label: 'Edits', icon: 'M4 6h16M4 12h16M4 18h10', color: TOOL_HUE.edits, onClick: () => setImDrawer('edits'), sheet: true, has: imEditCount > 0 }
  ] as StackTool[]).filter((t) => !(isVideo && (t.key === 'retouch' || t.key === 'ai')))
  const lead = areaMode ? 'areas' : imGroup === 'looks' ? 'looks' : imGroup === 'retouch' ? 'retouch' : imGroup === 'crop' ? 'crop' : 'adjust'
  const cw = work?.width ?? 0, ch = work?.height ?? 0
  const constrain = cropConstrainTool(cw, ch, recipe, update)
  const persp = cropParams('persp', cw, ch, recipe, update), lens = cropParams('lens', cw, ch, recipe, update)
  // ---- Areas: AREAS > NEW AREA / AREA n > MASK; AREA n > Adjust (the same level, on the area's own values) / Look
  const AREA_HUE = STACK_HUE.areas
  const areaTabsList: SliderGroup[] = ['light', 'colour', 'detail'] // an area has no Effects or Curve (see docs/AGENT-UI.md)
  const AREA_TAB: Record<string, { top: (keyof Radial)[]; adj: (keyof NonNullable<Radial['adj']>)[] }> = {
    light: { top: ['exposure', 'contrast', 'highlights', 'shadows'], adj: ['whites', 'blacks'] },
    colour: { top: ['temp', 'tint', 'saturation', 'colour', 'hue', 'match', 'mc'], adj: ['vibrance', 'hsl', 'grade'] },
    detail: { top: ['clarity', 'blur'], adj: ['sharpen', 'texture', 'dehaze'] }
  }
  const resetAreaTab = (g: SliderGroup): void => {
    const k = AREA_TAB[g]
    if (!k) return
    setArea((l) => {
      const patch: Record<string, unknown> = {}
      for (const x of k.top) patch[x] = undefined
      const a = { ...l.adj }
      for (const x of k.adj) delete a[x]
      patch.adj = Object.keys(a).length ? a : undefined
      return patch as Partial<Radial>
    })
  }
  const areaTabChanged = (g: SliderGroup): boolean => adjChanged(g) || (g === 'colour' && !!(areaL?.adj?.hsl || areaL?.adj?.grade))
  const leaveMask = (): void => { if (areaBuilding) setAdding(null) }
  const goAreas = (): void => (leaveMask(), setAdjSub(null), setSel(null), setShow(null), setAreaView('list'))
  const goArea = (): void => (leaveMask(), setAdjSub(null), setAreaView('area'))
  const openArea = (i: number): void => (setSel({ kind: 'local', i }), setAdjSub(null), setImGroup(areaTabs.current[i] ?? 'light'), setAreaView('area'))
  const goAreaLook = (): void => (setLookSel('strength'), setLookNaming(null), setAreaView('look'))
  const lvAreas: StackLevel = {
    id: 'areas', label: 'Areas', color: AREA_HUE, onBack: goAreas,
    card: (
      <AreasCard
        areas={(recipe.local ?? []).map((l, i) => ({ name: areaName(l, i), off: !!l.off }))}
        dot={MASK_COLOURS[maskColour].css}
        full={nAreas >= MAX_LOCAL}
        onOpen={openArea}
        onMask={(i) => openMask(i)}
        onEye={pickerActs.onToggle}
        onNew={() => setAreaView('new')}
        onLayers={() => setImDrawer('layers')}
      />
    )
  }
  const lvNewArea: StackLevel = {
    id: 'newarea', label: 'New area', color: AREA_HUE, onBack: () => setAreaView('new'),
    card: <NewAreaCard full={nAreas >= MAX_LOCAL} subject={needSeg ? segState : 'ready'} onPick={newArea} />
  }
  const lvMask: StackLevel = {
    id: 'mask', label: 'Mask', color: STACK_HUE.mask, onBack: goArea, info: () => setMaskInfo(true),
    del: hitHere && adding !== 'mhand' ? { label: 'Delete the selected marker', run: hitDelete } : undefined,
    card: (
      <MaskTools
        sub={maskCtx}
        card={
          <>
            {adding === 'mrange' && <div className="imb-rt-row imb-rt-sub" role="group" aria-label="Range">{rangeTabs}{rangeRemove}</div>}
            <MaskLegend open={maskInfo} onClose={() => setMaskInfo(false)} colour={maskColour} onColour={setMaskColour} />
            {adding === 'mseg' && <div className="imb-rt-row">{partsGrid}</div>}
            <MaskBar onCancel={maskCancel} onDone={() => (setAdding(null), setAreaView(buildI !== null ? 'area' : 'list'))} onUndo={maskUndo} onRedo={maskRedo} canUndo={maskPast.current.length > 0} canRedo={maskFuture.current.length > 0} />
          </>
        }
      >
        <ToolRow noLabel tools={MASK_TOOLS} active={activeTool} disabled={toolOff} onPick={pickTool} />
      </MaskTools>
    )
  }
  const lvEdit: StackLevel = { id: 'edit', label: 'Edit', color: STACK_HUE.edit, card: <StackTools tools={rootTools} label="Edit menu" />, minis: rootTools.map((t) => ({ key: t.key, icon: t.icon, color: t.color, lit: !atRoot && t.key === lead })), onBack: goRoot }
  const lvAdjust: StackLevel = {
    id: 'adjust', label: areaMode && areaL && areaI !== null ? `${areaName(areaL, areaI)} · ${isSliderGroup(imGroup) ? groupName[imGroup] : 'Adjust'}` : 'Adjust', color: areaMode ? AREA_HUE : STACK_HUE.adjust, onBack: areaMode ? goArea : () => goAdjust(),
    reset: isSliderGroup(imGroup) && (areaMode ? areaTabChanged(imGroup) : tabChanged(imGroup)) ? () => (areaMode ? resetAreaTab(imGroup) : resetTab(imGroup)) : undefined,
    minis: (areaMode ? areaTabsList : (SLIDER_GROUPS as SliderGroup[])).map((g) => ({ key: g, icon: icon(g), color: paramColour(TAB_ICON[g]), lit: g === imGroup })),
    card: (
      <>
        <div className="mf-tabs" role="tablist" aria-label="Adjust">
        {(areaMode ? areaTabsList : (SLIDER_GROUPS as SliderGroup[])).map((g) => (
          <button key={g} role="tab" aria-selected={g === imGroup} className={g === imGroup ? 'on' : ''} onClick={() => pickTab(g)}>
            {g === imGroup && <motion.span layoutId="mf-tab-hl" className="hl" transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.18 }} />}
            <ParamIcon k={TAB_ICON[g]} size={16} color={g === imGroup ? 'currentColor' : undefined} />
            <span className="t">{groupName[g]}</span>
            {(areaMode ? areaTabChanged(g) : tabChanged(g)) && <i className="dot" />}
          </button>
        ))}
        </div>
        {areaMode && areaI !== null && areaL && <AreaSecondary hasLook={!!areaL.look} onMask={() => openMask(areaI)} onLook={goAreaLook} onMore={() => setAreaView('acts')} />}
        {imGroup === 'light' && !areaMode && hist && hist.bins.length > 0 && <ToneHist bins={hist.bins} sel={imSelOf('light')} />}
        {imGroup === 'colour' && (
          <div className="mf-links">
            <button className="mf-link" style={{ ['--c' as string]: STACK_HUE.mixer }} onClick={() => (setShow(null), setAdjSub('mixer'))}><ParamIcon k="mixer" size={15} color="currentColor" />Mixer{Object.keys(hslSrc ?? {}).length > 0 && <i className="dot" />}<Chev /></button>
            <button className="mf-link" style={{ ['--c' as string]: STACK_HUE.grade }} onClick={() => (setShow(null), setGradeW('global'), setAdjSub('grade'))}><ParamIcon k="grade" size={15} color="currentColor" />Grade{Object.keys(gradeSrc ?? {}).length > 0 && <i className="dot" />}<Chev /></button>
          </div>
        )}
        {imGroup === 'colour' && !areaMode && <TempTint items={imParams.colour.filter((p) => p.key === 'temp' || p.key === 'tint').map((p) => ({ key: p.key, label: p.label, value: p.value, min: p.min, max: p.max, track: p.track }))} />}
        {imGroup === 'detail' && !areaMode && (
          <div className="mf-row">
            <DetailPatch ref={patchRef} />
          </div>
        )}
        {imGroup === 'detail' && !areaMode && denoiseChip && (
          <>
            <div className="mf-dn-head">
              Denoise
              {denoiseChip.status && <span className="st">{denoiseChip.busy && <span className="spin" />}{denoiseChip.status}</span>}
            </div>
            {denoiseChip.panel}
          </>
        )}
        {imGroup === 'effects' && (
          <>
            <MfChips label="Tonal focus" value={fr ? fr.range : 'off'} options={[{ id: 'off', label: 'Off', icon: 'none' }, { id: 'shadows', label: 'Shadows', icon: 'shadows' }, { id: 'midtones', label: 'Mids', icon: 'midtones' }, { id: 'highlights', label: 'Highlights', icon: 'highlights' }]} onPick={(r) => setFocus(r === 'off' ? null : { range: r })} />
            {/* one slot: the patch while a grain / glow / halation / fringe value is chosen, else the tonal focus graph */}
            {PATCH_KEYS.includes(imSelOf('effects')) ? <div className="mf-row"><DetailPatch ref={patchRef} /></div> : fr && hist && hist.bins.length > 0 && <ToneFocusGraph bins={hist.bins} focus={fr} balance={recipe.grade?.balance ?? 0} />}
          </>
        )}
        {imGroup === 'curve' && (
          <>
            <MfChips label="Curve channel" value={curveCh} options={CURVE_CH} onPick={setCurveCh} />
            <CurveHistUnderlay bins={hist?.bins ?? []} colour={curveCh === 'curve' ? '#fff' : CURVE_CH.find((c) => c.id === curveCh)!.color}>
              <CurveGraph
                key={curveCh}
                value={recipe[curveCh]}
                color={CURVE_CH.find((c) => c.id === curveCh)!.color}
                onDrag={setCurveDrag}
                onChange={(pts) => update((r) => { const n = { ...r }; if (pts) n[curveCh] = pts; else delete n[curveCh]; return n })}
              />
            </CurveHistUnderlay>
          </>
        )}
      </>
    )
  }
  // AREA n IS the area's Adjust (same card, its own values); its mask, Look and actions are pushed from the row under the tabs
  const lvArea: StackLevel | null = areaI === null || !areaL ? null : { ...lvAdjust, id: 'area', onBack: goArea }
  const lvActs: StackLevel | null = areaI === null || !areaL ? null : {
    id: 'areaacts', label: `${areaName(areaL, areaI)} · More`, color: AREA_HUE, onBack: () => setAreaView('acts'),
    card: areaActsEl
  }
  // MIXER (Colour > Mixer): the 8 bands are the strip's values; the card holds the channel. GRADE: the range, with the wheel as a readout.
  const lvMixer: StackLevel = {
    id: 'mixer', label: 'Mixer', color: STACK_HUE.mixer, onBack: () => setAdjSub('mixer'),
    reset: Object.keys(hslSrc ?? {}).length ? () => (inArea ? setAdj({ hsl: undefined }) : update((r) => { const n = { ...r }; delete n.hsl; return n })) : undefined,
    card: (
      <>
        <BandBars bands={mixList.map((p) => ({ key: p.key, label: p.label, value: p.value }))} sel={imSelOf('colour')} onPick={(k) => (setShow(null), setImSel((x) => ({ ...x, colour: k })))} />
        <MfChips label="Mixer channel" value={mixCh} options={[{ id: 'h', label: 'Hue', icon: 'hue' }, { id: 's', label: 'Saturation', icon: 'saturation' }, { id: 'l', label: 'Luminance', icon: 'gLum' }]} onPick={setMixCh} />
      </>
    )
  }
  const lvGrade: StackLevel = {
    id: 'grade', label: 'Grade', color: STACK_HUE.grade, onBack: () => setAdjSub('grade'),
    reset: Object.keys(gradeSrc ?? {}).length ? () => (inArea ? setAdj({ grade: undefined }) : update((r) => { const n = { ...r }; delete n.grade; return n })) : undefined,
    card: (
      <>
        <MfChips label="Tonal range" value={gradeW} options={[{ id: 'shadows', label: 'Shadows', icon: 'shadows' }, { id: 'midtones', label: 'Midtones', icon: 'midtones' }, { id: 'highlights', label: 'Highlights', icon: 'highlights' }, { id: 'global', label: 'Global', icon: 'global' }]} onPick={setGradeW} />
        <div className="mf-row">
          <GradeWheel hue={gWheel?.hue ?? 30} amount={gWheel?.sat ?? 0} lum={gWheel?.lum ?? 0} />
        </div>
      </>
    )
  }
  // LOOK: Strength, Pop and Vignette are values on the strip and dial; the card holds the settings (Tones) and actions.
  const lvLook = (t: LookTarget): StackLevel => {
    const area = t.kind === 'area'
    const vals = lookParams(t)
    const cur = area ? !!recipe.local?.[t.i]?.look : !!(applied && applied !== 'natural')
    return {
      id: 'look', label: area && areaL ? `${areaName(areaL, t.i)} · Look` : 'Look', color: STACK_HUE.look, onBack: area ? goAreaLook : goLook,
      reset: vals.some((p) => p.value !== (p.reset ?? 0)) ? (area ? () => vals.forEach((p) => p.onChange(p.reset ?? 0)) : resetLookValues) : undefined,
      card: (
        <>
          {!area && (
            <HScroll className="mf-chips">
              {TONES.map((x) => (
                <button key={x.id} className={`mf-chip ${tone.id === x.id ? 'on' : ''}`} role="radio" aria-checked={tone.id === x.id} onClick={() => applyTone(x)} title={`Colour: ${x.name}`}>
                  <i style={{ background: x.swatch }} aria-hidden />
                  {x.name}
                </button>
              ))}
            </HScroll>
          )}
          {!cur && <p className="mf-hint">No look on this {area ? 'area' : 'photo'}.</p>}
          {cur && vals.length === 0 && !area && <p className="mf-hint">This look is a whole edit: change it in Adjust.</p>}
          {lookNaming !== null && (
            <form className="mf-name" onSubmit={(e) => { e.preventDefault(); if (lookNaming.trim()) savePreset(lookNaming.trim(), { full: false, local: false }); setLookNaming(null) }}>
              <input autoFocus value={lookNaming} onChange={(e) => setLookNaming(e.target.value)} placeholder="Name this look" maxLength={40} aria-label="Look name" />
              <button className="mf-btn go" type="submit" disabled={!lookNaming.trim()}>Save</button>
              <button className="mf-btn" type="button" onClick={() => setLookNaming(null)}>Cancel</button>
            </form>
          )}
          <div className="mf-acts">
            {!area && <button className="mf-btn" onClick={() => setLookNaming('')} disabled={!edited}>{bi('bSave')}Save as my look</button>}
            <button className="mf-btn danger" disabled={!cur} onClick={() => { if (area) update((r) => ({ ...r, local: (r.local ?? []).map((l, j) => (j === t.i ? { ...l, look: undefined } : l)) })); else applyLook(applied!, lookRec, appliedFull); if (area) goArea(); else goRoot() }}>{bi('bRemove')}Remove look</button>
            <button className="mf-btn" onClick={() => setImDrawer(area ? 'arealook' : 'looks')}>{bi('mLook')}Browse looks <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h10" /></svg></button>
          </div>
        </>
      )
    }
  }
  const lvRetouch: StackLevel = { id: 'retouch', label: 'Retouch', color: STACK_HUE.retouch, onBack: goRetouch, card: imTop }
  const lvCrop: StackLevel = {
    id: 'crop', label: 'Crop', color: STACK_HUE.crop, onBack: () => setCropSeg('crop'),
    reset: cropChanged ? resetCrop : undefined,
    minis: [{ key: 'persp', icon: 'M5 19 8 5h8l3 14zM8 5l4 14M16 5l-4 14', color: STACK_HUE.persp, lit: cropSeg === 'persp' }, { key: 'lens', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', color: STACK_HUE.lens, lit: cropSeg === 'lens' }],
    card: work ? (
      <>
        <CropRow w={work.width} h={work.height} recipe={recipe} update={update} />
        <div className="mf-links">
          <button className="mf-link" style={{ ['--c' as string]: STACK_HUE.persp }} onClick={() => setCropSeg('persp')}><ParamIcon k="pv" size={15} color="currentColor" />Perspective{recipe.geometry?.persp && <i className="dot" />}<Chev /></button>
          <button className="mf-link" style={{ ['--c' as string]: STACK_HUE.lens }} onClick={() => setCropSeg('lens')}><ParamIcon k="ldist" size={15} color="currentColor" />Lens{recipe.lens && <i className="dot" />}<Chev /></button>
        </div>
      </>
    ) : null
  }
  const lvPersp: StackLevel = {
    id: 'persp', label: 'Perspective', color: STACK_HUE.persp, onBack: () => setCropSeg('persp'),
    reset: persp.some((p) => p.value !== (p.reset ?? 0)) ? resetAll(persp) : undefined,
    card: (
      <>
        <button className={`mf-sw ${constrain.on ? 'on' : ''}`} role="switch" aria-checked={constrain.on} onClick={constrain.run}>
          <span className="tg" aria-hidden />
          Constrain crop
        </button>
      </>
    )
  }
  const lvLens: StackLevel = {
    id: 'lens', label: 'Lens', color: STACK_HUE.lens, onBack: () => setCropSeg('lens'),
    reset: lens.some((p) => p.value !== (p.reset ?? 0)) ? resetAll(lens) : undefined,
    card: null
  }
  // ---- the EXPORT and PHOTO stacks (top-bar Export hold / chevron, and the dots): same MenuStack, in front of a strip that goes back to editing
  const openX = (): void => (setXSel(''), setOvl('x'))
  const holdGo = im ? {
    onPointerDown: () => { holdX.current.fired = false; holdX.current.t = setTimeout(() => { holdX.current.fired = true; navigator.vibrate?.(10); openX() }, 400) },
    onPointerUp: () => clearTimeout(holdX.current.t),
    onPointerLeave: () => clearTimeout(holdX.current.t),
    onPointerCancel: () => clearTimeout(holdX.current.t),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault()
  } : {}
  const goExport = (): void => {
    if (holdX.current.fired) return void (holdX.current.fired = false) // the press that opened EXPORT is not a tap
    void (isVideo ? clip.go('export') : runExport())
  }
  const swc = (on: boolean, label: string, run: () => void): React.ReactElement => (
    <button className={`mf-sw ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={run}>
      <span className="tg" aria-hidden />
      {label}
    </button>
  )
  const bi = (k: string, cur = false): React.ReactElement => <ParamIcon k={k} size={15} color={cur ? 'currentColor' : undefined} />
  const SHEET = <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h10" /></svg>
  const SPACE_ICON: Record<OutSpace, string> = { srgb: 'sSrgb', p3: 'sP3', adobe: 'sAdobe', prophoto: 'sProphoto', gray: 'sGray' }
  const FMT_LABEL: Record<ExportFormat, string> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', avif: 'AVIF', tiff: 'TIFF' }
  const SPACE_LABEL: Record<OutSpace, string> = { srgb: 'sRGB', p3: 'P3', adobe: 'Adobe', prophoto: 'ProPhoto', gray: 'Gray' }
  const xSpaces = spacesFor(xo.format, xo.bits)
  const outSz = cropped ? targetSize(cropped.w, cropped.h, xo.resize) : null
  const outEl = outSz && <p className="mf-out" data-export="out-size">Output {outSz.w} × {outSz.h} px · ~{Math.max(0.1, (outSz.w * outSz.h) / 1e6).toFixed(outSz.w * outSz.h >= 9.5e6 ? 0 : 1)} MP</p>
  const xTools: StackTool[] = [
    ...(isVideo ? [] : [
      { key: 'size', label: 'Size', icon: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', color: '#8fd0f2', onClick: () => setOvl('x-size'), opens: true, has: xo.resize.mode !== 'none' },
      { key: 'finish', label: 'Finish', icon: 'M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4Z', color: '#f2c55c', onClick: () => setOvl('x-finish'), opens: true, has: xo.sharpen.target !== 'off' || !!xo.watermark },
      { key: 'batch', label: 'Batch', icon: 'M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4', color: '#c79bff', onClick: () => setOvl('x-batch'), opens: true }
    ]),
    { key: 'more', label: 'More', icon: 'M5 12h.01M12 12h.01M19 12h.01', color: '#9aa0aa', onClick: () => setOvl('x-more'), opens: true }
  ]
  const lvBack: StackLevel = { ...lvEdit, onBack: () => setOvl(null) }
  const lvX: StackLevel = {
    id: 'export', label: 'Export', color: STACK_HUE.export, onBack: () => setOvl('x'),
    card: isVideo ? (
      <>
        <VideoXCard c={clip} onMore={() => setOvl('x-more')} />
      </>
    ) : (
      <>
        <MfChips label="Export format" value={xo.format} onPick={(format) => setXo({ format })} options={FORMATS.filter((f) => xoFormats.has(f)).map((f) => ({ id: f, label: FMT_LABEL[f], icon: `f${f}` }))} />
        {xSpaces.length > 1 && <MfChips label="Colour space" value={xo.space} onPick={(space) => setXo({ space })} options={xSpaces.map((x) => ({ id: x, label: SPACE_LABEL[x], icon: SPACE_ICON[x] }))} />}
        {xo.format === 'jpeg' && hdrOk && xo.space !== 'gray' && <div className="mf-row mf-hdr">{swc(xo.hdr, 'HDR (gain map)', () => setXo({ hdr: !xo.hdr }))}{hdrEl}</div>}
        {xo.format === 'tiff' && <MfChips label="TIFF bit depth" value={String(xo.bits)} onPick={(b) => setXo({ bits: b === '16' ? 16 : 8 })} options={[{ id: '8', label: '8-bit', icon: 'b8' }, { id: '16', label: '16-bit', icon: 'b16' }]} />}
        {estEl}
        <div className="mf-acts">
          <button className="mf-btn go" disabled={!work || !!busy} onClick={() => void runExport()}>{bi('bExport', true)}{busy === 'export' ? 'Exporting…' : 'Export'}</button>
          {canShare && <button className="mf-btn" disabled={!work || !!busy} onClick={() => void runShare()}>{bi('bShare')}Share</button>}
          <button className="mf-btn" disabled={!work || !!busy} onClick={() => void runSaveAs()}>{bi('bSaveDev')}Save to device</button>
        </div>
        <StackTools tools={xTools} label="Export menu" />
      </>
    )
  }
  const lvXSize: StackLevel = {
    id: 'x-size', label: 'Size', color: STACK_HUE.export, onBack: () => setOvl('x-size'),
    reset: xo.resize.mode !== 'none' ? () => setXo({ resize: { mode: 'none', value: DEFAULT_EXPORT.resize.value } }) : undefined,
    card: (
      <>
        <MfChips label="Resize" value={xo.resize.mode} onPick={(mode: ResizeMode) => setXo({ resize: { mode, value: mode === 'long' ? Math.min(2048, xLong) : mode === 'mp' ? 8 : mode === 'pct' ? 50 : xo.resize.value } })} options={[{ id: 'none', label: 'Original', icon: 'rzOrig' }, { id: 'long', label: 'Long edge', icon: 'rzLong' }, { id: 'mp', label: 'Megapixels', icon: 'rzMp' }, { id: 'pct', label: 'Percent', icon: 'rzPct' }]} />
        {outEl}
      </>
    )
  }
  const lvXFinish: StackLevel = {
    id: 'x-finish', label: 'Finish', color: STACK_HUE.export, onBack: () => setOvl('x-finish'),
    card: (
      <>
        <MfChips label="Metadata" value={xo.exif} onPick={(exif) => setXo({ exif })} options={[{ id: 'none', label: 'No metadata', icon: 'none' }, { id: 'camera', label: 'Camera info', icon: 'mCam' }]} />
        <MfChips label="Output sharpening" value={xo.sharpen.target} onPick={(target: SharpenTarget) => setXo({ sharpen: { ...xo.sharpen, target } })} options={[{ id: 'off', label: 'Off', icon: 'none' }, { id: 'screen', label: 'Screen', icon: 'shScreen' }, { id: 'matte', label: 'Matte', icon: 'shMatte' }, { id: 'glossy', label: 'Glossy', icon: 'shGloss' }]} />
        {xo.sharpen.target !== 'off' && <MfChips label="Sharpen amount" value={xo.sharpen.amount} onPick={(amount: SharpenAmount) => setXo({ sharpen: { ...xo.sharpen, amount } })} options={[{ id: 'low', label: 'Low', icon: 'amLow' }, { id: 'std', label: 'Standard', icon: 'amStd' }, { id: 'high', label: 'High', icon: 'amHigh' }]} />}
        <input className="mf-field" value={xo.nameTemplate} onChange={(e) => setXo({ nameTemplate: e.target.value })} maxLength={120} aria-label="File name template" spellCheck={false} />
        <p className="mf-hint">{'{name} {date} {n} {w} {h} {camera}'} → {expandName(xo.nameTemplate, { name: shot.name, date: new Date().toISOString().slice(0, 10), n: 1, w: cropped?.w ?? 0, h: cropped?.h ?? 0, camera: 'camera' })}.{FORMAT_EXT[xo.format]}</p>
        <StackTools tools={[{ key: 'wm', label: 'Watermark', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8 15l4-8 4 8M9.5 12.5h5', color: '#d6c7a8', onClick: () => setOvl('x-wm'), opens: true, has: !!xo.watermark }]} label="Finish menu" />
      </>
    )
  }
  const lvXWm: StackLevel = {
    id: 'x-wm', label: 'Watermark', color: STACK_HUE.export, onBack: () => setOvl('x-wm'),
    reset: xo.watermark ? () => setXo({ watermark: null }) : undefined,
    card: (
      <>
        <input className="mf-field" value={xo.watermark?.text ?? ''} onChange={(e) => (e.target.value.trim() ? setWm({ text: e.target.value }) : setXo({ watermark: null }))} placeholder="Text, e.g. © Your name (empty = none)" maxLength={80} aria-label="Watermark text" />
        {xo.watermark ? (
          <>
            <MfChips label="Watermark corner" value={xo.watermark.corner} onPick={(corner: Corner) => setWm({ corner })} options={[{ id: 'tl', label: 'Top left', icon: 'cTL', bare: true }, { id: 'tr', label: 'Top right', icon: 'cTR', bare: true }, { id: 'bl', label: 'Bottom left', icon: 'cBL', bare: true }, { id: 'br', label: 'Bottom right', icon: 'cBR', bare: true }]} />
          </>
        ) : null}
      </>
    )
  }
  const lvXBatch: StackLevel = {
    id: 'x-batch', label: 'Batch', color: STACK_HUE.export, onBack: () => setOvl('x-batch'),
    card: (
      <Bulk card shot={shot} sessionShots={sessionShots} chosen={chosenShots} format={format} toast={toast} flush={async () => { clearTimeout(saveTimer.current); await api.saveGrade(shot.id, recipeRef.current) }} onApplied={() => undefined} />
    )
  }
  const lvXMore: StackLevel = {
    id: 'x-more', label: 'More', color: STACK_HUE.export, onBack: () => setOvl('x-more'),
    card: (
      <>
        <div className="mf-acts wrap">
          <button className="mf-btn" onClick={() => void saveCube()}>{bi('bCube')}Save look as .cube</button>
          <button className="mf-btn" onClick={copySettings}>{bi('bCopy')}Copy settings</button>
          <button className="mf-btn" onClick={pasteSettings}>{bi('bPaste')}Paste settings</button>
          <button className="mf-btn" disabled={!work || !!videoJob || !!busy || versions.length < 2} onClick={() => void exportAllVersions()}>{bi('scSession')}Export all versions{versions.length > 1 ? ` (${versions.length})` : ''}</button>
        </div>
        {!isVideo && <RenderTiles card />}
      </>
    )
  }
  const flagNow = shot.flag === 1 ? 'pick' : shot.flag === -1 ? 'reject' : ''
  const lvP: StackLevel = {
    id: 'photo', label: 'Photo', color: STACK_HUE.photo, onBack: () => setOvl('p'),
    card: (
      <>
        {imAsk ? (
          <div className="im-more-ask" role="group" aria-label="Reset all">
            <span>Reset every edit on this photo?</span>
            <button className="danger" onClick={() => (resetEverything(), setOvl(null))}>Reset</button>
            <button onClick={() => setImAsk(false)}>Keep</button>
          </div>
        ) : (
          <div className="mf-acts wrap">
            <button className="mf-btn" disabled={!work} onClick={() => (setZoom({ s: 1, x: 0, y: 0 }), setSplitOn(true), setOvl(null))}>{bi('bCompare')}Compare</button>
            <button className="mf-btn danger" disabled={!edited} onClick={() => setImAsk(true)}>{bi('bReset')}Reset all</button>
            <button className="mf-btn" onClick={() => setImDrawer('versions')}>{bi('bVersions')}Versions {SHEET}</button>
            <button className="mf-btn" disabled={!edited} onClick={() => (setOvl(null), goLook(), setLookNaming(''))}>{bi('bSave')}Save as my look</button>
          </div>
        )}
        <StackTools
          tools={[
            // Rate: pick / reject and stars (its dot = this photo is flagged or rated)
            ...(onFlag || onRate ? [{ key: 'rate', label: 'Rate', icon: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z', color: '#f2c55c', onClick: () => setOvl('p-rate'), opens: true, has: !!shot.flag || !!shot.rating }] : []),
            { key: 'view', label: 'View', icon: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', color: STACK_HUE.photo, onClick: () => setOvl('p-view'), opens: true },
            { key: 'rec', label: recSince !== null ? 'Stop rec' : 'Record', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', color: '#ff5d73', onClick: openRecordings, sheet: true, on: recSince !== null }
          ]}
          label="Photo menu"
        />
      </>
    )
  }
  const lvPRate: StackLevel = {
    id: 'p-rate', label: 'Rate', color: '#f2c55c', onBack: () => setOvl('p-rate'),
    card: (
      <>
        {onFlag && <MfChips label="Pick or reject" value={flagNow} onPick={(id) => onFlag(id === 'pick' ? (shot.flag === 1 ? 0 : 1) : shot.flag === -1 ? 0 : -1)} options={[{ id: 'pick', label: 'Pick', icon: 'pick' }, { id: 'reject', label: 'Reject', icon: 'reject' }]} />}
        {onRate && <div className="mf-stars"><Stars value={shot.rating} onChange={onRate} /></div>}
      </>
    )
  }
  const lvPView: StackLevel = {
    id: 'p-view', label: 'View', color: STACK_HUE.photo, onBack: () => setOvl('p-view'),
    card: (
      <>
        {/* grouped, each under a small heading (the card scrolls when it's taller than the panel) */}
        <section className="mf-grp" aria-label="Histogram">
          <h4>Histogram · clipping</h4>
          {swc(imHist, 'Show histogram', () => setImHist((v) => (store.set(IM_HIST_KEY, v ? '0' : '1'), !v)))}
          <MfChips label="Clipping warnings" value={clipMode} onPick={setClipMode} options={[{ id: 'off', label: 'Off', icon: 'none' }, { id: 'warn', label: 'Warn', icon: 'clipWarn' }, { id: 'slide', label: 'Sliding', icon: 'clipSlide' }, { id: 'on', label: 'Always', icon: 'clipOn' }]} />
        </section>
        <section className="mf-grp" aria-label="Dial side">
          <h4>Dial side</h4>
          <MfChips label="Slider side" value={imPos} onPick={(n: SliderPos) => (setImPosState(n), store.set(SLIDER_POS_KEY, n))} options={[{ id: 'left', label: 'Left', icon: 'sideL' }, { id: 'center', label: 'Centre', icon: 'sideC' }, { id: 'right', label: 'Right', icon: 'sideR' }]} />
        </section>
        <section className="mf-grp" aria-label="Screen">
          <h4>Screen</h4>
          <div className="mf-acts">
            <button className="mf-btn" onClick={() => (setOvl(null), document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen?.().catch(() => undefined))}>{bi('xsize')}Full screen</button>
            <button className="mf-btn" onClick={() => (setOvl(null), setImClean(true))}>{bi('bHide')}Hide controls</button>
          </div>
        </section>
        <section className="mf-grp" aria-label="Help">
          <h4>Help</h4>
          <div className="mf-acts">
            <button className="mf-btn" onClick={() => (setOvl(null), goAdjust(), setImTip(true))}>{bi('bHelp')}Gestures help</button>
            <button className="mf-btn" onClick={() => (setOvl(null), setPhoneUi('classic'))}>{bi('bClassic')}Classic editor</button>
          </div>
        </section>
      </>
    )
  }
  const ovLevels: StackLevel[] = ovl === null ? [] : [lvBack, ...(ovl.startsWith('x') ? [lvX, ...(ovl === 'x-size' ? [lvXSize] : ovl === 'x-finish' ? [lvXFinish] : ovl === 'x-wm' ? [lvXFinish, lvXWm] : ovl === 'x-batch' ? [lvXBatch] : ovl === 'x-more' ? [lvXMore] : [])] : [lvP, ...(ovl === 'p-view' ? [lvPView] : ovl === 'p-rate' ? [lvPRate] : [])])]
  const areaLevels: StackLevel[] = [
    lvEdit, lvAreas,
    ...(aLv === 'new' ? [lvNewArea] : []),
    ...(aLv !== 'list' && aLv !== 'new' && lvArea ? [lvArea] : []),
    ...(aLv === 'mask' ? [lvMask] : []),
    ...(aLv === 'acts' && lvActs ? [lvActs] : []),
    ...(aLv === 'area' && sub ? [sub === 'mixer' ? lvMixer : lvGrade] : []),
    ...(aLv === 'look' && areaI !== null ? [lvLook({ kind: 'area', i: areaI })] : [])
  ]
  const stackLevels: StackLevel[] = ov ? ovLevels : areaMode ? areaLevels : atRoot ? [lvEdit] : imGroup === 'looks' ? [lvEdit, lvLook({ kind: 'photo' })] : imGroup === 'retouch' ? [lvEdit, lvRetouch] : imGroup === 'crop' ? [lvEdit, lvCrop, ...(cropSeg === 'persp' ? [lvPersp] : cropSeg === 'lens' ? [lvLens] : [])] : [lvEdit, lvAdjust, ...(sub === 'mixer' ? [lvMixer] : sub === 'grade' ? [lvGrade] : [])]
  const stackEl = <MenuStack levels={stackLevels} off={!!imDrawer} compact={curveDrag && imGroup === 'curve'} />
  const pFinal = ov ? xCur : areaBuilding ? (maskInfo ? null : buildP) : imCurP ?? cropCur ?? lookCur ?? (areaMode ? null : imLocalP)
  // the chosen value's graph, in the readout only while that value is slid (the dial, or a swipe on the photo)
  const liveP = pFinal && (pFinal === imCurP || pFinal === cropCur || (areaBuilding && pFinal === buildP && pFinal.key === 'rfeather')) ? pFinal : null
  // (the phone's MASK card has no room for the Range graph: it shows in the readout while From / To / Smooth / Range is slid)
  const rangeLive = areaBuilding && adding === 'mrange' && !!pFinal && ['rlo', 'rhi', 'rsoft', 'rrange'].includes(pFinal.key)
  const liveGraph = (imSliding || touch.hud?.mode === 'val') ? (rangeLive ? rangeGraph : liveP ? paramGraph(liveP.key, liveP.value, recipe, scopeRef, areaI !== null, true) : null) : null
  const imBottom = (
    <ImBottom
      p={pFinal}
      graph={liveGraph}
      top={imGroup === 'retouch' && !atRoot && !areaMode ? <></> : undefined}
      stack={stackEl}
      noRead={ov ? !xCur : atRoot || (areaMode && !pFinal)}
      hint={imGroup === 'retouch' && !areaMode && (sel || adding) ? imLocal.hint : undefined}
      pos={imPos}
      onSlide={setImSliding}
      holdDesc={touch.hud?.mode === 'sel'}
      swiping={touch.hud?.mode === 'val'}
    />
  )
  const dnGlow = mobile && !!work?.raw && !!denoiseChip && !denoiseChip.on && (iso ?? 0) >= DN_ISO && !!shot && !dnSeen.includes(shot.id)
  // ---- Edits as history: what changed, grouped; tapping a row jumps to its level and value.
  const historyItems = (): HistoryItem[] => {
    const out: HistoryItem[] = []
    const here = (fn: () => void) => (): void => (setImDrawer(null), setScope(false), setImRoot(false), fn())
    const jumpAdjust = (g: SliderGroup, key?: string) => here(() => (pickTab(g), key && setImSel((x) => ({ ...x, [g]: key }))))
    // Mixer and Grade are levels under Adjust › Colour
    const jumpSub = (lv: 'mixer' | 'grade') => here(() => (pickTab('colour'), setAdjSub(lv)))
    const jumpCrop = (seg: CropSeg, key?: string) => here(() => (setShow(null), setImGroup('crop'), setCropSeg(seg), key && setCropSel((c) => ({ ...c, [seg]: key }))))
    const bump = (): void => bumpOff((n) => n + 1)
    if (applied && applied !== 'natural') {
      const name = LOOKS.find((l) => l.id === applied)?.name ?? presets.find((x) => `preset-${x.id}` === applied)?.name ?? aiLooks[Number(applied.replace('ai-', ''))]?.name ?? 'Look'
      const off = offVals.current.look !== undefined
      out.push({
        group: 'Look', id: 'look', label: name, icon: 'strength', off, value: appliedFull ? 'Whole edit' : `${Math.round(off ? offVals.current.look : strength)}%`,
        onToggle: appliedFull ? undefined : () => { if (off) { const v = offVals.current.look; delete offVals.current.look; applyStrength(v) } else { offVals.current.look = strength; applyStrength(0) } bump() },
        onJump: here(goLook)
      })
    }
    if (tone.id !== TONES[0].id) out.push({ group: 'Look', id: 'tone', label: `Colour · ${tone.name}`, value: 'on', onJump: here(goLook) })
    const SUB: Record<string, string> = { sharpenMask: 'Sharpen masking', midpoint: 'Vignette midpoint', feather: 'Vignette feather', grainSize: 'Grain size', grainRough: 'Grain roughness', focusDarken: 'Tonal focus darken', focusDesat: 'Tonal focus grey' }
    const canOff = (k: string): boolean => [...params.light, ...params.colour, ...params.detail].some((p) => p.key === k)
    for (const g of SLIDER_GROUPS as SliderGroup[])
      for (const p of imWhole[g]) {
        const o = offVals.current[p.key]
        if (p.value === (p.reset ?? 0) && o === undefined) continue
        out.push({ group: groupName[g], id: p.key, label: SUB[p.key] ?? p.label, icon: p.key, off: o !== undefined, value: fmtP(p, o ?? p.value), onToggle: canOff(p.key) ? () => imToggle(p.key) : undefined, onJump: jumpAdjust(g, p.key) })
      }
    for (const b of HSL_BANDS) {
      const v = recipe.hsl?.[b]
      if (v && (v.h || v.s || v.l)) out.push({ group: 'Colour', id: `hsl-${b}`, label: `Mixer · ${b[0].toUpperCase()}${b.slice(1)}`, value: [v.h && `H ${v.h}`, v.s && `S ${v.s}`, v.l && `L ${v.l}`].filter(Boolean).join(' '), onJump: jumpSub('mixer') })
    }
    for (const w of ['shadows', 'midtones', 'highlights'] as const) {
      const g = recipe.grade?.[w]
      if (g?.sat) out.push({ group: 'Colour', id: `grade-${w}`, label: `Grade · ${w[0].toUpperCase()}${w.slice(1)}`, value: `${Math.round(g.hue)}° ${Math.round(g.sat)}`, onJump: jumpSub('grade') })
    }
    if (recipe.grade?.balance) out.push({ group: 'Colour', id: 'balance', label: 'Grade balance', value: String(recipe.grade.balance), onJump: jumpSub('grade') })
    if (recipe.curve) out.push({ group: 'Curve', id: 'curve', label: 'Tone curve', value: 'custom', onJump: jumpAdjust('curve') })
    ;(recipe.local ?? []).forEach((l, n) => {
      const k = areaEdits(l)
      out.push({
        group: 'Areas', id: `area-${n}`, label: areaName(l, n), value: `${areaKind(l)} · ${k} ${k === 1 ? 'edit' : 'edits'}`, off: !!l.off,
        onToggle: () => update((r) => ({ ...r, local: (r.local ?? []).map((x, j) => (j === n ? { ...x, off: !x.off } : x)) })),
        onJump: () => (setImDrawer(null), setScope(true), setSel({ kind: 'local', i: n }), setAreaView('area'))
      })
    })
    const g = recipe.geometry
    if (g?.rot) out.push({ group: 'Crop', id: 'rot', label: 'Rotate', value: `${g.rot * 90}°`, onJump: jumpCrop('crop') })
    if (g?.flipH) out.push({ group: 'Crop', id: 'flipH', label: 'Flip horizontal', value: 'on', onJump: jumpCrop('crop') })
    if (g?.flipV) out.push({ group: 'Crop', id: 'flipV', label: 'Flip vertical', value: 'on', onJump: jumpCrop('crop') })
    if (g?.angle) out.push({ group: 'Crop', id: 'angle', label: 'Straighten', value: `${g.angle > 0 ? '+' : ''}${g.angle.toFixed(1)}°`, onJump: jumpCrop('crop', 'straighten') })
    if (g?.crop) out.push({ group: 'Crop', id: 'crop', label: 'Crop', value: 'set', onJump: jumpCrop('crop') })
    for (const seg of ['persp', 'lens'] as const)
      for (const p of cropParams(seg, cw, ch, recipe, update))
        if (p.value !== (p.reset ?? 0)) out.push({ group: 'Crop', id: p.key, label: seg === 'persp' ? `Perspective · ${p.label}` : `Lens · ${p.label}`, value: fmtP(p), onJump: jumpCrop(seg, p.key) })
    const flip = (key: 'spots' | 'strokes', i: number): void => update((r) => ({ ...r, [key]: ((r[key] as { off?: boolean }[]) ?? []).map((x, j) => (j === i ? { ...x, off: !x.off } : x)) }))
    ;(recipe.spots ?? []).forEach((x, i) => out.push({ group: 'Retouch', id: `spot-${i}`, label: `${x.mode === 'fill' ? 'Fill' : 'Heal'} ${i + 1}`, value: x.off ? 'hidden' : 'on', off: x.off, onToggle: () => flip('spots', i), onJump: here(() => (setImGroup('retouch'), setSel({ kind: 'spot', i }))) }))
    ;(recipe.strokes ?? []).forEach((x, i) => out.push({ group: 'Retouch', id: `stroke-${i}`, label: `${x.amount > 0 ? 'Dodge' : 'Burn'} ${i + 1}`, value: x.off ? 'hidden' : 'on', off: x.off, onToggle: () => flip('strokes', i), onJump: here(() => (setImGroup('retouch'), setSel({ kind: 'stroke', i }))) }))
    return out
  }
  const imDrawerEl = (
    <ImDrawer open={!!imDrawer} title={{ looks: 'Looks', ai: 'Auto', edits: 'Edits', versions: 'Versions', arealook: 'Looks', layers: 'Layers' }[imDrawer ?? 'edits']} onClose={() => setImDrawer(null)} start={imDrawer === 'edits' || imDrawer === 'layers' ? 1 : 0} photoTaps={imDrawer === 'ai' && pointing}>
      {imDrawer === 'looks' && sheetBody('looks')}
      {imDrawer === 'ai' && assistant(true)}
      {imDrawer === 'arealook' && areaL && <div className="imd-panel"><AreaLooks area={areaL} index={areaI!} recipe={recipe} work={work} base={base} onLook={(look) => (setArea(() => ({ look })), look && setImDrawer(null))} /></div>}
      {imDrawer === 'versions' && (
        <div className="imd-panel">
          <Versions
            versions={versions}
            busy={versionBusy}
            onSwitch={(vid) => void versionAction(() => api.switchVersion(shot.id, vid))}
            onAdd={(name, from) => void versionAction(() => api.addVersion(shot.id, name, from), `New version "${name}"`)}
            onRename={(vid, name) => void versionAction(() => api.renameVersion(shot.id, vid, name))}
            onDelete={(vid) => void versionAction(() => api.deleteVersion(shot.id, vid))}
          />
        </div>
      )}
      {imDrawer === 'layers' && <div className="imd-panel">{layersList}</div>}
      {imDrawer === 'edits' && (
        <>
          <ImHistory items={historyItems()} />
          {nAreas > 0 && (
            <button className="imd-link" onClick={() => setImDrawer('layers')} aria-label="Layers: every area and its pieces">
              Layers <small>every area and what it is made of</small> <span>›</span>
            </button>
          )}
          <h3 className="imd-t">More</h3>
          <button className="imd-link" onClick={() => setImDrawer('looks')}>Looks <span>›</span></button>
          {aiEnabled && <button className="imd-link" onClick={() => setImDrawer('ai')}>AI <span>›</span></button>}
          <button className="imd-link" onClick={() => (setImDrawer(null), setPhoneUi('classic'))}>Switch to the classic editor <span>›</span></button>
        </>
      )}
    </ImDrawer>
  )

  // the setting strip starts near the top of the photo; in area mode it sits below the hint and chips
  const stripTop = 56
  return (
    <div ref={edRoot} className={`${im && touch.ghost ? 'im-ghost ' : ''}${im && imDim ? 'im-dim ' : ''}${im && imHist ? 'im-hist ' : ''}${im && imClean ? 'im-clean ' : ''}${isVideo ? 'vid ' : ''}ed ${mobile ? 'mobile' : ''} ${im ? `im im-pos-${imPos}` : ''} ${tool ? 'has-sheet' : ''}`}>
      {!mobile && dock}
      <div className="ed-stage">
        <div className="ed-top">
          <div className="ed-title">
            {/* ShotLab (phones): back to the opened photos (same as Done; edits save as you go) */}
            {mobile && onClose && (
              <button className="ed-back" onClick={onClose} aria-label="Back to the photos" title="Back to the photos">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
              </button>
            )}
            <b>{shot.name}</b>
            {versions.length > (mobile ? 0 : 1) && (
              <Versions
                versions={versions}
                busy={versionBusy}
                onSwitch={(vid) => void versionAction(() => api.switchVersion(shot.id, vid))}
                onAdd={(name, from) => void versionAction(() => api.addVersion(shot.id, name, from), `New version "${name}"`)}
                onRename={(vid, name) => void versionAction(() => api.renameVersion(shot.id, vid, name))}
                onDelete={(vid) => void versionAction(() => api.deleteVersion(shot.id, vid))}
              />
            )}
            <span className="badge chipx">{work ? (work.raw ? 'RAW' : isVideo ? 'VIDEO' : 'JPEG') : '…'}</span>
            {by && <span className={`ep-by ${meta?.by}`}>{by}</span>}
            {savedEdit && <span className="ep-saved" title={`${savedEdit.name} is in this session's Edited folder`}><Icon name="check" size={12} /> Exported</span>}
            {onFlag && !mobile && (
              <>
                <button className={`ed-pick ic ${shot.flag === 1 ? 'on' : ''}`} onClick={() => onFlag(shot.flag === 1 ? 0 : 1)} aria-label="Pick" title={shot.flag === 1 ? 'Picked. Click to unpick (U)' : 'Pick this photo (P)'} aria-pressed={shot.flag === 1}>
                  <ParamIcon k="pick" size={15} color="currentColor" />
                </button>
                <button className={`ed-pick ic rej ${shot.flag === -1 ? 'on' : ''}`} onClick={() => onFlag(shot.flag === -1 ? 0 : -1)} aria-label="Reject" title={shot.flag === -1 ? 'Rejected. Click to unreject (U)' : 'Reject this photo (X)'} aria-pressed={shot.flag === -1}>
                  <ParamIcon k="reject" size={15} color="currentColor" />
                </button>
              </>
            )}
            {onFlag && mobile && (
              <button className={`ed-pick ${shot.flag === 1 ? 'on' : ''} ${shot.flag === -1 ? 'rej' : ''}`} onClick={() => onFlag(shot.flag === 1 ? 0 : 1)} title={shot.flag === 1 ? 'Picked. Click to unpick (U)' : shot.flag === -1 ? 'Rejected. Click to pick instead (P)' : 'Pick this photo (P)'} aria-pressed={shot.flag === 1}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                {shot.flag === 1 ? 'Picked' : shot.flag === -1 ? 'Rejected' : 'Pick'}
              </button>
            )}
          </div>
          <div className="ed-top-actions">
            {im && onClose && (
              <button className="ed-mini im-back" onClick={onClose} aria-label="Done: back to the photos" title="Done">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 5l-7 7 7 7" /></svg>
              </button>
            )}
            <button className="ed-mini" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
            </button>
            {im && !ov && areaBuilding && maskTopEl /* the layers pill rides in the slim bar while a mask is built; Redo / Compare make room (Undo / Redo are on the mask card too) */}
            {!(im && areaBuilding) && (
              <button className="ed-mini" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" /></svg>
              </button>
            )}
            {im && work && !areaBuilding && (
              <button
                className={`ed-mini im-cmp ${before ? 'on' : ''}`}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setBefore(true) }}
                onPointerUp={() => setBefore(false)}
                onPointerCancel={() => setBefore(false)}
                onContextMenu={(e) => e.preventDefault()}
                aria-label="Hold to see the original"
                title="Hold to see the original"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 3v18M5 7h4v10H5zM15 7h4v10h-4z" /></svg>
              </button>
            )}
            {/* ShotLab (phones): AI Denoise in the top bar (photos; the chip itself says nothing when it can't run). */}
            {mobile && denoiseChip && !(im && areaBuilding) && (
              <div className="ed-dn-wrap">
                <button
                  className={`ed-mini ed-dn ${denoiseChip.on ? 'on' : ''} ${dnGlow ? 'suggest' : ''}`}
                  onClick={() => {
                    if (shot && !dnSeen.includes(shot.id)) {
                      const next = [...dnSeen, shot.id].slice(-300)
                      setDnSeen(next)
                      store.set(DN_SEEN_KEY, JSON.stringify(next))
                    }
                    if (denoiseChip.panel) setDnPop((v) => !v)
                    else (setDnPop(false), denoiseChip.onToggle?.())
                  }}
                  title={dnGlow ? `High ISO (${Math.round(iso!)}): AI Denoise should help` : denoiseChip.title}
                  aria-label={dnGlow ? `High ISO (${Math.round(iso!)}): AI Denoise should help` : denoiseChip.title}
                  aria-pressed={denoiseChip.panel ? undefined : denoiseChip.on}
                  aria-expanded={denoiseChip.panel ? dnPop : undefined}
                >
                  <span className={`ab-dn-dot ${denoiseChip.busy ? 'busy' : denoiseChip.on ? 'on' : ''}`} aria-hidden />
                  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden><g fill="currentColor"><circle cx="3" cy="3" r="1.2" /><circle cx="8" cy="4" r="1.2" /><circle cx="13" cy="3" r="1.2" /><circle cx="5" cy="8" r="1.2" /><circle cx="11" cy="8.5" r="1.2" /><circle cx="3" cy="13" r="1.2" /><circle cx="8" cy="12" r="1.2" /><circle cx="13" cy="13" r="1.2" /></g></svg>
                  {denoiseChip.status && denoiseChip.status !== 'Off' && <span className="ab-dn-s">{denoiseChip.status}</span>}
                </button>
                <AnimatePresence>
                  {dnPop && denoiseChip.panel && (
                    <motion.div className="ed-dn-pop" role="dialog" aria-label="AI Denoise" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}>
                      {denoiseChip.panel}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
            <div className="ed-export-wrap" ref={exportWrap}>
              <div className="ed-export-split">
                {isVideo ? (
                  <button className="ed-export-go" disabled={!work || !!clip.job || !clip.canExport} onClick={goExport} {...holdGo} title={clip.why || 'Render the trimmed clip with this edit (MP4). Press and hold for the export settings.'}>
                    {clip.job ? <><span className="spin dark" /> {Math.round((clip.job.done / Math.max(1, clip.job.total)) * 100)}%</> : mobile ? <>Export <em>MP4</em></> : 'Export'}
                  </button>
                ) : (
                  <button className="ed-export-go" disabled={!work || !!busy} onClick={goExport} {...holdGo} title={`Export ${format.toUpperCase()} into the Edited folder beside the photo (or a download). ${im ? 'Press and hold for the export settings.' : ''}`}>
                    {busy === 'export' ? <><span className="spin dark" /> Exporting…</> : videoJob ? <><span className="spin dark" /> {videoJob.done}/{videoJob.total}</> : mobile ? <>Export <em>{format.toUpperCase()}</em></> : 'Export'}
                  </button>
                )}
                <button className={`ed-export-more ${exportMenu ? 'on' : ''}`} onClick={() => (im ? openX() : setExportMenu((v) => !v))} aria-expanded={im ? !!ovl?.startsWith('x') : exportMenu} aria-label={im ? 'Share and export options' : 'Export options'} title="Share, format, Save as, copy / paste settings, batch">
                  {im && canShare && !isVideo ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" /></svg> : <Icon name="chevron" size={12} />}
                </button>
              </div>
              <AnimatePresence>
                {exportMenu && !im && (
                  <motion.div className="ed-export-menu" role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}>
                    {!isVideo && (
                      <div className="ed-export-menu-preview" data-clarity-unmask="true">
                        {exportPreview ? (
                          <img src={exportPreview} alt="Export preview" />
                        ) : (
                          <div className="ed-export-menu-preview-loading">
                            <span className="spin" />
                          </div>
                        )}
                      </div>
                    )}
                    {!isVideo && <FormatSeg opts={xo} set={setXo} formats={xoFormats} cls="ed-export-fmt" />}
                    {!isVideo && canShare && (
                      <button role="menuitem" disabled={!work || !!busy} onClick={() => (setExportMenu(false), void runShare())}>
                        Share… <span className="ed-menu-note">to another app (JPEG)</span>
                      </button>
                    )}
                    {!isVideo && (
                      <button role="menuitem" disabled={!work || !!busy} onClick={() => (setExportMenu(false), void runSaveAs())}>
                        Save to device <span className="ed-menu-note">{format.toUpperCase()}, anywhere you choose</span>
                      </button>
                    )}
                    {versions.length > 1 && (
                      <button role="menuitem" disabled={!work || !!videoJob || !!busy} onClick={() => (setExportMenu(false), void exportAllVersions())}>
                        Export all versions <span className="ed-menu-note">{versions.length} files{isVideo ? ' (MP4)' : ''}</span>
                      </button>
                    )}
                    <button role="menuitem" onClick={() => (setExportMenu(false), void saveCube())}>
                      Save look as .cube <span className="ed-menu-note">LUT for video apps</span>
                    </button>
                    <div className="ed-menu-sep" />
                    <button role="menuitem" onClick={() => (setExportMenu(false), copySettings())}>Copy settings <span className="key">Ctrl+Shift+C</span></button>
                    <button role="menuitem" onClick={() => (setExportMenu(false), pasteSettings())}>Paste settings <span className="key">Ctrl+Shift+V</span></button>
                    <div className="ed-menu-sep" />
                    <button role="menuitem" onClick={() => (setExportMenu(false), setTool('export'))}>Export options… <span className="ed-menu-note">size, format, more photos</span></button>
                    <div className="ed-menu-sep" />
                    <button role="menuitem" disabled={!work} onClick={openRecordings}>
                      {recSince !== null ? 'Stop recording' : 'Record actions…'} <span className="ed-menu-note">{recSince !== null ? 'save this take' : 'record and play back for videos'}</span>
                    </button>
                    {mobile && (
                      <button role="menuitem" onClick={() => (setExportMenu(false), setPhoneUi(im ? 'classic' : 'new'))}>
                        {im ? 'Classic editor' : 'New phone editor'} <span className="ed-menu-note">{im ? 'the dock and panels' : 'strip, curved slider'}</span>
                      </button>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            {mobile && !im && canShare && !isVideo && (
              <button className="ed-mini im-share" onClick={() => void runShare()} disabled={!work || !!busy} title="Share to another app" aria-label="Share to another app">
                {busy === 'share' ? <span className="spin" /> : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" /></svg>}
              </button>
            )}
            {/* ShotLab: the way back from the classic phone editor, in plain sight */}
            {mobile && !im && (
              <button className="ed-mini ed-to-new" onClick={() => setPhoneUi('new')} title="Switch to the new phone editor">
                New editor
              </button>
            )}
            <div className="ed-save-wrap" ref={moreWrap}>
              {mobile ? (
                <button className={`ed-mini ${presetName !== null ? 'on' : ''}`} onClick={() => setPresetName((n) => (n === null ? '' : null))} disabled={!edited} title="Save this edit as a preset (Looks › My looks)">
                  <Icon name="plus" size={12} /> <span className="ed-lbl">Save preset</span>
                </button>
              ) : (
                <>
                  <button className={`ed-mini ed-more ${deskMore ? 'on' : ''}`} onClick={() => setDeskMore((m) => (m ? null : 'menu'))} aria-expanded={!!deskMore} aria-haspopup="menu" aria-label="More" title="More: versions, compare, reset all, save as my look, full screen">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M5 12h.01M12 12h.01M19 12h.01" /></svg>
                  </button>
                  <AnimatePresence>
                    {deskMore === 'menu' && (
                      <motion.div className="ed-export-menu ed-more-menu" role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}>
                        <button role="menuitem" disabled={!work} onClick={() => (setDeskMore(null), setZoom({ s: 1, x: 0, y: 0 }), setSplitOn(true))}>
                          <span className="ed-mi">{bi('bCompare')}Compare</span> <span className="key">Y</span>
                        </button>
                        <button role="menuitem" onClick={() => setDeskMore('versions')}>
                          <span className="ed-mi">{bi('bVersions')}Versions {SHEET}</span>
                        </button>
                        <button role="menuitem" disabled={!edited} onClick={() => (setDeskMore(null), setPresetName(''))} title="Save this edit as a preset (Looks › My looks)">
                          <span className="ed-mi">{bi('bSave')}Save as my look</span>
                        </button>
                        <button role="menuitem" className="danger" disabled={!edited} onClick={() => (setDeskMore(null), update(() => ({})))} title="Remove every edit from this photo">
                          <span className="ed-mi">{bi('bReset')}Reset all</span>
                        </button>
                        <div className="ed-menu-sep" />
                        <button role="menuitem" onClick={() => (setDeskMore(null), document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen?.().catch(() => undefined))}>
                          <span className="ed-mi">{bi('xsize')}Full screen</span>
                        </button>
                      </motion.div>
                    )}
                    {deskMore === 'versions' && (
                      <motion.div className="ed-export-menu ed-more-vs" aria-label="Versions" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}>
                        <Versions
                          versions={versions}
                          busy={versionBusy}
                          onSwitch={(vid) => void versionAction(() => api.switchVersion(shot.id, vid))}
                          onAdd={(name, from) => (setDeskMore(null), void versionAction(() => api.addVersion(shot.id, name, from), `New version "${name}"`))}
                          onRename={(vid, name) => void versionAction(() => api.renameVersion(shot.id, vid, name))}
                          onDelete={(vid) => void versionAction(() => api.deleteVersion(shot.id, vid))}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
              <AnimatePresence>
                {presetName !== null && (
                  <motion.form
                    className="ed-save-pop"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.12 }}
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (presetName.trim()) savePreset(presetName.trim(), presetKind)
                      setPresetName(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        setPresetName(null)
                      }
                    }}
                  >
                    <SaveKind kind={presetKind} onKind={setPresetKind} />
                    <div className="ed-save-row">
                      <input autoFocus value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Name this preset" maxLength={40} aria-label="Preset name" />
                      <button className="tb primary" type="submit" disabled={!presetName.trim()}>Save</button>
                    </div>
                  </motion.form>
                )}
              </AnimatePresence>
            </div>
            {/* ShotLab: Quick fix lives in the AI bar in ShotDrop; it needs no AI, so it gets its own button here. */}
            {!aiEnabled && <button className="ed-mini" onClick={() => void runAuto()} disabled={!work || !!busy} title="Quick fix: exposure, contrast and white balance from the photo's histogram">Auto</button>}
            {mobile && <button className="ed-mini ed-resetall" onClick={() => update(() => ({}))} disabled={!edited} title="Remove every edit from this photo">Reset all</button>}
            {/* ShotLab: full screen (phones mostly: hides the browser bars); on desktop it is in the ⋯ menu */}
            {mobile && !im && <FullscreenButton className="ed-mini" />}
            {mobile && onClose && !im && <button className="tb primary" onClick={onClose}>Done</button>}
            {/* ShotLab (new phone editor): ⋯ opens the PHOTO stack */}
            {im && (
              <button className={`ed-mini im-more ${ovl?.startsWith('p') ? 'on' : ''}`} onClick={() => setOvl((o) => (o?.startsWith('p') ? null : 'p'))} aria-expanded={!!ovl?.startsWith('p')} aria-label="More">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M5 12h.01M12 12h.01M19 12h.01" /></svg>
              </button>
            )}
          </div>
        </div>
        <div
          ref={stage}
          className={`edit-canvas ${work ? 'ready' : ''} ${pointing ? 'pointing' : ''} ${splitOn ? 'split' : ''} ${dragging ? 'drag' : ''} ${picking ? 'picking' : ''} ${zoom.s > 1 ? 'zoomed' : ''} ${tool === 'crop' ? 'cropping' : ''} ${spaceDown ? 'can-pan' : ''} ${pan.current ? 'panning' : ''}`}
          style={{ ['--p' as string]: `${split}%` }}
          onPointerDown={(e) => {
            // ShotLab: touch gestures first (a second finger starts a pinch and cancels any single-finger action).
            if (touch.down(e)) {
              pan.current = null
              setDragging(false)
              setBefore(false)
              return
            }
            if (pointing && e.button === 0 && !spaceDown) {
              touch.cancel(e) // a pin is not a tap (it would dim the controls)
              dropPin(e)
              return
            }
            // Pan: Space+drag or middle button anywhere; a plain drag too when zoomed in (outside Local and picking).
            // ShotLab: on a touch screen one finger never pans (it adjusts); two fingers zoom and pan.
            if (!splitOn && (e.button === 1 || (spaceDown && e.button === 0) || (zoom.s > 1 && e.button === 0 && e.pointerType !== 'touch' && tool !== 'local' && tool !== 'areas' && !picking) || (adding === 'mhand' && areaBuilding && e.button === 0 && e.pointerType !== 'touch'))) {
              e.preventDefault()
              return startPan(e)
            }
            if (picking) {
              touch.cancel(e) // a pick is not a tap (it would dim the controls)
              if (e.button === 0) pickWhite(e)
              return
            }
            if (splitOn) {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              setDragging(true)
              setSplit(splitAt(e))
            } else if (tool !== 'local' && tool !== 'areas' && !mobile) setBefore(true) // ShotLab: on a phone a tap never compares (the Compare button does)
          }}
          onPointerMove={(e) => {
            if (touch.move(e)) return
            const p = pan.current
            if (p) return setZoom((z) => clampZoom({ ...z, x: p.zx + e.clientX - p.x, y: p.zy + e.clientY - p.y }))
            if (splitOn && dragging) setSplit(splitAt(e))
          }}
          onPointerCancel={(e) => touch.cancel(e)}
          onPointerUp={(e) => {
            if (touch.up(e)) return
            if (pan.current) {
              pan.current = null
              e.currentTarget.releasePointerCapture?.(e.pointerId)
              setZoom((z) => ({ ...z }))
              return
            }
            setBefore(false)
            if (dragging) {
              setDragging(false)
              e.currentTarget.releasePointerCapture?.(e.pointerId)
            }
          }}
          onPointerLeave={() => setBefore(false)}
          // ShotLab: Android opens its "save image" menu on a long press; the photo is a gesture surface on phones
          onContextMenu={mobile ? (e) => e.preventDefault() : undefined}
        >
          <div className="edit-zoom" ref={detail.boxRef} style={{ transform: zoom.s !== 1 || zoom.x || zoom.y ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` : undefined, transition: spring ? 'transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1)' : undefined }} data-clarity-unmask="true">
            <img className="edit-thumb" src={api.thumbUrl(shot)} alt="" aria-hidden />
            <canvas ref={canvas} className="edit-gl" aria-label={`${shot.name}, edited preview`} />
            {detail.layer}
            {(im ? !areaMode && !atRoot && imGroup === 'effects' && !imDrawer : !mobile && tool === 'adjust' && adjTab === 'effects') && !!work && (recipe.flare ?? 0) > 0 && !before && !splitOn && (
              <FlareHandle canvas={canvas} x={recipe.flareX ?? FLARE_AT[0]} y={recipe.flareY ?? FLARE_AT[1]} zoom={zoom.s} onMove={(x, y) => update((r) => ({ ...r, flareX: +x.toFixed(3), flareY: +y.toFixed(3) }))} />
            )}
            {work && pins.length > 0 && !before && !splitOn && (
              <PinOverlay
                pins={pins}
                editing={pinEdit}
                w={work.width}
                h={work.height}
                zoom={zoom.s}
                onNote={(i, note) => setPins((l) => l.map((p, j) => (j === i ? { ...p, note } : p)))}
                onDone={() => setPinEdit(null)}
                onRemove={(i) => {
                  setPins((l) => l.filter((_, j) => j !== i))
                  setPinEdit(null)
                }}
              />
            )}
            {tool === 'crop' && work && !before && !splitOn && <CropOverlay w={work.width} h={work.height} recipe={recipe} update={update} zoom={zoom.s} swipe={im} grid={im && cropSeg === 'persp' && (touch.hud?.mode === 'val' || imSliding)} />}
            {(tool === 'local' || tool === 'areas') && work && !before && !splitOn && (
              <RetouchOverlay w={work.width} h={work.height} recipe={recipe} update={update} sel={sel} setSel={setSel} adding={adding} setAdding={setAdding} brush={brush} sampler={sampler} auto={!pinOutlines && !mobile} zoom={zoom.s} slim={im} geo={geo}
                only={im ? (areaMode ? 'areas' : 'retouch') : mobile ? undefined : tool === 'areas' ? 'areas' : 'retouch'}
                pass={im && areaMode && (!adding || adding === 'mhand')}
                maskSmart={areaBuilding ? { smart: !!brushMode?.on && brushMode.col, edges: !!brushMode?.on && brushMode.edge, sens: maskSens } : undefined}
                objAdd={!objOut}
                objWait={objWait(buildMask)}
                building={areaBuilding}
                maskItem={areaBuilding ? maskItem : null}
                onPickColour={pickRangeColour}
                matchPick={adding === 'mrad' && repick}
                onMaskItem={(it) => {
                  setMaskItem(it)
                  // the strip shows the picked one's Sensitivity
                  if (it && (it.kind === 'tap' || it.kind === 'paint')) setLocalParam('sens')
                  // a radial picked or added: its Match (how close the colour must be) is on the dial first
                  else if (it?.kind === 'rad') setLocalParam('rmatch')
                }}
                // ShotLab: while a local moves or changes size, what it affects shows in red (index among the visible locals)
                onActive={(a) => {
                  setMaskDrag(!!a)
                  const l = a?.kind === 'local' ? recipe.local?.[a.i] : undefined
                  setShow(l && !l.off ? { mode: 11, hue: (recipe.local ?? []).slice(0, a!.i).filter((x) => !x.off).length, label: 'local-area' } : null)
                }}
              />
            )}
          </div>
          {splitOn && beforeUrl && (
            <>
              <img className="edit-split-before" src={beforeUrl} alt={`${shot.name} as shot`} draggable={false} data-clarity-unmask="true" />
              <div className="ba-handle" aria-hidden><div className="ba-knob">‹›</div></div>
              <span className="badge chipx edit-split-lab l">Original</span>
              <span className="badge chipx edit-split-lab r">Edited</span>
            </>
          )}
          <AnimatePresence>
            {(loading || err) && (
              <motion.div className={`edit-status ${err ? 'bad' : ''}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                {err ? <><Icon name="alert" size={14} /> {err}</> : <><span className="spin" /> {loading}</>}
              </motion.div>
            )}
          </AnimatePresence>
          {/* ShotLab: the list beside the thumb while a swipe is held (gone when it lifts). */}
          <AnimatePresence>
            {!im && touch.hud && swipeTool && stage.current && <SwipeList key="swl" hud={touch.hud} params={params[swipeTool]} stage={stage.current.getBoundingClientRect()} />}
          </AnimatePresence>
          <AnimatePresence>
            {swipeHint && !touch.hud && (
              <motion.button key="swh" className="ed-swipe-hint" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSwipeHint(false)} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                <span className="ed-swipe-ico" aria-hidden>
                  <motion.i animate={{ y: [0, -7, 7, 0] }} transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }} />
                </span>
                <span><b>Swipe on the photo</b> up / down to pick a setting, left / right to change it</span>
              </motion.button>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {shareReady && (
              <motion.div key="shr" className="ed-share-ready" onPointerDown={(e) => e.stopPropagation()} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}>
                <span>{shareReady.name} is ready</span>
                <button className="tb primary" onClick={() => void shareFile(shareReady)}>Share</button>
                <button className="ed-mini" onClick={() => setShareReady(null)} aria-label="Dismiss"><Icon name="close" size={12} /></button>
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {sharePreview && exportPreview && (
              <motion.div key="shp" className="ed-share-preview" data-clarity-unmask="true" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }} transition={{ duration: 0.2 }}>
                <img src={exportPreview} alt="Share preview" />
              </motion.div>
            )}
          </AnimatePresence>
          {before && work && <span className="badge chipx edit-before">Before</span>}
          {hoverLook && !before && <span className="badge chipx lit edit-previewing">Previewing: {hoverLook.name}</span>}
          {picking && (
            <span className="badge chipx lit edit-picking">
              {mobile ? 'Tap something that should be white or grey' : <>Click something that should be white or grey · <span className="key">Esc</span> to cancel</>}
            </span>
          )}
          {show && show.mode !== 11 && !before && (
            <div className="edit-showing" onPointerDown={(e) => e.stopPropagation()}>
              <button className="badge chipx lit" onClick={() => setShow(null)} title="Stop showing">
                Showing what {show.label} affects <Icon name="close" size={10} />
              </button>
              {show.mode >= 2 && show.mode <= 4 && (
                <button
                  className="badge chipx keep-look"
                  title="Turn this view into a real effect (Detail & effects › Tonal focus) you can soften"
                  onClick={() => {
                    const range = (['shadows', 'midtones', 'highlights'] as const)[show.mode - 2]
                    update((r) => ({ ...r, focus: { range, darken: 100, desat: 100 } }))
                    setShow(null)
                    toast(`Added Tonal focus on the ${range}: soften it in Detail & effects`)
                  }}
                >
                  Keep this look
                </button>
              )}
            </div>
          )}
          {hist && showHist && !before && !splitOn && <EditHistogram {...hist} clipOn={clipOn} onClip={toggleClip} />}
          {zoom.s > 1 && work && stage.current && (
            <MiniMap
              source={canvas.current}
              version={hist}
              w={work.width}
              h={work.height}
              stageW={stage.current.clientWidth}
              stageH={stage.current.clientHeight}
              zoom={zoom}
              onPan={(x, y) => setZoom((z) => clampZoom({ ...z, x, y }))}
              hidden={im && mmIdle}
            />
          )}
          {im && !ov && areaBuilding && buildP && !imDrawer && !maskInfo && (
            <ImStrip
              params={buildParams}
              sel={buildP.key}
              off={{}}
              onPick={setLocalParam}
              quietStart
              mode={imSliding ? 'quiet' : 'idle'}
              side={imPos === 'right' ? 'left' : 'right'}
              top={stripTop}
              bottom={(stage.current?.clientHeight ?? 500) - 52}
            />
          )}
          {im && imCurP && isSliderGroup(imGroup) && !imDrawer && !areaBuilding && (
            <ImStrip
              params={imParams[imGroup]}
              sel={imCurP.key}
              off={imOff()}
              onPick={(k) => (k === imCurP.key ? (sub ? imCurP.onChange(imCurP.reset ?? 0) : imToggle(k)) : (setShow(null), setImSel((s) => ({ ...s, [imGroup]: k }))))}
              mode={touch.hud?.mode === 'sel' ? 'names' : touch.hud?.mode === 'val' || imSliding ? 'quiet' : 'idle'}
              side={imPos === 'right' ? 'left' : 'right'}
              top={stripTop}
              bottom={(stage.current?.clientHeight ?? 500) - 52}
              tools={
                imGroup === 'colour' && !sub && !areaMode
                  ? [{ key: 'wbpick', label: 'White balance picker', on: picking, run: () => setPicking((v) => !v) }]
                  : undefined
              }
            />
          )}
          {ov && xCur && !imDrawer && (
            <ImStrip
              params={xList}
              sel={xCur.key}
              off={{}}
              onPick={(k) => (k === xCur.key ? xCur.onChange(xCur.reset ?? 0) : setXSel(k))}
              mode={touch.hud?.mode === 'sel' ? 'names' : touch.hud?.mode === 'val' || imSliding ? 'quiet' : 'idle'}
              side={imPos === 'right' ? 'left' : 'right'}
              top={stripTop}
              bottom={(stage.current?.clientHeight ?? 500) - 52}
            />
          )}
          {im && lookCur && !imDrawer && (
            <ImStrip
              params={lookList}
              sel={lookCur.key}
              off={{}}
              onPick={(k) => (k === lookCur.key ? lookCur.onChange(lookCur.reset ?? 0) : setLookSel(k))}
              mode={touch.hud?.mode === 'sel' ? 'names' : touch.hud?.mode === 'val' || imSliding ? 'quiet' : 'idle'}
              side={imPos === 'right' ? 'left' : 'right'}
              top={stripTop}
              bottom={(stage.current?.clientHeight ?? 500) - 52}
            />
          )}
          {im && imGroup === 'crop' && cropCur && work && !imDrawer && !areaMode && (
            <ImStrip
              params={cropList}
              sel={cropCur.key}
              off={{}}
              onPick={(k) => (k === cropCur.key ? cropCur.onChange(cropCur.reset ?? 0) : setCropSel((c) => ({ ...c, [cropSeg]: k })))}
              mode={touch.hud?.mode === 'sel' ? 'names' : touch.hud?.mode === 'val' || imSliding ? 'quiet' : 'idle'}
              side={imPos === 'right' ? 'left' : 'right'}
              top={stripTop}
              bottom={(stage.current?.clientHeight ?? 500) - 52}
            />
          )}
          {im && imGroup === 'retouch' && imLocalP && !imDrawer && (
            <ImStrip
              params={imLocal.params}
              sel={imLocalP.key}
              off={{}}
              onPick={setLocalParam}
              quietStart
              mode={touch.hud?.mode === 'sel' ? 'names' : touch.hud?.mode === 'val' || imSliding ? 'quiet' : 'idle'}
              side={imPos === 'right' ? 'left' : 'right'}
              top={stripTop}
              bottom={(stage.current?.clientHeight ?? 500) - 52}
            />
          )}
          {im && !ov && areaBuilding && !imDrawer && !maskInfo && maskBusyEl}
          {im && splitOn && (
            <button className="badge chipx lit im-split-x" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSplitOn(false)}>
              Close compare
            </button>
          )}
          {im && touch.hud?.mode === 'val' && touch.hud.fine && <span className="ims-fine">FINE</span>}
          <AnimatePresence>{im && imTip && (isSliderGroup(imGroup) || imGroup === 'crop') && !imDrawer && <ImGestureTip key="tip" onClose={closeTip} />}</AnimatePresence>
          {hist && !before && !splitOn && (() => {
            const pc = (v: number): string => (v < 10 ? v.toFixed(1) : String(Math.round(v)))
            const blown = hist.clipped >= 0.5, crushed = hist.crushed >= 0.5
            if (clipShown)
              // the stripes' legend (and a way to put them away)
              return (
                <div className="im-clipchip" onPointerDown={(e) => e.stopPropagation()}>
                  <span className="row"><span className="sw zebra" aria-hidden /> Blown out (pure white) {pc(hist.clipped)}%</span>
                  {hist.crushed >= 0.05 && <span className="row"><span className="sw blue" aria-hidden /> Crushed (pure black) {pc(hist.crushed)}%</span>}
                  <button onClick={() => setClipMode('warn')} aria-label="Hide the clipping stripes"><Icon name="close" size={10} /></button>
                </div>
              )
            if (clipMode === 'warn' && clipNote && (blown || crushed))
              // a tone setting is pushing part of the photo to pure white or black: say so, offer the stripes
              return (
                <button
                  className="im-clipchip warn"
                  onClick={() => (setClipMode('on'), setClipNote(false))}
                  aria-label="Show where the photo is clipped"
                  onPointerDown={(e) => (e.stopPropagation(), (notePinned.current = true))}
                  onPointerUp={() => ((notePinned.current = false), setNoteKick((n) => n + 1))}
                  onPointerCancel={() => (notePinned.current = false)}
                >
                  <MiniHist bins={hist.bins} blown={blown} crushed={crushed} />
                  <span className="txt">
                    <b>⚠ {blown ? `${pc(hist.clipped)}% blown out` : `${pc(hist.crushed)}% crushed`}</b>
                    <small>{blown ? 'to pure white' : 'to pure black'} · tap to see</small>
                  </span>
                </button>
              )
            return null
          })()}
          {im && imClean && <button className="im-clean-x" aria-label="Show the controls" onClick={() => setImClean(false)} />}
          {recSince !== null && !playing && <RecordingPill since={recSince} onStop={() => void stopRecording()} />}
          <AnimatePresence>{recOpen && <RecordingsSheet shotId={shotId} canRecord={!!work} onClose={() => setRecOpen(false)} onRecord={() => startRecording()} onPlay={playRecording} onResume={startRecording} />}</AnimatePresence>
          {playing && edRoot.current && <Player key={playing.rec.id} rec={playing.rec} opts={playing.opts} root={edRoot.current} apply={applyScene} onClose={closePlayer} />}
          <div className={`ed-canvas-actions ${im ? 'im-hide' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
            {work && !splitOn && (
              <span className="ed-zoom" role="group" aria-label="Zoom">
                <button onClick={() => zoomTo(zoom.s / 1.5)} disabled={zoom.s <= 1} aria-label="Zoom out" title="Zoom out (−)">−</button>
                <button className="ed-zoom-v" onClick={() => (zoom.s > 1 ? setZoom({ s: 1, x: 0, y: 0 }) : zoomTo(2))} title={zoom.s > 1 ? 'Fit (Z)' : 'Zoom to 200% (Z). Scroll to zoom, Space+drag to pan'}>
                  {zoom.s > 1 ? `${Math.round(zoom.s * 100)}%` : 'Fit'}
                </button>
                <button onClick={() => zoomTo(zoom.s * 1.5)} disabled={zoom.s >= MAX_ZOOM} aria-label="Zoom in" title="Zoom in (+)">+</button>
              </span>
            )}
            {(tool === 'local' || tool === 'areas') && work && !splitOn && (
              <button
                className={`badge chipx ${pinOutlines ? 'lit' : ''}`}
                onClick={() => {
                  setPinOutlines((v) => !v)
                  store.set(PIN_KEY, pinOutlines ? '0' : '1')
                }}
                aria-pressed={pinOutlines}
                title={pinOutlines ? 'Outlines always shown. Click to show them only while the pointer is over the photo.' : 'Outlines show while the pointer is over the photo. Click to keep them shown.'}
              >
                Outlines {pinOutlines ? 'on' : 'on hover'}
              </button>
            )}
            <button className={`badge chipx ${showHist ? 'lit' : ''}`} onClick={() => setShowHist((h) => !h)} aria-pressed={showHist} title="Histogram">Histogram</button>
            {work && (
              <button className={`badge chipx ${splitOn ? 'lit' : ''}`} onClick={() => setSplitOn((s) => !s)} aria-pressed={splitOn} title="Compare original and edited (Y)">
                {!mobile && <span className="key">Y</span>} {splitOn ? 'Close compare' : 'Compare'}
              </button>
            )}
          </div>
          {!splitOn && (
            <div className="edit-hint">{tool === 'local' || tool === 'areas' ? <>Hold <span className="key">\</span> to compare</> : mobile ? 'Press and hold to compare' : <>Hold <span className="key">\</span> or press the photo to compare</>}</div>
          )}
        </div>
        {isVideo && clip.info && <Timeline c={clip} />}
        {/* ShotLab: the AI bar arrives in phase 4 (bring-your-own key, calls from the browser). */}
        {!mobile && tool !== 'ai' && assistant(false)}
      </div>
      {im ? imBottom : sheet}
      {mobile && !im && dock}
      {im && imDrawerEl}

      <AnimatePresence>
        {consent && (
          <motion.div className="sheet-backdrop scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => { consent.resolve(false); setConsent(null) }}>
            <motion.div className="ep-consent" role="dialog" aria-label="Send preview to AI" onClick={(e) => e.stopPropagation()} initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }}>
              <h3>Send this photo to {consent.provider === 'anthropic' ? 'Anthropic' : 'Nous'}?</h3>
              <p>AI sends a 1024px preview of this photo, its histogram and camera settings to the model. The original stays on this computer.</p>
              <div className="ep-consent-actions">
                <button className="tb" onClick={() => { consent.resolve(false); setConsent(null) }}>Cancel</button>
                <button className="tb" onClick={() => { consent.resolve(true); setConsent(null) }}>Send once</button>
                <button
                  className="tb primary"
                  onClick={() => {
                    const list = store.get(CONSENT_KEY, '').split(',').filter(Boolean)
                    store.set(CONSENT_KEY, [...new Set([...list, consent.provider])].join(','))
                    consent.resolve(true)
                    setConsent(null)
                  }}
                >
                  Always allow
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** A collapsible sub-section inside a sheet, with a changed count. */
function Group({ title, count = 0, open: start = false, icon, hue: tint, dot, children }: { title: string; count?: number; open?: boolean; /** A ParamIcon key and its colour (the tab's tint), and an edited dot. */ icon?: string; hue?: string; dot?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(start)
  return (
    <section className={`ep-group ${open ? 'open' : ''}`}>
      <button className="ep-group-h" onClick={() => setOpen((o) => !o)} aria-expanded={open} style={tint ? { color: tint } : undefined}>
        <span>{icon && <ParamIcon k={icon} size={15} color={tint} />}{title}{count > 0 && <em className="ed-count">{count}</em>}{dot && <i className="dot" />}</span>
        <Icon name="chevron" size={14} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="ep-group-b" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }}>
            <div className="ep-group-in">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

const BAND_LABEL: Record<HslBand, string> = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', aqua: 'Aqua', blue: 'Blue', purple: 'Purple', magenta: 'Magenta' }
const hue = (h: number, s = 70, l = 50): string => `hsl(${((h % 360) + 360) % 360} ${s}% ${l}%)`

function Mixer({ recipe, onChange, eye }: { recipe: Recipe; onChange: (b: HslBand, ch: 'h' | 's' | 'l', v: number) => void; eye: (b: HslBand) => EyeState }) {
  const [ch, setCh] = useState<'h' | 's' | 'l'>('s')
  return (
    <>
      <div className="seg ep-mixer-tabs" role="tablist">
        {(['h', 's', 'l'] as const).map((c) => (
          <button key={c} role="tab" aria-selected={ch === c} className={ch === c ? 'on' : ''} onClick={() => setCh(c)}>
            {c === 'h' ? 'Hue' : c === 's' ? 'Saturation' : 'Luminance'}
          </button>
        ))}
      </div>
      {HSL_BANDS.map((b) => {
        const c = HSL_CENTERS[b]
        const track =
          ch === 'h' ? `linear-gradient(90deg, ${hue(c - 30)}, ${hue(c)}, ${hue(c + 30)})` : ch === 's' ? `linear-gradient(90deg, ${hue(c, 0)}, ${hue(c, 90)})` : `linear-gradient(90deg, ${hue(c, 60, 15)}, ${hue(c, 60, 50)}, ${hue(c, 60, 85)})`
        return <Slider key={b} label={BAND_LABEL[b]} value={recipe.hsl?.[b]?.[ch] ?? 0} track={track} onChange={(v) => onChange(b, ch, v)} eye={eye(b)} />
      })}
    </>
  )
}

function WheelRow({ label, wheel, onChange, eye }: { label: string; wheel: Wheel | undefined; onChange: (p: Partial<Wheel>) => void; eye: EyeState }) {
  const h = wheel?.hue ?? 30, s = wheel?.sat ?? 0
  return (
    <div className="ep-wheel">
      <div className="ep-wheel-h">
        <span className="ep-swatch" style={{ background: s ? hue(h, Math.max(20, s), 55) : 'var(--panel-3)' }} />
        <span>{label}</span>
        <Eye eye={eye} className="wheel-eye" />
      </div>
      <Slider label="Hue" value={h} min={0} max={360} track="linear-gradient(90deg,hsl(0 70% 50%),hsl(60 70% 50%),hsl(120 70% 50%),hsl(180 70% 50%),hsl(240 70% 50%),hsl(300 70% 50%),hsl(360 70% 50%))" fmt={(v) => `${Math.round(v)}°`} onChange={(v) => onChange({ hue: v })} />
      <Slider label="Amount" value={s} min={0} max={100} onChange={(v) => onChange({ sat: v })} />
    </div>
  )
}

/** A small histogram for the clipping note: the ends that are clipped marked in amber. */
function MiniHist({ bins, blown, crushed }: { bins: number[]; blown: boolean; crushed: boolean }) {
  const n = bins.length - 1 || 1
  const d = `M0 28 ${bins.map((v, i) => `L${((i / n) * 80).toFixed(1)} ${(28 - (v / 100) * 26).toFixed(1)}`).join(' ')} L80 28Z`
  return (
    <svg className="mini-hist" viewBox="0 0 80 28" width="56" height="28" preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="rgba(255,255,255,.55)" />
      {crushed && <rect x="0" y="0" width="3" height="28" fill="#f0b43a" />}
      {blown && <rect x="77" y="0" width="3" height="28" fill="#f0b43a" />}
    </svg>
  )
}

function EditHistogram({ bins, clipped, clipOn, onClip }: { bins: number[]; clipped: number; crushed?: number; clipOn: boolean; onClip: () => void }) {
  const n = bins.length - 1 || 1
  const d = `M0 48 ${bins.map((v, i) => `L${((i / n) * 148).toFixed(1)} ${(48 - (v / 100) * 46).toFixed(1)}`).join(' ')} L148 48Z`
  return (
    <div className="hist edit-hist">
      <svg viewBox="0 0 148 48" width="148" height="48" role="img" aria-label="Histogram of the edit">
        <path d={d} fill="rgba(255,255,255,.55)" />
        {clipped > 0.05 && <rect x="143" y="0" width="5" height="48" fill="rgba(229,72,77,.8)" />}
      </svg>
      <button className={`hist-clip ${clipOn ? 'on' : ''}`} style={{ color: clipOn ? '#fff' : clipped > 1 ? '#f2a5a8' : 'var(--faint)' }} onClick={onClip} aria-pressed={clipOn} title="Show clipping on the photo: blown highlights striped, crushed shadows blue (J)">
        CLIP {clipped < 10 ? clipped.toFixed(1) : Math.round(clipped)}%
      </button>
    </div>
  )
}
