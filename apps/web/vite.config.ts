import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const version = (JSON.parse(readFileSync(here('../../package.json'), 'utf8')) as { version: string }).version

// Fills sw.js with the built shell (index.html + hashed assets, relative to the SW). The ~28 MB ort-wasm files are left out:
// the SW caches them only when they are fetched.
function precacheSw(): Plugin {
  return {
    name: 'shotlab-sw',
    apply: 'build',
    writeBundle(opts, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !f.includes('ort-wasm') && /\.(js|css)$/.test(f))
      const files = ['./', './manifest.webmanifest', './icon-192.png', './favicon.svg', ...built.map((f) => './' + f)]
      const path = (opts.dir ?? 'dist') + '/sw.js'
      writeFileSync(path, readFileSync(path, 'utf8').replace('__PRECACHE__', JSON.stringify(files)).replace('__VERSION__', version + '-' + Date.now().toString(36)))
    }
  }
}

// BASE_PATH: "/" for nxs or a custom domain, "/<repo>/" for a GitHub Pages project site.
// The desktop app loads the build from disk, so it builds with "./".
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), precacheSw()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: {
    // The editor UI is shared with ShotDrop and keeps ShotDrop's import paths, so its files stay diffable.
    alias: {
      '@shared/grade': here('../../packages/grade/src/grade.ts'),
      '@shared/looks': here('../../packages/grade/src/looks.ts'),
      '@shared/types': here('./src/shot.ts')
    }
  },
  // 5180 so it can run alongside ShotDrop's dev server (5173).
  server: { port: 5180, strictPort: true },
  preview: { port: 5181, strictPort: true },
  build: { target: 'es2023', sourcemap: true }
  // Cross-origin isolation (COOP/COEP) is deliberately off for now: it is needed for threaded WASM RAW decode but
  // breaks Google/Dropbox sign-in popups. See docs/ARCHITECTURE.md, "Threads vs sign-in popups".
})
