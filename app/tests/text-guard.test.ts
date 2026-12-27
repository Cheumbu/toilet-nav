import { describe, expect, it } from 'vitest'
import {
  G2_LINE_CJK_CHARS, G2_LINE_UNITS, G2_TEXT_LIMIT_BYTES, displayWidthUnits, fitBytes, fitText, guardText,
  stripEmoji, utf8ByteLength, withinG2Limit, wrapText,
} from '../src/glasses/text-guard.ts'

describe('G2 텍스트 가드 (999B · CJK 줄당 13자)', () => {
  it('UTF-8 바이트 계산 — 한글 3B, 한글 333자 = 999B', () => {
    expect(utf8ByteLength('가')).toBe(3)
    expect(utf8ByteLength('a')).toBe(1)
    expect(utf8ByteLength('가'.repeat(333))).toBe(G2_TEXT_LIMIT_BYTES)
    expect(utf8ByteLength('가'.repeat(334))).toBe(1002)
  })

  it('전각 폭 = 2단위, 라틴 = 1단위 — 줄당 전각 13자 = 26단위', () => {
    expect(G2_LINE_UNITS).toBe(26)
    expect(G2_LINE_CJK_CHARS).toBe(13)
    expect(displayWidthUnits('화장실')).toBe(6)
    expect(displayWidthUnits('toilet')).toBe(6)
    expect(displayWidthUnits('화장실 toilet')).toBe(13)
  })

  it('줄바꿈 — 한글 13자는 한 줄, 14자는 두 줄 / 라틴 26자는 한 줄, 27자는 두 줄', () => {
    expect(wrapText('가'.repeat(13))).toEqual(['가'.repeat(13)])
    const two = wrapText('가'.repeat(14))
    expect(two).toHaveLength(2)
    expect(two[0]).toHaveLength(13)
    expect(wrapText('a'.repeat(26))).toEqual(['a'.repeat(26)])
    expect(wrapText('a'.repeat(27))).toHaveLength(2)
    expect(wrapText('첫 줄\n둘째 줄')).toEqual(['첫 줄', '둘째 줄'])
  })

  it('fitText 말줄임', () => {
    const out = fitText('가'.repeat(20), 26) // 40단위 → 26단위 예산
    expect(displayWidthUnits(out)).toBeLessThanOrEqual(26)
    expect(out.endsWith('…')).toBe(true)
    expect(fitText('짧음', 26)).toBe('짧음')
  })

  it('guardText — 한글 500자도 999B 이내로 자른다', () => {
    const long = '공공화장실'.repeat(100) // 500자 = 1500B
    const g = guardText(long, { wrap: false })
    expect(withinG2Limit(g)).toBe(true)
    expect(utf8ByteLength(g)).toBeLessThanOrEqual(999)
    expect(g.endsWith('…')).toBe(true)
  })

  it('guardText — 줄 수 제한·이모지 제거', () => {
    const out = guardText('🚻 화장실 🚽\n둘째\n셋째\n넷째', { maxLines: 2 })
    expect(out).not.toMatch(/[\u{1F000}-\u{1FAFF}]/u)
    expect(out.split('\n').length).toBeLessThanOrEqual(2)
    expect(stripEmoji('화장실 🚻 무료')).toBe('화장실 무료')
  })

  it('fitBytes — 999B 상한 보장', () => {
    const out = fitBytes('가'.repeat(400), 999)
    expect(utf8ByteLength(out)).toBeLessThanOrEqual(999)
    expect(out.endsWith('…')).toBe(true)
    expect(fitBytes('짧음', 999)).toBe('짧음')
  })
})
