import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const version = (JSON.parse(readFileSync(here('../../package.json'), 'utf8')) as { version: string }).version

// BASE_PATH: "/" for nxs or a custom domain, "/<repo>/" for a GitHub Pages project site.
// The desktop app loads the build from disk, so it builds with "./".
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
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
