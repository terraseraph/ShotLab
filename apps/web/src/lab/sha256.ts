// ShotLab: SHA-256 as hex. Uses the browser's crypto.subtle, which only exists on https (and localhost) pages; on a
// plain-http page (a LAN / Tailscale preview, some in-app browsers) it falls back to this small JS version.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

/** Plain-JS SHA-256 (exported for the test). */
export function sha256js(data: Uint8Array): Uint8Array {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  const len = data.length
  const blocks = Math.ceil((len + 9) / 64)
  const tail = new Uint8Array(128)
  const full = Math.floor(len / 64)
  const rest = len - full * 64
  tail.set(data.subarray(full * 64))
  tail[rest] = 0x80
  const tv = new DataView(tail.buffer)
  const tailLen = blocks - full === 2 ? 128 : 64
  tv.setUint32(tailLen - 8, Math.floor(len / 0x20000000))
  tv.setUint32(tailLen - 4, (len << 3) >>> 0)
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))
  for (let b = 0; b < blocks; b++) {
    const src = b < full ? dv : tv
    const off = b < full ? b * 64 : (b - full) * 64
    for (let i = 0; i < 16; i++) w[i] = src.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, c = w[i - 2]!
      w[i] = (w[i - 16]! + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7]! + (rotr(c, 17) ^ rotr(c, 19) ^ (c >>> 10))) >>> 0
    }
    let A = h[0]!, B = h[1]!, C = h[2]!, D = h[3]!, E = h[4]!, F = h[5]!, G = h[6]!, H = h[7]!
    for (let i = 0; i < 64; i++) {
      const t1 = (H + (rotr(E, 6) ^ rotr(E, 11) ^ rotr(E, 25)) + ((E & F) ^ (~E & G)) + K[i]! + w[i]!) >>> 0
      const t2 = ((rotr(A, 2) ^ rotr(A, 13) ^ rotr(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) >>> 0
      H = G; G = F; F = E; E = (D + t1) >>> 0; D = C; C = B; B = A; A = (t1 + t2) >>> 0
    }
    const add = [A, B, C, D, E, F, G, H]
    for (let i = 0; i < 8; i++) h[i] = h[i]! + add[i]!
  }
  const out = new Uint8Array(32)
  const ov = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]!)
  return out
}

export async function sha256hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data)
  const subtle = globalThis.crypto?.subtle
  const bytes = subtle ? new Uint8Array(await subtle.digest('SHA-256', u as Uint8Array<ArrayBuffer>)) : sha256js(u)
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}
