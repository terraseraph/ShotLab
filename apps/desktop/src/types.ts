// Shared by the main-process remote modules. The renderer-facing mirror is in apps/web/src/desktop.ts.

export type Protocol = 'ftp' | 'ftps' | 'sftp'

/** What identifies a server and where the source starts. No secrets. */
export interface ProfileFields {
  name: string
  protocol: Protocol
  host: string
  port: number
  username: string
  /** SFTP private key file (a path, not the key itself). */
  keyPath?: string
  /** The start folder on the server; '' means the login folder. Nothing outside it can be reached. */
  root: string
  /** FTPS only: accept a certificate that isn't signed by a trusted authority. Off by default. */
  acceptSelfSigned: boolean
}

export interface Secrets {
  password?: string
  passphrase?: string
}

/** What a renderer may send to save or connect. `id` is set when it edits a saved profile. */
export type ProfileInput = ProfileFields & Secrets & { id?: string }

/** What the renderer gets back for a saved profile: never a secret, only whether one is kept. */
export type PublicProfile = ProfileFields & { id: string; hasPassword: boolean; hasPassphrase: boolean }

export type ConnectRequest = { profileId: string; password?: string; passphrase?: string } | { profile: ProfileInput; save: boolean }

export interface RemoteEntry {
  name: string
  isDir: boolean
  size?: number
  /** Milliseconds since epoch. */
  modified?: number
}

/** A protocol driver: paths are absolute on the server and already checked against the session's root. */
export interface Driver {
  /** True when only one operation may run at a time (FTP). */
  readonly serial: boolean
  /** The login folder, for a profile with no start folder. */
  home(): Promise<string>
  /** null when the folder doesn't exist. */
  list(path: string): Promise<RemoteEntry[] | null>
  /** null when the file doesn't exist. */
  read(path: string): Promise<Buffer | null>
  /** `length` bytes from `offset` (fewer at the end of the file); null when the file doesn't exist. */
  readRange(path: string, offset: number, length: number): Promise<Buffer | null>
  /** Creates missing parent folders. */
  write(path: string, data: Buffer): Promise<void>
  close(): Promise<void>
}
