import { describe, expect, it } from 'vitest'
import { aiStatus } from './status'

const idle = { phase: 'idle' } as const
const ready = { phase: 'ready', backend: 'webgpu', ms: 1 } as const

describe('AI Denoise status line', () => {
  it('names the preview, then the full size on export', () => {
    expect(aiStatus({ phase: 'running', done: 2, total: 9 }, idle, idle)).toBe('Denoising preview… 2/9')
    expect(aiStatus(ready, idle, idle)).toBe('Preview ready · full size on export')
    expect(aiStatus(ready, { phase: 'running', done: 5, total: 117 }, idle)).toBe('Denoising for export… 5/117')
    expect(aiStatus(ready, ready, idle)).toBe('Full size ready')
  })
  it('a zoomed region is named while it runs', () => {
    expect(aiStatus(ready, idle, { phase: 'running', done: 1, total: 6 })).toBe('Denoising zoomed area… 1/6')
  })
})
