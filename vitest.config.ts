import { defineConfig } from 'vitest/config'

// One run for every workspace. Pure logic only: no DOM, no WebGL.
export default defineConfig({
  test: { include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'], environment: 'node' }
})
