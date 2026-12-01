// The editor UI (components/Edit.tsx and components/edit/*) is shared with ShotDrop and speaks ShotDrop's `Shot` type.
// `@shared/types` points here (see vite.config.ts / tsconfig.json). Kept field-compatible with ShotDrop's
// src/shared/types.ts so those files stay byte-for-byte diffable; fields ShotLab doesn't know are null.

export type Flag = -1 | 0 | 1 // reject | none | pick
export type Label = 'red' | 'yellow' | 'green' | 'blue' | 'purple' | null
export type FileKind = 'jpeg' | 'heif' | 'raw' | 'video' | 'sidecar' | 'edit' | 'other'
export type SyncStatus = 'pending' | 'running' | 'done' | 'error'

export interface ShotFile {
  id: number
  name: string
  kind: FileKind
  size: number
}

export interface Shot {
  id: number
  session: string
  name: string
  capturedAt: number
  importedAt: number
  camera: string | null
  lens: string | null
  iso: number | null
  shutter: string | null
  aperture: number | null
  focalLength: number | null
  width: number | null
  height: number | null
  rating: number
  flag: Flag
  label: Label
  source: string | null
  hasPreview: boolean
  histogram: number[] | null
  clipped: number | null
  dark: number | null
  sharpness: number | null
  hash: string | null
  faces: number | null
  blink: number | null
  files: ShotFile[]
  edits: ShotFile[]
  sync: Record<string, SyncStatus>
}

export interface ShotPatch {
  rating?: number
  flag?: Flag
  label?: Label
}
