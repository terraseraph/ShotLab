# Sources and sign-in

| Source | Website | Desktop | How |
|---|---|---|---|
| Picked / dropped files | ✅ all browsers, phones included | ✅ | `<input type="file" accept="image/*,…">`, drag and drop |
| Local folder | ✅ Chrome/Edge (desktop, Android) | ✅ | File System Access API; writes `_edits/` and `Edited/` |
| Google Drive | ✅ | ✅ | Drive REST API + Google sign-in |
| Dropbox | ✅ | ✅ | Dropbox HTTP API + OAuth PKCE |
| ShotDrop live | ✅ localhost; LAN/remote via ShotDrop's https tunnel | ✅ | ShotDrop's HTTP API + pairing |
| FTP / FTPS / SFTP | ⚠️ only through a relay | ✅ | Node (`basic-ftp`, `ssh2-sftp-client`) |
| rclone remotes | ❌ | ✅ | rclone, as ShotDrop does it |

Firefox, Safari and embedded browsers have no folder picker, so "Open a folder" uses `<input webkitdirectory>` (or a dropped folder via `webkitGetAsEntry`): the whole tree is browsable but read-only (`FileListFolderSource`). Edits are kept in this browser like picked files, sidecars already in the folder's `_edits/` are read (a newer copy saved here wins), and exports download. Not offered on phones, whose browsers ignore `webkitdirectory`.

## Google: sign-in and Drive

Yes, "Sign in with Google" can be the app's sign-in. On a static site there's no account database: signing in gives the app
the user's identity (name, avatar) and a Drive access token. Settings and presets can live in the user's own Drive
(`appDataFolder`, hidden from their file list), so they follow the user between devices with no backend.

**Client:** ShotDrop's Google client is a *Desktop* type (used through rclone). The website needs a **Web application** OAuth
client in the same Google Cloud project:
- Authorised JavaScript origins: `http://localhost:5180`, the GitHub Pages origin, the nxs origin
- Put its client ID in `apps/web/.env.local` as `VITE_GOOGLE_CLIENT_ID` (client IDs are public; never ship a secret)
- The desktop app can reuse ShotDrop's Desktop client with a loopback redirect

**Scopes are the big decision:**
- `drive.file` (*non-sensitive*): access only to files the user picks with the Google Picker or that the app creates. No Google
  security review. This is the default for a public launch.
- `drive.readonly` / `drive` (*restricted*): free browsing of the whole Drive. Fine while the app is in "Testing" (up to
  100 named test users, consent renews weekly). A public launch needs Google verification **and a yearly third-party security
  assessment**, which is slow and costs money.

Decided: the public site uses `drive.file` + Picker; full browsing stays for yourself and testers.

### What's built

- **Google Drive** button (header and home). Signs in with Google Identity Services' token client (a popup; no server,
  no secret). The token is kept in the browser's storage until it expires (about an hour), with the scope it was
  granted for.
- **Two modes** (`apps/web/src/lab/cloud/google.ts`):
  - **Picker** (`drive.file`, the public one): on when the build has `VITE_GOOGLE_API_KEY`. "Google Drive" opens
    Google's Picker, where you open folders to find photos and pick one or many (Shift/Ctrl). Picked photos open
    read-only (edits stay in this browser, copies download). Recents remember picked photos (access to picked items
    persists). Folders can't be picked: tested 2 December 2026, a folder picked under `drive.file` grants writing into it
    but not reading the photos and subfolders already there, so it listed empty or partial.
  - **Full Drive** (`drive`, restricted): browse all of My Drive, folders and subfolders, with `_edits/` and `Edited/`
    written back. On when the build has no API key, or with `?drive=full` in the address (`?drive=picker` switches
    back; the choice is remembered). Only works for test users of the Google app until restricted-scope verification.
- Gallery thumbnails use Drive's own `thumbnailLink` (no full downloads); an original is downloaded once when opened and
  the last three are kept for the editor and export. Sidecars and copies are created, or updated in place if present.
- Code: `packages/sources/src/gdrive.ts` (source), `apps/web/src/lab/cloud/google.ts` (sign-in). Tested against a
  simulated Drive API (listing, thumbnails, downloads, folder creation, multipart and in-place uploads, read-back);
  **not yet against real Google**, which needs the client ID below.
- Desktop app: Google's sign-in popup is allowed to open inside the app (`apps/desktop/src/main.ts`).

### Set up your Google client (one-off, about 10 minutes)

1. Open <https://console.cloud.google.com> and pick a project (ShotDrop's is fine) or create one.
2. **APIs & Services → Library**: enable **Google Drive API**.
3. **Google Auth Platform** (the OAuth consent screen):
   - Branding: app name "ShotLab", your support email.
   - Audience: **External**, publishing status **Testing**; under **Test users** add the Google account(s) you'll use.
   - Data access: add the scope `https://www.googleapis.com/auth/drive`.
4. **Clients → Create client → Web application**, name "ShotLab web":
   - Authorised JavaScript origins: `http://localhost:5180` and `http://localhost:5181` (dev and preview); add your
     GitHub Pages / nxs origin when the site is hosted. No redirect URIs are needed (popup flow).
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`) into `apps/web/.env.local`:
   ```
   VITE_GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
   ```
   and restart `npm run dev`. The client ID is public by design; there is no secret to keep.
6. For Picker mode: enable the **Google Picker API**, create an **API key** restricted to it and to your site's
   referrers, and add `VITE_GOOGLE_API_KEY=...` (and optionally `VITE_GOOGLE_APP_ID`, the project number; it defaults
   to the first part of the client ID). Add the scope `https://www.googleapis.com/auth/drive.file`.

While the app is in Testing, Google asks test users to approve access again about once a week, and shows an
"unverified app" notice; both go away only with verification (needed anyway for a public launch).

## Dropbox

Yes, the existing Dropbox app can be reused. Use its **app key** only (PKCE, no app secret; never put the secret in the web build).

### What's built

- **Dropbox** button (header, home, sidebar), shown **only when the build has `VITE_DROPBOX_APP_KEY`**. Sign-in is OAuth 2
  authorization code + PKCE in a popup (`apps/web/src/lab/cloud/dropbox.ts`) with `token_access_type=offline`: the refresh
  token is kept in IndexedDB and access tokens are renewed silently, so sign-in is once per browser.
- The popup returns to the app's own root URL, `origin + BASE_PATH` (the app picks up `?code=&state=`, passes them to the
  opener over a BroadcastChannel and closes), so no server route is needed on a static host.
- Browses folders (`files/list_folder` + `continue`), thumbnails with `files/get_thumbnail_batch` (25 per call; RAW has none
  and falls back to its embedded preview), originals with `files/download` (once; the last three are kept), sidecars and
  copies with `files/upload` (`mode: overwrite`, which also creates `_edits/` and `Edited/`). Same sidecar format as every
  other source. Non-ASCII file names are escaped as `\uXXXX` in the `Dropbox-API-Arg` header.
- Recent Dropbox folders and photos appear in recents beside Drive's. Uploads are single requests (Dropbox's 150 MB limit).
- Code: `packages/sources/src/dropbox.ts` (source). Tested with `node scripts/dropbox-check.mjs` against a simulated
  Dropbox API (listing and pagination, non-ASCII headers, downloads, batched thumbnails, sidecar overwrite, copies);
  **not yet against real Dropbox**, which needs the app key below.

### Set up the Dropbox app (about 5 minutes)

1. <https://www.dropbox.com/developers/apps> -> **Create app** -> Scoped access -> **Full Dropbox** (browse any folder) or
   **App folder** (only `Apps/ShotLab`). The access type is fixed per app; reusing ShotDrop's app means the same access.
2. **Permissions** tab: tick `files.metadata.read`, `files.content.read`, `files.content.write`, then Submit.
3. **Settings** tab, **Redirect URIs** (exactly the app's root URL, including the base path and trailing slash):
   `http://localhost:5180/`, `http://localhost:5181/`, `https://<pages-origin>/<repo>/` (or `/`), `https://<nxs-origin>/`,
   plus a loopback URI for the desktop app. Dropbox allows `http` only for `localhost`.
4. Copy the **App key** into `apps/web/.env.local` as `VITE_DROPBOX_APP_KEY=...` and restart `npm run dev`.
5. While the app is in Development status only up to 500 linked users (you) can connect; **Apply for production** for a
   public launch.
- Note: ShotDrop currently links Dropbox through rclone's built-in client unless a custom client ID is entered, so check
  which app's key you have before reusing it.

## FTP / SFTP

Browsers can't open raw TCP connections, so the website can't speak FTP or SFTP itself. That's a browser security rule,
not an FTP limitation. Two ways round it:
- **Desktop app** (built, below): direct connection from Node.
- **Relay on nxs** for the website (not built): WebSocket ↔ TCP. Needs user auth, an allowlist of destination hosts and rate limits.
  It sees credentials in transit, so be clear about that in the UI and prefer FTPS/SFTP over plain FTP.

On the website the sidebar's "FTP / SFTP" entry stays disabled and says "desktop app".

### Desktop app: FTP, FTPS and SFTP

Sources > **FTP / SFTP** (or the home screen button), desktop app only. Code: `apps/desktop/src/` (main process),
`packages/sources/src/remote.ts` (`RemoteSource`), `apps/web/src/RemoteDialog.tsx`, `apps/web/src/remote.ts`.

- **Dialog:** protocol (FTP, FTPS, SFTP), host, port (21 / 21 / 22), user, password or (SFTP) a private key file with its passphrase,
  start folder, "Save this connection". Saved connections are listed with one-click reconnect, Edit and Remove.
  Plain FTP shows a warning. FTPS is explicit TLS; "Accept a self-signed certificate" is off by default and FTPS-only.
- **Layout on the server:** like every writable source: `<dir>/_edits/<photo>.json` sidecars and `<dir>/Edited/<photo>.jpg` copies,
  originals never touched. Missing folders are created. Nothing above the start folder is reachable.
- **Thumbnails:** FTP/SFTP have no server thumbnails. A RAW's gallery thumbnail is its embedded JPEG preview, fetched with
  ranged reads (`remote.readRange`; FTP `REST` + stop after N bytes, SFTP a read stream with start/end) and found by
  `packages/sources/src/rawpreview.ts`: TIFF RAWs (NEF, NRW, CR2, ARW, SR2, DNG, ORF, RW2, PEF, ERF, 3FR, IIQ, SRW, MEF, MOS, KDC: IFD0,
  its chain, SubIFDs, EXIF IFD), Fujifilm RAF and Canon CR3 (PRVW). It picks the smallest preview of at least 320 px, reads the first
  256 KB plus the JPEG itself (about 0.4 MB in `npm run remote:check` for an 8 MB file; header reads are capped at 1 MB), and turns it by
  the RAW's orientation. Not covered by the ranged path (they download the file, as before): JPEG/PNG/HEIC thumbnails, RAWs whose only
  preview is in a maker note, and servers that refuse `REST`. At most two thumbnail reads run per connection at a time, so a screenful of
  thumbnails never queues more than two small reads in front of an open or a save. Thumbnails are cached in memory.
  Opening a photo downloads the whole file; the last four downloads are kept, so opening one twice doesn't fetch it again.
- **An aborted FTP range drops the control connection** (a server may still owe a 426 reply that would be read as the next command's);
  the next operation logs in again. The cost is one login per ranged read that stops early, which is small next to a RAW download.
- **One FTP connection does one transfer at a time**, so main queues requests per session; SFTP requests overlap.
- **Recents:** folders and photos opened from a *saved* connection are remembered as profile id + path (never secrets). An unsaved
  connection is not added to recents.

How it is wired (the security model):
- Only the main process opens connections (`basic-ftp`, `ssh2-sftp-client`). The page gets `window.desktop.remote.*` and
  `window.desktop.profiles.*` from the preload bridge (contextIsolation and sandbox unchanged) and a session id, never a socket.
- Every IPC argument is validated in main (`validate.ts`): types and lengths, host and port, session id must exist, paths are
  normalised and refused if they contain `..`, a backslash or control characters, so nothing outside the profile's start folder
  is reachable. Only the app's own page (top frame, the built renderer or the dev server) may call the handlers.
- **Credentials:** passwords and key passphrases are encrypted with Electron `safeStorage` and kept in `remote-profiles.json` in the
  app's user-data folder. They are never returned to the page (it sees `hasPassword`/`hasPassphrase`); a blank field on an edited
  profile keeps the saved secret. If `safeStorage` isn't available (on Linux, also when it would only use plain text) secrets are not
  saved and the dialog asks each time. A key file can only be one the user chose in the native dialog (or already saved), so the page
  can't make main read other files.
- **SFTP host keys:** on first connect a native dialog shows the SHA256 fingerprint; if trusted, it's remembered in `known-hosts.json`
  (host:port). A different key later is refused with "HOST KEY CHANGED"; "Forget saved key" asks again in a native dialog.
- Known limits: a symlink on the server inside the start folder can lead outside it (the client can't tell); FTP has no host
  verification besides TLS (FTPS verifies the certificate unless self-signed is allowed); SFTP keyboard-interactive login isn't
  supported; large files are read into memory (writes are capped at 256 MB); a failed first listing of a recent leaves its session
  open until the app closes (at most 8 sessions).
- **Tested:** `npm test` (path and argument validation, session scoping, profile store and known-hosts with a fake keychain,
  `RemoteSource` against a fake client) and `npm run remote:check` (`scripts/remote-check.mjs`): the real main-process FTP and SFTP
  code against a local `ftp-srv` server and an in-process `ssh2` SFTP server: list, read, write sidecar and `Edited/` copy,
  missing files, path escapes, wrong password, host key trust, change and refusal.
  **Not tested:** FTPS (no local TLS server in the check), key-file login, `safeStorage` itself and the dialogs and the UI (they need
  a running Electron), and real-world servers (NAS, IIS, vsftpd quirks: LIST formats, passive mode behind NAT).

## ShotDrop live

Built (first cut): Sources > **ShotDrop live**, or the home screen button. Code: `packages/sources/src/shotdrop.ts`, `apps/web/src/ShotDropDialog.tsx`.

- Address (`192.168.1.20`, `pc.local:8787`, or an `https://` tunnel address; bare LAN hosts get `http://` and ShotDrop's default port 8787)
  plus ShotDrop's **PIN** (Settings > Remote access), sent as `x-shotdrop-key` (`?key=` for thumbnails). Not needed on the ShotDrop computer.
- Sessions are folders (`/api/sessions`), shots are photos (`/api/shots?session=`); a RAW+JPEG frame opens its RAW. Thumbnails
  from `/api/shots/:id/thumb`, originals from `/api/shots/:id/original?file=`.
- New frames: the source polls `/api/changes?after=<seq>` every 2.5 s (works through tunnels, unlike SSE) and the gallery refreshes in place.
- An https page can't call a plain-http LAN address (mixed content): the dialog says so up front. Works from `http://localhost`,
  the desktop app, or ShotDrop's https tunnel.
- **Edits are not synced yet**: ShotDrop has no recipe endpoint, so the source is read-only (edits stay in this browser, copies
  download). Needed in ShotDrop: sidecar read/write routes (`GET/PUT /api/shots/:id/sidecar`, stored as `_edits/<name>.json`, keeping
  unknown fields such as `geometry`), then `readSidecar`/`writeSidecar` here call them and `write` becomes true.
- Chrome's Private Network Access: an https ShotLab calling `localhost`/LAN may need ShotDrop to answer preflights with
  `Access-Control-Allow-Private-Network: true`.
