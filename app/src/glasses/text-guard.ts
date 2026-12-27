/**
 * G2 텍스트 가드 — 999바이트 상한, 전각(CJK) 줄당 약 13자(라틴 26자) 폭 예산, 이모지 금지.
 *
 * - 표시 폭: 라틴 문자 1단위, CJK 전각(한글·가나·중국어·전각기호) 2단위 → 한 줄 예산 26단위(=전각 13자)
 * - 바이트: UTF-8 바이트 기준 보수 상한 999B (한글 3B/자 → 약 333자)
 */

export const G2_TEXT_LIMIT_BYTES = 999
export const G2_LINE_UNITS = 26
export const G2_LINE_CJK_CHARS = G2_LINE_UNITS / 2 // 13

const encoder = new TextEncoder()

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length
}

export function isWideChar(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||      // Hangul Jamo
    (cp >= 0x2e80 && cp <= 0x303e) ||      // CJK radicals, punctuation
    (cp >= 0x3041 && cp <= 0x33ff) ||      // Hiragana, Katakana, CJK compat
    (cp >= 0x3400 && cp <= 0x4dbf) ||      // CJK Ext A
    (cp >= 0x4e00 && cp <= 0x9fff) ||      // CJK Unified
    (cp >= 0xa960 && cp <= 0xa97f) ||      // Hangul Jamo Ext A
    (cp >= 0xac00 && cp <= 0xd7a3) ||      // Hangul syllables
    (cp >= 0xf900 && cp <= 0xfaff) ||      // CJK compat ideographs
    (cp >= 0xfe30 && cp <= 0xfe4f) ||      // CJK compat forms
    (cp >= 0xff00 && cp <= 0xff60) ||      // Full-width forms
    (cp >= 0xffe0 && cp <= 0xffe6) ||      // Full-width signs
    (cp >= 0x20000 && cp <= 0x3fffd)       // CJK Ext B+
  )
}

export function charUnits(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0
  return isWideChar(cp) ? 2 : 1
}

export function displayWidthUnits(text: string): number {
  let n = 0
  for (const ch of text) n += charUnits(ch)
  return n
}

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{1F1E6}-\u{1F1FF}]/gu

/** 이모지 제거(G2 펌웨어 폰트에 없음) */
export function stripEmoji(text: string): string {
  return text.replace(EMOJI_RE, '').replace(/\s{2,}/g, ' ').trim()
}

/** 표시 폭 기준 줄바꿈 — `\n` 은 유지, 가능하면 공백 위치에서 나눈다(줄 끝 공백은 남겨 둔다) */
export function wrapText(text: string, maxUnits: number = G2_LINE_UNITS): string[] {
  const out: string[] = []
  for (const para of String(text ?? '').split('\n')) {
    if (para === '') {
      out.push('')
      continue
    }
    let line = ''
    let units = 0
    for (const ch of para) {
      const u = charUnits(ch)
      if (units + u > maxUnits && line.length > 0) {
        // 공백이 있으면 마지막 공백 뒤에서 나눈다(단어 중간 강제 분할 최소화)
        const sp = line.lastIndexOf(' ')
        if (sp > 0 && sp < line.length - 1) {
          out.push(line.slice(0, sp + 1))
          line = line.slice(sp + 1)
          units = displayWidthUnits(line)
        } else {
          out.push(line)
          line = ''
          units = 0
        }
        if (units + u > maxUnits && line.length > 0) {
          out.push(line)
          line = ''
          units = 0
        }
      }
      line += ch
      units += u
    }
    if (line.length > 0) out.push(line)
  }
  return out
}

const ELLIPSIS = '…'

/** 폭 예산에 맞춰 말줄임 */
export function fitText(text: string, maxUnits: number = G2_LINE_UNITS): string {
  if (displayWidthUnits(text) <= maxUnits) return text
  const budget = Math.max(1, maxUnits - 1)
  let out = ''
  let units = 0
  for (const ch of text) {
    const u = charUnits(ch)
    if (units + u > budget) break
    out += ch
    units += u
  }
  return out + ELLIPSIS
}

/** 바이트 예산에 맞춰 말줄임(UTF-8) */
export function fitBytes(text: string, maxBytes: number = G2_TEXT_LIMIT_BYTES): string {
  if (utf8ByteLength(text) <= maxBytes) return text
  let out = ''
  let bytes = 0
  for (const ch of text) {
    const b = utf8ByteLength(ch)
    if (bytes + b + 3 > maxBytes) break
    out += ch
    bytes += b
  }
  return out + ELLIPSIS
}

export interface GuardOptions {
  maxBytes?: number
  maxLines?: number
  maxUnits?: number
  /** false 면 줄바꿈을 하지 않고 \n 만 유지 */
  wrap?: boolean
}

/**
 * 안경 텍스트 컨테이너에 넣기 전 거르기: 이모지 제거 → 줄바꿈/줄 수 제한 → 999B 상한.
 */
export function guardText(text: string, opts: GuardOptions = {}): string {
  const maxBytes = opts.maxBytes ?? G2_TEXT_LIMIT_BYTES
  const maxUnits = opts.maxUnits ?? G2_LINE_UNITS
  const wrap = opts.wrap ?? true
  let s = stripEmoji(String(text ?? ''))
  let lines = wrap ? wrapText(s, maxUnits) : s.split('\n')
  if (opts.maxLines != null && lines.length > opts.maxLines) {
    lines = lines.slice(0, opts.maxLines)
    if (lines.length > 0) lines[lines.length - 1] = fitText(lines[lines.length - 1], maxUnits)
  }
  s = lines.join('\n')
  if (utf8ByteLength(s) > maxBytes) s = fitBytes(s, maxBytes)
  return s
}

/** 바이트가 상한 이하인지 검사 */
export function withinG2Limit(text: string, maxBytes: number = G2_TEXT_LIMIT_BYTES): boolean {
  return utf8ByteLength(text) <= maxBytes
}
