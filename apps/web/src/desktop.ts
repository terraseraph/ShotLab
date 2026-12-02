/** What the Electron preload (apps/desktop/src/preload.ts) exposes. Undefined on the website. */
export interface DesktopBridge {
  readonly isDesktop: true
  readonly platform: string
  readonly version: string
  /** The real path of a dropped or picked File, so copies can be saved beside the original. */
  pathForFile(file: File): string
  /** FTP, FTPS and SFTP, run by the app's main process. Paths are relative to the connection's start folder. */
  readonly remote: {
    /** Open a connection: a saved one by id, or new details (kept only if `save`). Secrets never come back. */
    connect(req: RemoteConnectRequest): Promise<{ sessionId: string; label: string; profileId?: string; protocol: RemoteProtocol }>
    /** null when the folder doesn't exist. */
    list(sessionId: string, dir: string): Promise<RemoteEntry[] | null>
    /** null when the file doesn't exist. */
    read(sessionId: string, path: string): Promise<ArrayBuffer | null>
    /** `length` bytes from `offset` (fewer at the end of the file); null when the file doesn't exist. */
    readRange(sessionId: string, path: string, offset: number, length: number): Promise<ArrayBuffer | null>
    write(sessionId: string, path: string, bytes: ArrayBuffer | Uint8Array): Promise<void>
    close(sessionId: string): Promise<void>
    /** A native file dialog for an SFTP private key; the chosen path, or null. */
    pickKeyFile(): Promise<string | null>
    /** After a changed SFTP host key: asks the user (natively) whether to forget the saved one. */
    forgetHostKey(host: string, port: number): Promise<boolean>
  }
  /** Saved connections. Passwords and key passphrases are kept encrypted by the OS and never returned. */
  readonly profiles: {
    list(): Promise<RemoteProfile[]>
    save(profile: RemoteProfileInput): Promise<RemoteProfile>
    remove(id: string): Promise<void>
  }
}

export type RemoteProtocol = 'ftp' | 'ftps' | 'sftp'

/** Mirrors apps/desktop/src/types.ts. */
export interface RemoteProfile {
  id: string
  name: string
  protocol: RemoteProtocol
  host: string
  port: number
  username: string
  keyPath?: string
  root: string
  acceptSelfSigned: boolean
  hasPassword: boolean
  hasPassphrase: boolean
}

export interface RemoteProfileInput {
  id?: string
  name?: string
  protocol: RemoteProtocol
  host: string
  port: number
  username: string
  password?: string
  keyPath?: string
  passphrase?: string
  root: string
  acceptSelfSigned?: boolean
}

export type RemoteConnectRequest = { profileId: string; password?: string; passphrase?: string } | { profile: RemoteProfileInput; save: boolean }

export interface RemoteEntry {
  name: string
  isDir: boolean
  size?: number
  modified?: number
}

declare global {
  interface Window {
    desktop?: DesktopBridge
  }
}

export const desktop: DesktopBridge | undefined = typeof window === 'undefined' ? undefined : window.desktop
