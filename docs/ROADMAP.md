# Roadmap

A standalone photo editor that grew out of ShotDrop's Edit mode. It runs as a **static website** (GitHub Pages or nxs)
where the user's browser does all the work, and as a **downloadable Electron app** that adds what browsers can't do
(FTP/SFTP, rclone, real file paths).

ShotDrop stays the shooting pipeline: tether/FTP ingest, culling, sync. This repo becomes the home of the editor. ShotDrop's
own Edit mode gets fixes only from now on, and later uses this repo's packages instead of its own copy.

## How the two stay in sync

- **Data:** the sidecar file `_edits/<photo>.json` next to each original (see `packages/sources/src/sidecar.ts`). Both apps read
  and write it, so an edit made in one shows up in the other, whichever folder (local, Drive, ShotDrop) the photos are in.
- **Code:** `packages/grade` (recipe, looks, shaders) is the only copy of the grading maths going forward. ShotDrop moves to
  it in phase 6.

## Phase 0: scaffold ✅

- [x] npm workspaces: `packages/grade`, `packages/sources`, `apps/web`, `apps/desktop`
- [x] `grade.ts`, `looks.ts`, `gl.ts` copied from ShotDrop `feat/edit-mode` @ `4e1464d`
- [x] `PhotoSource` interface + sidecar v1 format
- [x] Open photos: file picker (a phone's photo library and camera via `accept="image/*"`), drag and drop (browser and Electron)
- [x] Open a local folder (File System Access API: Chrome/Edge, Electron), or drop a folder onto the window
- [x] Gallery with folders and breadcrumbs, full-size viewer with previous/next
- [x] Electron shell (sandboxed, context-isolated), `pathForFile` bridge, electron-builder targets for Windows/macOS/Linux

## Phase 1: the editor, for JPEG/PNG

Port ShotDrop's `Edit.tsx` and `components/edit/*` onto `PhotoSource`, replacing ShotDrop's `Shot`/`api` with the source and a
local editing session.

- [ ] GPU live preview (`gl.ts`) in the viewer
- [ ] **Develop:** exposure, temp/tint, contrast, highlights/shadows/whites/blacks, vibrance/saturation
- [ ] Tone curve, HSL per band, colour-grade wheels (shadows/mids/highlights + balance)
- [ ] Sharpen, clarity, glow, vignette (amount/midpoint/feather), tonal focus
- [ ] **New: crop, straighten, rotate, flip.** ShotDrop never had these.
- [ ] Before/after (Eye), zoom + minimap, histogram, filmstrip, undo/redo, keyboard shortcuts, copy/paste recipe
- [ ] Looks (about 30 built in) with Strength, tones and Colour pop; saved presets; auto grade
- [ ] Versions per photo (create, switch, rename, delete)
- [ ] Save the recipe to the sidecar (debounced), reload it on open, handle "changed elsewhere" (compare `updatedAt`, offer reload or keep)
- [ ] **Export through the GPU:** full-resolution render, tiled above the GPU's max texture size (8192px on many GPUs),
      encoded in a worker (OffscreenCanvas `convertToBlob` for JPEG; a small TIFF writer for 16-bit). Saved to `Edited/` or downloaded.
      Replaces ShotDrop's separate CPU/`sharp` path, so there's one pipeline instead of two.
- [ ] Sidecars for picked files persist in IndexedDB (keyed by name + size + mtime)

## Phase 2: RAW in the browser

- [ ] Compile `native/shotdrop-raw` (Rust) to WASM with `wasm-pack`, decoding in a Web Worker
- [ ] Show the embedded JPEG preview straight away, then swap in the decoded image
- [ ] Half-size working image for editing; full decode only for export
- [ ] Half-float buffers (a 45MP image is about 360MB, against about 720MB at full float)
- [ ] EXIF (camera, lens, exposure, orientation, as-shot white balance) in a worker
- [ ] HEIC/HEIF decode (iPhone photos) outside Safari
- [ ] Threads: decide how to get cross-origin isolation without breaking sign-in (see ARCHITECTURE.md). Single-threaded works, only slower.

## Phase 3: sources

Browser (website and desktop):
- [ ] **Google Drive:** sign in with Google, browse folders, thumbnails from Drive, read originals, write `_edits/` and `Edited/`
- [ ] **Dropbox:** same, using the existing Dropbox app key (PKCE, no secret)
- [ ] **ShotDrop live:** connect to a running ShotDrop (pairing code, its HTTP API), see new frames arrive, edits sync both ways
- [ ] Recent sources list (folder handles and tokens kept in IndexedDB)
- [ ] Settings and presets synced through Google Drive's hidden app-data folder, so no backend is needed

Desktop only (Node, in the main process behind a narrow preload API):
- [ ] **FTP / FTPS** (`basic-ftp`) and **SFTP** (`ssh2-sftp-client`)
- [ ] **rclone** remotes (reuse ShotDrop's rclone approach)
- [ ] Credentials in the OS keychain via Electron `safeStorage`
- [ ] Save copies next to dropped files using their real path

Optional, website:
- [ ] Byte relay on nxs so the website can reach FTP/SFTP (WebSocket to TCP). Only moves bytes, no image work.
      Needs auth and an allowlist so it can't be used as an open proxy. See SOURCES.md.

## Phase 4: AI

- [ ] Bring-your-own key (Anthropic, Nous), stored in IndexedDB, calls made straight from the browser
- [ ] Assistant chat: edit / refine / suggest / retouch, AI looks, quick-prompt chips, model picker
- [ ] Pins: point at places on the photo and comment
- [ ] Optional proxy on nxs for users without a key (rate limits, your key server-side)

## Phase 5: retouch, batch, extras

- [ ] Local tools: radial adjustments, heal/fill spots (oval), dodge/burn strokes
- [ ] Batch: apply or match a recipe across a selection; batch export queue in workers with progress and cancel
- [ ] Export versions; `.cube` LUT export
- [ ] Star ratings and pick flags read from and written to XMP, shown in the gallery (no culling workflow, which stays in ShotDrop)
- [ ] Optional Lightroom-compatible XMP alongside the sidecar (ShotDrop's `core/xmp.ts` maps the shared fields)

## Phase 6: ShotDrop integration

- [ ] ShotDrop reads and writes `_edits/` sidecars as the record, with SQLite as a cache
- [ ] ShotDrop serves the editor's HTTP needs: CORS for the editor's origins, pairing, https through its tunnel for LAN/remote use
- [ ] Publish `@shotlab/grade` (and the editor UI package) to GitHub Packages; ShotDrop's Edit mode uses them and drops its copy

## Phase 7: video

- [ ] WebCodecs decode, grading each frame through `gl.ts`, WebCodecs encode, MP4 muxing, all in the browser and hardware-accelerated
- [ ] Keyframes (ShotDrop's VideoBar), video export
- [ ] ffmpeg.wasm only as a fallback for codecs WebCodecs can't decode (e.g. ProRes)

## Phase 8: ship

- [ ] GitHub Actions: typecheck + build on every push; deploy `apps/web` to GitHub Pages
- [ ] nxs deployment (static files, plus proper COOP/COEP headers once threads are in)
- [ ] Installable PWA, so the site works offline once loaded
- [ ] Electron releases: signed Windows installer + portable, macOS dmg (notarised), Linux AppImage; auto-update

## Not coming across from ShotDrop

FTP server ingest, PTP tethering, culling workflow, blink detection, sessions, cloud sync and the tunnel stay in ShotDrop.
