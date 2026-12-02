import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Sessions } from './remote'
import { KnownHosts, ProfileStore, type SecretBox } from './store'
import type { Driver } from './types'
import { cleanRel, cleanRoot, joinUnder, parseBytes, parseConnect, parseProfile, parseRange, safeName } from './validate'

describe('path validation', () => {
  it('cleans relative paths', () => {
    expect(cleanRel('')).toBe('')
    expect(cleanRel('/a//b/./c/')).toBe('a/b/c')
  })
  it('refuses to leave the root', () => {
    for (const p of ['..', '../x', 'a/../../x', 'a/..', '/..', 'a\\..\\b', 'a\0b', 'a\nb'])
      expect(() => cleanRel(p), p).toThrow()
    expect(() => cleanRel(5)).toThrow()
    expect(() => cleanRel(undefined)).toThrow()
  })
  it('joins below the root', () => {
    expect(joinUnder('/photos', '')).toBe('/photos')
    expect(joinUnder('/photos', 'a/b.jpg')).toBe('/photos/a/b.jpg')
    expect(joinUnder('/', 'a')).toBe('/a')
    expect(() => joinUnder('/photos', '../etc/passwd')).toThrow()
    expect(() => joinUnder('photos', 'a')).toThrow()
  })
  it('normalises the start folder', () => {
    expect(cleanRoot('')).toBe('')
    expect(cleanRoot('photos/2026/')).toBe('/photos/2026')
    expect(cleanRoot('/a/../b')).toBe('/b')
    expect(cleanRoot('/')).toBe('/')
  })
  it('filters unsafe names from a listing', () => {
    expect(['a.jpg', '..', '.', 'x/y', 'x\\y', '', 'ok name.NEF'].filter(safeName)).toEqual(['a.jpg', 'ok name.NEF'])
  })
})

describe('range validation', () => {
  it('accepts whole-number offsets and bounded lengths', () => {
    expect(parseRange(0, 1)).toEqual({ offset: 0, length: 1 })
    expect(parseRange(5e9, 16 << 20)).toEqual({ offset: 5e9, length: 16 << 20 })
  })
  it('rejects the rest', () => {
    for (const [o, l] of [[-1, 10], [1.5, 10], [0, 0], [0, -5], [0, (16 << 20) + 1], [0, 2.5], ['0', 10], [0, '10'], [NaN, 1], [0, Infinity], [2 ** 60, 1], [undefined, 1], [0, null]])
      expect(() => parseRange(o, l), `${o} ${l}`).toThrow()
  })
})

describe('argument parsing', () => {
  const ok = { protocol: 'sftp', host: 'example.com', username: 'me', password: 'pw', root: 'photos' }
  it('fills defaults', () => {
    expect(parseProfile(ok)).toMatchObject({ port: 22, root: '/photos', name: 'example.com', acceptSelfSigned: false })
    expect(parseProfile({ ...ok, protocol: 'ftps' }).port).toBe(21)
  })
  it('rejects bad input', () => {
    for (const bad of [null, 'x', [], { ...ok, protocol: 'http' }, { ...ok, host: 'a b' }, { ...ok, host: '' }, { ...ok, port: 0 }, { ...ok, port: 1.5 }, { ...ok, port: '22' }, { ...ok, username: '' }, { ...ok, root: 'a\\b' }, { ...ok, id: '../x' }, { ...ok, protocol: 'ftp', keyPath: '/k' }, { ...ok, acceptSelfSigned: 'yes' }])
      expect(() => parseProfile(bad), JSON.stringify(bad)).toThrow()
  })
  it('only ftps may accept self-signed certificates', () => {
    expect(parseProfile({ ...ok, protocol: 'ftps', acceptSelfSigned: true }).acceptSelfSigned).toBe(true)
    expect(parseProfile({ ...ok, protocol: 'ftp', acceptSelfSigned: true }).acceptSelfSigned).toBe(false)
  })
  it('parses connect requests both ways', () => {
    expect(parseConnect({ profileId: 'abc123' })).toMatchObject({ profileId: 'abc123' })
    expect(parseConnect({ profile: ok, save: true })).toMatchObject({ save: true })
    expect(() => parseConnect({ profileId: '../x' })).toThrow()
    expect(() => parseConnect({})).toThrow()
  })
  it('accepts bytes only', () => {
    expect(parseBytes(new Uint8Array([1, 2]))).toHaveLength(2)
    expect(parseBytes(new ArrayBuffer(3))).toHaveLength(3)
    expect(() => parseBytes('text')).toThrow()
    expect(() => parseBytes({ length: 1 })).toThrow()
  })
})

/** A driver that records the paths it is asked for. */
function fake(): Driver & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    serial: true,
    home: async () => '/home/me',
    list: async (p) => (calls.push('list ' + p), p.startsWith('/home/me') || p.startsWith('/photos') ? [] : null),
    read: async (p) => (calls.push('read ' + p), Buffer.from('x')),
    readRange: async (p, o, l) => (calls.push(`range ${p} ${o} ${l}`), Buffer.alloc(l)),
    write: async (p) => void calls.push('write ' + p),
    close: async () => void calls.push('close')
  }
}
const conn = { name: 'n', protocol: 'ftp' as const, host: 'h', port: 21, username: 'u', root: '/photos', acceptSelfSigned: false }

describe('Sessions', () => {
  it('keeps every path below the root', async () => {
    const d = fake()
    const s = new Sessions(async () => d)
    const { sessionId } = await s.connect(conn)
    await s.list(sessionId, 'a')
    await s.read(sessionId, 'a/b.jpg')
    await s.write(sessionId, 'a/_edits/b.jpg.json', Buffer.from('{}'))
    expect(d.calls).toEqual(['list /photos', 'list /photos/a', 'read /photos/a/b.jpg', 'write /photos/a/_edits/b.jpg.json'])
    for (const bad of ['..', '../x', 'a/../..', '/../etc']) {
      await expect(async () => s.list(sessionId, bad)).rejects.toThrow()
      await expect(async () => s.read(sessionId, bad)).rejects.toThrow()
      await expect(async () => s.write(sessionId, bad, Buffer.alloc(1))).rejects.toThrow()
    }
    expect(d.calls).toHaveLength(4) // nothing reached the driver
  })
  it('checks ranged reads like reads', async () => {
    const d = fake()
    const s = new Sessions(async () => d)
    const { sessionId } = await s.connect(conn)
    expect((await s.readRange(sessionId, 'a/b.nef', 100, 50))?.length).toBe(50)
    expect(d.calls.at(-1)).toBe('range /photos/a/b.nef 100 50')
    const n = d.calls.length
    for (const [f, o, l] of [['../x', 0, 1], ['', 0, 1], ['a.nef', -1, 1], ['a.nef', 0, 1e9], ['a.nef', 0.5, 1]] as const) await expect(async () => s.readRange(sessionId, f, o, l)).rejects.toThrow()
    expect(d.calls).toHaveLength(n)
  })
  it('cannot read or write the root itself as a file', async () => {
    const s = new Sessions(async () => fake())
    const { sessionId } = await s.connect(conn)
    await expect(async () => s.read(sessionId, '')).rejects.toThrow()
    await expect(async () => s.write(sessionId, '/', Buffer.alloc(1))).rejects.toThrow()
  })
  it('refuses unknown or malformed session ids, and closed sessions', async () => {
    const d = fake()
    const s = new Sessions(async () => d)
    await expect(async () => s.list('nope', '')).rejects.toThrow()
    await expect(async () => s.list({}, '')).rejects.toThrow()
    const { sessionId } = await s.connect(conn)
    await s.close(sessionId)
    expect(d.calls).toContain('close')
    await expect(async () => s.list(sessionId, '')).rejects.toThrow(/closed/)
  })
  it('uses the login folder when there is no start folder, and checks that the folder exists', async () => {
    const d = fake()
    const s = new Sessions(async () => d)
    await s.connect({ ...conn, root: '' })
    expect(d.calls[0]).toBe('list /home/me')
    await expect(s.connect({ ...conn, root: '/nope' })).rejects.toThrow(/doesn't exist/)
    expect(d.calls.at(-1)).toBe('close')
  })
})

const box: SecretBox = { available: () => true, encrypt: (s) => 'enc:' + Buffer.from(s).toString('base64'), decrypt: (s) => Buffer.from(s.slice(4), 'base64').toString() }
let dir = ''
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'shotlab-test-'))))
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('ProfileStore', () => {
  const input = () => parseProfile({ protocol: 'ftp', host: 'h', username: 'u', password: 'secret-pw' })
  it('never returns or stores a secret in plain text', async () => {
    const st = new ProfileStore(join(dir, 'p.json'), box)
    const saved = await st.save(input())
    expect(JSON.stringify(saved)).not.toContain('secret-pw')
    expect(saved).toMatchObject({ hasPassword: true, hasPassphrase: false })
    expect(JSON.stringify(await st.list())).not.toContain('secret-pw')
    expect(await readFile(join(dir, 'p.json'), 'utf8')).not.toContain('secret-pw')
    expect((await st.resolve(saved.id))?.password).toBe('secret-pw')
  })
  it('keeps the saved secret when an edit leaves it blank, and replaces or clears it otherwise', async () => {
    const st = new ProfileStore(join(dir, 'p.json'), box)
    const { id } = await st.save(input())
    await st.save({ ...parseProfile({ protocol: 'ftp', host: 'h2', username: 'u' }), id })
    expect(await st.resolve(id)).toMatchObject({ host: 'h2', password: 'secret-pw' })
    await st.save({ ...parseProfile({ protocol: 'ftp', host: 'h2', username: 'u', password: 'new' }), id })
    expect((await st.resolve(id))?.password).toBe('new')
    await st.save({ ...parseProfile({ protocol: 'ftp', host: 'h2', username: 'u', password: '' }), id })
    expect((await st.list())[0]).toMatchObject({ hasPassword: false })
    expect(await st.list()).toHaveLength(1)
  })
  it('does not persist secrets when the OS cannot encrypt them', async () => {
    const st = new ProfileStore(join(dir, 'p.json'), { ...box, available: () => false })
    const saved = await st.save(input())
    expect(saved.hasPassword).toBe(false)
    expect(await readFile(join(dir, 'p.json'), 'utf8')).not.toContain('secret-pw')
  })
  it('removes profiles', async () => {
    const st = new ProfileStore(join(dir, 'p.json'), box)
    const { id } = await st.save(input())
    await st.remove(id)
    expect(await st.list()).toEqual([])
  })
})

describe('KnownHosts', () => {
  it('trusts on first use, then refuses a different key', async () => {
    const asked: string[] = []
    const hosts = new KnownHosts(join(dir, 'k.json'), async (_h, _p, fp) => (asked.push(fp), true))
    await hosts.check('Example.com', 22, 'SHA256:aaa')
    await hosts.check('example.com', 22, 'SHA256:aaa') // remembered, no second question
    expect(asked).toEqual(['SHA256:aaa'])
    await expect(hosts.check('example.com', 22, 'SHA256:bbb')).rejects.toThrow(/HOST KEY CHANGED/)
    await hosts.check('example.com', 2222, 'SHA256:bbb') // another port is another host
    await hosts.forget('example.com', 22)
    await hosts.check('example.com', 22, 'SHA256:bbb')
  })
  it('does not remember a key the user declines', async () => {
    const hosts = new KnownHosts(join(dir, 'k.json'), async () => false)
    await expect(hosts.check('h', 22, 'SHA256:x')).rejects.toThrow(/not trusted/)
    const yes = new KnownHosts(join(dir, 'k.json'), async () => true)
    await yes.check('h', 22, 'SHA256:y')
  })
})
