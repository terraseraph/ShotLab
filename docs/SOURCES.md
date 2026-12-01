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

Firefox and Safari can't open folders for writing, so on those browsers picked files are read-only and copies download.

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

Plan: launch with `drive.file` + Picker (the user picks a folder or photos), and use full browsing for yourself and testers.
Check during phase 3 how much access picking a folder grants under `drive.file`.

## Dropbox

Yes, the existing Dropbox app can be reused. Use its **app key** only:
- Use OAuth **PKCE** (built for browsers, no app secret). Never put the app secret in the web build.
- In the Dropbox App Console add redirect URIs: `http://localhost:5180/auth/dropbox`, `https://<pages-origin>/auth/dropbox`,
  `https://<nxs-origin>/auth/dropbox`, plus a loopback URI for the desktop app.
- The access type is fixed per app ("App folder" or "Full Dropbox"). Reusing ShotDrop's app means the same access. Make a
  second app if the editor needs different access or its own name on the consent screen.
- Note: ShotDrop currently links Dropbox through rclone's built-in client unless a custom client ID is entered, so check
  which app's key you have before reusing it.
- `VITE_DROPBOX_APP_KEY` in `apps/web/.env.local`.

## FTP / SFTP

Browsers can't open raw TCP connections, so the website can't speak FTP or SFTP itself. That's a browser security rule,
not an FTP limitation. Two ways round it:
- **Desktop app** (recommended): direct connection from Node.
- **Relay on nxs** for the website: WebSocket ↔ TCP. Needs user auth, an allowlist of destination hosts and rate limits.
  It sees credentials in transit, so be clear about that in the UI and prefer FTPS/SFTP over plain FTP.

## ShotDrop live

- The editor pairs with ShotDrop (a short code shown in ShotDrop) and keeps a token.
- ShotDrop allows the editor's origins through CORS.
- `http://localhost` is allowed from an https page; a LAN IP over plain http is blocked as mixed content, so remote use goes
  through ShotDrop's https tunnel.
- Edits are written as sidecars, so ShotDrop shows them, and ShotDrop's edits show up in the editor.
