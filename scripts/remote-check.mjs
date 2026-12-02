// Runs the desktop app's FTP and SFTP code (apps/desktop/dist, from `npm run compile -w @shotlab/desktop`) against real
// local servers: ftp-srv for FTP, and an SFTP server built on ssh2's Server class, both serving a temp folder.
// Checks list, read, writing a sidecar and an Edited/ copy, missing files, path escapes, and SFTP host-key trust.
// Not covered: FTPS (ftp-srv's TLS needs a certificate; see docs/SOURCES.md), key-file login, real-world servers.
// Usage: npm run compile -w @shotlab/desktop && node scripts/remote-check.mjs
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, openSync, closeSync, readSync, writeSync, fstatSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const dist = join(fileURLToPath(new URL('..', import.meta.url)), 'apps/desktop/dist')
if (!existsSync(join(dist, 'drivers.js'))) throw new Error('Run `npm run compile -w @shotlab/desktop` first.')
const { openFtp, openSftp } = require(join(dist, 'drivers.js'))
const { Sessions } = require(join(dist, 'remote.js'))
const { KnownHosts } = require(join(dist, 'store.js'))
const FtpSrv = require('ftp-srv')
const ssh2 = require('ssh2')

const root = mkdtempSync(join(tmpdir(), 'shotlab-remote-'))
mkdirSync(join(root, 'photos/trip'), { recursive: true })
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9])
writeFileSync(join(root, 'photos/a.jpg'), jpg)
writeFileSync(join(root, 'photos/trip/b.nef'), Buffer.alloc(300_000, 7))
writeFileSync(join(root, 'secret.txt'), 'outside the start folder')

let failed = 0
const check = async (name, fn) => {
  try {
    await fn()
    console.log('ok  ', name)
  } catch (e) {
    failed++
    console.log('FAIL', name, '\n    ', e?.stack ?? e)
  }
}

/** The same assertions for both protocols: `s` is a Sessions with one open connection `id` rooted at /photos. */
async function suite(label, s, id) {
  await check(`${label}: list root`, async () => {
    const l = await s.list(id, '')
    assert.deepEqual(l.map((e) => [e.name, e.isDir]).sort(), [['a.jpg', false], ['trip', true]])
    assert.equal(l.find((e) => e.name === 'a.jpg').size, jpg.length)
  })
  await check(`${label}: list subfolder`, async () => assert.deepEqual((await s.list(id, 'trip')).map((e) => e.name), ['b.nef']))
  await check(`${label}: read small and large files`, async () => {
    assert.deepEqual(await s.read(id, 'a.jpg'), jpg)
    assert.equal((await s.read(id, 'trip/b.nef')).length, 300_000)
  })
  await check(`${label}: missing file and folder give null`, async () => {
    assert.equal(await s.read(id, '_edits/a.jpg.json'), null)
    assert.equal(await s.list(id, '_edits'), null)
    assert.equal(await s.read(id, 'nope.jpg'), null)
  })
  await check(`${label}: write sidecar creates _edits and can be read back`, async () => {
    const json = Buffer.from(JSON.stringify({ format: 'shotlab/recipe', version: 1 }))
    await s.write(id, '_edits/a.jpg.json', json)
    assert.deepEqual(readFileSync(join(root, 'photos/_edits/a.jpg.json')), json)
    assert.deepEqual(await s.read(id, '_edits/a.jpg.json'), json)
    assert.ok((await s.list(id, '_edits')).some((e) => e.name === 'a.jpg.json'))
    await s.write(id, '_edits/a.jpg.json', Buffer.from('{"v":2}')) // overwrite
    assert.equal(readFileSync(join(root, 'photos/_edits/a.jpg.json'), 'utf8'), '{"v":2}')
  })
  await check(`${label}: write Edited/ copy in a subfolder`, async () => {
    const big = Buffer.alloc(200_000, 9)
    await s.write(id, 'trip/Edited/b.jpg', big)
    assert.deepEqual(readFileSync(join(root, 'photos/trip/Edited/b.jpg')), big)
  })
  await check(`${label}: paths cannot escape the start folder`, async () => {
    for (const p of ['../secret.txt', '..', 'trip/../../secret.txt', '/../secret.txt']) {
      await assert.rejects(async () => s.read(id, p), /Invalid path/, p)
      await assert.rejects(async () => s.list(id, p), /Invalid path/, p)
      await assert.rejects(async () => s.write(id, p, Buffer.from('x')), /Invalid path/, p)
    }
    assert.equal(existsSync(join(root, 'photos/../secret2.txt')), false)
    assert.equal(readFileSync(join(root, 'secret.txt'), 'utf8'), 'outside the start folder')
  })
  await check(`${label}: reads overlap safely`, async () => {
    const all = await Promise.all([s.read(id, 'a.jpg'), s.read(id, 'trip/b.nef'), s.list(id, ''), s.read(id, 'a.jpg')])
    assert.deepEqual(all[0], jpg)
    assert.equal(all[1].length, 300_000)
    assert.deepEqual(all[3], jpg)
  })
}

// ---------------------------------------------------------------------------------------------------------- FTP
{
  const port = 20000 + Math.floor(Math.random() * 10000)
  const ftp = new FtpSrv({ url: `ftp://127.0.0.1:${port}`, anonymous: false, pasv_url: '127.0.0.1', pasv_min: port + 1, pasv_max: port + 50, log: { child: () => ({ trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return this } }), trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} } })
  ftp.on('login', ({ username, password }, resolve, reject) => (username === 'u' && password === 'pw' ? resolve({ root }) : reject(new Error('bad login'))))
  await ftp.listen()
  const conn = { name: 'ftp', protocol: 'ftp', host: '127.0.0.1', port, username: 'u', password: 'pw', root: '/photos', acceptSelfSigned: false }
  const s = new Sessions((c) => openFtp(c))
  await check('ftp: wrong password is refused', async () => {
    await assert.rejects(new Sessions((c) => openFtp(c)).connect({ ...conn, password: 'bad' }))
  })
  await check('ftp: a start folder that does not exist is refused', async () => {
    await assert.rejects(new Sessions((c) => openFtp(c)).connect({ ...conn, root: '/nowhere' }), /doesn't exist/)
  })
  await check('ftp: empty start folder means the login folder', async () => {
    const t = new Sessions((c) => openFtp(c))
    const { sessionId } = await t.connect({ ...conn, root: '' })
    assert.ok((await t.list(sessionId, 'photos')).length > 0)
    await t.close(sessionId)
  })
  const { sessionId } = await s.connect(conn)
  await suite('ftp', s, sessionId)
  await s.closeAll()
  await ftp.close()
  rmSync(join(root, 'photos/_edits'), { recursive: true })
  rmSync(join(root, 'photos/trip/Edited'), { recursive: true })
}

// --------------------------------------------------------------------------------------------------------- SFTP
function sftpServer(hostKey) {
  const abs = (p) => join(root, posix.normalize('/' + p))
  const attrs = (st) => ({ mode: st.mode, uid: 0, gid: 0, size: st.size, atime: Math.floor(st.atimeMs / 1000), mtime: Math.floor(st.mtimeMs / 1000) })
  const { STATUS_CODE: C, flagsToString } = ssh2.utils.sftp
  const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('authentication', (ctx) => (ctx.method === 'password' && ctx.username === 'u' && ctx.password === 'pw' ? ctx.accept() : ctx.reject(['password'])))
    client.on('error', () => {})
    client.on('ready', () =>
      client.on('session', (accept) =>
        accept().on('sftp', (acceptSftp) => {
          const sftp = acceptSftp()
          const files = new Map()
          let n = 0
          const handle = (v) => {
            const b = Buffer.alloc(4)
            b.writeUInt32BE(++n)
            files.set(n, v)
            return b
          }
          const get = (h) => files.get(h.readUInt32BE(0))
          const guard = (id, fn) => {
            try {
              fn()
            } catch (e) {
              sftp.status(id, e.code === 'ENOENT' ? C.NO_SUCH_FILE : C.FAILURE)
            }
          }
          sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: posix.resolve('/', p), longname: '', attrs: {} }]))
          sftp.on('STAT', (id, p) => guard(id, () => sftp.attrs(id, attrs(statSync(abs(p))))))
          sftp.on('LSTAT', (id, p) => guard(id, () => sftp.attrs(id, attrs(statSync(abs(p))))))
          sftp.on('FSTAT', (id, h) => guard(id, () => sftp.attrs(id, attrs(fstatSync(get(h))))))
          sftp.on('SETSTAT', (id) => sftp.status(id, C.OK))
          sftp.on('FSETSTAT', (id) => sftp.status(id, C.OK))
          sftp.on('MKDIR', (id, p) => guard(id, () => (mkdirSync(abs(p)), sftp.status(id, C.OK))))
          sftp.on('OPEN', (id, p, flags) => guard(id, () => sftp.handle(id, handle(openSync(abs(p), flagsToString(flags))))))
          sftp.on('READ', (id, h, off, len) =>
            guard(id, () => {
              const buf = Buffer.alloc(len)
              const got = readSync(get(h), buf, 0, len, off)
              got ? sftp.data(id, buf.subarray(0, got)) : sftp.status(id, C.EOF)
            })
          )
          sftp.on('WRITE', (id, h, off, data) => guard(id, () => (writeSync(get(h), data, 0, data.length, off), sftp.status(id, C.OK))))
          sftp.on('CLOSE', (id, h) => {
            const f = get(h)
            if (typeof f === 'number') closeSync(f)
            files.delete(h.readUInt32BE(0))
            sftp.status(id, C.OK)
          })
          sftp.on('OPENDIR', (id, p) => guard(id, () => sftp.handle(id, handle({ names: readdirSync(abs(p)).map((name) => ({ name, st: statSync(join(abs(p), name)) })), done: false }))))
          sftp.on('READDIR', (id, h) => {
            const d = get(h)
            if (d.done) return sftp.status(id, C.EOF)
            d.done = true
            sftp.name(id, d.names.map(({ name, st }) => ({ filename: name, longname: `${st.isDirectory() ? 'd' : '-'}rw-r--r-- 1 u u ${st.size} Jan 1 00:00 ${name}`, attrs: attrs(st) })))
          })
        })
      )
    )
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })))
}

{
  const keyA = ssh2.utils.generateKeyPairSync('ed25519').private
  const asked = []
  const knownFile = join(root, 'known-hosts.json')
  const hosts = new KnownHosts(knownFile, async (h, p, fp) => (asked.push(fp), true))
  const { server, port } = await sftpServer(keyA)
  const conn = { name: 'sftp', protocol: 'sftp', host: '127.0.0.1', port, username: 'u', password: 'pw', root: '/photos', acceptSelfSigned: false }
  const s = new Sessions((c) => openSftp(c, hosts))
  await check('sftp: wrong password is refused', async () => {
    await assert.rejects(new Sessions((c) => openSftp(c, hosts)).connect({ ...conn, password: 'bad' }))
  })
  const { sessionId } = await s.connect(conn)
  await check('sftp: first connection asked the user once, with a SHA256 fingerprint', () => {
    assert.equal(asked.length, 1)
    assert.match(asked[0], /^SHA256:[A-Za-z0-9+/]{43}$/)
  })
  await suite('sftp', s, sessionId)
  await check('sftp: a known key connects without asking again', async () => {
    const t = new Sessions((c) => openSftp(c, hosts))
    await t.connect(conn)
    await t.closeAll()
    assert.equal(asked.length, 1)
  })
  await s.closeAll()
  server.close()
  const other = await sftpServer(ssh2.utils.generateKeyPairSync('ed25519').private)
  await check('sftp: a different host key on the same address is refused', async () => {
    const t = new Sessions((c) => openSftp(c, hosts))
    // same host:port as the trusted one is what matters, so point the saved entry at the new port
    const saved = JSON.parse(readFileSync(knownFile, 'utf8'))
    writeFileSync(knownFile, JSON.stringify({ [`127.0.0.1:${other.port}`]: Object.values(saved)[0] }))
    await assert.rejects(t.connect({ ...conn, port: other.port }), /HOST KEY CHANGED/)
  })
  await check('sftp: a declined fingerprint is not trusted or remembered', async () => {
    const no = new KnownHosts(join(root, 'known2.json'), async () => false)
    await assert.rejects(new Sessions((c) => openSftp(c, no)).connect({ ...conn, port: other.port }), /not trusted/)
    assert.equal(existsSync(join(root, 'known2.json')), false)
  })
  other.server.close()
}

rmSync(root, { recursive: true, force: true })
console.log(failed ? `\n${failed} check(s) failed` : '\nall remote checks passed')
process.exit(failed ? 1 : 0)
