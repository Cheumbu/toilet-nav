/**
 * 실측 폭 텍스트 엔진 — G2 안경 폰트 실측표(@evenrealities/pretext 0.1.4, font-metrics.generated.ts) 기반.
 *
 * - 글자 폭: 1/16px 단위 advance → `(adv + 8) >> 4` px (한글 18/20px · 숫자 10~12px · 라틴 12~14px · 블록/박스 20px)
 * - 줄 높이: 27px (LINE_HEIGHT_PX)
 * - 폭 표가 없는 문자(지원 밖 글리프)는 4px 로 근사한다(pretext 와 같은 규칙)
 * - 자간(kerning)은 생략한다 — 자간은 대부분 폭을 줄이므로 생략하면 폭을 조금 크게 잡는다(줄바꿈이 살짝 이르게 되는 안전한 방향).
 * - 이 파일은 v0.2.x 의 26단위(text-guard) 줄바꿈을 대체하는 실측 폭 계산용이다. 바이트 상한(999B)은 text-guard 를 그대로 쓴다.
 */
import {
  CN_DEFAULT_ADV_W,
  CN_EXCEPTION_ADV_W,
  CN_RANGE_ADV_W,
  LATIN_ADV_W,
  LINE_HEIGHT_PX,
} from './font-metrics.generated.ts'

export const LINE_HEIGHT = LINE_HEIGHT_PX
export const ELLIPSIS = '…'

function b36(s: string): number {
  let n = 0
  let neg = false
  let i = 0
  if (s.charCodeAt(0) === 45) {
    neg = true
    i = 1
  }
  for (; i < s.length; i++) {
    const d = s.charCodeAt(i)
    const v = d >= 48 && d <= 57 ? d - 48 : d >= 97 && d <= 122 ? d - 87 : 0
    n = n * 36 + v
  }
  return neg ? -n : n
}

let latinMap: Map<number, number> | null = null
let rangeStart: Int32Array | null = null
let rangeEnd: Int32Array | null = null
let excMap: Map<number, number> | null = null

function latinTable(): Map<number, number> {
  if (latinMap) return latinMap
  const m = new Map<number, number>()
  for (const part of LATIN_ADV_W.split(';')) {
    if (!part) continue
    const i = part.indexOf(':')
    m.set(Number(part.slice(0, i)), Number(part.slice(i + 1)))
  }
  latinMap = m
  return m
}

function cnRanges(): { start: Int32Array; end: Int32Array } {
  if (rangeStart && rangeEnd) return { start: rangeStart, end: rangeEnd }
  const parts = CN_RANGE_ADV_W.split(';')
  const start = new Int32Array(parts.length)
  const end = new Int32Array(parts.length)
  let prevEnd = -1
  for (let i = 0; i < parts.length; i++) {
    const [gs, ls] = parts[i].split(':')
    const a = prevEnd + 1 + b36(gs)
    const b = a + b36(ls)
    start[i] = a
    end[i] = b
    prevEnd = b
  }
  rangeStart = start
  rangeEnd = end
  return { start, end }
}

function excTable(): Map<number, number> {
  if (excMap) return excMap
  const m = new Map<number, number>()
  let prev = 0
  for (const part of CN_EXCEPTION_ADV_W.split(';')) {
    if (!part) continue
    const i = part.indexOf(':')
    const cp = prev + b36(part.slice(0, i))
    m.set(cp, b36(part.slice(i + 1)))
    prev = cp
  }
  excMap = m
  return m
}

function inCnRanges(cp: number): boolean {
  const { start, end } = cnRanges()
  let lo = 0
  let hi = start.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cp < start[mid]) hi = mid - 1
    else if (cp > end[mid]) lo = mid + 1
    else return true
  }
  return false
}

/** advance width in 1/16 px — -1 when no glyph data exists for the codepoint */
export function advance1of16(cp: number): number {
  const l = latinTable().get(cp)
  if (l != null) return l
  if (inCnRanges(cp)) {
    const e = excTable().get(cp)
    return e != null ? e : CN_DEFAULT_ADV_W
  }
  return -1
}

/** 코드포인트 한 글자의 픽셀 폭 — 표에 없으면 4px(printable) 또는 0 */
export function glyphWidthPx(cp: number): number {
  const raw = advance1of16(cp)
  if (raw < 0) return cp >= 32 ? 4 : 0
  return (raw + 8) >> 4
}

/** G2 폰트가 실제 글리프를 가진 문자인가 (폭 데이터 > 0) */
export function isGlyphSupported(cp: number): boolean {
  return advance1of16(cp) > 0
}

/** 문자열의 실측 픽셀 폭 */
export function textWidthPx(text: string): number {
  let w = 0
  for (const ch of text) w += glyphWidthPx(ch.codePointAt(0) ?? 32)
  return w
}

function isBreakable(cp: number): boolean {
  if (cp === 32) return true
  return (
    (cp >= 0x2e80 && cp <= 0x2eff) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0x3130 && cp <= 0x318f) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xac00 && cp <= 0xd7af)
  )
}

/**
 * 실측 폭 기준 줄바꿈 — `\n` 은 문단 경계로 유지한다.
 * 공백· CJK/한글 글자 경계에서 나누고, 나눌 곳이 없으면 글자 단위로 강제로 나눈다(pretext measure_wrap 과 같은 규칙).
 */
export function wrapTextPx(text: string, maxPx: number): string[] {
  const out: string[] = []
  const width = Math.max(1, maxPx)
  for (const para of String(text ?? '').split('\n')) {
    const chars = Array.from(para)
    const cps = chars.map((c) => c.codePointAt(0) ?? 32)
    if (chars.length === 0) {
      out.push('')
      continue
    }
    let cur = 0
    let lineStart = 0
    let lastBr = -1 // index of the last breakable char in the current line
    let i = 0
    while (i < cps.length) {
      const cp = cps[i]
      if (cur === 0 && cp === 32) {
        i++
        lineStart = i
        continue
      }
      const adv = glyphWidthPx(cp)
      if (cur + adv > width) {
        if (lineStart === i) {
          // 한 글자가 한 줄 폭보다 크다 — 그 글자만으로 한 줄을 만든다
          out.push(chars[i])
          i++
          lineStart = i
          cur = 0
          lastBr = -1
          continue
        }
        if (cp === 32) {
          out.push(chars.slice(lineStart, i).join(''))
          i++
          lineStart = i
        } else if (lastBr >= 0) {
          const end = cps[lastBr] === 32 ? lastBr : lastBr + 1
          out.push(chars.slice(lineStart, end).join(''))
          lineStart = lastBr + 1
          i = lineStart
        } else {
          out.push(chars.slice(lineStart, i).join(''))
          lineStart = i
        }
        cur = 0
        lastBr = -1
        continue
      }
      cur += adv
      if (isBreakable(cp)) lastBr = i
      i++
    }
    if (lineStart < chars.length) out.push(chars.slice(lineStart).join(''))
  }
  return out
}

/** 실측 폭 예산에 맞춰 말줄임(…) — 들어가면 그대로 둔다 */
export function fitTextPx(text: string, maxPx: number): string {
  if (textWidthPx(text) <= maxPx) return text
  const budget = Math.max(1, maxPx - glyphWidthPx(0x2026))
  let out = ''
  let w = 0
  for (const ch of text) {
    const cw = glyphWidthPx(ch.codePointAt(0) ?? 32)
    if (w + cw > budget) break
    out += ch
    w += cw
  }
  return out.trimEnd() + ELLIPSIS
}

/** 픽셀 폭 예산으로 1줄에 맞춘다(공백 우선, 넘치면 말줄임) */
export function fitLinePx(text: string, maxPx: number): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (textWidthPx(flat) <= maxPx) return flat
  const wrapped = wrapTextPx(flat, maxPx)
  if (wrapped.length <= 1) return fitTextPx(flat, maxPx)
  return fitTextPx(wrapped[0].trimEnd() + ELLIPSIS, maxPx)
}

/** 컨테이너 높이에 들어가는 줄 수 */
export function linesThatFit(heightPx: number): number {
  return Math.max(0, Math.floor(heightPx / LINE_HEIGHT))
}
