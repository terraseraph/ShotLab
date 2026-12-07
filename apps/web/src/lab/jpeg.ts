/**
 * A baseline JPEG encoder (4:4:4, standard Huffman tables), fed strip by strip, for images bigger than the browser
 * will make a canvas for (tiled exports; phones cap canvas area). The usual canvas encoder is used when it can be.
 * Algorithm as in the IJG reference and jpeg-js (AAN float DCT).
 */

const ZIGZAG = [0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63]
const YQT = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
const UVQT = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...new Array<number>(32).fill(99)]
const AASF = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379]

const DC_LUM_N = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]
const DC_CHR_N = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]
const DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
const AC_LUM_N = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d]
// prettier-ignore
const AC_LUM = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
  0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
  0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
  0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
]
const AC_CHR_N = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77]
// prettier-ignore
const AC_CHR = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
  0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
  0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
  0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa
]

type Code = [code: number, length: number]

function huffman(counts: number[], values: number[]): Code[] {
  if (counts.reduce((a, b) => a + b, 0) !== values.length) throw new Error('JPEG Huffman table is inconsistent')
  const out: Code[] = []
  let code = 0, k = 0
  for (let len = 1; len <= 16; len++) {
    for (let j = 0; j < counts[len - 1]!; j++) out[values[k++]!] = [code++, len]
    code <<= 1
  }
  return out
}

function quant(base: number[], quality: number): { table: number[]; fd: Float64Array } {
  const q = Math.max(1, Math.min(100, Math.round(quality)))
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - q * 2
  const table = new Array<number>(64) // zigzag order (as stored in DQT)
  for (let i = 0; i < 64; i++) table[ZIGZAG[i]!] = Math.min(255, Math.max(1, Math.floor((base[i]! * scale + 50) / 100)))
  const fd = new Float64Array(64)
  for (let r = 0, k = 0; r < 8; r++) for (let c = 0; c < 8; c++, k++) fd[k] = 1 / (table[ZIGZAG[k]!]! * AASF[r]! * AASF[c]! * 8)
  return { table, fd }
}

/** Forward DCT (AAN) and quantisation of one 8x8 block, in place, natural order out. */
function fdct(d: Float64Array, fd: Float64Array, out: Int32Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : 8, stride = pass === 0 ? 8 : 1
    for (let i = 0; i < 8; i++) {
      const o = i * stride
      const d0 = d[o]!, d1 = d[o + step]!, d2 = d[o + 2 * step]!, d3 = d[o + 3 * step]!, d4 = d[o + 4 * step]!, d5 = d[o + 5 * step]!, d6 = d[o + 6 * step]!, d7 = d[o + 7 * step]!
      const t0 = d0 + d7, t7 = d0 - d7, t1 = d1 + d6, t6 = d1 - d6, t2 = d2 + d5, t5 = d2 - d5, t3 = d3 + d4, t4 = d3 - d4
      let t10 = t0 + t3
      const t13 = t0 - t3
      let t11 = t1 + t2
      let t12 = t1 - t2
      d[o] = t10 + t11
      d[o + 4 * step] = t10 - t11
      const z1 = (t12 + t13) * 0.707106781
      d[o + 2 * step] = t13 + z1
      d[o + 6 * step] = t13 - z1
      t10 = t4 + t5
      t11 = t5 + t6
      t12 = t6 + t7
      const z5 = (t10 - t12) * 0.382683433, z2 = 0.5411961 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * 0.707106781
      const z11 = t7 + z3, z13 = t7 - z3
      d[o + 5 * step] = z13 + z2
      d[o + 3 * step] = z13 - z2
      d[o + step] = z11 + z4
      d[o + 7 * step] = z11 - z4
    }
  }
  for (let i = 0; i < 64; i++) {
    const v = d[i]! * fd[i]!
    out[i] = v > 0 ? (v + 0.5) | 0 : (v - 0.5) | 0
  }
}

class Writer {
  private chunks: Uint8Array<ArrayBuffer>[] = []
  private buf = new Uint8Array(1 << 16)
  private n = 0
  private acc = 0
  private bits = 0
  byte(b: number): void {
    if (this.n === this.buf.length) {
      this.chunks.push(this.buf)
      this.buf = new Uint8Array(1 << 16)
      this.n = 0
    }
    this.buf[this.n++] = b
  }
  word(w: number): void {
    this.byte((w >> 8) & 0xff)
    this.byte(w & 0xff)
  }
  bitsOut(code: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((code >> i) & 1)
      if (++this.bits === 8) {
        this.byte(this.acc)
        if (this.acc === 0xff) this.byte(0) // byte stuffing
        this.acc = 0
        this.bits = 0
      }
    }
  }
  flushBits(): void {
    if (this.bits > 0) this.bitsOut((1 << (8 - this.bits)) - 1, 8 - this.bits) // pad with ones
  }
  blob(): Blob {
    return new Blob([...this.chunks, this.buf.slice(0, this.n)], { type: 'image/jpeg' })
  }
}

const category = (v: number): number => (v === 0 ? 0 : 32 - Math.clz32(Math.abs(v)))
const bitsOf = (v: number, cat: number): number => (v >= 0 ? v : v + (1 << cat) - 1)

/**
 * Encode `width` x `height` RGBA, read through `rows(y, n)` (n rows from y, RGBA, top first). Calls `rows` with
 * strips of 8 rows, so the whole image never has to be in one buffer. `gray` writes one channel (the red channel's value,
 * so the input must already be neutral): a true greyscale file, half the size of three equal channels.
 */
export async function encodeJpeg(width: number, height: number, rows: (y: number, n: number) => Uint8Array | Uint8ClampedArray | Promise<Uint8Array | Uint8ClampedArray>, quality = 90, gray = false): Promise<Blob> {
  const Y = quant(YQT, quality), UV = quant(UVQT, quality)
  const dcY = huffman(DC_LUM_N, DC_VALS), acY = huffman(AC_LUM_N, AC_LUM), dcC = huffman(DC_CHR_N, DC_VALS), acC = huffman(AC_CHR_N, AC_CHR)
  const w = new Writer()
  // SOI, APP0 (JFIF)
  w.word(0xffd8)
  w.word(0xffe0)
  w.word(16)
  ;[0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0].forEach((b) => w.byte(b))
  w.word(1)
  w.word(1)
  w.byte(0)
  w.byte(0)
  // DQT
  w.word(0xffdb)
  w.word(gray ? 67 : 132)
  w.byte(0)
  Y.table.forEach((b) => w.byte(b))
  if (!gray) {
    w.byte(1)
    UV.table.forEach((b) => w.byte(b))
  }
  // SOF0: 8-bit, three components, 1x1 sampling (4:4:4)
  w.word(0xffc0)
  w.word(gray ? 11 : 17)
  w.byte(8)
  w.word(height)
  w.word(width)
  w.byte(gray ? 1 : 3)
  ;[[1, 0x11, 0], [2, 0x11, 1], [3, 0x11, 1]].slice(0, gray ? 1 : 3).forEach(([id, s, q]) => (w.byte(id!), w.byte(s!), w.byte(q!)))
  // DHT
  const tables: [number, number[], number[]][] = [[0x00, DC_LUM_N, DC_VALS], [0x10, AC_LUM_N, AC_LUM], [0x01, DC_CHR_N, DC_VALS], [0x11, AC_CHR_N, AC_CHR]].slice(0, gray ? 2 : 4) as [number, number[], number[]][]
  w.word(0xffc4)
  w.word(2 + tables.reduce((s, [, n, v]) => s + 17 + v.length + 0 * n.length, 0))
  for (const [cls, n, v] of tables) {
    w.byte(cls)
    n.forEach((b) => w.byte(b))
    v.forEach((b) => w.byte(b))
  }
  // SOS
  w.word(0xffda)
  w.word(gray ? 8 : 12)
  w.byte(gray ? 1 : 3)
  ;[[1, 0x00], [2, 0x11], [3, 0x11]].slice(0, gray ? 1 : 3).forEach(([id, t]) => (w.byte(id!), w.byte(t!)))
  w.byte(0)
  w.byte(0x3f)
  w.byte(0)

  const blk = [new Float64Array(64), new Float64Array(64), new Float64Array(64)]
  const q = new Int32Array(64)
  const zz = new Int32Array(64)
  const dc = [0, 0, 0]
  const enc = (c: number, fd: Float64Array, dcT: Code[], acT: Code[]): void => {
    fdct(blk[c]!, fd, q)
    for (let j = 0; j < 64; j++) zz[ZIGZAG[j]!] = q[j]!
    const diff = zz[0]! - dc[c]!
    dc[c] = zz[0]!
    const dcat = category(diff)
    w.bitsOut(...dcT[dcat]!)
    if (dcat) w.bitsOut(bitsOf(diff, dcat), dcat)
    let end = 63
    while (end > 0 && zz[end] === 0) end--
    for (let i = 1; i <= end; i++) {
      let run = 0
      while (zz[i] === 0 && i <= end) (run++, i++)
      while (run >= 16) (w.bitsOut(...acT[0xf0]!), (run -= 16))
      const v = zz[i]!, cat = category(v)
      w.bitsOut(...acT[(run << 4) + cat]!)
      w.bitsOut(bitsOf(v, cat), cat)
    }
    if (end !== 63) w.bitsOut(...acT[0]!)
  }

  for (let by = 0; by < height; by += 8) {
    const n = Math.min(8, height - by)
    const strip = await rows(by, n)
    for (let bx = 0; bx < width; bx += 8) {
      for (let y = 0; y < 8; y++) {
        const sy = Math.min(n - 1, y) // repeat the last row past the bottom edge
        for (let x = 0; x < 8; x++) {
          const sx = Math.min(width - 1, bx + x)
          const i = (sy * width + sx) * 4, k = y * 8 + x
          const r = strip[i]!, g = strip[i + 1]!, b = strip[i + 2]!
          blk[0]![k] = 0.299 * r + 0.587 * g + 0.114 * b - 128
          blk[1]![k] = -0.16874 * r - 0.33126 * g + 0.5 * b
          blk[2]![k] = 0.5 * r - 0.41869 * g - 0.08131 * b
        }
      }
      enc(0, Y.fd, dcY, acY)
      if (!gray) {
        enc(1, UV.fd, dcC, acC)
        enc(2, UV.fd, dcC, acC)
      }
    }
  }
  w.flushBits()
  w.word(0xffd9)
  return w.blob()
}
