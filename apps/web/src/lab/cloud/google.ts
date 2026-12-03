/**
 * Google sign-in for Drive, entirely in the browser: Google Identity Services' token client (a popup), no server and
 * no client secret. Needs VITE_GOOGLE_CLIENT_ID: an OAuth client of type "Web application" whose authorised
 * JavaScript origins include this site (docs/SOURCES.md).
 *
 * Two modes:
 * - **picker** (the public one): the drive.file scope (non-sensitive). Users choose a folder or photos in Google's own
 *   Picker, and ShotLab sees only those and what it creates. On when the build has VITE_GOOGLE_API_KEY.
 * - **full**: the whole-Drive scope (restricted), browsing all of Drive inside ShotLab. Only for test users of the
 *   Google app; on when the build has no API key, on the dev server, or chosen with `?drive=full` (`?drive=picker` switches back).
 */

export const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive'
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

export const googleClientId: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
const apiKey: string = import.meta.env.VITE_GOOGLE_API_KEY ?? ''
// The Picker's app id is the Cloud project number, which is the first part of the client id.
const appId: string = import.meta.env.VITE_GOOGLE_APP_ID || googleClientId.split('-')[0] || ''
export const googleConfigured = (): boolean => !!googleClientId

const MODE_KEY = 'shotlab.google.mode'
;(() => {
  try {
    const want = new URLSearchParams(location.search).get('drive')
    if (want === 'full' || want === 'picker') localStorage.setItem(MODE_KEY, want)
  } catch {
    /* no storage: default mode */
  }
})()

export type DriveMode = 'picker' | 'full'
export function driveMode(): DriveMode {
  if (!apiKey) return 'full'
  // Dev server (and the desktop app run against it): full Drive unless `?drive=picker` was chosen.
  const fallback: DriveMode = import.meta.env.DEV ? 'full' : 'picker'
  try {
    const m = localStorage.getItem(MODE_KEY)
    return m === 'full' || m === 'picker' ? m : fallback
  } catch {
    return fallback
  }
}
const scopeFor = (m: DriveMode): string => (m === 'picker' ? DRIVE_FILE_SCOPE : DRIVE_FULL_SCOPE)

interface TokenResponse {
  access_token?: string
  expires_in?: number
  scope?: string
  error?: string
  error_description?: string
}
interface TokenClient {
  requestAccessToken(o?: { prompt?: string }): void
}
interface PickerDoc {
  id: string
  name: string
  mimeType: string
  sizeBytes?: number
  lastEditedUtc?: number
}
/* The bits of the Picker API used here (https://developers.google.com/drive/picker/reference). */
interface PickerNs {
  ViewId: { DOCS: string }
  Feature: { MULTISELECT_ENABLED: string; SUPPORT_DRIVES: string }
  Action: { PICKED: string; CANCEL: string }
  DocsView: new (viewId?: string) => { setIncludeFolders(b: boolean): unknown; setSelectFolderEnabled(b: boolean): unknown; setMode(m: string): unknown }
  DocsViewMode: { GRID: string; LIST: string }
  PickerBuilder: new () => PickerBuilder
}
interface PickerBuilder {
  addView(v: unknown): PickerBuilder
  enableFeature(f: string): PickerBuilder
  setOAuthToken(t: string): PickerBuilder
  setDeveloperKey(k: string): PickerBuilder
  setAppId(a: string): PickerBuilder
  setTitle(t: string): PickerBuilder
  setCallback(cb: (d: { action: string; docs?: PickerDoc[] }) => void): PickerBuilder
  build(): { setVisible(b: boolean): void; dispose(): void }
}
declare global {
  interface Window {
    google?: {
      accounts: { oauth2: { initTokenClient(c: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string; message?: string }) => void }): TokenClient; revoke(token: string, done?: () => void): void } }
      picker?: PickerNs
    }
    gapi?: { load(lib: string, cb: { callback: () => void; onerror: () => void }): void }
  }
}

const scripts = new Map<string, Promise<void>>()
function loadScript(src: string, ready: () => boolean, what: string): Promise<void> {
  let p = scripts.get(src)
  if (!p) {
    p = new Promise((resolve, reject) => {
      if (ready()) return resolve()
      const s = document.createElement('script')
      s.src = src
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => {
        scripts.delete(src)
        reject(new Error(`Couldn't load ${what} (offline, or blocked by an extension?)`))
      }
      document.head.append(s)
    })
    scripts.set(src, p)
  }
  return p
}
const loadGis = (): Promise<void> => loadScript('https://accounts.google.com/gsi/client', () => !!window.google?.accounts?.oauth2, 'Google sign-in')

// The access token survives reloads until it expires (~1 h), so reloading doesn't mean signing in again. It's a
// short-lived bearer token for Drive only (no refresh token, no password); it's dropped on sign-out or expiry.
const KEY = 'shotlab.google.token'
type Token = { value: string; expires: number; scope?: string }
let token: Token | null = (() => {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Token | null
    return t && t.expires > Date.now() + 60_000 ? t : null
  } catch {
    return null
  }
})()
const remember = (t: Token | null): void => {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t))
    else localStorage.removeItem(KEY)
  } catch {
    /* not remembered: sign in after a reload */
  }
}
// A token from the other mode doesn't count (tokens saved before modes existed were full Drive).
const usable = (t: Token | null): t is Token => !!t && t.expires > Date.now() + 60_000 && (t.scope ?? DRIVE_FULL_SCOPE) === scopeFor(driveMode())

/** Whether a Drive token is at hand without a popup. */
export const googleSignedIn = (): boolean => usable(token)

/** A valid access token: the current one, else a sign-in popup (call from a click, or browsers block the popup). */
export async function googleToken(interactive = true): Promise<string> {
  if (usable(token)) return token.value
  if (!googleClientId) throw new Error('Google Drive isn’t set up: this build has no Google client ID (VITE_GOOGLE_CLIENT_ID, see docs/SOURCES.md).')
  if (!interactive) throw new Error('Google sign-in expired. Open Google Drive again to reconnect.')
  await loadGis()
  const scope = scopeFor(driveMode())
  return new Promise((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: googleClientId,
      scope,
      callback: (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error_description || r.error || 'Google sign-in failed'))
        token = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000, scope }
        remember(token)
        resolve(r.access_token)
      },
      error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'Google sign-in was closed.' : e.message || 'Google sign-in failed'))
    })
    // '' = only show Google's screens if needed (after the first consent it usually closes by itself)
    client.requestAccessToken({ prompt: localStorage.getItem(KEY + '.used') ? '' : 'select_account' })
    try {
      localStorage.setItem(KEY + '.used', '1')
    } catch {
      /* fine */
    }
  })
}

export function googleSignOut(): void {
  if (token && window.google) window.google.accounts.oauth2.revoke(token.value)
  token = null
  remember(null)
}

const FOLDER = 'application/vnd.google-apps.folder'
export type DrivePick = { folder: { id: string; name: string } } | { files: { id: string; name: string; mimeType: string; size?: number; modified?: number }[] } | null

let picker: Promise<PickerNs> | null = null
function loadPicker(): Promise<PickerNs> {
  picker ??= loadScript('https://apis.google.com/js/api.js', () => !!window.gapi, 'the Google Picker')
    .then(() => new Promise<PickerNs>((resolve, reject) => window.gapi!.load('picker', { callback: () => resolve(window.google!.picker!), onerror: () => reject(new Error("Couldn't load the Google Picker")) })))
    .catch((e: unknown) => {
      picker = null
      throw e
    })
  return picker
}

/**
 * Google's Picker: choose one or more photos (read-only). Null when cancelled. Picking is what grants ShotLab access under
 * drive.file, so this is the only way in. Folders can be opened to find photos but not picked: under drive.file a picked
 * folder grants writing into it, not reading the photos already there, so browsing it listed nothing (checked Dec 2026).
 */
export async function pickFromDrive(): Promise<DrivePick> {
  const [t, P] = await Promise.all([googleToken(true), loadPicker()])
  return new Promise((resolve) => {
    const view = new P.DocsView(P.ViewId.DOCS)
    view.setIncludeFolders(true)
    view.setSelectFolderEnabled(false)
    view.setMode(P.DocsViewMode.GRID)
    const p = new P.PickerBuilder()
      .addView(view)
      .enableFeature(P.Feature.MULTISELECT_ENABLED)
      .enableFeature(P.Feature.SUPPORT_DRIVES)
      .setOAuthToken(t)
      .setDeveloperKey(apiKey)
      .setAppId(appId)
      .setTitle('Choose photos to edit: open folders to find them, Shift or Ctrl to select many')
      .setCallback((d) => {
        if (d.action === P.Action.CANCEL) {
          p.dispose()
          return resolve(null)
        }
        if (d.action !== P.Action.PICKED || !d.docs?.length) return
        p.dispose()
        const folder = d.docs.find((x) => x.mimeType === FOLDER)
        if (folder) return resolve({ folder: { id: folder.id, name: folder.name } })
        resolve({ files: d.docs.map((x) => ({ id: x.id, name: x.name, mimeType: x.mimeType, size: x.sizeBytes, modified: x.lastEditedUtc })) })
      })
      .build()
    p.setVisible(true)
  })
}
