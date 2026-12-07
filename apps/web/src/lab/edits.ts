import { hasEdits, HEADROOM, sanitize, type Recipe, type RecipeMeta } from '@shotlab/grade'
import type { Sidecar, SidecarVersion } from '@shotlab/sources'
import { idb } from './idb'
import { entry, source } from './library'

/**
 * A photo's edit record, kept in its sidecar (`_edits/<photo>.json`) and mirroring ShotDrop's grade semantics:
 * one implicit version "Edit" (id 0) until a second is added; the active version is the live edit.
 */

export const WRITER = `shotlab/${__APP_VERSION__} ${window.desktop ? 'desktop' : 'web'}`

const cache = new Map<number, Sidecar>()
const writing = new Map<number, Promise<void>>()

const isEdited = hasEdits

/** Whether any version carries edits made before the headroom pipeline (no `pipeline` stamp): the photo then keeps its old look. */
const legacy = (sc: Sidecar): boolean => sc.versions.some((v) => isEdited(v.recipe as Recipe) && (v.recipe as Recipe).pipeline !== 2)

/**
 * The highlight headroom to develop a photo at: HEADROOM for a RAW with no pre-headroom edits, else 1. It is the photo's
 * (not a version's, look's or preset's), so the working image, preview, detail and export always agree.
 */
export async function headroomOf(id: number): Promise<number> {
  return entry(id).photo.kind === 'raw' && !legacy(await load(id)) ? HEADROOM : 1
}

/** Key for sidecars kept in this browser (sources that can't be written to): the file's identity, not its id. */
function localKey(id: number): string {
  const { photo } = entry(id)
  return `sidecar:${source().kind}:${photo.dir}/${photo.name}:${photo.size ?? ''}:${photo.modified ?? ''}`
}

function blank(id: number): Sidecar {
  const { photo } = entry(id)
  return {
    format: 'shotlab/recipe',
    version: 1,
    file: { name: photo.name, size: photo.size, modified: photo.modified },
    active: '0',
    versions: [{ id: '0', name: 'Edit', recipe: {} }],
    updatedAt: 0,
    writer: WRITER
  }
}

export async function load(id: number): Promise<Sidecar> {
  const hit = cache.get(id)
  if (hit) return hit
  const src = source()
  const { photo } = entry(id)
  let sc = await src.readSidecar(photo).catch(() => null)
  if (!src.capabilities.write) {
    // ShotLab: a read-only source may carry a sidecar of its own (a folder's _edits); a newer copy kept here wins
    const mine = (await idb.get<Sidecar>(localKey(id))) ?? null
    if (mine && (!sc || mine.updatedAt >= sc.updatedAt)) sc = mine
  }
  // A sidecar must name a version that exists; repair rather than fail on a hand-edited file.
  if (sc && !sc.versions.some((v) => v.id === sc!.active)) sc = { ...sc, active: sc.versions[0]?.id ?? '0' }
  if (sc && !sc.versions.length) sc = null
  const out = sc ?? blank(id)
  cache.set(id, out)
  return out
}

/** Writes are serialised per photo, so a slow write never lands after a newer one. */
function save(id: number, sc: Sidecar): Promise<void> {
  const next: Sidecar = { ...sc, updatedAt: Date.now(), writer: WRITER }
  cache.set(id, next)
  const prev = writing.get(id) ?? Promise.resolve()
  const p = prev
    .catch(() => undefined)
    .then(async () => {
      const src = source()
      const { photo } = entry(id)
      if (!src.capabilities.write) await idb.set(localKey(id), next)
      await src.writeSidecar(photo, next)
    })
  writing.set(id, p)
  return p
}

function active(sc: Sidecar): SidecarVersion {
  return sc.versions.find((v) => v.id === sc.active) ?? sc.versions[0]!
}

export interface GradeState {
  recipe: Recipe
  meta: RecipeMeta | null
  source: 'raw' | 'jpeg' | 'video'
}
export interface Version {
  id: number
  name: string
  active: boolean
  edited: boolean
}

function kindOf(id: number): GradeState['source'] {
  const k = entry(id).photo.kind
  return k === 'raw' ? 'raw' : k === 'video' ? 'video' : 'jpeg'
}

function stateOf(id: number, sc: Sidecar): GradeState {
  const v = active(sc)
  return { recipe: sanitize(v.recipe), meta: v.meta ?? null, source: kindOf(id) }
}

function versionsOf(sc: Sidecar): Version[] {
  return sc.versions.map((v) => ({ id: Number(v.id), name: v.name, active: v.id === sc.active, edited: isEdited(v.recipe) }))
}

export async function get(id: number): Promise<GradeState> {
  return stateOf(id, await load(id))
}

/** Saves the live edit (an empty recipe clears it). */
export async function set(id: number, recipe: unknown, meta: Omit<RecipeMeta, 'at'>): Promise<GradeState> {
  const sc = await load(id)
  const rc = sanitize(recipe)
  // The stamp belongs to the photo: whatever the incoming recipe says (a paste, a preset, an AI answer), a RAW's first
  // edit on this build gets it and a RAW with older edits does not.
  delete rc.pipeline
  if (entry(id).photo.kind === 'raw' && isEdited(rc) && !legacy(sc)) rc.pipeline = 2
  const v = active(sc)
  const nv: SidecarVersion = { ...v, recipe: rc, meta: isEdited(rc) ? { ...meta, at: Date.now() } : undefined }
  const next = { ...sc, versions: sc.versions.map((x) => (x.id === v.id ? nv : x)) }
  await save(id, next)
  return stateOf(id, next)
}

export async function versions(id: number): Promise<Version[]> {
  return versionsOf(await load(id))
}

export async function addVersion(id: number, name: string, from: 'current' | 'blank'): Promise<{ versions: Version[]; state: GradeState }> {
  const sc = await load(id)
  const rc = from === 'blank' ? {} : active(sc).recipe
  const taken = new Set(sc.versions.map((v) => v.name.toLowerCase()))
  let nm = name.trim().slice(0, 40) || 'Version'
  for (let i = 2; taken.has(nm.toLowerCase()); i++) nm = `${name.trim().slice(0, 36) || 'Version'} ${i}`
  const nid = String(Math.max(...sc.versions.map((v) => Number(v.id) || 0)) + 1)
  const next: Sidecar = { ...sc, active: nid, versions: [...sc.versions, { id: nid, name: nm, recipe: rc, meta: isEdited(rc) ? { by: 'user', at: Date.now() } : undefined }] }
  await save(id, next)
  return { versions: versionsOf(next), state: stateOf(id, next) }
}

export async function switchVersion(id: number, vid: number): Promise<{ versions: Version[]; state: GradeState }> {
  const sc = await load(id)
  if (!sc.versions.some((v) => v.id === String(vid))) throw new Error('No such version')
  const next = { ...sc, active: String(vid) }
  await save(id, next)
  return { versions: versionsOf(next), state: stateOf(id, next) }
}

export async function renameVersion(id: number, vid: number, name: string): Promise<Version[]> {
  const nm = name.trim().slice(0, 40)
  if (!nm) throw new Error('Give the version a name')
  const sc = await load(id)
  const next = { ...sc, versions: sc.versions.map((v) => (v.id === String(vid) ? { ...v, name: nm } : v)) }
  await save(id, next)
  return versionsOf(next)
}

export async function deleteVersion(id: number, vid: number): Promise<{ versions: Version[]; state: GradeState }> {
  const sc = await load(id)
  if (sc.versions.length < 2) throw new Error('A photo keeps at least one version')
  const key = String(vid)
  if (!sc.versions.some((v) => v.id === key)) throw new Error('No such version')
  const rest = sc.versions.filter((v) => v.id !== key)
  const next = { ...sc, versions: rest, active: sc.active === key ? rest[0]!.id : sc.active }
  await save(id, next)
  return { versions: versionsOf(next), state: stateOf(id, next) }
}

/** Every version with its export name: null for a photo's single unnamed edit (exports as <name>_edit). */
export async function versionRecipes(id: number): Promise<{ name: string | null; recipe: Recipe }[]> {
  const sc = await load(id)
  const single = sc.versions.length === 1 && sc.versions[0]!.name === 'Edit'
  return sc.versions.map((v) => ({ name: single ? null : v.name, recipe: sanitize(v.recipe) }))
}

/** The active version's name, or null while the photo has just its one unnamed edit. */
export async function activeName(id: number): Promise<string | null> {
  const sc = await load(id)
  const v = active(sc)
  return sc.versions.length === 1 && v.name === 'Edit' ? null : v.name
}

/** Which of these photos have an edit (reads sidecars as needed). */
export async function edited(ids: number[]): Promise<number[]> {
  const out: number[] = []
  await Promise.all(
    ids.map(async (id) => {
      try {
        if (isEdited(active(await load(id)).recipe)) out.push(id)
      } catch {
        /* unreadable: not edited */
      }
    })
  )
  return out.sort((a, b) => a - b)
}

/** Forget cached sidecars (another app may have changed them). */
export function forget(id?: number): void {
  if (id === undefined) cache.clear()
  else cache.delete(id)
}
