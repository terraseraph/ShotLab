import { useEffect, useState } from 'react'
import type { PhotoEntry, PhotoSource } from '@shotlab/sources'
import { fileKey } from './library'
import { rawInfo } from './raw/raw'
import { readJpegExif, type Camera } from './exif'

/** Camera facts for one photo: RAW from the decoder's info, JPEG from the EXIF at the start of the file. */
export async function cameraOf(src: PhotoSource, photo: PhotoEntry): Promise<Camera> {
  if (photo.kind === 'video') return {}
  const blob = await src.read(photo)
  if (photo.kind === 'raw') {
    const i = await rawInfo(fileKey(src, photo), blob)
    return { make: i.make, model: i.model, lens: i.lens, iso: i.iso, shutter: i.shutter, aperture: i.aperture, focal: i.focal }
  }
  return readJpegExif(new Uint8Array(await blob.slice(0, 65536).arrayBuffer()))
}

/** The photo's camera facts once read (null while reading; {} when unreadable). */
export function useCamera(src: PhotoSource | null, photo: PhotoEntry | null): Camera | null {
  const [cam, setCam] = useState<Camera | null>(null)
  const key = src && photo ? fileKey(src, photo) : ''
  useEffect(() => {
    setCam(null)
    if (!src || !photo) return
    let live = true
    cameraOf(src, photo).then(
      (c) => live && setCam(c),
      () => live && setCam({})
    )
    return () => {
      live = false
    }
    // Keyed by the file, not the objects: a re-listing makes new PhotoEntry objects for the same photo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return cam
}
