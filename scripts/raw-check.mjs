// Dev check for native/shotlab-raw: runs the WebAssembly decoder on a RAW file under Node and reports facts, timings
// and channel means. With --ref <dcraw_emu> it also compares against LibRaw (`dcraw_emu -4 -o 1 -w -h`, what ShotDrop
// uses), so a develop change can be checked against the reference.
//   node scripts/raw-check.mjs <file.nef> [--ref path/to/dcraw_emu.exe] [--full]
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const file = args.find((a, i) => !a.startsWith('--') && !['--ref', '--ref-input'].includes(args[i - 1]))
const ref = args.includes('--ref') ? args[args.indexOf('--ref') + 1] : null
if (!file) throw new Error('usage: node scripts/raw-check.mjs <file> [--ref dcraw_emu] [--full]')

const wasm = readFileSync(join(root, 'apps/web/src/lab/raw/shotlab_raw.wasm'))
const { instance } = await WebAssembly.instantiate(wasm, {})
const x = instance.exports
const mem = () => new Uint8Array(x.memory.buffer)
const err = () => new TextDecoder().decode(mem().subarray(x.err_ptr(), x.err_ptr() + x.err_len()))
const out = () => mem().slice(x.out_ptr(), x.out_ptr() + x.out_len())
const ok = (code, what) => {
  if (code !== 0) throw new Error(`${what}: ${err()}`)
}

const bytes = readFileSync(file)
let t = performance.now()
const p = x.alloc(bytes.length)
mem().set(bytes, p)
ok(x.open(p, bytes.length), 'open')
ok(x.info(), 'info')
const info = JSON.parse(new TextDecoder().decode(out()))
console.log('info', info, `${Math.round(performance.now() - t)} ms`)

t = performance.now()
if (x.preview() === 0) console.log('preview', `${(x.out_len() / 1024) | 0} KB JPEG`, `${Math.round(performance.now() - t)} ms`)
else console.log('preview', err())

const stats = (u16, w, h) => {
  const s = [0, 0, 0]
  for (let i = 0; i < u16.length; i += 3) for (let c = 0; c < 3; c++) s[c] += u16[i + c]
  return s.map((v) => +(v / (w * h) / 65535).toFixed(4))
}

for (const half of args.includes('--full') ? [1, 0] : [1]) {
  t = performance.now()
  ok(x.develop(half), 'develop')
  const w = x.out_w(), h = x.out_h()
  const buf = out()
  const u16 = new Uint16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2)
  console.log(half ? 'half' : 'full', `${w}x${h}`, `${Math.round(performance.now() - t)} ms`, 'mean rgb', stats(u16, w, h))
  if (half && ref) {
    // --ref-input: what LibRaw should read instead (e.g. the DNG ShotDrop's helper makes from a High Efficiency NEF).
    const refInput = args.includes('--ref-input') ? args[args.indexOf('--ref-input') + 1] : file
    const ppm = execFileSync(ref, ['-4', '-o', '1', '-w', '-h', '-Z', '-', refInput], { maxBuffer: 1 << 30 })
    const m = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(ppm.subarray(0, 64).toString('latin1'))
    const rw = +m[1], rh = +m[2]
    const data = ppm.subarray(m[0].length)
    const r16 = new Uint16Array(rw * rh * 3)
    for (let i = 0; i < r16.length; i++) r16[i] = data.readUInt16BE(i * 2)
    console.log('libraw', `${rw}x${rh}`, 'mean rgb', stats(r16, rw, rh))
    if (rw === w && rh === h) {
      let se = 0
      for (let i = 0; i < r16.length; i++) {
        const d = (u16[i] - r16[i]) / 65535
        se += d * d
      }
      console.log('PSNR vs LibRaw', (10 * Math.log10(1 / (se / r16.length))).toFixed(1), 'dB')
    }
    // Scale-free check: both shrunk to 400 px wide (copes with a few pixels' crop difference and X-Trans' 1/3 size).
    const thumb = (src, sw, sh, tw) => {
      const th = Math.round((sh / sw) * tw), o = new Float64Array(tw * th * 3)
      for (let y = 0; y < th; y++)
        for (let x = 0; x < tw; x++) {
          const x0 = Math.floor((x * sw) / tw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / tw))
          const y0 = Math.floor((y * sh) / th), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / th))
          for (let c = 0; c < 3; c++) {
            let s = 0
            for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += src[(yy * sw + xx) * 3 + c]
            o[(y * tw + x) * 3 + c] = s / ((y1 - y0) * (x1 - x0)) / 65535
          }
        }
      return { o, th }
    }
    if (Math.abs(w / h - rw / rh) < 0.02) {
      const a = thumb(u16, w, h, 400), b = thumb(r16, rw, rh, 400)
      const n = Math.min(a.o.length, b.o.length)
      let se = 0
      for (let i = 0; i < n; i++) se += (a.o[i] - b.o[i]) ** 2
      console.log('PSNR vs LibRaw @400px', (10 * Math.log10(1 / (se / n))).toFixed(1), 'dB')
    } else console.log('shape differs from LibRaw', `${(w / h).toFixed(3)} vs ${(rw / rh).toFixed(3)}`)
  }
}
x.close()
