/** What the Electron preload (apps/desktop/src/preload.ts) exposes. Undefined on the website. */
export interface DesktopBridge {
  readonly isDesktop: true
  readonly platform: string
  readonly version: string
  /** The real path of a dropped or picked File, so copies can be saved beside the original. */
  pathForFile(file: File): string
}

declare global {
  interface Window {
    desktop?: DesktopBridge
  }
}

export const desktop: DesktopBridge | undefined = typeof window === 'undefined' ? undefined : window.desktop
