// ShotLab: Select object's pieces for the editor: the model state hook and a one-line status. The model (SlimSAM, from
// Hugging Face, SHA-checked) loads by itself on first use: there is no consent card (AI Denoise keeps its own prompt).
import { useEffect, useState } from 'react'
import * as sam from '../../lab/ai/sam'

/** The model's state, re-rendering when it changes. */
export function useSam(): sam.SamState {
  const [, bump] = useState(0)
  useEffect(() => sam.subscribe(() => bump((n) => n + 1)), [])
  return sam.samState()
}

/** Starts the model's download when `want` is true and this device doesn't have it yet. */
export function useSamOnDemand(want: boolean): sam.SamState {
  const m = useSam()
  useEffect(() => {
    if (want) sam.ensureSam()
  }, [want, m.cached, m.error])
  return m
}

/** The one line that says how the object model is doing, or null when there is nothing to say. */
export function samLine(m: sam.SamState): string | null {
  if (m.error) return `Couldn't get the object model: ${m.error}`
  if (m.downloading !== null) return `Getting the object model… ${Math.round(m.downloading * 100)}%`
  if (!m.cached) return 'Getting the object model…'
  if (m.failed) return `Couldn't find the outline: ${m.failed}`
  return m.busy ? 'Finding its outline…' : null
}

/**
 * Under the object tool outside mask mode (Describe it, an area that needs the model): the model's status line, with a
 * Try again after a failed download. `needed` is true when an area in the recipe uses the model (e.g. opened on another device).
 */
export function ObjectCard({ needed = false }: { needed?: boolean }) {
  const m = useSamOnDemand(true)
  const line = samLine(m)
  if (!line) return null
  return (
    <p className={`ad-note obj-note ${m.error || m.failed ? 'bad' : ''}`} role="status" data-clarity-unmask="true">
      {needed && !m.cached && <b>Object selection needs the model. </b>}
      {line}
      {m.error && (
        <>
          {' '}
          <button className="tb" onClick={() => void sam.downloadSam().catch(() => undefined)}>
            Try again
          </button>
        </>
      )}
    </p>
  )
}
