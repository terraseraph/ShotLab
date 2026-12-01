# ShotLab

**ShotDrop shoots, ShotLab develops.** A standalone photo editor, spun out of [ShotDrop](https://github.com/terraseraph/ShotDrop)'s Edit mode. Open photos from
this device, a local folder, Google Drive, Dropbox, FTP or a live ShotDrop, edit them, and save copies back where they came from.

- **Website:** static files (GitHub Pages or nxs). All decoding, editing and exporting runs in the user's browser, on their GPU.
  Nothing is uploaded.
- **Desktop:** an Electron build of the same app, adding FTP/SFTP, rclone and real file paths.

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
npm run build          # static site in apps/web/dist
npm run dist:desktop   # installers in apps/desktop/release
npm run build:raw      # rebuild the RAW decoder (Rust → WebAssembly; needs `rustup target add wasm32-unknown-unknown`)
```

For a GitHub Pages project site build with `BASE_PATH=/<repo>/`.

Cloud sign-in needs client IDs: copy `.env.example` to `apps/web/.env.local`. See [docs/SOURCES.md](docs/SOURCES.md).

## Layout

| Path | What |
|---|---|
| `packages/grade` | Recipe, looks, grading maths, WebGL2 preview (from ShotDrop) |
| `packages/sources` | `PhotoSource` interface, sidecar format, picked-file and folder sources |
| `apps/web` | The app (Vite + React) |
| `apps/desktop` | Electron shell |
| `docs/` | [Roadmap](docs/ROADMAP.md), [architecture](docs/ARCHITECTURE.md), [sources & sign-in](docs/SOURCES.md) |
