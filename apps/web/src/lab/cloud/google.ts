/**
 * Google sign-in for Drive, entirely in the browser: Google Identity Services' token client (a popup), no server and
 * no client secret. Tokens last about an hour and live in memory only. Needs VITE_GOOGLE_CLIENT_ID: an OAuth client of
 * type "Web application" whose authorised JavaScript origins include this site (docs/SOURCES.md).
 */

/** Full Drive (browse everything, save into any folder). A restricted scope: fine while the Google app is in
 *  "Testing" with named test users; a public launch moves to drive.file + the Google Picker (docs/SOURCES.md). */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'

export const googleClientId: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
export const googleConfigured = (): boolean => !!googleClientId

interface TokenResponse {
  access_token?: string
  expires_in?: number
  error?: string
  error_description?: string
}
interface TokenClient {
  requestAccessToken(o?: { prompt?: string }): void
}
declare global {
  interface Window {
    google?: { accounts: { oauth2: { initTokenClient(c: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string; message?: string }) => void }): TokenClient; revoke(token: string, done?: () => void): void } } }
  }
}

let script: Promise<void> | null = null
function loadGis(): Promise<void> {
  script ??= new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve()
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      script = null
      reject(new Error("Couldn't load Google sign-in (offline, or blocked by an extension?)"))
    }
    document.head.append(s)
  })
  return script
}

// The access token survives reloads until it expires (~1 h), so reloading doesn't mean signing in again. It's a
// short-lived bearer token for Drive only (no refresh token, no password); it's dropped on sign-out or expiry.
const KEY = 'shotlab.google.token'
let token: { value: string; expires: number } | null = (() => {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { value: string; expires: number } | null
    return t && t.expires > Date.now() + 60_000 ? t : null
  } catch {
    return null
  }
})()
const remember = (t: typeof token): void => {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t))
    else localStorage.removeItem(KEY)
  } catch {
    /* not remembered: sign in after a reload */
  }
}

/** Whether a Drive token is at hand without a popup. */
export const googleSignedIn = (): boolean => !!token && token.expires > Date.now() + 60_000

/** A valid access token: the current one, else a sign-in popup (call from a click, or browsers block the popup). */
export async function googleToken(interactive = true): Promise<string> {
  if (token && token.expires > Date.now() + 60_000) return token.value
  if (!googleClientId) throw new Error('Google Drive isn’t set up: this build has no Google client ID (VITE_GOOGLE_CLIENT_ID, see docs/SOURCES.md).')
  if (!interactive) throw new Error('Google sign-in expired. Open Google Drive again to reconnect.')
  await loadGis()
  return new Promise((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: googleClientId,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) return reject(new Error(r.error_description || r.error || 'Google sign-in failed'))
        token = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 }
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
