// ShotLab: the AI result cache's size policy, free of browser APIs so scripts/ai-cache-check.mjs can run it.
export interface CacheEntry { size: number; used: number; w: number; h: number }
export type CacheIndex = Record<string, CacheEntry>

/** Names to drop, least recently used first, so `need` more bytes fit under `cap`; null if `need` alone exceeds it. */
export function evictFor(index: CacheIndex, need: number, cap: number): string[] | null {
  if (need > cap) return null
  let total = need
  for (const e of Object.values(index)) total += e.size
  const drop: string[] = []
  for (const [name, e] of Object.entries(index).sort((a, b) => a[1].used - b[1].used)) {
    if (total <= cap) break
    drop.push(name)
    total -= e.size
  }
  return drop
}

/** Cache file name: SHA-256 over everything that decides the output (model, assembly version, photo identity). */
export async function cacheName(parts: (string | number | Uint8Array)[]): Promise<string> {
  const enc = new TextEncoder()
  // length-prefixed so ('a|b','c') and ('a','b|c') can't collide
  const bufs = parts.map((p) => (p instanceof Uint8Array ? p : enc.encode(`${String(p).length}:${p}|`)))
  const all = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0))
  let o = 0
  for (const b of bufs) (all.set(b, o), (o += b.length))
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].map((b) => b.toString(16).padStart(2, '0')).join('')
}
