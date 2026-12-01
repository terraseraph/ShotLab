import { contextBridge, webUtils } from 'electron'

// Keep this surface small and typed: it is everything the web UI can reach outside the browser sandbox.
// Mirrors DesktopBridge in apps/web/src/desktop.ts.
contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
  version: process.versions.electron,
  pathForFile: (file: File): string => webUtils.getPathForFile(file)
})
