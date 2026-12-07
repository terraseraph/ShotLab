<p align="center">
  <img src="apps/web/public/icon-192.png" alt="" width="84">
</p>

<h1 align="center">ShotLab</h1>

<p align="center">
  <b>ShotDrop shoots, ShotLab develops.</b><br>
  A RAW photo editor that runs on your device, in the browser or as a desktop app.
</p>

<h3 align="center"><a href="https://shotlab.terraseraph.net/">Open the editor in your browser (phone or PC)</a></h3>

<p align="center">
  <a href="https://github.com/terraseraph/ShotLab/releases/latest"><b>Download for Windows (.exe)</b></a> &nbsp;·&nbsp;
  <a href="docs/media/walkthrough.mp4">Watch the walkthrough</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-f5a524" alt="Apache 2.0 licence"></a>
  <img src="https://img.shields.io/badge/web-any%20browser-2f81f7" alt="Runs in any browser">
  <img src="https://img.shields.io/badge/desktop-Windows-2f81f7" alt="Windows desktop app">
  <img src="https://img.shields.io/badge/RAW-NEF%20·%20CR3%20·%20ARW%20·%20RAF%20·%20DNG-555" alt="RAW formats">
</p>

<p align="center">
  <a href="docs/media/walkthrough.mp4"><img src="docs/media/walkthrough.gif" alt="ShotLab in a browser and on a phone side by side: opening a folder of Nikon RAWs, developing one with exposure, highlights and shadows, trying looks, comparing with the original, then the colour panel and the next folder" width="960"></a>
</p>

<p align="center">
  <img src="docs/media/09-spot-edits.png" alt="Spot edits on a RAW: two radials brightening the face and the glass, two heal spots, a dodge and a burn stroke" width="960">
</p>

> **If you don't know how to edit photos (like me), this will get you most of the way there.** Pick a look, or let AI
> edit the photo in a theme you name, then circle anything you want brighter or cleaner.

A standalone photo editor, spun out of [ShotDrop](https://github.com/terraseraph/ShotDrop)'s Edit mode. Open photos from
this device, a local folder, Google Drive, Dropbox, FTP or a live ShotDrop, edit them, and save copies back where they
came from. Originals are never modified.

<p align="center">
  <img src="docs/media/flow.svg" alt="ShotLab develops on your device: photos come in from a live ShotDrop or from a folder, Google Drive, Dropbox or FTP; develop RAW, a denoiser, colour grading, spot edits, versions and batch export, with optional AI suggestions for the scene; edits are saved beside the photo and copies go back where it came from" width="900">
</p>

## Features

| | |
|---|---|
| **Develop RAW** | Nikon High Efficiency NEF, CR3, ARW, RAF, DNG, decoded in WebAssembly. Exposure, white balance, curve, live histogram, click-pick white balance. |
| **Denoiser & detail** | A denoiser for RAW, plus noise reduction, sharpen, clarity, glow, vignette and tonal focus. |
| **Looks** | 77 looks, boudoir to film. The best ones set light, colour, detail, vignette and tonal focus in one click. |
| **AI looks** | Type a style ("pin-up", "moody boudoir") and AI designs four looks for the photo. Optional, with your own key. |
| **Colour** | 3-way colour wheels, HSL in 8 bands, your own presets, `.cube` LUT export. |
| **Spot edits** | Radial and oval adjustments, spot removal (heal or fill), dodge and burn brush. |
| **Versions & compare** | Several versions per photo, split compare, zoom with minimap, crop, straighten, rotate, flip. |
| **Batch & export** | Match a shoot's exposure and white balance, full-size GPU export (tiled for any GPU), JPEG or 16-bit TIFF. |

## See it

<p align="center">
  <a href="https://shotlab.terraseraph.net/"><img src="docs/media/hero.png" alt="ShotLab at shotlab.terraseraph.net: a Nikon RAW open in the editor with the Chiaroscuro look, the Looks panel on the right and the shoot in the filmstrip" width="960"></a>
</p>

### Looks

Each look sets light, colour, detail, vignette and tonal focus in one click.

![One RAW portrait in four looks: Chiaroscuro, Retro Pin-up, Cyberpunk and Hollywood Glamour](docs/media/looks-2745.jpg)
![One RAW in four looks: Chiaroscuro, Retro Pin-up, Cyberpunk and Hollywood Glamour](docs/media/looks-2804.jpg)
![A RAW of a couple in four looks: Chiaroscuro, Retro Pin-up, Cyberpunk and Hollywood Glamour](docs/media/looks-3152.jpg)
![A studio back portrait in four looks: Candlelight, Neon Noir, Cyberpunk and Hollywood Glamour](docs/media/looks-back.jpg)

### Local edits

Drop a radial on the part you want to change and only that part changes: here the shoulders are warmed and brightened, the middle of the back gets extra clarity and the lower back is darkened.

![Four local radials on a back portrait in the editor: one on each shoulder, one on the middle of the back and one on the lower back, with the selected radial's sliders in the panel](docs/media/local-radials.png)
![The same photo with the Candlelight look, before and after the four local edits](docs/media/local-before-after.jpg)

On a phone: pick the look from the drawer, then **Edit areas** → **Select by tap** and tap the skin. The selection fills
out to its edges, so the warmth and exposure you slide in change the back and leave the background alone. Areas can
also be a smart brush, a radial, a gradient or a subject the app picks.

| | | |
|---|---|---|
| <img src="docs/media/phone-back-1-look.png" alt="On a phone: the Candlelight look on a studio back portrait" width="260"> | <img src="docs/media/phone-back-2-select.png" alt="On a phone: Select by tap on the back, the selected skin shown in red" width="260"> | <img src="docs/media/phone-back-3-local.png" alt="On a phone: the selected skin warmed and brightened, the background unchanged" width="260"> |

A bright backlit shot works the other way round: pull the highlights down on the whole photo to bring the fence back,
then tap the cat and lift only its fur.

| | | |
|---|---|---|
| <img src="docs/media/phone-cat-1-recover.png" alt="On a phone: a backlit black cat, the whole photo's highlights pulled down so the fence behind shows again" width="260"> | <img src="docs/media/phone-cat-2-select.png" alt="On a phone: Select by tap on the cat, the selection shown in red" width="260"> | <img src="docs/media/phone-cat-3-lift.png" alt="On a phone: only the cat brightened and warmed, its fur showing more detail" width="260"> |

### AI looks

Type a style and AI designs four looks for the photo. "pin-up":

![Four looks AI designed for "pin-up" on one RAW: Technicolor Pinup, Rosé Cocktail, Sunset Calendar and Noir Glamour](docs/media/ai-pinup.jpg)

The same photo, "moody boudoir":

![Four looks AI designed for "moody boudoir" on the same RAW: Velvet Noir, Rose Smoke, Midnight Neon and Silver Shadow](docs/media/ai-moody-boudoir.jpg)

![The Looks panel: "pin-up" typed in the style box and the four looks AI designed, applied to the photo](docs/media/10-ai-design.png)

### Desktop

| | |
|---|---|
| ![A folder of RAWs](docs/media/01-library.png) | ![Looks on a RAW](docs/media/02-looks.png) |
| ![Compare with the original](docs/media/03-compare.png) | ![Light: the dial](docs/media/04-light.png) |
| ![The Candlelight look on a RAW portrait](docs/media/05-candlelight.png) | ![The Acid Pop look on a RAW of a couple](docs/media/05-acid-pop.png) |

### Phone

Edit with your thumb on the photo: slide sideways to adjust, slide up or down to switch setting, tap to hide the
controls, two fingers to zoom and move. Only the setting you're on stays on screen.

<p align="center">
  <img src="docs/media/phone-walkthrough.gif" alt="ShotLab on a phone: opening a studio portrait, sliding on the photo to set exposure, contrast and highlights, tapping to hide the controls, pinching to zoom, colour and vignette, selecting the skin by tapping it and brightening only that, the Looks drawer, holding to see the original, the list of edits and a 4:5 crop" width="320">
</p>

| | | |
|---|---|---|
| <img src="docs/media/phone-1-switch.png" alt="Sliding up or down on the photo shows every Light setting by name while you switch" width="260"> | <img src="docs/media/phone-2-clean.png" alt="Tapping the photo hides the controls" width="260"> | <img src="docs/media/phone-3-zoom.png" alt="Two fingers zoom in on the back, with a minimap in the corner" width="260"> |
| <img src="docs/media/phone-4-colour.png" alt="Colour: vibrance on the curved slider" width="260"> | <img src="docs/media/phone-5-vignette.png" alt="Effects: a vignette" width="260"> | <img src="docs/media/phone-6-local.png" alt="Edit areas: the skin selected by a tap and brightened on its own" width="260"> |
| <img src="docs/media/phone-7-looks.png" alt="The Looks drawer with Candlelight applied" width="260"> | <img src="docs/media/phone-8-crop.png" alt="Crop to 4:5" width="260"> | <img src="docs/media/phone-9-edits.png" alt="Every edit in one list, each with its own slider" width="260"> |

## How it runs

- **Website:** static files (GitHub Pages or nxs). All decoding, editing and exporting runs in the user's browser, on
  their GPU. Nothing is uploaded.
- **Desktop:** an Electron build of the same app, adding FTP/FTPS/SFTP sources (rclone and real file paths next).
- **Edits:** saved as `_edits/<photo>.json` beside the originals, with copies in `Edited/`, a format ShotDrop will share.

Status: **phase 2.** The full editor works in the browser on JPEG/PNG/WebP and RAW (decoded in WebAssembly, including
Nikon High Efficiency NEFs): develop, colour, detail, looks, presets, versions, local tools, crop/straighten/rotate/flip,
batch apply, and full-size GPU export into `Edited/`, tiled automatically when a photo is too big for the GPU.
See [docs/ROADMAP.md](docs/ROADMAP.md).

The editor UI in `apps/web/src/components/` is shared with ShotDrop (same files, same import paths); ShotLab-only changes
there are marked `ShotLab`. `apps/web/src/api.ts` stands in for ShotDrop's server.

## Develop

Requires Node 24+.

```powershell
npm install
npm run dev            # website at http://localhost:5180
npm run dev:desktop    # the same app in Electron
npm run typecheck
npm test               # unit tests (Vitest)
npm run lint           # ESLint
npm run build          # static site in apps/web/dist
npm run dist:desktop   # installers in apps/desktop/release
npm run build:raw      # rebuild the RAW decoder (Rust → WebAssembly; needs `rustup target add wasm32-unknown-unknown`)
```

For a GitHub Pages project site build with `BASE_PATH=/<repo>/`.

Cloud sign-in needs client IDs: copy `.env.example` to `apps/web/.env.local`. See [docs/SOURCES.md](docs/SOURCES.md).

### Layout

| Path | What |
|---|---|
| `packages/grade` | Recipe, looks, grading maths, WebGL2 preview (from ShotDrop) |
| `packages/sources` | `PhotoSource` interface, sidecar format, picked-file and folder sources |
| `apps/web` | The app (Vite + React) |
| `apps/desktop` | Electron shell |
| `docs/` | [Roadmap](docs/ROADMAP.md), [architecture](docs/ARCHITECTURE.md), [sources & sign-in](docs/SOURCES.md) |

## Credits

- RAW decoding: [RAWmakase](https://github.com/pch/rawmakase)'s pure-Rust decoders (MIT).
- The denoiser uses **RawNIND** by Benoit Brummer (UCLouvain), model UtNet2 (Bayer), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Source: [rawnind_jddc](https://github.com/trougnouf/rawnind_jddc).
  Paper: Benoit Brummer and Christophe De Vleeschouwer, *Joint Denoising, Demosaicing, and Compression*
  ([arXiv:2501.08924](https://arxiv.org/abs/2501.08924)). Converted to ONNX (weights unchanged) and mirrored by RAWmakase;
  downloaded on first use, not bundled. Its tiling and assembly follow RAWmakase's denoiser.
- Select object uses **SlimSAM** by Zigeng Chen et al. (NUS), a pruned Segment Anything model, licensed under
  [Apache-2.0](https://github.com/czg1225/SlimSAM/blob/master/LICENSE) ([arXiv:2312.05284](https://arxiv.org/abs/2312.05284)).
  ONNX export by Xenova ([Hugging Face](https://huggingface.co/Xenova/slimsam-77-uniform)); downloaded on first use,
  not bundled.
- Inference: [ONNX Runtime Web](https://onnxruntime.ai) (MIT).
- HEIC: [libheif](https://github.com/strukturag/libheif) via [libheif-js](https://github.com/catdad-experiments/libheif-js)
  (LGPL-3.0), loaded as a separate file only when a HEIC is opened.

Full licence texts of everything the site ships: `apps/web/public/third-party-notices.txt` (served as
`/third-party-notices.txt`, linked from the Credits page). Regenerate it with `npm run notices` after changing
dependencies.

## Licence

[Apache License 2.0](LICENSE). If you share ShotLab or something built on it, keep the [NOTICE](NOTICE) file with it so
the credit travels too. Third-party parts keep their own licences (see above).
