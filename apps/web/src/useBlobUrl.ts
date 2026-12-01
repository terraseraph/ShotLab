import { useEffect, useState } from 'react'
import { browserCanShow, type PhotoEntry, type PhotoSource } from '@shotlab/sources'

/**
 * An object URL for a photo the browser can draw, loaded only once `enabled` (e.g. scrolled into view) and revoked on
 * unmount. Returns null while loading or for formats that need a decoder (RAW, HEIC): those arrive with the WASM decoder.
 */
export function usePhotoUrl(source: PhotoSource, photo: PhotoEntry, enabled = true): { url: string | null; failed: boolean } {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const showable = browserCanShow(photo.name)

  useEffect(() => {
    if (!enabled || !showable) return
    let live = true
    let made: string | null = null
    setFailed(false)
    const load = async () => {
      try {
        const blob = (await source.thumbnail?.(photo)) ?? (await source.read(photo))
        if (!live) return
        made = URL.createObjectURL(blob)
        setUrl(made)
      } catch {
        if (live) setFailed(true)
      }
    }
    void load()
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
      setUrl(null)
    }
  }, [source, photo, enabled, showable])

  return { url, failed }
}
