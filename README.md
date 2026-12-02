# ShotLab

**ShotDrop shoots, ShotLab develops.** A standalone photo editor, spun out of [ShotDrop](https://github.com/terraseraph/ShotDrop)'s Edit mode. Open photos from
this device, a local folder, Google Drive, Dropbox, FTP or a live ShotDrop, edit them, and save copies back where they came from.

- **Website:** static files (GitHub Pages or nxs). All decoding, editing and exporting runs in the user's browser, on their GPU.
  Nothing is uploaded.
- **Desktop:** an Electron build of the same app, adding FTP/FTPS/SFTP sources (rclone and real file paths next).

Originals are never modified. Edits are saved as `_edits/<photo>.json` beside them and copies go to `Edited/`, a format
ShotDrop will share.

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

## Credits

- RAW decoding: [RAWmakase](https://github.com/pch/rawmakase)'s pure-Rust decoders (MIT).
- AI Denoise uses **RawNIND** by Benoit Brummer (UCLouvain), model UtNet2 (Bayer), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Source: [rawnind_jddc](https://github.com/trougnouf/rawnind_jddc).
  Paper: Benoit Brummer and Christophe De Vleeschouwer, *Joint Denoising, Demosaicing, and Compression*
  ([arXiv:2501.08924](https://arxiv.org/abs/2501.08924)). Converted to ONNX (weights unchanged) and mirrored by RAWmakase;
  downloaded on first use, not bundled. Its tiling and assembly follow RAWmakase's AI Denoise.
- Inference: [ONNX Runtime Web](https://onnxruntime.ai) (MIT).
- HEIC: [libheif](https://github.com/strukturag/libheif) via [libheif-js](https://github.com/catdad-experiments/libheif-js)
  (LGPL-3.0), loaded as a separate file only when a HEIC is opened.

Full licence texts of everything the site ships: `apps/web/public/third-party-notices.txt` (served as
`/third-party-notices.txt`, linked from the Credits page). Regenerate it with `npm run notices` after changing
dependencies.

## Licence

[MIT](LICENSE). Third-party parts keep their own licences (see above).

## Layout

| Path | What |
|---|---|
| `packages/grade` | Recipe, looks, grading maths, WebGL2 preview (from ShotDrop) |
| `packages/sources` | `PhotoSource` interface, sidecar format, picked-file and folder sources |
| `apps/web` | The app (Vite + React) |
| `apps/desktop` | Electron shell |
| `docs/` | [Roadmap](docs/ROADMAP.md), [architecture](docs/ARCHITECTURE.md), [sources & sign-in](docs/SOURCES.md) |
