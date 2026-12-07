import { byName, kindOf } from './files'
import type { Sidecar } from './sidecar'
import type { FolderEntry, Listing, PhotoEntry, PhotoSource } from './types'
import { download } from './picked'

/**
 * A running ShotDrop, over its HTTP API (src/main/api/server.ts there). Sessions are folders, shots are photos.
 *   GET /api/health, /api/status          reachability and PIN check
 *   GET /api/sessions                     [{ folder, count, current, meta }]
 *   GET /api/shots?session=&limit=        { items: Shot[], total, seq }; Shot.files = RAW/JPEG files of one frame
 *   GET /api/shots/:id/thumb|original     image bytes (`original?file=<fileId>` picks one of a RAW+JPEG pair)
 *   GET /api/changes?after=<seq>          polled for new frames (SSE would work too, but not through every tunnel)
 * Auth: the PIN, as header `x-shotdrop-key` (or `?key=` for <img>). Loopback callers need none.
 * ShotDrop has no recipe endpoint yet, so this source is read-only: edits stay in the browser (see docs/SOURCES.md).
 */
interface SdFile { id: number; name: string; kind: string; size: number }
interface SdShot { id: number; session: string; capturedAt: number; files: SdFile[] }

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/
const PRIVATE = /^(\d+\.\d+\.\d+\.\d+|[^.]+\.local)$/
const POLL_MS = 2500
const PICK = ['raw', 'jpeg', 'heif', 'video'] // which file of a shot to open: the best original first

/** "192.168.1.5", "pc.local:8787", "https://x.trycloudflare.com/" -> a base URL without a trailing slash. */
export function normalizeShotDropAddress(input: string): string {
  let s = input.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(s)) {
    const host = s.split(':')[0]
    const plain = LOCAL.test(host) || PRIVATE.test(host)
    s = (plain ? 'http://' : 'https://') + s
    if (plain && !/:\d+$/.test(s)) s += ':8787' // ShotDrop's default API port
  }
  return s
}

/** Why a page can't call this address at all (an https page may not call plain http except on this computer), or null. */
export function shotDropBlocker(base: string, pageProtocol = typeof location === 'undefined' ? 'http:' : location.protocol): string | null {
  const u = new URL(base)
  if (pageProtocol === 'https:' && u.protocol === 'http:' && !LOCAL.test(u.hostname))
    return "This page is https, and browsers block it from calling a plain http address on your network. Open ShotLab from http://localhost (dev) or the desktop app, or turn on ShotDrop's tunnel and use its https address."
  return null
}

export class ShotDropSource implements PhotoSource {
  readonly kind = 'shotdrop' as const
  readonly capabilities = { browse: true, write: false }
  readonly label = 'ShotDrop'
  private files = new Map<string, SdFile>()
  private blobs = new Map<string, Blob>()
  private stop: (() => void) | null = null

  constructor(readonly id: string, readonly base: string, private pin = '') {}

  /** Connect: checks the address and PIN, with a message a person can act on. */
  static async connect(id: string, address: string, pin = ''): Promise<ShotDropSource> {
    const base = normalizeShotDropAddress(address)
    const blocked = shotDropBlocker(base)
    if (blocked) throw new Error(blocked)
    const src = new ShotDropSource(id, base, pin.trim())
    await src.api('/api/status')
    return src
  }

  private async api(path: string): Promise<Response> {
    let res: Response
    try {
      res = await fetch(this.base + path, { headers: this.pin ? { 'x-shotdrop-key': this.pin } : undefined })
    } catch {
      throw new Error(`Can't reach ShotDrop at ${this.base}. Is it running, with remote access on and this address allowed through the firewall?`)
    }
    if (res.status === 401) throw new Error(this.pin ? "ShotDrop didn't accept that PIN." : 'ShotDrop wants its PIN (Settings > Remote access).')
    if (!res.ok) throw new Error(`ShotDrop: ${res.status} ${res.statusText}`)
    return res
  }

  private url(path: string): string {
    return `${this.base}${path}${this.pin ? `?key=${encodeURIComponent(this.pin)}` : ''}`
  }

  async list(dir = ''): Promise<Listing> {
    if (!dir) {
      const rows = (await (await this.api('/api/sessions')).json()) as { folder: string; count: number }[]
      const folders: FolderEntry[] = rows.filter((r) => r.count > 0).map((r) => ({ id: r.folder, name: r.folder, dir: '' }))
      return { dir, folders, photos: [] }
    }
    const page = (await (await this.api(`/api/shots?session=${encodeURIComponent(dir)}&limit=10000`)).json()) as { items: SdShot[] }
    const photos: PhotoEntry[] = []
    for (const s of page.items) {
      const f = PICK.map((k) => s.files.find((x) => x.kind === k)).find(Boolean)
      const kind = f && kindOf(f.name)
      if (!f || !kind) continue
      this.files.set(String(s.id), f)
      photos.push({ id: String(s.id), name: f.name, kind, size: f.size, modified: s.capturedAt, dir })
    }
    return { dir, folders: [], photos: photos.sort(byName) }
  }

  async read(photo: PhotoEntry): Promise<Blob> {
    const hit = this.blobs.get(photo.id)
    if (hit) return hit
    const f = this.files.get(photo.id)
    const blob = await (await this.api(`/api/shots/${photo.id}/original${f ? `?file=${f.id}` : ''}`)).blob()
    this.blobs.set(photo.id, blob)
    while (this.blobs.size > 3) this.blobs.delete(this.blobs.keys().next().value!)
    return blob
  }

  thumbnailUrl(photo: PhotoEntry): string | null {
    return this.url(`/api/shots/${photo.id}/thumb`)
  }

  async thumbnail(photo: PhotoEntry): Promise<Blob | null> {
    return (await this.api(`/api/shots/${photo.id}/thumb`).catch(() => null))?.blob() ?? null
  }

  async readSidecar(): Promise<Sidecar | null> {
    return null // no recipe endpoint in ShotDrop yet; the editor keeps edits in this browser
  }
  async writeSidecar(): Promise<void> {}

  async saveCopy(_photo: PhotoEntry, fileName: string, data: Blob): Promise<void | 'downloaded'> {
    download(data, fileName)
    return 'downloaded'
  }

  /** Call `onChange` when frames arrive, change or go. Polls /api/changes; returns the unsubscribe. */
  watch(onChange: () => void): () => void {
    this.stop?.()
    let live = true
    let seq: number | null = null
    let timer: ReturnType<typeof setTimeout>
    const tick = async (): Promise<void> => {
      try {
        // after > seq answers with the current seq and no events: that is how the first call learns where we are
        const r = (await (await this.api(`/api/changes?after=${seq ?? Number.MAX_SAFE_INTEGER}`)).json()) as { seq: number; events: { type: string }[]; reset: boolean }
        if (live && seq !== null && (r.reset || r.events.some((e) => e.type.startsWith('shot:') || e.type === 'session:changed'))) onChange()
        seq = r.seq
      } catch {
        /* ShotDrop asleep or the network dropped: keep polling, it comes back */
      }
      if (live) timer = setTimeout(() => void tick(), POLL_MS)
    }
    timer = setTimeout(() => void tick(), 0)
    this.stop = () => {
      live = false
      clearTimeout(timer)
    }
    return this.stop
  }

  close(): void {
    this.stop?.()
    this.blobs.clear()
  }
}
