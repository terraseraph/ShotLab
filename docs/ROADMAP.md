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

## Phase 1: the editor, for JPEG/PNG ✅

ShotDrop's `Edit.tsx` and `components/edit/*` are copied in with ShotDrop's folder layout and import paths (`@shared/*` is
aliased to `packages/grade` and `src/shot.ts`), so they stay diffable against ShotDrop. `src/api.ts` gives them the same `api`
they expect, backed by the open `PhotoSource` and `src/lab/*` instead of ShotDrop's server. ShotLab-only changes in those
files are marked `ShotLab`.

- [x] GPU live preview (`gl.ts`), working image decoded in the browser (2048px, linear 16-bit, like ShotDrop's)
- [x] **Develop:** exposure, temp/tint, contrast, highlights/shadows/whites/blacks, vibrance/saturation
- [x] Tone curve, HSL per band, colour-grade wheels (shadows/mids/highlights + balance)
- [x] Sharpen, clarity, glow, vignette (amount/midpoint/feather), tonal focus
- [x] **New: crop, straighten, rotate, flip** (Crop tool; `geometry` in the recipe, applied in the final shader pass;
      aspect presets, rule-of-thirds frame, crop kept clear of the corners a straighten opens up)
- [x] **Manual lens corrections** (Crop tool > Lens; `lens` in the recipe: distortion, vignetting, red/cyan and blue/yellow
      fringe). Distortion is a radial resample at the end of the output-to-source chain, vignetting a linear-light gain
      and fringe a per-channel scale where the grade pass reads the source; areas, spots and strokes stay in uncorrected
      source coordinates.
- [ ] Lens profiles (Lensfun) for one-click corrections, and auto-upright. Lensfun's data is CC-BY-SA 3.0: check the licence
      (share-alike) before bundling any of it with the app.
- [x] Before/after, zoom + minimap, histogram, filmstrip (with Picks / Edited filters and multi-select), undo/redo,
      keyboard shortcuts (← → between photos, P / X / U flags), copy/paste recipe
- [x] Looks (about 30 built in) with Strength, tones and Colour pop; saved presets (IndexedDB); Auto (quick fix)
- [x] Versions per photo (create, switch, rename, delete, export all)
- [x] Recipe saved to `_edits/<photo>.json` as you go and loaded on open; picked files keep theirs in IndexedDB
- [x] **Export through the GPU:** full size, same shaders as the preview (checked: preview and export match), JPEG or TIFF,
      saved to `Edited/<name>_edit.jpg` (or `_<version>.jpg`) or downloaded. The large blur is resized so clarity and glow
      look the same at full size as on the 2048px preview.
- [x] Came along with the port: local tools (radials, heal/fill spots, dodge & burn), batch apply/match and batch export,
      `.cube` LUT export

Still open from phase 1:
- [ ] "Changed elsewhere": re-read a sidecar when the window regains focus; if its `updatedAt` is newer, offer reload or keep
- [x] Tiled export above the GPU's limits (done in phase 2)
- [x] Encode in a worker (`lab/encode-worker.ts`, one shared worker; the GPU render stays on the main thread and hands the
      pixels over). Falls back to the page if a module worker can't start
- [ ] The Local tool shows the uncropped photo (its overlays work in the photo's own coordinates); split compare ignores the crop
- [x] Pick / reject flags and star ratings persist (browser storage, plus `<photo>.xmp` in writable folders)

## Phase 2: RAW in the browser, and tiled export

`native/shotlab-raw`: RAWmakase's pure-Rust decoders (the same pinned revision as ShotDrop's `shotdrop-raw`) plus a linear
develop that matches ShotDrop's LibRaw call (`dcraw_emu -4 -o 1 -w [-h]`), compiled to plain WebAssembly (no wasm-bindgen)
and run in a Web Worker (`apps/web/src/lab/raw/`). `npm run build:raw` rebuilds it; the `.wasm` is committed so the web
build needs no Rust. `npm run raw:check -- <file> --ref <dcraw_emu>` compares a develop against LibRaw.

- [x] RAW decode in the browser, off the main thread: open + facts in ~70 ms, half-size develop ~1.3–2 s, full ~1 s more
      for a 21 MP Nikon Z50II NEF
- [x] Matches ShotDrop: half-size develop is **94 dB PSNR** against ShotDrop's LibRaw path on the same NEF
- [x] Nikon High Efficiency NEFs (Z 8, Z 9, Z f, Z50II…) decode directly; plain LibRaw can't read them at all
- [x] Half-size working image (2×2 binning, 3×3 for X-Trans); full size demosaiced (Malvar–He–Cutler for Bayer,
      neighbourhood average for other CFAs) for export
- [x] Embedded JPEG previews for gallery and filmstrip thumbnails (turned to the RAW's orientation when they aren't)
- [x] Fresh worker after a full-size develop (WebAssembly memory only grows)
- [x] **Tiled export:** automatic when a photo is over this GPU's size limit or memory budget; "Render in tiles" in
      Export forces it (with a tile size) for testing; `?tiles=on` or `?tiles=512` in the address does too.
      Seamless: sharpen apron per tile, clarity/glow from one whole-photo blur, radials/spots/dodge & burn/crop in
      whole-photo coordinates, heal sources pulled into each tile. Tested on a straightened, cropped NEF with every
      neighbourhood effect: tiled vs one pass **57 dB**, max difference 2/255, seams no different from the rest.
- [x] Strip JPEG encoder for stitched images bigger than the browser will make a canvas for (phones); TIFF from any size
- [x] **Noise reduction:** Noise (luminance) and Colour noise in Detail, a separable joint-bilateral filter on the linear
      source before grading (GPU, float targets). RAW starts at Colour 25 like Lightroom; 0 is kept as a choice. On an
      ISO 1800 Z50II NEF the default cuts colour noise by two thirds; tiled exports stay seamless (73.7 dB vs one pass)
- [x] **AI Denoise** (Detail, Beta): RawNIND UtNet2 (Bayer) by Benoit Brummer, CC BY 4.0, a 31 MB ONNX model
      downloaded on first use (after asking) from RAWmakase's pinned Hugging Face mirror, checked by SHA-256, kept in
      Cache Storage. Runs in a worker with ONNX Runtime Web on WebGPU (CPU WebAssembly fallback). `shotlab-raw/src/ai.rs`
      packs RGGB tiles (512, 64 of context) and assembles them RAWmakase's way (MIT): one gain on clean 8×8 blocks,
      deep-shadow correction on 64-px blocks, plain demosaic within 8 px of clipped samples (feathered over 8), then
      the same white balance / matrix / orientation as the plain develop. Amount blends by Camera Raw's recorded weights
      (luminance blended, AI colour kept). Turning it on sets manual noise reduction to 0, as Camera Raw does.
      **21 MP Z50II NEF, Intel Xe (integrated) GPU: 13 s once (8 s of it the 40 tiles), then instant**; grain on the
      preview 11.4 → 3.2 (Amount 50) → 0.8 (100). Export and tiled export use it.

- [x] **Phone-friendly memory:** the AI assembly keeps half floats and streams straight through colour and orientation
      into the 16-bit result (no full-size float copies); the plain full-size develop does the same. Decoder peak for a
      21 MP AI run 355 MB (was ~650 MB), same speed and identical preview. Phones keep one full-size AI result; exports
      blend in place. A memory estimate (~26 B/px) against a per-device budget (iPhone ~1 GB, Chromium: a third of
      `deviceMemory`) shows "Try anyway" instead of starting automatically on photos that may not fit

Open for AI Denoise:
- [x] Results kept in OPFS (`lab/ai/cache.ts`), keyed by model, assembly format and the file itself, capped at 2 GB or a
      quarter of the quota (oldest out first). Reopening a photo skips the model. Not yet in Safari without `createWritable`;
      no "Clear AI cache" button yet (`clearAiCache()` is ready)
- [ ] CPU (no WebGPU) path untested; expect minutes per photo
- [x] Bayer only for RawNIND; everything else goes to the photo model below (X-Trans, small RAWs and linear DNGs included)
- [x] **AI Denoise for non-RAW photos (and RAWs RawNIND can't take):** second model **NAFNet width32, SIDD** (real smartphone noise;
      Chen et al., Megvii Research, ECCV 2022, MIT; weights unchanged, ONNX fp32 opset 17, fixed 1x3x512x512 input `image`, output
      `denoised`, sRGB 0..1). Replaced SCUNet (synthetic-noise training; its code and credits are removed). One self-contained 117 MB file
      in ShotLab's public S3 bucket (`NAFNET_URL` in `lab/ai/model.ts`, SHA-256 checked; optional override `?model=<url>` or
      localStorage `shotlab.model.nafnet`, no required setting), downloaded only after the consent card (size, MIT, credit). Used for
      JPEG / PNG / WebP / HEIC and RAWs where the Bayer test fails (`lab/ai/plan.ts aiModelFor`). Input is the decoded picture:
      sRGB-encoded, clamped to 0..1 (a RAW's Rec.2020 + headroom develop is converted first); what the clamp removes is added back to
      the denoised pixel. Tiles are exactly 512 px with 64 px overlap (a side shorter than 512 is mirrored out to it, `reflect`; seams
      feathered across the overlap), WebGPU first, wasm fallback; the result (16-bit linear) is cached in OPFS under the file +
      `~nafnet<format>`, so old SCUNet results are never reused. Detail tab: "Photo model (NAFNet)" note, Amount blends original and denoised.
- [x] **Photo model, fast preview:** NAFNet runs on the working image shrunk to 2048 (`decode.startPreview`; cached under `key@2048`): DSC_2664 (ISO 12800 JPEG, 5568x3712, RTX, WebGPU)
      model download ~10 s, then preview (15 tiles) **~4 s**; full-size run on export (117 tiles) **~14 s** (SCUNet: ~155 s); zoomed region at ~500% (blocks of 384 px + 64 px context = one 512 tile each,
      `ai.denoiseRegion`, more than 16 blocks keeps the preview) **0.2-0.6 s for 2-6 blocks** once the model session exists (~0.1 s a tile; the earlier
      ~21 s was the first run paying the model download and the ~2 s session start: `ai.warmModel` now starts the session when a result comes from the cache, first zoom ~0.5 s) At Amount 50 the grain drops visibly but stays faintly; Fast 50 is far blurrier. RawNIND keeps its one full-size run
- [x] Run on a real phone (RAW photos; Terra confirmed 2026-12-07)
- [ ] Check more photos and cameras for artifacts (a faint vertical texture showed in one dark crop in the spike)

**Select object** (Areas, tap an object; `lab/ai/sam.ts`, `sam-worker.ts`, `sam-model.ts`, `sam-geom.ts`):
- [x] Model **SlimSAM-77** (`slimsam-77`; SlimSAM by Zigeng Chen et al., Apache-2.0, ONNX split by Xenova), 8-bit quantised,
      pinned to a Hugging Face commit with SHA-256 per file. Chosen over MobileSAM because the encoder and the
      prompt-encoder + mask-decoder come ready-split for onnxruntime-web, and it is the smaller download. Download
      **14 MB** (encoder 8.9 MB + decoder 4.9 MB; fp16 would be 20.7 MB, fp32 39.8 MB). Only after a tap on Download.
- [x] Measured in headless Chromium 1234 on this PC, 1024 px photo, one thread: **encoder 4.4 s on wasm, 1.2 s on WebGPU**
      (headless did report a WebGPU adapter; likely a software one, so phone GPU timings are still to measure); **decoder
      about 0.16 s per tap** on wasm (0.19 s on WebGPU: some nodes fall back to the CPU, so the decoder always uses wasm).
      The encoder uses WebGPU when present, else wasm. Embeddings are 8 MB per photo, kept in OPFS (`cache.ts` byte
      variant, same cap and Clear AI cache as Denoise), so reopening a photo skips the encoder
- [x] Recipe: `AreaMask.obj = { m, pts: [x, y, 1|0][], box? }` (0..1, 3 decimals), prompts only, never a mask. The grade
      reads a low-res map from `OBJ` (set by `syncObjMaps`), sampled bilinearly at any grid size, threshold at the
      model's 50 % line, then the area's feather. No map (model missing, other device): the component is skipped and the
      UI says "Object selection needs the model" with a Download button
- [x] This decoder has **no box input and no mask_input**: a drag box becomes one inside point at its centre and cuts the
      answer to the box; refining means more points. A box-aware decoder (MobileSAM) could replace it behind the same id
- [ ] Phone timings (encoder on a real phone GPU and CPU), moving or
      removing single points (undo only for now), the multi-mask choice (it takes the best of three by the model's own score)

Still open:
- [x] Tested on 15 cameras across every major format (Canon CR2/CR3, Sony ARW, Fujifilm X-Trans and Bayer RAF, Nikon NEF,
      Olympus ORF, Panasonic RW2, Pentax PEF, DNG incl. iPhone ProRAW): all within ~0.1 EV of LibRaw, most visually
      identical. Results and method in [RAW-TESTS.md](RAW-TESTS.md)
- [ ] Canon 6D CR2 sample (Monochrome picture style) comes out magenta at its recorded as-shot white balance; needs a
      colour 6D file to settle (see RAW-TESTS.md)
- [x] Highlight recovery, first step: clipped pixels go neutral instead of magenta/cyan (`set_recover`, on by default;
      pixels with no clipped channel are unchanged). **Not yet checked on real RAWs** (`npm run raw:check` needs `.test-data/`)
- [x] Real highlight recovery: the working image keeps values up to 4x white for new RAW edits ('SDW2'), clipped channels are
      rebuilt from the unclipped ones, and a shoulder tied to Highlights rolls them back in (Highlights -100 pulls the
      knee from 0.8 down to 0.4). Old RAW edits (no `pipeline: 2` stamp) and JPEGs keep their old look exactly
- [x] Wide gamut: a RAW on the new pipeline develops to linear Rec.2020 (`set_space(1)`, SDW2 `space` 1), the grade converts
      to sRGB without clipping and runs the sRGB-tuned stages unchanged, then fits the output into the gamut by moving
      out-of-range colours toward their own grey (hue kept, in-range colours untouched). Display P3 canvas on wide-gamut screens
      (`GradeGL.enableP3`); Export "Colour space: sRGB | Display P3" embeds a P3 profile (JPEG, PNG, TIFF). **HDR display is still not done**
- [x] More export colour spaces (plan step 17): Adobe RGB (1998), ProPhoto RGB (16-bit TIFF only) and Grayscale (Gray Gamma 2.2)
      beside sRGB and Display P3. The final pass converts the wide linear result with a matrix derived from the published primaries
      (Bradford for ProPhoto's D50), gamut-fits, then applies the space's curve; the matching ICC profile is always embedded.
      Grey is one channel (TIFF, JPEG via the strip encoder; not PNG). Checked with Pillow ImageCms
- [x] HDR export (plan step 16): "HDR (gain map)" under JPEG writes an Ultra HDR file (XMP + MPF + ISO 21496-1) for RAW photos with
      headroom. The gain comes from the same render (how much the highlight shoulder dimmed each pixel, up to 4x), stored as a
      quarter-size grey JPEG. Not done: HDR AVIF, per-channel gain, a check on a real HDR screen
- [ ] A better X-Trans demosaic
- [x] 16-bit TIFF export (8-bit / 16-bit choice under TIFF; half-float render targets, so about 11 bits near white)
- [x] Camera, lens and exposure in the editor header and the library inspector (RAW from the decoder, JPEG from a small EXIF
      reader). RAW capture date not shown: RAWmakase doesn't expose it
- [x] Library filters (editor strip, library grid, phone gallery): rating, flag, camera, lens, ISO range, capture-date range, edited, album;
      active filters show as removable chips. Camera / lens / ISO / date are read in the background (JPEG EXIF, RAW decoder info; 3 at a
      time) and cached in IndexedDB as `facts:<photo key>`. HEIC and video are skipped (no cheap path); RAW has no capture date, so the file date stands in
- [x] Albums: `albums` in IndexedDB, lists of stable photo keys (references, not copies); create, rename, delete, add the selection,
      remove from album. Photos not currently open show as "N missing" and are never deleted
- [x] Phone gallery: recents as a square thumbnail grid with rating / flag / edited badges, sort (recent, capture date, rating), Albums tab,
      filter bottom sheet, select-and-add-to-album, storage used by kept copies
- [ ] Library: smart albums (saved filters), album cover and ordering, adding to an album from the desktop library grid (only the editor strip and the phone gallery can today)
- [x] HEIC/HEIF outside Safari: native decode first, else libheif-js (LGPL-3.0, WebAssembly, loaded only for HEIC) in a
      worker. 8-bit SDR for now (HDR / gain maps flattened). Not yet tried with a real iPhone file
- [ ] Threads: needs cross-origin isolation, which conflicts with sign-in popups (see ARCHITECTURE.md). Single-threaded works.

## Phase 3: sources

Browser (website and desktop):
- [x] **Google Drive** (first cut): Google sign-in (token client, no server), browse My Drive, Drive thumbnails, originals downloaded once, `_edits/` and `Edited/` written back (created or updated in place). Tested against a simulated Drive API; real Google needs your Web client ID (docs/SOURCES.md)
- [x] Drive tested with the real client; Drive folders and photos in recents; sign-in survives reloads
- [x] Picker + `drive.file` mode for the public site (pick a folder to browse and save into, or photos read-only); full Drive kept for testers (`?drive=full`). Needs the Picker API key to test
- [ ] Drive next: confirm folder access under `drive.file` on the live site; Shared drives and "Shared with me"; silent token refresh
- [x] **Dropbox** (first cut): PKCE popup, refresh token in IndexedDB, browse, thumbnails, `_edits/` and `Edited/` written
      back, recents. Shown only when `VITE_DROPBOX_APP_KEY` is set. Tested against a simulated API (`scripts/dropbox-check.mjs`);
      needs a real app key to test, plus a sign-out button and 429 retries
- [x] **ShotDrop live** (read-only first cut): address + PIN, sessions as folders, new frames picked up every 2.5 s.
      Tested against a mock of ShotDrop's real endpoints
- [ ] ShotDrop live: edits sync both ways. Needs ShotDrop to add sidecar routes that keep unknown fields, and
      `Access-Control-Allow-Private-Network` for https → LAN (see SOURCES.md)
- [x] Recent folders and photos on the home screen (handles + small thumbnails in IndexedDB; one click to reopen, a photo opens in the editor; Chrome, Edge and the desktop app. Safari, Firefox and phones give no handles, so there a photo opened in the editor is kept as a copy in IndexedDB, newest first up to 1 GB, and reopens from Recently edited with its edits). The logo goes home
- [x] Recent cloud folders (Drive, Dropbox)
- [ ] Settings and presets synced through Google Drive's hidden app-data folder, so no backend is needed

Desktop only (Node, in the main process behind a narrow preload API):
- [x] **FTP / FTPS** (`basic-ftp`) and **SFTP** (`ssh2-sftp-client`): connect dialog, saved connections, host-key trust,
      `_edits/` and `Edited/` written back, recents. Tested against local FTP and SFTP servers (`npm run remote:check`);
      FTPS, key-file login, the Electron dialogs and real servers are untested. No server thumbnails (downloads visible photos), see SOURCES.md
- [ ] **rclone** remotes (reuse ShotDrop's rclone approach)
- [x] Credentials in the OS keychain via Electron `safeStorage` (FTP/SFTP passwords and key passphrases; not saved when unavailable)
- [ ] Save copies next to dropped files using their real path

Optional, website:
- [ ] Byte relay on nxs so the website can reach FTP/SFTP (WebSocket to TCP). Only moves bytes, no image work.
      Needs auth and an allowlist so it can't be used as an open proxy. See SOURCES.md.

## Phase 4: AI

- [ ] Bring-your-own key (Anthropic, Nous), stored in IndexedDB, calls made straight from the browser
- [x] AI tools back from ShotDrop, running in the browser: the AI bar (ask, Auto edit, Point with pins, suggestions, review passes), AI looks, with the user's own Anthropic or Nous API key kept in the browser (`apps/web/src/lab/assist/`, prompts identical to ShotDrop's). AI Denoise has a switch in the AI bar too
- [x] "Describe it": the assistant names a thing and returns a box and points; the area uses the Object model (or taps when it isn't downloaded) and shows its mask to fix with taps (`lab/assist/object.ts`, tested with mocks only; not yet tried against a real model)
- [ ] Sign in with a ChatGPT or Claude account so AI runs on the user's own subscription instead of an API key
- [ ] Pins: point at places on the photo and comment
- [ ] Optional proxy on nxs for users without a key (rate limits, your key server-side)

## Phase 5: retouch, batch, extras

- [x] Local tools: radial adjustments, heal/fill spots (oval), dodge/burn strokes (ported in phase 1)
- [x] Batch: apply or match a recipe across a selection; batch export with progress and cancel (ported; move rendering to workers)
- [x] Export versions; `.cube` LUT export
- [x] Star ratings and pick flags read from and written to XMP, shown in the filmstrip (gallery badges for flags only so far) (no culling workflow, which stays in ShotDrop)
- [ ] Optional Lightroom-compatible XMP alongside the sidecar (ShotDrop's `core/xmp.ts` maps the shared fields)

## Phase 6: ShotDrop integration

- [ ] ShotDrop reads and writes `_edits/` sidecars as the record, with SQLite as a cache. It must keep fields it doesn't
      know (ShotDrop's `sanitize` drops them today), above all `geometry`, or a ShotDrop save would undo a ShotLab crop
- [ ] ShotDrop serves the editor's HTTP needs: CORS for the editor's origins, pairing, https through its tunnel for LAN/remote use
- [ ] Publish `@shotlab/grade` (and the editor UI package) to GitHub Packages; ShotDrop's Edit mode uses them and drops its copy

## Phase 7: video

- [x] Mediabunny (MPL-2.0) + WebCodecs decode, each frame graded through `gl.ts` on an off-screen `GradeGL`, WebCodecs encode, MP4 muxing with the source audio, all in the browser (`lab/video/`)
- [x] Timeline with scrub, trim handles and live playback; video EXPORT stack (H.264 / HEVC, Original / 1080p / 720p, Quality on the dial, progress and cancel, phones capped at 1080p)
- [x] One grade for the clip: Adjust, Looks, static Areas and Crop; Retouch, Auto, AI Denoise (Best) and HDR are photo-only
- [ ] Key frames (values over time; ShotDrop's VideoBar is gone, to be redone for the stack), per-frame object masks, HDR video
- [ ] ffmpeg.wasm only as a fallback for codecs WebCodecs can't decode (e.g. ProRes)

## Phone editor: the stacked menu (design: [PLAN-menu-stack.md](PLAN-menu-stack.md))

- [x] Stages 1-5: MenuStack levels (EDIT, ADJUST tabs, MIXER, GRADE, LOOK, AREAS, NEW AREA, AREA n, MASK, RETOUCH, CROP, PERSPECTIVE, LENS), every
      value on the strip and dial, EXPORT and PHOTO stacks, second-finger gesture rule, dead code and drawers removed (2026-12-08)
- [x] Denoise Fast | Best on photos, video timeline and Export stack, Hand tool and Layers sheet in the mask level
- [ ] Areas lack Curve, Effects, noise reduction and lens; video key frames; reel driver and Haiku walkthrough for the final UI

## Phase 8: ship

- [x] Unit tests (Vitest, `npm test`, run in CI) and ESLint (`npm run lint`, run in CI)

- [x] GitHub Actions: typecheck + build on every push to main; deploy `apps/web` to GitHub Pages at `shotlab.terraseraph.net` (`.github/workflows/pages.yml`)
- [x] Privacy policy and terms (`apps/web/public/privacy.html`, `terms.html`), linked from the home page
- [ ] nxs deployment (static files, plus proper COOP/COEP headers once threads are in)
- [x] Installable PWA: hand-written service worker (`public/sw.js`): app shell precached, big wasm cached on first use,
      cross-origin never cached. Registered in production builds only, not in Electron. **Offline not yet tested in a real browser**
- [x] Editor and AI code load on demand (main chunk 699 KB → about 370 KB)
- [ ] Electron releases: signed Windows installer + portable, macOS dmg (notarised), Linux AppImage; auto-update

## Not coming across from ShotDrop

FTP server ingest, PTP tethering, culling workflow, blink detection, sessions, cloud sync and the tunnel stay in ShotDrop.
