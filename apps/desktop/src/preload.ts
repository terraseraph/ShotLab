import { contextBridge, ipcRenderer, webUtils } from 'electron'

// Keep this surface small and typed: it is everything the web UI can reach outside the browser sandbox.
// Mirrors DesktopBridge in apps/web/src/desktop.ts. Sandboxed preloads can't require local files, so this stays one file;
// every argument is validated again in main (ipc.ts, validate.ts), so nothing here is trusted.

/** Errors cross IPC wrapped in "Error invoking remote method ...": show just the message. */
const call = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  ipcRenderer.invoke(channel, ...args).catch((e: unknown) => {
    throw new Error(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''))
  })

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
  version: process.versions.electron,
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  remote: {
    connect: (req: unknown) => call('remote:connect', req),
    list: (sessionId: string, dir: string) => call('remote:list', sessionId, dir),
    read: (sessionId: string, path: string) => call('remote:read', sessionId, path),
    readRange: (sessionId: string, path: string, offset: number, length: number) => call('remote:readRange', sessionId, path, offset, length),
    write: (sessionId: string, path: string, bytes: ArrayBuffer | Uint8Array) => call('remote:write', sessionId, path, bytes),
    close: (sessionId: string) => call('remote:close', sessionId),
    pickKeyFile: () => call('remote:pickKeyFile'),
    forgetHostKey: (host: string, port: number) => call('remote:forgetHostKey', host, port)
  },
  profiles: {
    list: () => call('profiles:list'),
    save: (profile: unknown) => call('profiles:save', profile),
    remove: (id: string) => call('profiles:remove', id)
  }
})
