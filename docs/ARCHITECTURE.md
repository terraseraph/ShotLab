# Architecture

## Layout

```
packages/grade     Recipe model, looks, CPU maths, WebGL2 preview (gl.ts). No framework or Node imports.
packages/sources   PhotoSource interface, sidecar format, browser sources (picked files, local folders).
apps/web           Vite + React app. This is the product: hosted as static files, and loaded by the desktop app.
apps/desktop       Electron shell: loads apps/web, adds Node-only sources through a small preload API.
```

The web app is the whole editor. The desktop app adds no editing features, only access to places a browser can't reach.

## All the work happens in the user's browser

The server only hands out static files. Nothing is uploaded and no image work runs on a server.

| Job | Where | Notes |
|---|---|---|
| Live preview | GPU, WebGL2 (`gl.ts`) | Same engine as Electron, so the same speed as ShotDrop |
| RAW decode | WASM in a Web Worker (`shotdrop-raw`) | About 1.5–2× native; embedded preview shown first |
| Export | GPU render, tiled; encoder in a worker | One pipeline for preview and export |
| Video | WebCodecs + WebGL | Hardware decode/encode; no server ffmpeg |
| Drive / Dropbox | Their HTTP APIs, called from the browser | Tokens in IndexedDB |
| AI | Provider API, called from the browser with the user's key | Optional proxy later |
| FTP / SFTP | Desktop app (Node), or an optional byte relay | Browsers can't open raw TCP sockets |

## Why FTP and SFTP need the desktop app or a relay

Pages can only use HTTP(S), WebSocket, WebRTC and WebTransport. FTP and SFTP need a raw TCP connection (SFTP runs over SSH),
which browsers don't allow pages to open. So:

- **Desktop app:** Node opens the connection directly. Full speed, credentials in the OS keychain.
- **Website:** a relay on nxs bridges WebSocket to TCP. It only moves bytes, but it does see the credentials and (for
  plain FTP) the data, so it needs authentication, an allowlist of hosts and rate limits so it can't be used as an open proxy.

## Threads vs sign-in popups

Threaded WASM (the fast RAW decode) needs `SharedArrayBuffer`, which needs the page to be cross-origin isolated:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp   (or credentialless)
```

The trouble: `COOP: same-origin` cuts the link between the page and OAuth **popups**, which is how Google's and Dropbox's
standard sign-in libraries work. Options, to settle in phase 2/3:

1. **Redirect sign-in** instead of popups (the page navigates to Google/Dropbox and back). Works under isolation.
   - Dropbox: PKCE + redirect, no secret, gives a refresh token. 
   - Google: a "Web application" client's code exchange needs the client secret, so either use the token (implicit) redirect
     flow (no refresh token; silently renewed about hourly) or add a tiny token-exchange endpoint on nxs.
2. **Isolate only the decoder:** run threaded decode in a cross-origin-isolated iframe on its own path, and keep the main page
   un-isolated for sign-in.
3. **No threads:** single-threaded WASM, which is simpler and about 2–3× slower on big RAWs.

Hosting notes: GitHub Pages can't set custom headers (use `coi-serviceworker` to add them); nxs can send them directly.
Under COEP, cross-origin images (e.g. Drive thumbnails) must be fetched with CORS as blobs rather than put in an `<img>` directly.

## Memory budget

A 45MP RAW as linear RGBA float32 is about 720MB. To keep tabs (and phones) alive:
- edit on a half-size working image (as ShotDrop does), with full resolution only for export
- store linear data as half-float (16-bit)
- tile the export render, which also gets around the GPU's maximum texture size

## Credentials

- Drive / Dropbox: short-lived access tokens (+ Dropbox refresh token) in IndexedDB, scoped as narrowly as possible. No passwords.
- AI keys: IndexedDB, used only for direct calls to the provider.
- FTP/SFTP passwords: desktop only, encrypted with Electron `safeStorage`.
- Because XSS could read browser storage: no third-party scripts beyond the sign-in SDKs, a strict Content-Security-Policy,
  and no rendering of HTML from photo metadata or sidecars (they come from shared folders, so treat them as untrusted).

## Sidecar contract

See `packages/sources/src/sidecar.ts`. Rules:
- Originals are never modified. Output goes to `_edits/` (recipes) and `Edited/` (copies) next to them.
- Additive changes only within `version: 1`. A breaking change bumps the version, and readers keep the old parser.
- Sidecars are untrusted input: parse defensively and clamp every recipe value (`sanitize` in `packages/grade`).
