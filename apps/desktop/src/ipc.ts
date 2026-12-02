import { app, BrowserWindow, dialog, ipcMain, safeStorage, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { openFtp, openSftp, type Connection } from './drivers'
import { Sessions } from './remote'
import { KnownHosts, ProfileStore, type SecretBox } from './store'
import type { Driver } from './types'
import { parseBytes, parseConnect, parseId, parseProfile } from './validate'

/** Electron's safeStorage; on Linux without a keyring it falls back to plain text, which we treat as "not available". */
const box: SecretBox = {
  available: () => safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'),
  encrypt: (s) => safeStorage.encryptString(s).toString('base64'),
  decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64'))
}

/**
 * FTP, FTPS and SFTP for the renderer. Only this process talks to the network; the page gets `window.desktop.remote` and
 * `window.desktop.profiles` (see preload.ts) and can only call the handlers below, each of which validates its arguments.
 */
export function registerRemoteIpc(isTrusted: (url: string) => boolean): Sessions {
  const dir = app.getPath('userData')
  const owner = (e: IpcMainInvokeEvent): BrowserWindow | null => BrowserWindow.fromWebContents(e.sender)
  let asking: BrowserWindow | null = null
  const hosts = new KnownHosts(join(dir, 'known-hosts.json'), async (host, port, fp) => {
    const opts = {
      type: 'question' as const,
      title: 'Trust this server?',
      message: `First connection to ${host}:${port}`,
      detail: `The server's SSH key fingerprint is:\n\n${fp}\n\nIf you can, check it matches what the server's owner gave you. ShotLab remembers it and refuses to connect if it ever changes.`,
      buttons: ['Trust and connect', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    }
    return (await (asking ? dialog.showMessageBox(asking, opts) : dialog.showMessageBox(opts))).response === 0
  })
  const store = new ProfileStore(join(dir, 'remote-profiles.json'), box)
  const sessions = new Sessions((c: Connection): Promise<Driver> => (c.protocol === 'sftp' ? openSftp(c, hosts) : openFtp(c)))
  /** Key files the user chose with the native dialog: the page can't name an arbitrary file for main to read. */
  const pickedKeys = new Set<string>()
  const keyAllowed = async (path: string | undefined, savedId: string | undefined): Promise<void> => {
    if (!path || pickedKeys.has(path) || (savedId && (await store.resolve(savedId))?.keyPath === path)) return
    throw new Error('Choose the key file with the Browse button.')
  }

  const handle = <A extends unknown[], R>(channel: string, fn: (e: IpcMainInvokeEvent, ...a: A) => R | Promise<R>): void =>
    ipcMain.handle(channel, (e, ...a) => {
      // Only our own page, and only its top frame, may call in.
      if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame || !isTrusted(e.senderFrame.url)) throw new Error('Not allowed')
      return fn(e, ...(a as A))
    })

  handle('remote:connect', async (e, raw: unknown) => {
    asking = owner(e)
    const req = parseConnect(raw)
    const savedId = 'profileId' in req ? req.profileId : req.profile.id
    const saved = savedId ? await store.resolve(savedId) : null
    if ('profileId' in req && !saved) throw new Error('That saved connection no longer exists.')
    let c: Connection
    if ('profileId' in req) {
      const { id: _id, ...fields } = saved!
      c = { ...fields, ...(req.password !== undefined ? { password: req.password } : {}), ...(req.passphrase !== undefined ? { passphrase: req.passphrase } : {}) }
    } else {
      const { id: _id, ...fields } = req.profile
      // A saved profile's own secret is used when the form leaves it blank.
      c = { ...fields, password: fields.password ?? saved?.password, passphrase: fields.passphrase ?? saved?.passphrase }
    }
    await keyAllowed(c.keyPath, savedId)
    const { sessionId, label } = await sessions.connect(c)
    const profileId = 'profileId' in req ? req.profileId : req.save ? (await store.save(req.profile)).id : undefined
    return { sessionId, label, profileId, protocol: c.protocol }
  })

  handle('remote:list', (_e, id: unknown, dirPath: unknown) => sessions.list(id, dirPath))
  handle('remote:read', async (_e, id: unknown, file: unknown) => {
    const b = await sessions.read(id, file)
    return b && b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  })
  handle('remote:readRange', async (_e, id: unknown, file: unknown, offset: unknown, length: unknown) => {
    const b = await sessions.readRange(id, file, offset, length)
    return b && b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  })
  handle('remote:write', (_e, id: unknown, file: unknown, bytes: unknown) => sessions.write(id, file, parseBytes(bytes)))
  handle('remote:close', (_e, id: unknown) => sessions.close(id))
  handle('remote:pickKeyFile', async (e) => {
    const w = owner(e)
    const opts = { title: 'Choose your private key file', properties: ['openFile' as const, 'showHiddenFiles' as const] }
    const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts))
    const p = r.canceled ? null : (r.filePaths[0] ?? null)
    if (p) pickedKeys.add(p)
    return p
  })
  // Forgetting a key weakens the check, so the user confirms it in a native dialog the page can't click for them.
  handle('remote:forgetHostKey', async (e, host: unknown, port: unknown) => {
    const p = parseProfile({ protocol: 'sftp', host, port, username: 'x' })
    const opts = {
      type: 'warning' as const,
      title: 'Forget saved host key?',
      message: `Forget the saved key for ${p.host}:${p.port}?`,
      detail: 'Only do this if the server was reinstalled or its key was changed on purpose. The next connection asks you to trust its new fingerprint.',
      buttons: ['Forget key', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    }
    const w = owner(e)
    const ok = (await (w ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts))).response === 0
    if (ok) await hosts.forget(p.host, p.port)
    return ok
  })

  handle('profiles:list', () => store.list())
  handle('profiles:save', async (_e, raw: unknown) => {
    const p = parseProfile(raw)
    await keyAllowed(p.keyPath, p.id)
    return store.save(p)
  })
  handle('profiles:remove', (_e, id: unknown) => store.remove(parseId(id)))

  return sessions
}
