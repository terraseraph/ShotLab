// Writes apps/web/public/third-party-notices.txt: the licence text of every third-party package the site ships
// (npm runtime dependencies of apps/web, and the Rust crates compiled into the RAW decoder's WebAssembly), plus the npm
// runtime dependencies of the desktop app (apps/desktop), which only the desktop installer ships, labelled "desktop app".
// Run after changing dependencies: `npm run notices`. Needs `cargo` for the Rust part.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'apps/web/public/third-party-notices.txt')

const licenceText = (dir) => {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice)/i.test(f.name))
    .map((f) => f.name)
    .sort()
  return files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n')
}

// npm: walk apps/web's runtime dependencies (workspace packages are ShotLab's own code).
const npm = new Map()
const desktopNpm = new Map()
const findPkg = (name, from) => {
  for (let d = from; ; d = dirname(d)) {
    const p = join(d, 'node_modules', name)
    if (existsSync(join(p, 'package.json'))) return p
    if (dirname(d) === d) return null
  }
}
const walk = (name, from, into = npm) => {
  if (name.startsWith('@shotlab/')) return
  const dir = findPkg(name, from)
  if (!dir) return // optional dependency not installed on this platform
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const id = `${pkg.name}@${pkg.version}`
  if (into.has(id) || npm.has(id)) return
  into.set(id, { name: pkg.name, version: pkg.version, licence: pkg.license ?? pkg.licenses?.[0]?.type ?? '?', text: licenceText(dir) })
  for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, dir, into)
}
const web = JSON.parse(readFileSync(join(root, 'apps/web/package.json'), 'utf8'))
for (const dep of Object.keys(web.dependencies)) walk(dep, join(root, 'apps/web'))
const desktop = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8'))
for (const dep of Object.keys(desktop.dependencies ?? {})) walk(dep, join(root, 'apps/desktop'), desktopNpm)

// Rust: normal dependencies of shotlab-raw for the wasm target, skipping proc-macros (they run at build time only).
const meta = JSON.parse(
  execFileSync('cargo', ['metadata', '--format-version', '1', '--filter-platform', 'wasm32-unknown-unknown'], {
    cwd: join(root, 'native/shotlab-raw'),
    maxBuffer: 1 << 28
  }).toString()
)
const byId = new Map(meta.packages.map((p) => [p.id, p]))
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]))
const crates = new Map()
const visit = (id) => {
  const p = byId.get(id)
  if (crates.has(id) || p.targets.some((t) => t.kind.includes('proc-macro'))) return
  crates.set(id, p)
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg)
}
visit(meta.resolve.root)

// Packages that ship without a licence file: the standard text with their copyright holder, from their repositories.
const MIT = (who) =>
  `MIT License

Copyright (c) ${who}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
const ISC = (who) =>
  `ISC License

Copyright (c) ${who}

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`
const sibling = (crate) => {
  const d = meta.packages.find((p) => p.name === crate)
  return d ? licenceText(dirname(d.manifest_path)) : ''
}
const FALLBACK = {
  'onnxruntime-web': () => MIT('Microsoft Corporation'),
  'onnxruntime-common': () => MIT('Microsoft Corporation'),
  'guid-typescript': () => ISC('nicolas (https://github.com/NicolasDeveloper/guid-typescript)'),
  'alloc-stdlib': () => sibling('alloc-no-stdlib') // same repository and licence
}
const missing = []
const textOr = (name, text) => text || FALLBACK[name]?.() || (missing.push(name), '')

const rule = '='.repeat(100)
const parts = [
  'ShotLab third-party notices',
  'ShotLab itself is licensed under the Apache License 2.0 (see LICENSE and NOTICE in https://github.com/terraseraph/ShotLab).',
  'It includes the following software. Generated by scripts/notices.mjs; do not edit by hand.',
  '',
  rule,
  'RawNIND UtNet2 (Bayer) model, used by AI Denoise. Downloaded on first use, not bundled.',
  'By Benoit Brummer (UCLouvain). Licensed under CC BY 4.0: https://creativecommons.org/licenses/by/4.0/',
  'Source: https://github.com/trougnouf/rawnind_jddc. Converted to ONNX (weights unchanged) and mirrored by RAWmakase.',
  'Paper: Benoit Brummer and Christophe De Vleeschouwer, "Joint Denoising, Demosaicing, and Compression", arXiv:2501.08924.',
  rule,
  'SlimSAM-77 models (vision encoder and prompt-encoder / mask-decoder, 8-bit), used by Select object. Downloaded on first use, not bundled.',
  'By Zigeng Chen et al. (NUS). Licensed under Apache-2.0: https://github.com/czg1225/SlimSAM/blob/master/LICENSE',
  'Source: https://huggingface.co/Xenova/slimsam-77-uniform (ONNX export by Xenova). Paper: arXiv:2312.05284.',
  rule,
  "SCUNet color_real_psnr model, used by AI Denoise on JPEG, PNG, WebP, HEIC and RAWs RawNIND can't take. Downloaded on first use, not bundled.",
  'By Kai Zhang, Yawei Li, Jingyun Liang, Jiezhang Cao, Yulun Zhang, Hao Tang, Deng-Ping Fan, Radu Timofte, Luc Van Gool. Licensed under Apache-2.0: https://github.com/cszn/SCUNet/blob/main/LICENSE',
  'Source: https://github.com/cszn/SCUNet (ONNX export by Heliosoph: https://huggingface.co/Heliosoph/scunet-onnx). Paper: "Practical Blind Image Denoising via Swin-Conv-UNet and Data Synthesis", arXiv:2203.13278.'
]
for (const p of [...crates.values()].sort((a, b) => a.name.localeCompare(b.name))) {
  if (p.name === 'shotlab-raw') continue
  const text = textOr(p.name, licenceText(dirname(p.manifest_path)) || licenceText(join(dirname(p.manifest_path), '../..')))
  parts.push(rule, `${p.name} ${p.version} (Rust crate, in the RAW decoder) — ${p.license ?? '?'}`, p.repository ?? '', '', text)
}
for (const p of [...npm.values()].sort((a, b) => a.name.localeCompare(b.name))) {
  parts.push(rule, `${p.name} ${p.version} (npm) — ${p.licence}`, '', textOr(p.name, p.text))
}
for (const p of [...desktopNpm.values()].sort((a, b) => a.name.localeCompare(b.name))) {
  parts.push(rule, `${p.name} ${p.version} (npm, desktop app only) — ${p.licence}`, '', textOr(p.name, p.text))
}
writeFileSync(out, parts.join('\n') + '\n')
console.log(`notices: ${crates.size - 1} crates, ${npm.size} npm packages, ${desktopNpm.size} desktop-app packages -> ${out}`)
