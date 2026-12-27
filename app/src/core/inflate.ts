/**
 * Pure-JS gzip/DEFLATE fallback — used when `DecompressionStream('gzip')` is unavailable
 * (some older WKWebView / Android WebView versions). RFC 1951 inflate + RFC 1952 gzip header skip.
 */

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

class BitReader {
  private pos: number
  private bitBuf = 0
  private bitCnt = 0
  constructor(private data: Uint8Array, start = 0) {
    this.pos = start
  }
  bit(): number {
    if (this.bitCnt === 0) {
      if (this.pos >= this.data.length) throw new Error('inflate: out of input')
      this.bitBuf = this.data[this.pos++]
      this.bitCnt = 8
    }
    const b = this.bitBuf & 1
    this.bitBuf >>= 1
    this.bitCnt--
    return b
  }
  bits(n: number): number {
    let v = 0
    for (let i = 0; i < n; i++) v |= this.bit() << i
    return v
  }
  align(): void {
    this.bitBuf = 0
    this.bitCnt = 0
  }
  byte(): number {
    if (this.pos >= this.data.length) throw new Error('inflate: out of input')
    return this.data[this.pos++]
  }
  u16(): number {
    return this.byte() | (this.byte() << 8)
  }
}

interface Huffman {
  counts: Uint16Array
  symbols: Uint16Array
}

function makeDecoder(lengths: ArrayLike<number>): Huffman {
  const counts = new Uint16Array(16)
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) counts[lengths[i]]++
  const offs = new Uint16Array(16)
  let total = 0
  for (let bits = 1; bits <= 15; bits++) {
    offs[bits] = total
    total += counts[bits]
  }
  const symbols = new Uint16Array(total)
  for (let s = 0; s < lengths.length; s++) {
    const l = lengths[s]
    if (l) symbols[offs[l]++] = s
  }
  return { counts, symbols }
}

function decodeSym(br: BitReader, h: Huffman): number {
  let code = 0
  let first = 0
  let index = 0
  for (let len = 1; len <= 15; len++) {
    code |= br.bit()
    const count = h.counts[len]
    if (code - count < first) return h.symbols[index + (code - first)]
    index += count
    first = (first + count) << 1
    code <<= 1
  }
  throw new Error('inflate: bad huffman code')
}

class ByteWriter {
  private buf: Uint8Array
  private len = 0
  constructor(cap = 1 << 16) {
    this.buf = new Uint8Array(cap)
  }
  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return
    let cap = this.buf.length * 2
    while (cap < this.len + n) cap *= 2
    const next = new Uint8Array(cap)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
  }
  push(b: number): void {
    this.ensure(1)
    this.buf[this.len++] = b
  }
  copyBack(dist: number, length: number): void {
    if (dist <= 0 || dist > this.len) throw new Error('inflate: bad distance')
    this.ensure(length)
    for (let i = 0; i < length; i++) {
      this.buf[this.len] = this.buf[this.len - dist]
      this.len++
    }
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.len)
  }
}

let fixedLit: Huffman | null = null
let fixedDist: Huffman | null = null
function fixedDecoders(): [Huffman, Huffman] {
  if (!fixedLit || !fixedDist) {
    const litLens = new Array<number>(288)
    for (let i = 0; i < 144; i++) litLens[i] = 8
    for (let i = 144; i < 256; i++) litLens[i] = 9
    for (let i = 256; i < 280; i++) litLens[i] = 7
    for (let i = 280; i < 288; i++) litLens[i] = 8
    fixedLit = makeDecoder(litLens)
    fixedDist = makeDecoder(new Array<number>(32).fill(5))
  }
  return [fixedLit, fixedDist]
}

/** Raw DEFLATE (RFC 1951) → bytes. */
export function inflateRaw(data: Uint8Array, start = 0): Uint8Array {
  const br = new BitReader(data, start)
  const out = new ByteWriter()
  let bfinal = 0
  do {
    bfinal = br.bit()
    const btype = br.bits(2)
    if (btype === 0) {
      br.align()
      const len = br.u16()
      br.u16() // nlen
      for (let i = 0; i < len; i++) out.push(br.byte())
      continue
    }
    let litDec: Huffman
    let distDec: Huffman
    if (btype === 1) {
      ;[litDec, distDec] = fixedDecoders()
    } else if (btype === 2) {
      const hlit = br.bits(5) + 257
      const hdist = br.bits(5) + 1
      const hclen = br.bits(4) + 4
      const clLens = new Array<number>(19).fill(0)
      for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = br.bits(3)
      const clDec = makeDecoder(clLens)
      const lengths: number[] = []
      while (lengths.length < hlit + hdist) {
        const sym = decodeSym(br, clDec)
        if (sym < 16) lengths.push(sym)
        else if (sym === 16) {
          const prev = lengths[lengths.length - 1] ?? 0
          const rep = 3 + br.bits(2)
          for (let i = 0; i < rep; i++) lengths.push(prev)
        } else if (sym === 17) {
          const rep = 3 + br.bits(3)
          for (let i = 0; i < rep; i++) lengths.push(0)
        } else {
          const rep = 11 + br.bits(7)
          for (let i = 0; i < rep; i++) lengths.push(0)
        }
      }
      litDec = makeDecoder(lengths.slice(0, hlit))
      distDec = makeDecoder(lengths.slice(hlit))
    } else {
      throw new Error('inflate: invalid block type')
    }
    for (;;) {
      const sym = decodeSym(br, litDec)
      if (sym < 256) {
        out.push(sym)
      } else if (sym === 256) {
        break
      } else {
        const li = sym - 257
        if (li < 0 || li >= LEN_BASE.length) throw new Error('inflate: bad length symbol')
        const len = LEN_BASE[li] + br.bits(LEN_EXTRA[li])
        const di = decodeSym(br, distDec)
        if (di >= DIST_BASE.length) throw new Error('inflate: bad distance symbol')
        const dist = DIST_BASE[di] + br.bits(DIST_EXTRA[di])
        out.copyBack(dist, len)
      }
    }
  } while (!bfinal)
  return out.result()
}

/** gzip (RFC 1952) container → bytes. */
export function gunzipBytes(data: Uint8Array): Uint8Array {
  if (data.length < 18 || data[0] !== 0x1f || data[1] !== 0x8b) throw new Error('inflate: not gzip')
  if ((data[2] & 0xff) !== 8) throw new Error('inflate: unsupported compression method')
  const flg = data[3]
  let pos = 10
  if (flg & 0x04) pos += 2 + (data[pos] | (data[pos + 1] << 8)) // FEXTRA
  if (flg & 0x08) { while (data[pos] !== 0) pos++; pos++ } // FNAME
  if (flg & 0x10) { while (data[pos] !== 0) pos++; pos++ } // FCOMMENT
  if (flg & 0x02) pos += 2 // FHCRC
  return inflateRaw(data, pos)
}
