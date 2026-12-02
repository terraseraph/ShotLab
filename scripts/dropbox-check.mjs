// Dev check for DropboxSource against a simulated Dropbox HTTP API (no app key or network needed):
// listing with pagination, non-ASCII paths in Dropbox-API-Arg, downloads, batched thumbnails, sidecar and copy uploads.
//   node scripts/dropbox-check.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'rolldown'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(mkdtempSync(join(tmpdir(), 'dbx-')), 'sources.mjs')
await build({ input: join(root, 'packages/sources/src/index.ts'), output: { file: out, format: 'esm' }, external: [/^@shotlab/], logLevel: 'silent' })
// the bundle only needs types from @shotlab/grade, which are erased; no runtime import remains
const { DropboxSource, dropboxArg } = await import(pathToFileURL(out).href)

// --- the fake Dropbox: path (lowercase) -> bytes; folders implied by their files ---
const files = new Map()
const put = (p, data) => files.set(p, typeof data === 'string' ? new TextEncoder().encode(data) : data)
put('/shoot/a.jpg', 'JPEG-A')
put('/shoot/b.nef', 'RAW-B')
put('/shoot/notes.txt', 'not a photo')
put('/shoot/Café é.jpg', 'JPEG-CAFE')
put('/shoot/sub/c.png', 'PNG-C')
const sidecarOf = (exposure) => ({ format: 'shotlab/recipe', version: 1, file: { name: 'a.jpg' }, active: 'v1', versions: [{ id: 'v1', name: 'Original edit', recipe: { exposure } }], updatedAt: 0, writer: 'test' })
put('/shoot/_edits/a.jpg.json', JSON.stringify(sidecarOf(1)))
for (let i = 0; i < 5; i++) put(`/many/p${i}.jpg`, 'x')

const calls = []
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
const entriesOf = (dir) => {
  const seen = new Map()
  for (const p of files.keys()) {
    if (!p.startsWith(dir + '/')) continue
    const rest = p.slice(dir.length + 1)
    const [first, ...more] = rest.split('/')
    if (more.length) seen.set(first, { '.tag': 'folder', name: first })
    else seen.set(first, { '.tag': 'file', name: first, size: files.get(p).length, server_modified: '2026-11-27T01:02:03Z' })
  }
  return [...seen.values()]
}
let cursors = new Map()
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  const h = init.headers
  assert.equal(h.Authorization, 'Bearer tok', 'bearer token')
  const arg = h['Dropbox-API-Arg']
  if (arg !== undefined) assert.match(arg, /^[\x20-\x7e]*$/, 'Dropbox-API-Arg must be ASCII')
  const a = arg && JSON.parse(arg)
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
  calls.push(u.pathname + (a ? ' ' + a.path : ''))
  switch (u.pathname) {
    case '/2/files/list_folder': {
      const all = entriesOf(body.path)
      if (!all.length) return json({ error_summary: 'path/not_found/..', error: {} }, 409)
      if (body.path === '/many') {
        cursors.set('c1', all.slice(2))
        return json({ entries: all.slice(0, 2), cursor: 'c1', has_more: true })
      }
      return json({ entries: all, cursor: 'x', has_more: false })
    }
    case '/2/files/list_folder/continue': {
      const rest = cursors.get(body.cursor)
      return json({ entries: rest, cursor: 'x', has_more: false })
    }
    case '/2/files/download': {
      const f = files.get(a.path)
      return f ? new Response(f) : json({ error_summary: 'path/not_found/.' }, 409)
    }
    case '/2/files/get_thumbnail_batch':
      assert.ok(body.entries.length <= 25)
      return json({ entries: body.entries.map((e) => (files.has(e.path) ? { '.tag': 'success', thumbnail: Buffer.from('THUMB:' + e.path).toString('base64') } : { '.tag': 'failure', failure: {} })) })
    case '/2/files/upload':
      assert.equal(a.mode, 'overwrite')
      assert.equal(h['Content-Type'], 'application/octet-stream')
      put(a.path, new Uint8Array(await init.body.arrayBuffer()))
      return json({ name: a.path })
    default:
      return json({ error_summary: 'nope' }, 404)
  }
}

const src = new DropboxSource('t', async () => 'tok')
const text = async (b) => new TextDecoder().decode(await b.arrayBuffer())

// header escaping
assert.equal(dropboxArg({ path: '/é😀' }), '{"path":"/\\u00e9\\ud83d\\ude00"}')

// listing: folders (without _edits), photos only, sorted
const root1 = await src.list('shoot')
assert.deepEqual(root1.folders.map((f) => [f.name, f.id]), [['sub', 'shoot/sub']])
assert.deepEqual(root1.photos.map((p) => p.name), ['a.jpg', 'b.nef', 'Café é.jpg'])
assert.equal(root1.photos[1].kind, 'raw')
assert.equal((await src.list('shoot/sub')).photos[0].id, 'shoot/sub/c.png')
assert.equal((await src.list('many')).photos.length, 5, 'pagination via list_folder/continue')
assert.deepEqual((await src.list('nowhere')).photos, [], 'missing folder lists empty')

// download once (concurrent + repeat)
const [a, cafe] = root1.photos.filter((p) => p.name !== 'b.nef')
calls.length = 0
const reads = await Promise.all([src.read(a), src.read(a), src.read(a)])
await src.read(a)
assert.equal(await text(reads[0]), 'JPEG-A')
assert.equal(calls.filter((c) => c.includes('download')).length, 1, 'one download per original')
assert.equal(await text(await src.read(cafe)), 'JPEG-CAFE', 'non-ASCII file name')

// thumbnails: batched, RAW skipped
calls.length = 0
const th = await Promise.all(root1.photos.map((p) => src.thumbnail(p)))
assert.equal(await text(th[0]), 'THUMB:/shoot/a.jpg')
assert.equal(th[1], null, 'RAW has no Dropbox thumbnail')
assert.equal(calls.filter((c) => c.includes('get_thumbnail_batch')).length, 1, 'one batch call')

// sidecars: read existing, none for others, overwrite on write, index refreshed
assert.equal((await src.readSidecar(a)).versions[0].recipe.exposure, 1)
assert.equal(await src.readSidecar(cafe), null)
const sc = sidecarOf(2)
await src.writeSidecar(a, sc)
await src.writeSidecar(a, sc) // overwrite, no error
await src.writeSidecar(cafe, sc)
assert.equal((await src.readSidecar(a)).versions[0].recipe.exposure, 2)
assert.ok(files.has('/shoot/_edits/Café é.jpg.json'), 'sidecar written beside a non-ASCII photo')
assert.ok((await src.readSidecar(cafe)), 'new sidecar found after the index refreshed')
// a folder with no _edits yet
assert.equal(await src.readSidecar({ ...a, dir: 'many', id: 'many/p0.jpg', name: 'p0.jpg' }), null)

// copies go to Edited/
await src.saveCopy(a, 'a-edit.jpg', new Blob(['OUT'], { type: 'image/jpeg' }))
assert.equal(await text(new Blob([files.get('/shoot/Edited/a-edit.jpg')])), 'OUT')

// 401 -> sign-in message
const real = globalThis.fetch
globalThis.fetch = async () => new Response('', { status: 401 })
await assert.rejects(src.list('shoot'), /sign-in expired/)
globalThis.fetch = real
console.log('dropbox-check: all passed')
