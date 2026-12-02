import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { posix } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { Client as FtpClient, FTPError } from 'basic-ftp'
import SftpClient from 'ssh2-sftp-client'
import type { KnownHosts } from './store'
import type { Driver, ProfileFields, RemoteEntry, Secrets } from './types'
import { safeName } from './validate'

export type Connection = ProfileFields & Secrets

const TIMEOUT = 30_000

/** FTP and FTPS (explicit TLS), through basic-ftp. One control connection, so one operation at a time. */
export async function openFtp(c: Connection): Promise<Driver> {
  const client = new FtpClient(TIMEOUT)
  const access = (): Promise<unknown> =>
    client.access({
      host: c.host,
      port: c.port,
      user: c.username,
      password: c.password ?? '',
      secure: c.protocol === 'ftps',
      secureOptions: c.protocol === 'ftps' ? { host: c.host, servername: isIP(c.host) ? undefined : c.host, rejectUnauthorized: !c.acceptSelfSigned } : undefined
    })
  await access()
  // Servers drop idle control connections: log in again before the next operation instead of failing it.
  const ready = async (): Promise<void> => {
    if (client.closed) await access()
  }
  // 550 is the standard "no such file"; some servers use other codes, so the wording counts too.
  const missing = (e: unknown): boolean => e instanceof FTPError && (e.code === 550 || /no such|not found|enoent|does not exist/i.test(e.message))
  return {
    serial: true,
    async home() {
      await ready()
      return client.pwd()
    },
    async list(path) {
      await ready()
      try {
        const items = await client.list(path)
        return items.filter((i) => safeName(i.name)).map((i): RemoteEntry => ({ name: i.name, isDir: i.isDirectory, size: i.size, modified: i.modifiedAt?.getTime() }))
      } catch (e) {
        if (missing(e)) return null
        throw e
      }
    },
    async read(path) {
      await ready()
      const chunks: Buffer[] = []
      try {
        await client.downloadTo(new Writable({ write: (chunk: Buffer, _enc, cb) => (chunks.push(chunk), cb()) }), path)
      } catch (e) {
        if (missing(e)) return null
        throw e
      }
      return Buffer.concat(chunks)
    },
    async readRange(path, offset, length) {
      await ready()
      const chunks: Buffer[] = []
      let got = 0
      let stopped = false
      try {
        // REST <offset> then RETR; the destination refuses more once it has enough, which drops the data connection.
        await client.downloadTo(
          new Writable({
            write: (chunk: Buffer, _enc, cb) => {
              chunks.push(chunk)
              got += chunk.length
              if (got < length) return cb()
              stopped = true
              cb(new Error('range complete'))
            }
          }),
          path,
          offset
        )
      } catch (e) {
        if (!stopped) {
          if (missing(e)) return null
          throw e
        }
        // The server may still owe a 426 on the control connection, which would be read as the next command's reply:
        // start over with a fresh login (the next call's ready()) instead of trusting the half-finished transfer.
        client.close()
      }
      return Buffer.concat(chunks).subarray(0, length)
    },
    async write(path, data) {
      await ready()
      await client.ensureDir(posix.dirname(path))
      await client.uploadFrom(Readable.from(data), path)
    },
    async close() {
      client.close()
    }
  }
}

/** "SHA256:..." as OpenSSH prints it. */
export const fingerprint = (key: Buffer): string => 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')

/** SFTP through ssh2-sftp-client, with a password or a private key file. The server's host key is checked against `hosts`. */
export async function openSftp(c: Connection, hosts: KnownHosts): Promise<Driver> {
  const sftp = new SftpClient()
  let refused: Error | null = null
  let privateKey: Buffer | undefined
  if (c.keyPath) {
    if ((await stat(c.keyPath)).size > 1 << 16) throw new Error('That key file is too large to be a private key.')
    privateKey = await readFile(c.keyPath)
  }
  try {
    await sftp.connect({
      host: c.host,
      port: c.port,
      username: c.username,
      ...(privateKey ? { privateKey, passphrase: c.passphrase } : { password: c.password ?? '' }),
      readyTimeout: 20_000,
      hostVerifier: ((key: Buffer, verify: (ok: boolean) => void) => {
        hosts.check(c.host, c.port, fingerprint(key)).then(
          () => verify(true),
          (e: Error) => ((refused = e), verify(false))
        )
      }) as never
    })
  } catch (e) {
    throw refused ?? e
  }
  const notFound = async (path: string): Promise<boolean> => (await sftp.exists(path)) === false
  return {
    serial: false,
    async home() {
      return sftp.realPath('.')
    },
    async list(path) {
      try {
        const items = await sftp.list(path)
        const out: RemoteEntry[] = []
        for (const i of items) {
          if (!safeName(i.name)) continue
          let isDir = i.type === 'd'
          // A link to a folder is a folder.
          if (i.type === 'l') isDir = (await sftp.stat(`${path === '/' ? '' : path}/${i.name}`).catch(() => null))?.isDirectory ?? false
          out.push({ name: i.name, isDir, size: i.size, modified: i.modifyTime })
        }
        return out
      } catch (e) {
        if (await notFound(path)) return null
        throw e
      }
    },
    async read(path) {
      try {
        return (await sftp.get(path)) as Buffer
      } catch (e) {
        if (await notFound(path)) return null
        throw e
      }
    },
    async readRange(path, offset, length) {
      try {
        // `end` is inclusive.
        return (await sftp.get(path, undefined, { readStreamOptions: { start: offset, end: offset + length - 1 } })) as Buffer
      } catch (e) {
        if (await notFound(path)) return null
        throw e
      }
    },
    async write(path, data) {
      await sftp.mkdir(posix.dirname(path), true)
      await sftp.put(data, path)
    },
    async close() {
      await sftp.end().catch(() => undefined)
    }
  }
}
