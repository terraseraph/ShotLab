import { randomUUID } from 'node:crypto'
import type { Connection } from './drivers'
import type { Driver, RemoteEntry } from './types'
import { cleanRoot, joinUnder, parseId, parseRange } from './validate'

interface Session {
  driver: Driver
  /** Absolute folder on the server; nothing outside it is reachable through this session. */
  root: string
  queue: Promise<unknown>
}

const MAX_SESSIONS = 8

/**
 * The open connections. The renderer only ever holds a session id; every path it sends is a path below the session's
 * root and is checked here, so it cannot reach other parts of the server (or the computer) through a session.
 * ponytail: a server-side symlink inside the root can still point outside it; nothing on the client can see that.
 */
export class Sessions {
  private map = new Map<string, Session>()

  constructor(private open: (c: Connection) => Promise<Driver>) {}

  async connect(c: Connection): Promise<{ sessionId: string; label: string }> {
    if (this.map.size >= MAX_SESSIONS) throw new Error('Too many open connections. Close one first.')
    const driver = await this.open(c)
    try {
      const root = c.root || cleanRoot((await driver.home()).split(String.fromCharCode(92)).join('/')) || '/'
      // The start folder has to exist, so a typo fails here and not as an empty gallery.
      if (!(await driver.list(root))) throw new Error(`The folder ${root} doesn't exist on ${c.host}.`)
      const sessionId = randomUUID().replace(/-/g, '')
      this.map.set(sessionId, { driver, root, queue: Promise.resolve() })
      return { sessionId, label: c.name || c.host }
    } catch (e) {
      await driver.close().catch(() => undefined)
      throw e
    }
  }

  private get(id: unknown): Session {
    const s = this.map.get(parseId(id, 'session'))
    if (!s) throw new Error('That connection is closed. Open it again.')
    return s
  }

  /** FTP does one thing at a time; SFTP can overlap. */
  private run<T>(s: Session, fn: () => Promise<T>): Promise<T> {
    if (!s.driver.serial) return fn()
    const p = s.queue.then(fn, fn)
    s.queue = p.catch(() => undefined)
    return p
  }

  list(id: unknown, dir: unknown): Promise<RemoteEntry[] | null> {
    const s = this.get(id)
    const path = joinUnder(s.root, dir)
    return this.run(s, () => s.driver.list(path))
  }

  read(id: unknown, file: unknown): Promise<Buffer | null> {
    const s = this.get(id)
    const path = joinUnder(s.root, file)
    if (path === s.root) throw new Error('Invalid path')
    return this.run(s, () => s.driver.read(path))
  }

  readRange(id: unknown, file: unknown, offset: unknown, length: unknown): Promise<Buffer | null> {
    const s = this.get(id)
    const path = joinUnder(s.root, file)
    if (path === s.root) throw new Error('Invalid path')
    const r = parseRange(offset, length)
    return this.run(s, () => s.driver.readRange(path, r.offset, r.length))
  }

  write(id: unknown, file: unknown, data: Buffer): Promise<void> {
    const s = this.get(id)
    const path = joinUnder(s.root, file)
    if (path === s.root) throw new Error('Invalid path')
    return this.run(s, () => s.driver.write(path, data))
  }

  async close(id: unknown): Promise<void> {
    const sid = parseId(id, 'session')
    const s = this.map.get(sid)
    if (!s) return
    this.map.delete(sid)
    await s.driver.close().catch(() => undefined)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.map.keys()].map((id) => this.close(id)))
  }
}
