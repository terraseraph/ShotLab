import { useEffect, useState } from 'react'
import { browserCanShow, type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { fileKey } from './lab/library'
import { rawFull, rawThumb, rawThumbFromJpeg } from './lab/raw/raw'
import { heicToJpeg, isHeic } from './lab/heic'
import { cachedThumb } from './lab/thumbcache'

/** What to show for a photo: the file itself, or for a RAW a small thumbnail from its embedded JPEG. */
export async function photoImage(source: PhotoSource, photo: PhotoEntry): Promise<Blob | null> {
  // A thumbnail the source makes cheaply (Google Drive's) beats downloading a whole RAW for its preview.
  const quick = await source.thumbnail?.(photo).catch(() => null)
  if (quick) return quick
  // A RAW's embedded preview fetched on its own (FTP/SFTP ranged reads) beats downloading the whole file.
  if (photo.kind === 'raw' && source.rawPreview) {
    const p = await source.rawPreview(photo).catch(() => null)
    if (p) return rawThumbFromJpeg(fileKey(source, photo), p.jpeg, p.orientation)
  }
  if (photo.kind === 'raw') return rawThumb(fileKey(source, photo), await source.read(photo))
  if (isHeic(photo.name)) return heicToJpeg(await source.read(photo))
  if (!browserCanShow(photo.name)) return null
  return source.read(photo)
}

/**
 * An object URL for a photo, loaded only once `enabled` (e.g. scrolled into view) and revoked on unmount.
 * Null while loading, and for formats there's nothing to show for yet (video).
 * `small`: a tile-sized thumbnail, kept in this browser so the photo isn't read and decoded whole again next time.
 */
export function usePhotoUrl(source: PhotoSource, photo: PhotoEntry, enabled = true, small = false): { url: string | null; failed: boolean } {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const showable = photo.kind === 'raw' || browserCanShow(photo.name) || isHeic(photo.name)

  useEffect(() => {
    if (!enabled) return
    // A thumbnail the source can hand over as a URL (Google Drive's) is shown directly: nothing is downloaded.
    const direct = source.thumbnailUrl?.(photo)
    if (direct) {
      setUrl(direct)
      return () => setUrl(null)
    }
    if (!showable) return
    let live = true
    let made: string | null = null
    setFailed(false)
    const load = async () => {
      try {
        const blob = small ? await cachedThumb(source, photo, () => photoImage(source, photo), () => live) : await photoImage(source, photo)
        if (!live || !blob) return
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
  }, [source, photo, enabled, showable, small])

  return { url, failed }
}

/** ShotLab: a photo at full size for the viewer: the file itself, or a RAW's embedded full-size preview. */
export async function fullImage(source: PhotoSource, photo: PhotoEntry): Promise<Blob | null> {
  if (photo.kind === 'raw') return rawFull(fileKey(source, photo), await source.read(photo))
  if (isHeic(photo.name)) return heicToJpeg(await source.read(photo))
  if (!browserCanShow(photo.name)) return null
  return source.read(photo)
}
