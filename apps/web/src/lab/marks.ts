import { mergeMarks, parseMarks, type Marks, type PhotoEntry, type PhotoSource } from '@shotlab/sources'
import { idb } from './idb'

/**
 * Star ratings and pick/reject flags that outlive the session.
 *
 * Where they live: always in this browser (IndexedDB, instant). Where the source is a writable folder they are also
 * written to `<photo>.xmp` (debounced), so other tools see them and they travel with the folder.
 * Which wins on load: this browser's copy if there is one, else the XMP file. (The two only differ when the XMP was
 * changed by another tool after the last ShotLab session; that edit is then ignored for photos already marked here.)
 * If the folder can't be written (permission not granted, read-only), the browser copy is all there is, silently.
 */
export type { Marks }

type Where = Pick<PhotoSource, 'kind' | 'label'>

/**
 * The key a photo's marks are stored under. Source ids are per session (folder-1, folder-2...), so they can't be part
 * of it. It deliberately has no size or modified time, so marks survive an edit made in place.
 *  - local folder: the folder's name + the photo's path in it
 *  - picked files: name + size + modified time (no path; a re-picked copy of the same file matches)
 *  - clouds and remotes (Drive, Dropbox, FTP...): the backend's own stable file id or path
 * ponytail: two different local folders with the same name share marks; a real folder id would need a stored uuid.
 */
export function marksKey(src: Where, p: PhotoEntry): string {
  if (src.kind === 'folder') return `marks:folder:${src.label}:${p.dir}/${p.name}`
  if (src.kind === 'picked') return `marks:picked:${p.dir}/${p.name}:${p.size ?? ''}:${p.modified ?? ''}`
  return `marks:${src.kind}:${p.id}`
}

const none = (m: Marks): boolean => m.rating === 0 && m.flag === 0

/** Saved marks for one photo, or undefined when nothing was ever set. */
export async function loadMarks(src: PhotoSource, p: PhotoEntry): Promise<Marks | undefined> {
  const mine = await idb.get<Marks>(marksKey(src, p))
  if (mine) return mine
  if (!src.readXmp) return undefined
  try {
    const text = await src.readXmp(p)
    if (text === null) return undefined
    const m = parseMarks(text)
    return none(m) ? undefined : m
  } catch {
    return undefined
  }
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** Store the marks now, and write the XMP a moment later (so holding down a key or tapping stars is one write). */
export function saveMarks(src: PhotoSource, p: PhotoEntry, m: Marks): void {
  const key = marksKey(src, p)
  void (none(m) ? idb.del(key) : idb.set(key, m))
  if (!src.writeXmp || !src.readXmp) return
  clearTimeout(timers.get(key))
  timers.set(
    key,
    setTimeout(async () => {
      timers.delete(key)
      try {
        const old = await src.readXmp!(p)
        if (old === null && none(m)) return // never create a file just to say "nothing"
        await src.writeXmp!(p, mergeMarks(old, m))
      } catch {
        // no permission or a read-only folder: the browser copy stands
      }
    }, 800)
  )
}
