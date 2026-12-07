import type { AiState } from './ai'

/**
 * The Detail card's one-line state for the photo model, which has three jobs: the working-size preview, the full-size run an
 * export waits for, and the blocks of a zoomed region. The most pressing one is named; the rest is the preview's state.
 */
export function aiStatus(preview: AiState, full: AiState, region: AiState): string {
  if (full.phase === 'running') return `Denoising for export… ${full.done}/${full.total}`
  if (full.phase === 'queued') return 'Waiting to denoise for export…'
  if (full.phase === 'error') return `Couldn't denoise for export: ${full.error}`
  if (region.phase === 'running') return `Denoising zoomed area… ${region.done}/${region.total}`
  if (region.phase === 'error') return `Couldn't denoise the zoomed area: ${region.error}`
  if (preview.phase === 'queued') return 'Waiting to start…'
  if (preview.phase === 'running') return `Denoising preview… ${preview.done}/${preview.total}`
  if (preview.phase === 'error') return `Couldn't denoise: ${preview.error}`
  if (preview.phase === 'ready') return full.phase === 'ready' ? 'Full size ready' : 'Preview ready · full size on export'
  return 'Starts when the photo is open.'
}
