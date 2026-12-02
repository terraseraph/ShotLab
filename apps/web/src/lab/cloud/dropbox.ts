/**
 * Dropbox sign-in, entirely in the browser: OAuth 2 authorization code + PKCE (no client secret), in a popup like the
 * Google one. Needs VITE_DROPBOX_APP_KEY (docs/SOURCES.md has the redirect URI and scopes to register).
 *
 * The popup is sent back to the app's own root URL (`origin + BASE_URL`, which is what the Dropbox App Console must
 * list), so it works on any host without a server route. That page loads the app, spots `?code=&state=` below, hands
 * them to the opener over a BroadcastChannel (same origin; works even if Dropbox's COOP header cut `window.opener`)
 * and closes. The opener does the token exchange, since only it holds the PKCE verifier.
 *
 * `token_access_type=offline` gives a long-lived refresh token, kept in IndexedDB; short-lived access tokens are
 * renewed silently from it, so sign-in is a one-off per browser.
 */
import { idb } from '../idb'

export const dropboxAppKey: string = import.meta.env.VITE_DROPBOX_APP_KEY ?? ''
export const dropboxConfigured = (): boolean => !!dropboxAppKey

const STATE_PREFIX = 'shotlab-dbx.'
const CHANNEL = 'shotlab-dropbox'
const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token'
const redirectUri = (): string => location.origin + import.meta.env.BASE_URL
const b64url = (b: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// In the popup that Dropbox sent back: pass the result on and close.
;(() => {
  try {
    const q = new URLSearchParams(location.search)
    const state = q.get('state') ?? ''
    if (!state.startsWith(STATE_PREFIX) || !(q.has('code') || q.has('error'))) return
    const ch = new BroadcastChannel(CHANNEL)
    ch.postMessage({ state, code: q.get('code'), error: q.get('error_description') || q.get('error') })
    ch.close()
    window.close()
    history.replaceState(null, '', import.meta.env.BASE_URL) // not a script-opened window: it can't close, so show the app
  } catch {
    /* not a Dropbox return */
  }
})()

type Stored = { refresh: string }
const KEY = 'dropbox.token'
let access: { value: string; expires: number } | null = null
let refreshing: Promise<string> | null = null

async function exchange(params: Record<string, string>): Promise<string> {
  const res = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: dropboxAppKey, ...params }) })
  const r = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string }
  if (!res.ok || !r.access_token) {
    // a refresh token that Dropbox no longer accepts (revoked, app unlinked) must not be retried forever
    if (params.grant_type === 'refresh_token' && r.error === 'invalid_grant') await idb.del(KEY)
    throw new Error(`Dropbox sign-in failed: ${r.error_description || r.error || res.status}`)
  }
  access = { value: r.access_token, expires: Date.now() + (r.expires_in ?? 14400) * 1000 }
  if (r.refresh_token) await idb.set(KEY, { refresh: r.refresh_token } satisfies Stored)
  return r.access_token
}

async function signIn(): Promise<string> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)))
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  const state = STATE_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(12)))
  const url =
    'https://www.dropbox.com/oauth2/authorize?' +
    new URLSearchParams({ client_id: dropboxAppKey, response_type: 'code', redirect_uri: redirectUri(), code_challenge: challenge, code_challenge_method: 'S256', token_access_type: 'offline', state })
  const ch = new BroadcastChannel(CHANNEL)
  const result = new Promise<{ code: string }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Dropbox sign-in timed out.')), 5 * 60_000)
    ch.onmessage = (e: MessageEvent<{ state: string; code: string | null; error: string | null }>) => {
      if (e.data.state !== state) return
      clearTimeout(timer)
      if (e.data.code) resolve({ code: e.data.code })
      else reject(new Error(`Dropbox sign-in failed: ${e.data.error ?? 'no code'}`))
    }
    if (!window.open(url, 'shotlab-dropbox', 'popup,width=520,height=720')) {
      clearTimeout(timer)
      reject(new Error('The browser blocked the Dropbox sign-in popup. Allow popups for this site and try again.'))
    }
  })
  try {
    const { code } = await result
    return await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri() })
  } finally {
    ch.close()
  }
}

/** A valid access token: the current one, else a silent refresh, else (when `interactive`, from a click) the popup. */
export async function dropboxToken(interactive = true): Promise<string> {
  if (access && access.expires > Date.now() + 60_000) return access.value
  if (!dropboxAppKey) throw new Error('Dropbox isn’t set up: this build has no app key (VITE_DROPBOX_APP_KEY, see docs/SOURCES.md).')
  const saved = await idb.get<Stored>(KEY)
  if (saved?.refresh) {
    try {
      // one refresh at a time: the gallery fires many requests at once
      refreshing ??= exchange({ grant_type: 'refresh_token', refresh_token: saved.refresh }).finally(() => (refreshing = null))
      return await refreshing
    } catch (e) {
      if (!interactive) throw e
    }
  }
  if (!interactive) throw new Error('Dropbox sign-in expired. Open Dropbox again to reconnect.')
  return signIn()
}

export async function dropboxSignOut(): Promise<void> {
  const t = access?.value
  access = null
  await idb.del(KEY)
  if (t) void fetch('https://api.dropboxapi.com/2/auth/token/revoke', { method: 'POST', headers: { Authorization: `Bearer ${t}` } }).catch(() => undefined)
}
