import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url))

// One run for every workspace. Pure logic only: no DOM, no WebGL.
// The web app's import aliases (apps/web/vite.config.ts), so its pure helpers can be tested from here too.
export default defineConfig({
  resolve: {
    alias: {
      '@shared/grade': here('./packages/grade/src/grade.ts'),
      '@shared/looks': here('./packages/grade/src/looks.ts'),
      '@shared/types': here('./apps/web/src/shot.ts')
    }
  },
  test: { include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'], environment: 'node' }
})
