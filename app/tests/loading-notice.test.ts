/**
 * v0.5.2 — 로딩 화면 안내 2줄 (G2 안경 · ko/en/ja).
 *  - 확정 문구 그대로 · 어절(단어) 단위 줄바꿈 · 가운데 정렬(실측 폭으로 컨테이너 x 중앙)
 *  - 자동 줄바꿈으로 어절이 중간에 잘리지 않는다: 각 줄 ≤ 560px · wrapTextPx(줄, 560) = 1줄
 *  - 하단 B+ 힌트(y=252, tc1) 는 그대로
 */
import { describe, expect, it } from 'vitest'
import { ToiletGlassesPlugin, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { textWidthPx, wrapTextPx } from '../src/glasses/metrics.ts'
import { LOADING_NOTICE_MAX_PX, SCREEN_WIDTH, buildLoadingNotice } from '../src/glasses/view.ts'

/** 브리프 확정 문구 — 한 글자도 바뀌면 안 된다 */
const EXPECTED: Record<'ko' | 'en' | 'ja', [string, string]> = {
  ko: ['더 자세한 안내를 위해 휴대폰에서', '지역 팩을 받아 두시는 걸 권장합니다.'],
  en: ['For more detailed maps, we recommend', 'downloading a region pack in the phone app.'],
  ja: ['より詳しい案内のため、スマホアプリで', '地域パックのダウンロードをおすすめします。'],
}

function fakeBridge(): GlassesBridgeLike {
  return {
    async createStartUpPageContainer() { return 0 },
    async rebuildPageContainer() { return true },
    async textContainerUpgrade() { return true },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
  }
}

describe('v0.5.2 로딩 화면 안내 2줄 — ko/en/ja 확정 문구 · 어절 단위 줄바꿈 · 가운데 정렬', () => {
  for (const lang of ['ko', 'en', 'ja'] as const) {
    it(`${lang}: 문구·줄바꿈·폭 검증 통과`, () => {
      const notice = buildLoadingNotice(lang)
      expect(notice.fits).toBe(true)
      expect(notice.lines).toHaveLength(2)
      expect(notice.lines[0].text).toBe(EXPECTED[lang][0])
      expect(notice.lines[1].text).toBe(EXPECTED[lang][1])
      for (const ln of notice.lines) {
        // 앞뒤 공백 없음 · 어절 중간 잘림 없음
        expect(ln.text).toBe(ln.text.trim())
        expect(ln.text).not.toMatch(/\s{2,}/)
        // 실제 줄 폭 검증 — 예산(560px) 안, 자동 줄바꿈 없음(1줄)
        expect(ln.textW).toBe(textWidthPx(ln.text))
        expect(ln.textW).toBeLessThanOrEqual(LOADING_NOTICE_MAX_PX)
        expect(wrapTextPx(ln.text, LOADING_NOTICE_MAX_PX)).toEqual([ln.text])
        // 가운데 정렬 — 컨테이너 x = (576 - 글자폭) / 2 (1px 오차), 화면 안
        expect(ln.x).toBe(Math.floor((SCREEN_WIDTH - ln.textW) / 2))
        expect(Math.abs(SCREEN_WIDTH - 2 * ln.x - ln.textW)).toBeLessThanOrEqual(1)
        expect(ln.x).toBeGreaterThanOrEqual(0)
        expect(ln.x + ln.w).toBeLessThanOrEqual(SCREEN_WIDTH)
        expect(ln.w).toBeGreaterThanOrEqual(ln.textW)
      }
      // 어절 단위로 나뉜 두 줄을 이으면 문장이 된다(공백 언어는 공백 1개, ko 도 공백 1개, ja 는 공백 없음)
      const joiner = lang === 'ja' ? '' : ' '
      expect(`${EXPECTED[lang][0]}${joiner}${EXPECTED[lang][1]}`).toMatch(/[.。]$/)
      // 두 줄의 가운데가 같다(가운데 정렬)
      const center0 = notice.lines[0].x + notice.lines[0].textW / 2
      const center1 = notice.lines[1].x + notice.lines[1].textW / 2
      expect(Math.abs(center0 - center1)).toBeLessThanOrEqual(1)
    })
  }

  it('loadingSpec — 안내 2줄 텍스트 컨테이너(가운데 정렬 · tc3) + 하단 힌트(y=252, tc1) 유지', () => {
    for (const lang of ['ko', 'en', 'ja'] as const) {
      const plugin = new ToiletGlassesPlugin({
        bridge: fakeBridge(),
        lang,
        loadFacilities: async () => ({ facilities: [], region: null }),
      })
      const spec = plugin.buildSpec()
      expect(spec.kind).toBe('loading')
      expect(spec.texts).toHaveLength(6) // 제목 · 상태 · 막대 · 안내 2줄 · 힌트
      const n1 = spec.texts.find((x) => x.name === 'loadingNotice1')!
      const n2 = spec.texts.find((x) => x.name === 'loadingNotice2')!
      expect(n1.content).toBe(EXPECTED[lang][0])
      expect(n2.content).toBe(EXPECTED[lang][1])
      expect(n1.y).toBe(143)
      expect(n2.y).toBe(170)
      expect(n1.h).toBe(27)
      expect(n2.h).toBe(27)
      // 가독성 좋은 밝기 (tc3) · 캡처는 막대 하나만
      expect(n1.textColor).toBe(3)
      expect(n2.textColor).toBe(3)
      expect(n1.capture).toBeFalsy()
      expect(n2.capture).toBeFalsy()
      expect(spec.texts.filter((x) => x.capture)).toHaveLength(1)
      // 가운데 정렬 — 컨테이너 중심이 화면 중심(288)
      for (const n of [n1, n2]) {
        expect(Math.abs(n.x + textWidthPx(n.content) / 2 - SCREEN_WIDTH / 2)).toBeLessThanOrEqual(1)
        expect(n.x + n.w).toBeLessThanOrEqual(SCREEN_WIDTH)
      }
      // 하단 B+ 힌트는 그대로 (y=252, tc1)
      const hint = spec.texts.find((x) => x.name === 'loadingHint')!
      expect(hint.y).toBe(252)
      expect(hint.h).toBe(27)
      expect(hint.textColor).toBe(1)
      expect(hint.content).toBe(lang === 'ko' ? '더블탭: 종료' : lang === 'en' ? 'Double-tap: exit' : 'ダブルタップ: 終了')
      // 모든 컨테이너가 화면 안 (x ≥ 0, x+w ≤ 576, y+h ≤ 288)
      for (const t of spec.texts) {
        expect(t.x).toBeGreaterThanOrEqual(0)
        expect(t.x + t.w).toBeLessThanOrEqual(576)
        expect(t.y + t.h).toBeLessThanOrEqual(288)
      }
    }
  })

  it('휴대폰으로 표기 — `폰에서` 가 아니라 `휴대폰에서` (확정 문구)', () => {
    expect(EXPECTED.ko[0]).toContain('휴대폰에서')
    expect(EXPECTED.ko.join(' ')).not.toMatch(/(^|\s)폰에서/)
    const notice = buildLoadingNotice('ko')
    expect(notice.lines.map((l) => l.text).join(' ')).toContain('휴대폰에서')
  })
})
