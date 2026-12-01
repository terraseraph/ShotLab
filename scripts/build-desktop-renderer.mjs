// Builds the web app with relative asset paths and copies it into apps/desktop/renderer for Electron to load from disk.
import { execSync } from 'node:child_process'
import { cpSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
execSync('npm run build -w @shotlab/web', { cwd: root, stdio: 'inherit', env: { ...process.env, BASE_PATH: './' } })

const out = join(root, 'apps/desktop/renderer')
rmSync(out, { recursive: true, force: true })
cpSync(join(root, 'apps/web/dist'), out, { recursive: true })
console.log(`Renderer copied to ${out}`)
