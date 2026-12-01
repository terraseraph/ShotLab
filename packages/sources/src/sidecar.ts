import type { Recipe, RecipeMeta } from '@shotlab/grade'

/**
 * The edit record that travels with a photo: `_edits/<photo name>.json` next to the original.
 * This is the contract between this editor and ShotDrop: both read and write it, so an edit made in one shows up in
 * the other. Keep changes additive; bump `version` only for breaking changes and keep a reader for the old one.
 */
export interface Sidecar {
  format: 'shotlab/recipe'
  version: 1
  /** Identifies the original, so a renamed or replaced file is not given someone else's edit. */
  file: { name: string; size?: number; modified?: number }
  /** The version shown and exported by default. */
  active: string
  versions: SidecarVersion[]
  updatedAt: number
  /** Which app wrote it last, e.g. "shotlab/0.1.0 web" or "shotdrop/0.1.0". */
  writer: string
}

export interface SidecarVersion {
  id: string
  name: string
  recipe: Recipe
  meta?: RecipeMeta
}

export const SIDECAR_DIR = '_edits'
export const EDITED_DIR = 'Edited'

export function sidecarName(photoName: string): string {
  return `${photoName}.json`
}

export function newSidecar(file: Sidecar['file'], recipe: Recipe, writer: string): Sidecar {
  const id = 'v1'
  return { format: 'shotlab/recipe', version: 1, file, active: id, versions: [{ id, name: 'Original edit', recipe }], updatedAt: Date.now(), writer }
}

/** Parse untrusted JSON (it comes from shared folders); returns null for anything that isn't a v1 sidecar. */
export function parseSidecar(text: string): Sidecar | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const s = v as Partial<Sidecar>
  if (s.format !== 'shotlab/recipe' || s.version !== 1 || !Array.isArray(s.versions) || typeof s.active !== 'string') return null
  if (!s.versions.every((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && x.recipe && typeof x.recipe === 'object')) return null
  return s as Sidecar
}
