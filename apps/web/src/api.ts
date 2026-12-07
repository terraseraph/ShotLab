/**
 * The editor UI (components/Edit.tsx, components/edit/*) comes from ShotDrop, where `api` talks to ShotDrop's local
 * server. In ShotLab the same calls run in the browser against the open PhotoSource: recipes live in sidecars,
 * the working image is decoded here, export renders on this device's GPU. Signatures match ShotDrop's api.ts.
 */
import { autoRecipe, BASE_JPEG, BASE_RAW, cubeLut, lookOf, matchRecipe, sanitize, withLook, type Recipe } from '@shotlab/grade'
import type { Shot } from './shot'
import * as edits from './lab/edits'
import { aiWorkingImage, statsOf, toSdw1, upgradeWorking, workingImage } from './lab/decode'
import { renderPhoto } from './lab/render'
import { expandName, FORMAT_EXT, loadExport, type ExportFormat } from './lab/export-options'
import { cameraOf } from './lab/camera'
import { cameraName, type Camera } from './lab/exif'
import { allIds, entry, maybeEntry, source } from './lab/library'
import { idb } from './lab/idb'
import { photoImage } from './useBlobUrl'
import * as assist from './lab/assist/assist'
import { aiState, loadOpenAiModels, setKey } from './lab/assist/llm'

export type { GradeState, Version } from './lab/edits'
export interface VideoState { duration: number; width: number; height: number; fps: number; t: number; keys: number[] }
export interface Preset { id: number; name: string; recipe: Recipe; full?: boolean }
export interface GradeJob { id: number; kind: 'apply' | 'export'; total: number; done: number; failed: number; errors: string[]; status: 'running' | 'done' | 'cancelled'; paths: string[] }
export interface AiModel { id: string; provider: 'anthropic' | 'openai' | 'nous'; model: string; label: string }
export interface AiState { providers: Record<'anthropic' | 'openai' | 'nous', { configured: boolean; fromEnv: boolean }>; models: AiModel[] }

/** ShotDrop's Electron bridge (native Save dialog, reveal in folder). ShotLab saves through its sources instead. */
export const desktop: { saveAs?: (name: string) => Promise<string | null>; reveal: (path: string) => Promise<void> } | null = null
/** ShotDrop: "this UI is a remote browser of a ShotDrop on another PC". Not a thing in ShotLab. */
export const isRemote = false
/** ShotLab: the AI tools (assistant, AI looks, suggestions, pins) run in the browser with the user's own API key. */
export const aiEnabled = true

const later = (what: string): Promise<never> => Promise.reject(new Error(`${what} isn't in ShotLab yet (see the roadmap).`))
const base = (id: number) => (entry(id).photo.kind === 'raw' ? BASE_RAW : BASE_JPEG)
const safeName = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 60) || 'edit'

// ---- export (the choices come from the Export panel, saved in lab/export-options)
/** Whether the last exported file went to the browser's downloads (a read-only source) rather than an Edited folder. */
let lastDownloaded = false
/** Where exports went, for a toast: " to Edited" or " (downloaded)". */
export const exportWhere = (): string => (lastDownloaded ? ' (downloaded)' : ' to Edited')
async function exportOne(id: number, n = 1, version?: { name: string | null; recipe: Recipe }): Promise<{ path: string; note?: string; downloaded?: boolean }> {
  const { photo, shot } = entry(id)
  const o = loadExport()
  const vname = version ? version.name : await edits.activeName(id)
  const recipe = version ? version.recipe : (await edits.get(id)).recipe
  const cam = await cameraOf(source(), photo).catch(() => ({}) as Camera)
  const r = await renderPhoto(id, recipe, o, o.exif === 'camera' ? cam : null)
  const date = cam.date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10)
  const base = expandName(o.nameTemplate, { name: shot.name, date, n, w: r.width, h: r.height, camera: cameraName(cam) })
  const file = `${base}${vname ? `_${safeName(vname)}` : ''}.${FORMAT_EXT[r.format]}`
  const downloaded = (await source().saveCopy(photo, file, r.blob)) === 'downloaded'
  lastDownloaded = downloaded
  const note = r.format !== o.format ? `${o.format.toUpperCase()} couldn't be made at this size, so it was saved as JPEG` : undefined
  return { path: [photo.dir, 'Edited', file].filter(Boolean).join('/'), note, downloaded }
}

// ---- jobs (batch apply / export), polled by the UI like ShotDrop's server jobs
const jobs = new Map<number, GradeJob>()
let nextJob = 1
function startJob(kind: GradeJob['kind'], items: number[], work: (id: number, job: GradeJob) => Promise<string | void>): GradeJob {
  const job: GradeJob = { id: nextJob++, kind, total: items.length, done: 0, failed: 0, errors: [], status: 'running', paths: [] }
  jobs.set(job.id, job)
  void (async () => {
    for (const id of items) {
      if (job.status !== 'running') break
      try {
        const path = await work(id, job)
        if (path) job.paths.push(path)
      } catch (e) {
        job.failed++
        job.errors.push(`${entry(id).shot.name}: ${(e as Error).message}`)
      }
      job.done++
    }
    if (job.status === 'running') job.status = 'done'
    setTimeout(() => jobs.delete(job.id), 10 * 60_000)
  })()
  return { ...job }
}

// ---- presets (this browser)
const PRESETS = 'presets'
const CHIPS = 'ai-chips'
async function readPresets(): Promise<Preset[]> {
  return ((await idb.get<Preset[]>(PRESETS)) ?? []).map((p) => ({ ...p, recipe: sanitize(p.recipe) }))
}

// Object URLs for the stage's blurred placeholder, made when a photo's file is first read.
const thumbs = new Map<number, string>()
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='

export const api = {
  // Edit mode: recipes, the working image, auto grade, export.
  grade: (id: number) => edits.get(id),
  saveGrade: (id: number, recipe: Recipe) => edits.set(id, recipe, { by: 'user' }),
  async autoGrade(id: number) {
    const cur = (await edits.get(id)).recipe
    const rc = autoRecipe(await statsOf(id), base(id))
    return edits.set(id, { ...rc, local: cur.local, spots: cur.spots, strokes: cur.strokes, geometry: cur.geometry, lens: cur.lens, denoise: cur.denoise }, { by: 'auto' })
  },
  aiGrade: (id: number, b: { model?: string; look?: string }) => assist.aiGrade(id, b),
  exportGrade: async (id: number, _b?: { format?: ExportFormat; quality?: number }) => exportOne(id),
  saveGradeAs: (_id: number, _b: { format: ExportFormat; quality?: number; file: string }): Promise<{ path: string }> => later('Save as'),
  /** ShotLab: the full-size edit as a file to download or share (ShotDrop returns a URL to its server instead). */
  async gradeBlob(id: number, format: ExportFormat): Promise<Blob> {
    const o = loadExport()
    const cam = o.exif === 'camera' ? await cameraOf(source(), entry(id).photo).catch(() => null) : null
    return (await renderPhoto(id, (await edits.get(id)).recipe, { ...o, format, bits: format === 'tiff' ? o.bits : 8 }, cam)).blob
  },
  edited: () => edits.edited(allIds()),
  aiSuggest: (id: number, b: { model?: string }): Promise<{ chips: { label: string; ask: string }[]; model: string }> => assist.aiSuggest(id, b),
  aiLooks: (id: number, b: { model?: string; theme?: string }): Promise<{ looks: { name: string; description: string; recipe: Recipe }[]; model: string }> => assist.aiLooks(id, b),
  aiRefine: (id: number, b: { model?: string; note: string; look?: string; history?: string[]; pins?: { x: number; y: number; note: string }[] }): Promise<edits.GradeState & { object?: { area: number; needsModel: boolean } }> => assist.aiRefine(id, b),
  aiEdit: (id: number, b: { model?: string; note?: string; look?: string; passes?: number; pins?: { x: number; y: number; note: string }[] }): Promise<edits.GradeState & { passes: number }> => assist.aiEdit(id, b),
  aiRetouch: (id: number, b: { model?: string; note?: string; look?: string; passes?: number }): Promise<edits.GradeState & { passes: number }> => assist.aiRetouch(id, b),

  /** Applies one photo's edit to others: 'match' solves exposure and white balance per photo; 'look' only the look. */
  applyGrade(from: number, ids: number[], mode: 'match' | 'look') {
    return startJob('apply', ids.filter((i) => i !== from), async (id) => {
      const hero = (await edits.get(from)).recipe
      const target = (await edits.get(id)).recipe
      const keep = { local: target.local, spots: target.spots, strokes: target.strokes, geometry: target.geometry, lens: target.lens, denoise: target.denoise }
      if (mode === 'look') return void (await edits.set(id, withLook(target, hero, target), { by: 'user' }))
      const m = matchRecipe({ ...lookOf(hero), exposure: hero.exposure, temp: hero.temp, tint: hero.tint }, await statsOf(from), await statsOf(id))
      await edits.set(id, { ...m, ...keep, reason: undefined }, { by: 'match' })
    })
  },
  exportBatch: (ids: number[], _format?: ExportFormat) => startJob('export', ids, async (id, job) => (await exportOne(id, job.done + 1)).path),
  gradeJob: async (jid: number) => {
    const j = jobs.get(jid)
    if (!j) throw new Error('That job has finished')
    return { ...j, errors: [...j.errors], paths: [...j.paths] }
  },
  cancelGradeJob: async (jid: number) => {
    const j = jobs.get(jid)
    if (j && j.status === 'running') j.status = 'cancelled'
    return { ok: true }
  },

  // Versions
  versions: (id: number) => edits.versions(id),
  versionCounts: async () => {
    const out: Record<number, number> = {}
    for (const id of allIds()) {
      const n = (await edits.versions(id)).length
      if (n > 1) out[id] = n
    }
    return out
  },
  addVersion: (id: number, name: string, from: 'current' | 'blank') => edits.addVersion(id, name, from),
  switchVersion: (id: number, vid: number) => edits.switchVersion(id, vid),
  renameVersion: (id: number, vid: number, name: string) => edits.renameVersion(id, vid, name),
  deleteVersion: (id: number, vid: number) => edits.deleteVersion(id, vid),
  async exportVersions(id: number, _b?: { format?: ExportFormat; quality?: number }) {
    const vs = await edits.versionRecipes(id)
    let i = 0
    return startJob('export', vs.map(() => id), async (pid, job) => (await exportOne(pid, job.done + 1, vs[i++])).path)
  },

  // Video (later phase)
  video: (_id: number): Promise<VideoState> => later('Video'),
  setVideo: (_id: number, _b: { t?: number; keys?: number[] }): Promise<VideoState> => later('Video'),
  autoKeys: (_id: number): Promise<VideoState> => later('Video'),
  exportVideo: (_id: number): Promise<GradeJob> => later('Video'),

  // LUTs
  saveCube: (_b: { recipe: Recipe; name: string; file: string }): Promise<{ path: string }> => later('Save as'),
  cubeText: async (recipe: Recipe, name: string) => cubeLut(recipe, 33, name),

  // Presets
  presets: () => readPresets(),
  async addPreset(name: string, recipe: Recipe, full = false, local = false): Promise<Preset> {
    // Local edits (radials, spot fixes, dodge & burn) sit on one photo's places: only kept when asked for.
    // Crop and rotation belong to one photo too: never in a preset.
    // ShotLab: AI Denoise is per photo (heavy, made from that photo's RAW): never part of a preset.
    // (pipeline is the photo's stamp, never part of a preset)
    const { reason: _r, pipeline: _p, geometry: _g, ...all } = sanitize({ ...recipe, denoise: recipe.denoise?.ai ? undefined : recipe.denoise })
    const { local: _l, spots: _s, strokes: _k, ...global } = all
    const rc = !full ? lookOf(all) : local ? all : global
    const list = await readPresets()
    const p: Preset = { id: Math.max(0, ...list.map((x) => x.id)) + 1, name: name.trim().slice(0, 40) || 'My look', recipe: rc, full }
    await idb.set(PRESETS, [...list, p])
    return p
  },
  async deletePreset(pid: number) {
    await idb.set(PRESETS, (await readPresets()).filter((p) => p.id !== pid))
    return { ok: true }
  },

  // AI: the user's own suggestion chips (kept in this browser), and their provider keys.
  chips: async (): Promise<{ id: number; label: string; ask: string }[]> => (await idb.get<{ id: number; label: string; ask: string }[]>(CHIPS)) ?? [],
  async addChip(label: string, ask: string): Promise<{ id: number; label: string; ask: string }> {
    const l = label.trim().slice(0, 28) || ask.trim().slice(0, 28)
    const a = ask.trim().slice(0, 300) || l
    if (!l) throw new Error('Give the suggestion a name')
    const list = (await idb.get<{ id: number; label: string; ask: string }[]>(CHIPS)) ?? []
    const chip = { id: Math.max(0, ...list.map((c) => c.id)) + 1, label: l, ask: a }
    await idb.set(CHIPS, [...list, chip])
    return chip
  },
  async deleteChip(cid: number): Promise<{ ok: boolean }> {
    await idb.set(CHIPS, ((await idb.get<{ id: number; label: string; ask: string }[]>(CHIPS)) ?? []).filter((c) => c.id !== cid))
    return { ok: true }
  },
  aiState: async (): Promise<AiState> => aiState(),
  async setAiKey(provider: 'anthropic' | 'openai' | 'nous', key: string): Promise<AiState> {
    // An OpenAI key is checked first (its model list comes from the key).
    if (provider === 'openai' && key.trim()) await loadOpenAiModels(key.trim())
    setKey(provider, key)
    return aiState()
  },

  async working(id: number, signal?: AbortSignal): Promise<ArrayBuffer> {
    // ShotLab: with AI Denoise on and its result ready, the working image is the blend (else plain; it's started).
    const amount = (await edits.get(id)).recipe.denoise?.ai ?? 0
    const img = (amount ? await aiWorkingImage(id, amount) : null) ?? (await workingImage(id))
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (!thumbs.has(id)) {
      void photoImage(source(), entry(id).photo)
        .then((b) => b && thumbs.set(id, URL.createObjectURL(b)))
        .catch(() => undefined)
    }
    return toSdw1(img)
  },
  /** Desktop: the sharper working image of a RAW (built in the background), or null when there is no upgrade. */
  async upgradedWorking(id: number, signal?: AbortSignal): Promise<ArrayBuffer | null> {
    return (await upgradeWorking(id, signal)) && !signal?.aborted ? api.working(id, signal) : null
  },
  thumbUrl: (s: Shot) => thumbs.get(s.id) ?? (maybeEntry(s.id) ? source().thumbnailUrl?.(maybeEntry(s.id)!.photo, 1024) : null) ?? BLANK,
  /** ShotLab: the working image for AI Denoise at `amount` (0 = plain); null while the AI result isn't ready. */
  async workingFor(id: number, amount: number): Promise<ArrayBuffer | null> {
    const img = amount ? await aiWorkingImage(id, amount) : await workingImage(id)
    return img ? toSdw1(img) : null
  }
}
