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

## RAW pipeline

```
file bytes ──► raw-worker (WebAssembly: native/shotlab-raw)
                 open      RAWmakase reads make/model, WB, colour matrix, CFA, orientation
                 preview   the embedded JPEG (thumbnails)
                 develop   levels → as-shot WB (min-normalised, clipped) → demosaic → rgb_cam → linear sRGB u16 → orient
                           half: bin each CFA cell (phones: 2048 px working image)   full: Malvar–He–Cutler / neighbour average (export)
           ──► decode.ts   shrink to the working size, `workEdge()` (box filter, linear light) → SDW2 → GPU
```

**Working image ('SDW2').** u32 width, height, raw flag, f32 `headroom`, u32 `space` (0 = linear sRGB, 1 = linear Rec.2020), then u16 LE linear RGB where 65535 stands for `headroom`. The old 'SDW1' (16-byte header) still parses as headroom 1.
`parseWorking` multiplies by the headroom when it builds the half floats (a power of two, so exact); `Linear16.headroom`
(default 1) carries it through shrink, crop, AI blend and tiles. Headroom is **per photo**: a RAW develops at 4 (values up to
two stops above white, clipped channels rebuilt) when it has no edits or all of them carry the recipe's `pipeline: 2` stamp
(`edits.headroomOf`; the stamp is set on a RAW's first save and never copied by presets, looks or pastes); a RAW with older
edits, and every JPEG / PNG / HEIC, stays at 1, so those look exactly as before. The working-image cache and the AI Denoise
results are keyed by headroom.
Working size: `workEdge()` (lab/device.ts) is 3072 px on desktops (RAW fully demosaiced then box-shrunk: ~2-3x the develop
time of binning, 1.8-3.6 s for 21 MP, but cleaner and less aliased) and 2048 px on phones, touch devices, under 8 GB, or
once a full develop took over 2.5 s (then back to binning). Blur sigmas, NR reach and grain are fractions of the long edge,
so the two sizes look alike. Desktops keep 4 cached working images, phones 3. In the grade, with headroom above 1 the shoulder after the gains is `headroomShoulder`
(identity to a knee of 0.8 that Highlights below 0 pulls down to 0.4; maps the largest value, headroom x the largest gain, to
white); before it, rebuilt colour above white is pulled toward its luminance (`HI_NEUTRAL`: a clipped window would otherwise
come out pink); display readers (stats, mask grids, segmenter, match colour) clamp to 1.

**Wide gamut (`space`).** A photo with headroom (a RAW on the new pipeline) is also Rec.2020: one flag tells the decoder both
(`set_headroom` + `set_space(1)`, which folds sRGB -> Rec.2020 into the colour matrix; `decode.spaceOf` derives it from headroom,
so every cache keyed by headroom is keyed by space; the AI cache key got a `w` so older sRGB results are not reused).
`parseWorking` converts Rec.2020 -> linear sRGB **once, unclipped** (negative = outside sRGB; half floats hold them), so the
GPU stages, blurs and display readers all see sRGB terms (the readers clamp at 0). In the grade pass a pixel with a negative
channel is moved toward its own luminance until none is (`kw` = chroma kept, floor `WIDE_KMIN`), the unchanged stages run, and
`1 / kw` of chroma is put back about the result's luminance, so the pass output (float targets, only for wide images) may leave
0..1. The final pass ends in `outGamut` instead of a clip: for a wide image anything outside 0..1 moves toward its own grey (hue
and lightness kept; in-range colours identical), and on a P3 canvas or P3 export the colour is first converted to P3 primaries.
`grade.ts` mirrors it (`Prepared.wide`, `gamutFit`); `looks-gamut.test.ts` checks every look through that path. Decoder output
stays sRGB (`set_space(0)`, byte-identical to before) for JPEG/PNG/HEIC and old RAW edits. HDR display output is not done.

The develop deliberately reproduces ShotDrop's `dcraw_emu -4 -o 1 -w [-h]` output so recipes look the same in both apps
(`BASE_RAW` in `packages/grade` assumes that scale). `scripts/raw-check.mjs` measures the match.

## Tiled export

`apps/web/src/lab/tiles.ts` with `GradeGL.setTile` / `captureWholeBlur`. Used automatically when the source or output is
bigger than `MAX_TEXTURE_SIZE` / render limits, or a single pass would need more GPU memory than the budget (a quarter of
`navigator.deviceMemory`, at most 1.5 GB; 512 MB when unknown); or always when forced (Export > Render in tiles).

- Output is cut into tiles (default 2048 px; smaller when forced, to test). Each tile reads the source area its corners
  map to through the geometry, plus an 18 px apron for the sharpen blur, plus the source of any heal spot that reaches it.
- `uTile` (source tile in the whole photo) and `uOutTile` (canvas in the whole output) keep radials, spots, the dodge &
  burn mask, crop and vignette in whole-photo coordinates.
- Clarity and glow use one large blur of the whole photo at preview size, shared by all tiles.
- Stitched into one RGBA buffer, then encoded: canvas JPEG when the browser allows a canvas that big, else the strip
  encoder (`lab/jpeg.ts`, baseline 4:4:4); TIFF at any size.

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
- FTP/SFTP passwords: desktop only, encrypted with Electron `safeStorage`, kept in the main process and never sent to the page (see SOURCES.md).
- Because XSS could read browser storage: no third-party scripts beyond the sign-in SDKs, a strict Content-Security-Policy,
  and no rendering of HTML from photo metadata or sidecars (they come from shared folders, so treat them as untrusted).

## Sidecar contract

See `packages/sources/src/sidecar.ts`. Rules:
- Originals are never modified. Output goes to `_edits/` (recipes) and `Edited/` (copies) next to them.
- Additive changes only within `version: 1`. A breaking change bumps the version, and readers keep the old parser.
- Sidecars are untrusted input: parse defensively and clamp every recipe value (`sanitize` in `packages/grade`).
