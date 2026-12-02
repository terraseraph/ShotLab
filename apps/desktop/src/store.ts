import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ProfileInput, PublicProfile, ProfileFields, Secrets } from './types'

/** Encrypts secrets for disk. In the app this is Electron's safeStorage (the OS keychain / DPAPI). */
export interface SecretBox {
  available(): boolean
  encrypt(s: string): string
  decrypt(s: string): string
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

/** Write to a temp file then swap it in, so a crash never leaves half a file. */
async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  await rename(tmp, file)
}

interface Stored extends ProfileFields {
  id: string
  /** safeStorage blobs (base64), never plain text. */
  password?: string
  passphrase?: string
}

/** Saved connections: `remote-profiles.json` in the app's user-data folder. Secrets are encrypted, and only main ever decrypts them. */
export class ProfileStore {
  private chain: Promise<unknown> = Promise.resolve()
  constructor(
    private file: string,
    private box: SecretBox
  ) {}

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn)
    this.chain = p.catch(() => undefined)
    return p
  }

  private async all(): Promise<Stored[]> {
    const j = await readJson<{ profiles?: Stored[] }>(this.file, {})
    return Array.isArray(j.profiles) ? j.profiles : []
  }

  private pub(s: Stored): PublicProfile {
    const { password, passphrase, ...rest } = s
    return { ...rest, hasPassword: !!password, hasPassphrase: !!passphrase }
  }

  list(): Promise<PublicProfile[]> {
    return this.locked(async () => (await this.all()).map((s) => this.pub(s)))
  }

  /** Saved details with secrets decrypted, for main's own use only. */
  async resolve(id: string): Promise<(ProfileFields & Secrets & { id: string }) | null> {
    const s = (await this.locked(() => this.all())).find((p) => p.id === id)
    if (!s) return null
    const { password, passphrase, ...rest } = s
    try {
      return { ...rest, ...(password ? { password: this.box.decrypt(password) } : {}), ...(passphrase ? { passphrase: this.box.decrypt(passphrase) } : {}) }
    } catch {
      return rest // the keychain changed: ask for the secret again
    }
  }

  /** A secret left undefined keeps the saved one; a string replaces it ('' clears it). Not kept at all when the OS can't encrypt. */
  save(input: ProfileInput): Promise<PublicProfile> {
    return this.locked(async () => {
      const list = await this.all()
      const old = input.id ? list.find((p) => p.id === input.id) : undefined
      const keep = (v: string | undefined, prev: string | undefined): string | undefined => (v === undefined ? (this.box.available() ? prev : undefined) : v && this.box.available() ? this.box.encrypt(v) : undefined)
      const { id: _id, password, passphrase, ...fields } = input
      const next: Stored = { ...fields, id: old?.id ?? randomUUID().replace(/-/g, '') }
      const pw = keep(password, old?.password)
      const pp = keep(passphrase, old?.passphrase)
      if (pw) next.password = pw
      if (pp) next.passphrase = pp
      await writeJson(this.file, { version: 1, profiles: old ? list.map((p) => (p.id === old.id ? next : p)) : [...list, next] })
      return this.pub(next)
    })
  }

  remove(id: string): Promise<void> {
    return this.locked(async () => writeJson(this.file, { version: 1, profiles: (await this.all()).filter((p) => p.id !== id) }))
  }
}

/** SFTP host keys the user has trusted: `known-hosts.json` ("host:port" -> "SHA256:..."). Trust on first use, refuse on mismatch. */
export class KnownHosts {
  private chain: Promise<unknown> = Promise.resolve()
  constructor(
    private file: string,
    /** Shows the fingerprint to the user; true if they trust it. */
    private confirm: (host: string, port: number, fingerprint: string) => Promise<boolean>
  ) {}

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn)
    this.chain = p.catch(() => undefined)
    return p
  }

  private key = (host: string, port: number): string => `${host.toLowerCase()}:${port}`

  /** Resolves if the key is trusted (already, or the user just said so). Throws otherwise. */
  check(host: string, port: number, fingerprint: string): Promise<void> {
    return this.locked(async () => {
      const hosts = await readJson<Record<string, string>>(this.file, {})
      const known = hosts[this.key(host, port)]
      if (known === fingerprint) return
      if (known) throw new Error(`HOST KEY CHANGED for ${host}:${port}. Saved ${known}, server now shows ${fingerprint}. Refusing to connect: someone may be intercepting the connection. If the server was reinstalled, forget the saved key and connect again.`)
      if (!(await this.confirm(host, port, fingerprint))) throw new Error(`The host key for ${host}:${port} was not trusted, so ShotLab did not connect.`)
      await writeJson(this.file, { ...hosts, [this.key(host, port)]: fingerprint })
    })
  }

  forget(host: string, port: number): Promise<void> {
    return this.locked(async () => {
      const hosts = await readJson<Record<string, string>>(this.file, {})
      delete hosts[this.key(host, port)]
      await writeJson(this.file, hosts)
    })
  }
}
