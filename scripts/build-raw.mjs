// Builds native/shotlab-raw to WebAssembly and copies it to apps/web/src/lab/raw/ (committed, so building the web app
// doesn't need Rust). Needs: rustup target add wasm32-unknown-unknown
import { execSync } from 'node:child_process'
import { copyFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const crate = join(root, 'native/shotlab-raw')
execSync('cargo build --release --target wasm32-unknown-unknown', { cwd: crate, stdio: 'inherit' })
const from = join(crate, 'target/wasm32-unknown-unknown/release/shotlab_raw.wasm')
const to = join(root, 'apps/web/src/lab/raw/shotlab_raw.wasm')
copyFileSync(from, to)
console.log(`shotlab_raw.wasm: ${(statSync(to).size / 1e6).toFixed(1)} MB -> ${to}`)
