import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerRemoteIpc } from './ipc'

// The desktop app is the web app plus Node. It adds real file paths for dropped files and FTP/FTPS/SFTP sources
// (remote*.ts, ipc.ts: only this process opens connections), exposed to the renderer through a narrow preload API.
// rclone sources go here next (see docs/ROADMAP.md, phase 3).

const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
const rendererUrl = pathToFileURL(join(__dirname, '../renderer/')).href
/** Only our own page may call the remote handlers: the built renderer from disk, or the dev server. */
const trusted = (url: string): boolean => url.startsWith(rendererUrl) || (!!devUrl && url.startsWith(devUrl))

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: '#111214',
    show: false,
    title: 'ShotLab',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  win.once('ready-to-show', () => win.show())

  // Links open in the user's browser; the app window never navigates away from the editor.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Google's sign-in (Drive) is a popup that reports back to the page: let only that open inside the app.
    if (url.startsWith('https://accounts.google.com/')) return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 680, autoHideMenuBar: true } }
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (devUrl && url.startsWith(devUrl)) return
    e.preventDefault()
  })

  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  const sessions = registerRemoteIpc(trusted)
  app.on('before-quit', () => void sessions.closeAll())
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
