import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// BASE_PATH: "/" for nxs or a custom domain, "/<repo>/" for a GitHub Pages project site.
// The desktop app loads the build from disk, so it builds with "./".
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  // 5180 so it can run alongside ShotDrop's dev server (5173).
  server: { port: 5180, strictPort: true },
  preview: { port: 5181, strictPort: true },
  build: { target: 'es2023', sourcemap: true }
  // Cross-origin isolation (COOP/COEP) is deliberately off for now: it is needed for threaded WASM RAW decode but
  // breaks Google/Dropbox sign-in popups. See docs/ARCHITECTURE.md, "Threads vs sign-in popups".
})
