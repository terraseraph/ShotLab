# Plan: closing the editor gaps (branch `feature/editor-gaps`)

Written 2026-12-07 after comparing ShotLab with LightCraft (storytold/lightcraft). Every step ships on its own,
keeps old recipes loading unchanged, and is checked with `npm run typecheck`, `npx vitest run` and a look at the
phone and desktop layouts. Sizes: S = hours, M = a day or two, L = several days.

Shared rules: no new required settings (defaults in code), React components only, plain-English comments, new
recipe fields are optional and `sanitize` drops unknown values.

## Order

| # | Step | Size | Status |
|---|---|---|---|
| 1 | Export options: quality, resize, PNG/WebP/AVIF, EXIF + sRGB ICC, output sharpening, names, watermark | L | done |
| 2 | Saved ratings and flags (IndexedDB + XMP sidecars), stars in the filmstrip | M | done |
| 3 | Film grain (resolution-independent, seamless in tiles) | M | done |
| 4 | Clear AI cache button | S | done |
| 5 | Full-detail zoom: render the visible region from the full-size file when zoomed in | L | done |
| 6 | Highlight headroom and reconstruction (RAW) | L | done (fully blown areas neutralised in the grade; decoder guess to improve) |
| 7 | Mask modes (Add / Subtract / Intersect) and Luminance / Colour range masks | M + M | done |
| 8 | Perspective (Vertical, Horizontal, Rotate, Aspect, Scale, Constrain crop) | M | done |
| 9 | Manual lens corrections (distortion, vignetting, lateral CA) | L | done (Lensfun profiles, auto-upright open) |
| 10 | Classical sky selection, then tap-an-object with a small SAM model, then "Describe it" via the assistant | M, L, M | done (SlimSAM-77; phone timings and real-LLM test open) |
| 11 | Library: filters (rating, flag, camera, lens, ISO, date), albums, phone gallery | L | done |
| 12 | Working-image quality: demosaic instead of binning, larger working image on desktop (measure first) | M | done (desktop 3072 progressive, phones 2048) |
| 13 | Wide-gamut pipeline (Rec.2020 working space, gamut mapping, Display P3 canvas) | L | done (P3 screen + P3 export; HDR display open) |
| 14 | Denoise for X-Trans / linear DNG / non-RAW (research first) | L | deferred: owner's call (see below) |
| 15 | UI pass: every new option on phone and desktop, no overflowing drawers | M | done |
| 16 | HDR export: gain-map JPEG (Ultra HDR / ISO 21496-1) from the RAW headroom | M | done (checked with Pillow and MPF parsing; not on a real HDR screen) |
| 17 | More export colour spaces: Adobe RGB, ProPhoto RGB (16-bit TIFF), Grayscale | S | done (ICC read back with Pillow ImageCms) |
| 18 | Optional: CMYK soft-proof and CMYK TIFF/JPEG export (LittleCMS wasm + a press profile; check profile licences) | M | optional |
| 19 | Later spikes: HDR AVIF export (wasm encoder), editing on HDR screens (WebGPU extended range, Chrome) | M, L | later |

## Key decisions

**Export (1).** Options are app preferences in localStorage, not part of the recipe. Unsupported encoders are
feature-detected and hidden (Chrome can't encode AVIF from a canvas). EXIF is written from the JPEG reader or the
RAW decoder's info, Orientation 1, never GPS. Output sharpening is sized to the output, with a tile apron.

**Ratings (2).** Stable key per photo (folder photos by source + path, so marks survive edits). XMP sidecars are
merged, never overwritten: only `xmp:Rating` and a ShotLab flag attribute change.

**Grain (3).** Grain cells are sized relative to the output's long edge and hashed from whole-photo coordinates
(`uOutTile`), so preview, export and tiled export match. Integer hash shared by the shader and the CPU twin.

**Full-detail zoom (5).** Keep the 2048 px working image as the live draft. After a pinch or pan ends (~150 ms), render
only the visible region at full resolution with a second `GradeGL` using `setTile` (as tiled export does), layered
over the preview. RAW regions come from a new wasm `develop_region` reusing the Malvar–He–Cutler path with a 2 px
apron (orientation inverted to sensor coordinates); JPEG regions use `createImageBitmap` with a crop. Clarity and
glow keep sampling the shared whole-photo blur. Regions are capped near 2048 px on phones and 4096 px on desktop; no
full-size decode is kept on phones. AI Denoise: crop the same rectangle from the cached full result and blend.
Masks stay at working resolution in the first version.

**Highlights (6).** The working image stays 16-bit but RAW gains headroom: values are stored as `v / 4` (two stops above
white) and the format becomes `SDW2` with `headroom` and `space` fields (`SDW1` = headroom 1, sRGB). **Headroom is
per image: JPEGs keep headroom 1 so untouched JPEGs stay pixel-identical.** Clipped channels are rebuilt from the
unclipped ones using nearby channel ratios, before the colour matrix. A filmic shoulder in the grade, tied to
Highlights, rolls values above 1 back in. Old RAW edits keep their look through a `pipeline: 2` stamp on new edits.
`raw:check` clips both sides to 1 before comparing with LibRaw. Every `clamp(0,1)` before the tone stage in `gl.ts`
and `grade.ts` must be audited.

**Masks (7).** Each part / component gets an optional `op` (`sub`, `int`; absent = add) merged as max / multiply by
(1 − l) / multiply. The first component always adds. Range masks are new components `lum` and `col` computed on the
same grid; a range defaults to Intersect when other components exist. Phone UI: modes live in the area's sheet, not
the busy tool row.

**Perspective, then lens (8, 9).** Perspective turns the geometry affine into a homography (one `/z` in `srcPos`,
projective `inside` / `fitCrop`). Lens corrections are a resample inside the geometry, applied before straighten and
crop; areas, spots and strokes stay in uncorrected source coordinates, so no recipe migration. Lateral CA is fixed
where the source is sampled (before grading and sharpening). Lensfun profiles (data CC-BY-SA 3.0, check terms)
and auto-upright come later.

**AI selection (10).** Ship the classical sky (flood from the top rows using the existing colour-distance code)
first: no download. Then spike MobileSAM and SlimSAM (Apache-2.0) on a real phone with onnxruntime-web WebGPU: real
download size, encoder time, per-tap latency. Recipes store prompts (`obj: {m, pts, box}`), not masks; embeddings and
masks are cached in OPFS; models download only after asking, SHA-checked, like Denoise. EdgeSAM and SegFormer are
out unless their licences allow commercial use. "Describe it" makes the assistant return a box plus points that feed
the SAM decoder.

**Library (11).** Albums hold references by the same stable keys as ratings; EXIF facts are filled in the background
and cached. The phone home gets a thumbnail grid with filters and albums in place of the recents list.

**Wide gamut (13).** RAW enters as linear Rec.2020; the grade converts to linear sRGB without clipping, runs the
existing sRGB-tuned stages unchanged (so the 104 looks don't need retuning), then gamut-maps at the output instead
of clipping. Display P3 canvas where supported; exports stay sRGB by default. A vitest harness snapshots every look
on a colour chart before any change.

**Denoise beyond Bayer (14), research 2026-12-07.** RawNIND's linear-RGB model is dual licensed GPL-3.0 + CC BY 4.0
and has no ONNX export (needs conversion and a licence read). For JPEG/HEIC the ready option is SCUNet
(Apache-2.0, ONNX ~70 MB, trained on synthetic noise, so test on real photos). X-Trans: demosaic, then a linear-RGB
model. Waiting on the owner's call.

**HDR and colour spaces (16-19).** Gamut (which colours) and dynamic range (how bright) are separate. HDR export
builds on the RAW headroom from step 6: a gain-map JPEG shows as normal SDR everywhere and brighter highlights on HDR
screens. Adobe RGB / ProPhoto / Grayscale are a matrix and an ICC each once step 13 lands. CMYK needs a press
profile and a colour engine, so it stays optional.

**HDR gain map (16, built).** One render, not two: the grade's highlight shoulder (`headroomShoulder`) is what makes the SDR
picture, so the gain per pixel is `largest channel before the shoulder / after it` (1..4, written to the grade target's
alpha when `GradeGL.hdr` is on; HDR = SDR x gain, capped at 2 stops). The final pass passes it through, `readHdr` reads the
float target in bands and returns the 8-bit SDR pixels (what the canvas would hold) plus the mean log2 gain per 4 x 4 output
pixels, so no second full float image exists. Tiles are cut on whole blocks and each tile's blocks drop into one small grid
(no seams). The encode worker finds GainMapMax (brightest block, at most 2 stops; none = plain JPEG), quantises with gamma 1 and
min 0, writes a one-channel JPEG, and `lab/ultrahdr.ts` joins it to the SDR JPEG: hdrgm + Container XMP, ISO 21496-1 APP2
(version-only in the primary, full in the gain map) and MPF. Both offsets are 0 (the gain is an exact ratio). Only photos
with headroom (pipeline 2 RAWs) get a map; other photos export a plain JPEG. The shoulder is the only thing the map recovers,
so it holds the highlight detail the grade rolled off, not a separate HDR grade.

**Colour spaces (17, built).** `packages/grade/src/colourspaces.ts` derives every matrix and ICC colorant from the published
primaries (Bradford adaptation), so shader and profiles agree. ProPhoto is offered with 16-bit TIFF only (8-bit would band);
grey is luminance then gamma 2.2, written as one channel (TIFF, JPEG), not PNG (the canvas path writes colour).
