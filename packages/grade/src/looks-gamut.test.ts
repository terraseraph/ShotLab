// Regression harness for plan step 13 (wide-gamut pipeline): renders a fixed synthetic chart through the CPU twin
// for every look x base and compares to a committed snapshot. SNAPSHOT_UPDATE=1 rewrites it.
import { describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { BASE_JPEG, BASE_RAW, HEADROOM, applyPixel, gamutFit, prepare, rec2020ToSrgb, srgbToLinear, srgbToRec2020 } from './grade'
import { LOOKS } from './looks'

const SNAP = new URL('./__snapshots__/looks-gamut.json', import.meta.url)

// 24 ColorChecker patches as sRGB 8-bit (standard values), converted to linear
const CC: [string, number, number, number][] = [
  ['dark skin', 115, 82, 68], ['light skin', 194, 150, 130], ['blue sky', 98, 122, 157], ['foliage', 87, 108, 67], ['blue flower', 133, 128, 177], ['bluish green', 103, 189, 170],
  ['orange', 214, 126, 44], ['purplish blue', 80, 91, 166], ['moderate red', 193, 90, 99], ['purple', 94, 60, 108], ['yellow green', 157, 188, 64], ['orange yellow', 224, 163, 46],
  ['blue', 56, 61, 150], ['green', 70, 148, 73], ['red', 175, 54, 60], ['yellow', 231, 199, 31], ['magenta', 187, 86, 149], ['cyan', 8, 133, 161],
  ['white', 243, 243, 242], ['neutral 8', 200, 200, 200], ['neutral 6.5', 160, 160, 160], ['neutral 5', 122, 122, 121], ['neutral 3.5', 85, 85, 85], ['black', 52, 52, 52]
]
type Patch = { n: string; rgb: [number, number, number]; oog?: boolean } // oog: outside [0,1] or on the gamut edge
const P: Patch[] = CC.map(([n, r, g, b]) => ({ n, rgb: [srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255)] }))
type T = [string, number, number, number][]
for (let i = 0; i <= 10; i++) { const v = (i / 10) ** 2.2; P.push({ n: `ramp ${i}`, rgb: [v, v, v] }) }
for (const [n, r, g, b] of [['skin fair', 0.62, 0.40, 0.31], ['skin tan', 0.42, 0.25, 0.15], ['skin deep', 0.14, 0.08, 0.05], ['foliage a', 0.06, 0.16, 0.04], ['foliage b', 0.12, 0.22, 0.05],
  ['sky pale', 0.35, 0.50, 0.80], ['sky deep', 0.08, 0.20, 0.55], ['sky cyan', 0.10, 0.40, 0.70]] as T) P.push({ n, rgb: [r, g, b] })
for (const [n, r, g, b] of [['edge red', 1, 0.02, 0.02], ['edge green', 0.02, 1, 0.02], ['edge blue', 0.02, 0.02, 1], ['edge yellow', 1, 1, 0], ['edge cyan', 0, 1, 1], ['edge magenta', 1, 0, 1],
  ['oog red', 1.05, -0.04, -0.02], ['oog green', -0.06, 1.02, -0.03], ['oog blue', -0.03, -0.04, 1.06], ['oog cyan', -0.1, 0.9, 0.95]] as T) P.push({ n, rgb: [r, g, b], oog: true })
// headroom patches (>1): meaningful on RAW (headroom 4); on JPEG they just clip, still snapshotted
for (const [n, r, g, b] of [['hr white 2', 2, 2, 2], ['hr white 4', 4, 4, 4], ['hr warm 3', 3, 2.4, 1.6], ['hr sky 2.5', 1.2, 1.8, 2.5], ['hr pink', 2.83, 0.74, 1.34]] as T) P.push({ n, rgb: [r, g, b] })

const BASES = [['raw', BASE_RAW, HEADROOM], ['jpeg', BASE_JPEG, 1]] as const
const renderAll = (): Record<string, string> => {
  const out: Record<string, string> = {}, o = new Float32Array(3)
  for (const L of LOOKS) for (const [bn, base, hr] of BASES) {
    const p = prepare(L.recipe, base, hr), u8 = new Uint8Array(P.length * 3)
    P.forEach((q, i) => { applyPixel(p, q.rgb[0], q.rgb[1], q.rgb[2], o, 0); for (let c = 0; c < 3; c++) u8[i * 3 + c] = Math.round(Math.min(1, Math.max(0, o[c]!)) * 255) })
    out[`${L.id}|${bn}`] = Buffer.from(u8).toString('base64')
  }
  return out
}

// sRGB 8-bit -> Lab (D65) -> CIEDE2000
export const lab8 = (r: number, g: number, b: number): [number, number, number] => {
  const [R, G, B] = [r, g, b].map((v) => srgbToLinear(v / 255)) as [number, number, number]
  const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047, Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B, Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))]
}
export function deltaE2000(a: [number, number, number], b: [number, number, number]): number {
  const rad = Math.PI / 180, deg = 180 / Math.PI
  const C1 = Math.hypot(a[1], a[2]), C2 = Math.hypot(b[1], b[2]), Cb = (C1 + C2) / 2
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)))
  const a1 = a[1] * (1 + G), a2 = b[1] * (1 + G), c1 = Math.hypot(a1, a[2]), c2 = Math.hypot(a2, b[2])
  const hue = (y: number, x: number): number => (x === 0 && y === 0 ? 0 : (Math.atan2(y, x) * deg + 360) % 360)
  const h1 = hue(a[2], a1), h2 = hue(b[2], a2)
  const dL = b[0] - a[0], dC = c2 - c1
  let dh = h2 - h1
  if (c1 * c2 === 0) dh = 0
  else if (dh > 180) dh -= 360
  else if (dh < -180) dh += 360
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh * rad / 2)
  const Lb = (a[0] + b[0]) / 2, cb = (c1 + c2) / 2
  let hb = h1 + h2
  if (c1 * c2 !== 0) hb = Math.abs(h1 - h2) <= 180 ? hb / 2 : (hb + (hb < 360 ? 360 : -360)) / 2
  const Tt = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad)
  const Sl = 1 + 0.015 * (Lb - 50) ** 2 / Math.sqrt(20 + (Lb - 50) ** 2), Sc = 1 + 0.045 * cb, Sh = 1 + 0.015 * cb * Tt
  const Rc = 2 * Math.sqrt(cb ** 7 / (cb ** 7 + 25 ** 7)), Rt = -Math.sin(2 * 30 * Math.exp(-(((hb - 275) / 25) ** 2)) * rad) * Rc
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh))
}

describe('looks gamut regression (CPU twin)', () => {
  it('deltaE2000 matches a Sharma reference pair', () => {
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3)
  })

  it('gamutFit leaves in-range colours alone and keeps the hue of out-of-range ones', () => {
    const o = new Float32Array(3)
    gamutFit(0.2, 0.5, 1, o)
    expect([...o]).toEqual([Math.fround(0.2), 0.5, 1])
    gamutFit(1.3, 0.4, -0.1, o)
    expect(Math.min(...o)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...o)).toBeLessThanOrEqual(1)
    expect(o[0]).toBeGreaterThan(o[1]!) // still red-ish: R > G > B
    expect(o[1]).toBeGreaterThan(o[2]!)
  })

  it('matches the committed snapshot', () => {
    const cur = renderAll()
    if (process.env.SNAPSHOT_UPDATE === '1' || !existsSync(SNAP)) {
      mkdirSync(new URL('./__snapshots__/', import.meta.url), { recursive: true })
      writeFileSync(SNAP, JSON.stringify({ patches: P.map((q) => q.n), data: cur }) + '\n')
      console.log('looks-gamut snapshot written')
      return
    }
    const snap = JSON.parse(readFileSync(SNAP, 'utf8')) as { patches: string[]; data: Record<string, string> }
    expect(snap.patches).toEqual(P.map((q) => q.n))
    expect(Object.keys(cur)).toEqual(Object.keys(snap.data))
    const bad: string[] = [], rows: Record<string, { meanDE: number; maxDE: number; maxCV: number }> = {}
    for (const k of Object.keys(cur)) {
      const a = Buffer.from(cur[k]!, 'base64'), b = Buffer.from(snap.data[k]!, 'base64')
      for (const oog of [false, true]) {
        let n = 0, sum = 0, mx = 0, cv = 0
        P.forEach((q, i) => {
          if (!!q.oog !== oog) return
          const d = deltaE2000(lab8(a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!), lab8(b[i * 3]!, b[i * 3 + 1]!, b[i * 3 + 2]!))
          const c = Math.max(Math.abs(a[i * 3]! - b[i * 3]!), Math.abs(a[i * 3 + 1]! - b[i * 3 + 1]!), Math.abs(a[i * 3 + 2]! - b[i * 3 + 2]!))
          n++; sum += d; mx = Math.max(mx, d); cv = Math.max(cv, c)
          if (!oog && c > 1) bad.push(`${k} ${q.n}: ${c} codes`)
        })
        if (cv > 0) rows[`${k} ${oog ? 'oog' : 'in'}`] = { meanDE: +(sum / n).toFixed(3), maxDE: +mx.toFixed(3), maxCV: cv }
      }
    }
    if (Object.keys(rows).length) { console.log('drift summary (oog rows are not asserted):'); console.table(Object.fromEntries(Object.entries(rows).slice(0, 40))) }
    expect(bad.slice(0, 20)).toEqual([])
  })

  // Space 1: the same patches go in as the decoder would store them (sRGB -> Rec.2020, 16-bit, value / headroom), the grade
  // converts back without clipping and runs wide; with the output gamut-fitted the in-gamut patches must match the snapshot.
  it('the Rec.2020 path matches the sRGB snapshot on in-gamut patches', () => {
    const snap = JSON.parse(readFileSync(SNAP, 'utf8')) as { data: Record<string, string> }
    const w = new Float32Array(3), o = new Float32Array(3), f = new Float32Array(3), rows: Record<string, { in: string; oog: string }> = {}
    const bad: string[] = []
    let worstMean = 0, worstMax = 0
    for (const L of LOOKS) {
      const p = prepare(L.recipe, BASE_RAW, HEADROOM, 1), ref = Buffer.from(snap.data[`${L.id}|raw`]!, 'base64')
      const st = { in: [] as number[], oog: [] as number[] }
      P.forEach((q, i) => {
        srgbToRec2020(q.rgb[0], q.rgb[1], q.rgb[2], w)
        const s16 = [...w].map((v) => Math.round(Math.min(1, Math.max(0, v / HEADROOM)) * 65535) / 65535 * HEADROOM) // what the file can hold
        rec2020ToSrgb(s16[0]!, s16[1]!, s16[2]!, o)
        applyPixel(p, o[0]!, o[1]!, o[2]!, f, 0)
        gamutFit(f[0]!, f[1]!, f[2]!, f)
        const a = [0, 1, 2].map((c) => Math.round(f[c]! * 255)) as [number, number, number]
        const d = deltaE2000(lab8(...a), lab8(ref[i * 3]!, ref[i * 3 + 1]!, ref[i * 3 + 2]!))
        ;(q.oog ? st.oog : st.in).push(d)
      })
      const mean = st.in.reduce((x, y) => x + y, 0) / st.in.length, max = Math.max(...st.in)
      worstMean = Math.max(worstMean, mean)
      worstMax = Math.max(worstMax, max)
      if (mean >= 1 || max >= 2) bad.push(`${L.id}: mean ${mean.toFixed(2)} max ${max.toFixed(2)}`)
      rows[L.id] = { in: `${mean.toFixed(3)} / ${max.toFixed(3)}`, oog: `${(st.oog.reduce((x, y) => x + y, 0) / st.oog.length).toFixed(2)} / ${Math.max(...st.oog).toFixed(2)}` }
    }
    console.log(`space 1 vs snapshot: worst mean dE ${worstMean.toFixed(3)}, worst max ${worstMax.toFixed(3)} (out-of-gamut rows are reported, not asserted)`)
    expect(bad.slice(0, 20)).toEqual([])
  })
})
