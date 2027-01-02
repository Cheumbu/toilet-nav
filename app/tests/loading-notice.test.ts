/**
 * v0.5.2 → v0.5.3 — 로딩 화면 (G2 안경 · ko/en/ja).
 *  - v0.5.2 확정 안내 2줄 문구 그대로 · 어절(단어) 단위 줄바꿈 · 가운데 정렬(실측 폭으로 컨테이너 x 중앙)
 *  - 자동 줄바꿈으로 어절이 중간에 잘리지 않는다: 각 줄 ≤ 560px · wrapTextPx(줄, 560) = 1줄
 *  - v0.5.3 1안: 앱 이름 · 로딩 점 3개(`● ○ ○` → `○ ● ○` → `○ ○ ●`) · 하단 B+ 힌트까지 **모두 가운데 정렬**,
 *    핀 아트 이미지 컨테이너(96×110, 가운데 x=240, y=12) 1개 · 하단 힌트(y=252, tc1) 그대로
 */
import { describe, expect, it } from 'vitest'
import { ToiletGlassesPlugin, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { isGlyphSupported, textWidthPx, wrapTextPx } from '../src/glasses/metrics.ts'
import {
  LOADING_DOTS_FRAMES,
  LOADING_DOTS_Y,
  LOADING_HINT_Y,
  LOADING_NOTICE1_Y,
  LOADING_NOTICE2_Y,
  LOADING_NOTICE_MAX_PX,
  LOADING_TITLE_Y,
  SCREEN_WIDTH,
  buildLoadingNotice,
  buildLoadingView,
} from '../src/glasses/view.ts'
import { LOADING_ART_HEIGHT, LOADING_ART_WIDTH, LOADING_ART_Y, LOADING_DOTS_INTERVAL_MS } from '../src/config.ts'
import { LOADING_ART_LEVELS, loadingArtRawBytes, renderLoadingArtGray4 } from '../src/glasses/loading-art.ts'

/** v0.5.4 UX-01 — 용어 통일: 휴대폰의 [오프라인 도로 팩] 과 같은 낱말 */
const LANGS5 = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const
const EXPECTED: Record<'ko' | 'en' | 'ja' | 'zh-Hans' | 'zh-Hant', [string, string]> = {
  ko: ['더 자세한 안내를 위해 휴대폰에서', '오프라인 도로 팩을 받아 두시는 걸 권장합니다.'],
  en: ['For more detailed maps, we recommend', 'downloading offline road packs in the phone app.'],
  ja: ['より詳しい案内のため、スマホアプリで', 'オフライン道路パックのダウンロードをおすすめします。'],
  'zh-Hans': ['如需更详细的地图，建议在手机上', '下载离线道路包。'],
  'zh-Hant': ['如需更詳細的地圖，建議在手機上', '下載離線道路包。'],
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

describe('v0.5.2 로딩 화면 안내 2줄 — ko/en/ja/zh-Hans/zh-Hant 확정 문구 · 어절 단위 줄바꿈 · 가운데 정렬', () => {
  for (const lang of LANGS5) {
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
      const joiner = lang === 'ja' || lang === 'zh-Hans' || lang === 'zh-Hant' ? '' : ' '
      expect(`${EXPECTED[lang][0]}${joiner}${EXPECTED[lang][1]}`).toMatch(/[.。]$/)
      // 두 줄의 가운데가 같다(가운데 정렬)
      const center0 = notice.lines[0].x + notice.lines[0].textW / 2
      const center1 = notice.lines[1].x + notice.lines[1].textW / 2
      expect(Math.abs(center0 - center1)).toBeLessThanOrEqual(1)
    })
  }

  it('loadingSpec (v0.5.3 1안) — 가운데 정렬 텍스트 5개 + 핀 아트 이미지 1개 · 안내 2줄 문구·위치 유지', () => {
    for (const lang of LANGS5) {
      const plugin = new ToiletGlassesPlugin({
        bridge: fakeBridge(),
        lang,
        loadFacilities: async () => ({ facilities: [], region: null }),
        flags: { inputReliabilityV3: false },
      })
      const spec = plugin.buildSpec()
      expect(spec.kind).toBe('loading')
      expect(spec.texts).toHaveLength(5) // 앱 이름 · 로딩 점 · 안내 2줄 · 힌트 (v0.5.2 상태·막대 → 핀 아트 + 점 3개로 교체)
      const title = spec.texts.find((x) => x.name === 'loadingTitle')!
      const dots = spec.texts.find((x) => x.name === 'loadingDots')!
      const n1 = spec.texts.find((x) => x.name === 'loadingNotice1')!
      const n2 = spec.texts.find((x) => x.name === 'loadingNotice2')!
      const hint = spec.texts.find((x) => x.name === 'loadingHint')!
      // v0.5.2 확정 안내 2줄 문구 그대로
      expect(n1.content).toBe(EXPECTED[lang][0])
      expect(n2.content).toBe(EXPECTED[lang][1])
      // 세로 배치 — 목업 순서: 앱 이름 → 로딩 점 → 안내 1 → 안내 2 → 힌트(y=252 고정)
      expect(title.y).toBe(LOADING_TITLE_Y)
      expect(dots.y).toBe(LOADING_DOTS_Y)
      expect(n1.y).toBe(LOADING_NOTICE1_Y)
      expect(n2.y).toBe(LOADING_NOTICE2_Y)
      expect(hint.y).toBe(LOADING_HINT_Y)
      expect(LOADING_HINT_Y).toBe(252)
      for (const t of [title, dots, n1, n2, hint]) {
        expect(t.h).toBe(27)
        expect(t.x).toBeGreaterThanOrEqual(0)
        expect(t.x + t.w).toBeLessThanOrEqual(576)
        expect(t.y + t.h).toBeLessThanOrEqual(288)
      }
      // 위계 — 앱 이름 tc4 · 로딩 점/안내 tc3 · 하단 힌트 tc2(F-17)
      expect(title.textColor).toBe(4)
      expect(dots.textColor).toBe(3)
      expect(n1.textColor).toBe(3)
      expect(n2.textColor).toBe(3)
      expect(hint.textColor).toBe(2) // v0.7.1 F-17 — 힌트 가독성 tc1 → tc2
      // 이벤트 캡처는 딱 하나(로딩 점 컨테이너) · 안내·힌트는 캡처 아님
      expect(spec.texts.filter((x) => x.capture)).toHaveLength(1)
      expect(dots.capture).toBe(true)
      expect(n1.capture).toBeFalsy()
      expect(n2.capture).toBeFalsy()
      // 모든 텍스트가 가운데 정렬 — x = floor((576 − 실측 글자폭) / 2), 컨테이너 중심 = 화면 중심 288 (1px 오차)
      for (const t of [title, dots, n1, n2, hint]) {
        const tw = textWidthPx(t.content)
        expect(t.x).toBe(Math.floor((SCREEN_WIDTH - tw) / 2))
        expect(Math.abs(t.x + tw / 2 - SCREEN_WIDTH / 2)).toBeLessThanOrEqual(1)
      }
      // 앱 이름 · 힌트 · 로딩 점(첫 프레임) 문구
      const TITLE = { ko: '공공 화장실 내비', en: 'Public Toilet Navigator', ja: '公衆トイレナビ', 'zh-Hans': '公厕导航', 'zh-Hant': '公廁導航' } as const
      const HINT = { ko: '더블탭: 종료', en: 'Double-tap: exit', ja: 'ダブルタップ: 終了', 'zh-Hans': '双击: 退出', 'zh-Hant': '雙擊: 結束' } as const
      expect(title.content).toBe(TITLE[lang])
      expect(hint.content).toBe(HINT[lang])
      expect(dots.content).toBe(LOADING_DOTS_FRAMES[0])
      // 핀 아트 이미지 컨테이너 1개 — 96×110, 가운데 x=240, y=12 (SDK 한도 20~288 × 20~144 안)
      expect(spec.images).toHaveLength(1)
      const img = spec.images![0]
      expect(img.name).toBe('loadingArt')
      expect(img).toMatchObject({ x: (SCREEN_WIDTH - LOADING_ART_WIDTH) / 2, y: LOADING_ART_Y, w: LOADING_ART_WIDTH, h: LOADING_ART_HEIGHT })
      expect(img.x).toBe(240)
      expect(img.w).toBeGreaterThanOrEqual(20)
      expect(img.w).toBeLessThanOrEqual(288)
      expect(img.h).toBeGreaterThanOrEqual(20)
      expect(img.h).toBeLessThanOrEqual(144)
      expect(img.y + img.h).toBeLessThanOrEqual(title.y) // 아트가 앱 이름보다 위 · 컨테이너가 겹치지 않는다
      // 모든 컨테이너 zOrderIndex 유일
      const zs = [...spec.texts.map((t) => t.zOrderIndex), ...spec.images!.map((i) => i.zOrderIndex)]
      expect(new Set(zs).size).toBe(zs.length)
    }
  })

  it('v0.5.3 로딩 점 3개 — 프레임 3종 모두 지원 글리프 · 같은 실측 폭(가운데 정렬 고정)', () => {
    expect(LOADING_DOTS_FRAMES).toEqual(['● ○ ○', '○ ● ○', '○ ○ ●'])
    expect(new Set(LOADING_DOTS_FRAMES).size).toBe(3)
    const w0 = textWidthPx(LOADING_DOTS_FRAMES[0])
    for (const f of LOADING_DOTS_FRAMES) {
      for (const ch of f) {
        if (ch !== ' ') expect(isGlyphSupported(ch.codePointAt(0)!)).toBe(true)
      }
      expect(textWidthPx(f)).toBe(w0)
      expect(f.split(' ')).toHaveLength(3)
      expect(f.split(' ').filter((c) => c === '●')).toHaveLength(1) // 활성 점 정확히 1개
      expect(f.split(' ').filter((c) => c === '○')).toHaveLength(2)
    }
    // 각 프레임은 어느 프레임이든 점의 위치가 한 칸씩 이동한다(왼쪽 → 가운데 → 오른쪽)
    const actives = LOADING_DOTS_FRAMES.map((f) => f.split(' ').indexOf('●'))
    expect(actives).toEqual([0, 1, 2])
    // 범위 밖 인덱스는 감싼다
    expect(buildLoadingView('ko', 3).dots.text).toBe(LOADING_DOTS_FRAMES[0])
    expect(buildLoadingView('ko', -1).dots.text).toBe(LOADING_DOTS_FRAMES[2])
    expect(buildLoadingView('ko').fits).toBe(true)
    expect(buildLoadingView('en').fits).toBe(true)
    expect(buildLoadingView('ja').fits).toBe(true)
    expect(buildLoadingView('zh-Hans').fits).toBe(true)
    expect(buildLoadingView('zh-Hant').fits).toBe(true)
    expect(LOADING_DOTS_INTERVAL_MS).toBe(1000) // v0.5.4 UX-02 — 600 → 1,000 ms(G2 ≈800ms 갱신)
  })

  it('v0.5.3 핀 아트 렌더 — 96×110 4비트 · 밝기 겹별 값 · raw 바이트 5,280B · 캐시', () => {
    const px = renderLoadingArtGray4()
    expect(px).toHaveLength(LOADING_ART_WIDTH * LOADING_ART_HEIGHT)
    expect(px).toHaveLength(96 * 110) // 96×110 — 아래 여백 1행 포함(그림은 ly 12..108)
    // 모든 픽셀 0..15 · 사용된 밝기는 겹별 5종(0 포함)
    for (const v of px) expect(v).toBeLessThanOrEqual(15)
    const used = new Set(px)
    expect([...used].sort((a, b) => a - b)).toEqual([0, 5, 8, 9, 14, 15])
    expect(used.has(LOADING_ART_LEVELS.pin)).toBe(true) // 14 링·꼬리
    expect(used.has(LOADING_ART_LEVELS.pictogram)).toBe(true) // 15 픽토그램
    expect(used.has(LOADING_ART_LEVELS.divider)).toBe(true) // 8 구분선
    expect(used.has(LOADING_ART_LEVELS.rippleInner)).toBe(true) // 9 안쪽 리플
    expect(used.has(LOADING_ART_LEVELS.rippleOuter)).toBe(true) // 5 바깥 리플
    const at = (x: number, y: number) => px[y * LOADING_ART_WIDTH + x]
    // 빈 구멍(0) — 구분선(위 34..63)이 없는 (48,30) · 왼쪽 링은 14 · 꼭대기 링도 14
    expect(at(48, 30)).toBe(0)
    expect(at(48, 48)).toBe(LOADING_ART_LEVELS.divider) // 구분선이 가운데를 세로로 지난다
    expect(at(12, 48)).toBe(LOADING_ART_LEVELS.pin)
    expect(at(48, 12)).toBe(LOADING_ART_LEVELS.pin)
    // 픽토그램 — 남자 머리(37,36)·여자 머리(59,36) 15 · 가운데 구분선(48..49, 50) 8
    expect(at(37, 36)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(59, 36)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(48, 50)).toBe(LOADING_ART_LEVELS.divider)
    expect(at(49, 50)).toBe(LOADING_ART_LEVELS.divider)
    // 핀 꼬리 끝 아래 리플 — 바깥 타원(48±37, 102) · 안쪽 타원(48+21, 102)
    expect(at(48 + 37, 102)).toBe(LOADING_ART_LEVELS.rippleOuter)
    expect(at(48 - 37, 102)).toBe(LOADING_ART_LEVELS.rippleOuter)
    expect(at(48 + 21, 102)).toBe(LOADING_ART_LEVELS.rippleInner)
    // 핀 링·꼬리·리플은 좌우 대칭(중심 x=48 → 거울 96−x). 픽토그램(남/녀)이 없는 위 링(12..19)·아래(66..108) 행만 검사
    for (let y = 0; y < LOADING_ART_HEIGHT; y++) {
      if (!((y >= 12 && y <= 19) || (y >= 66 && y <= 108))) continue
      for (let x = 12; x <= 84; x++) {
        expect(at(x, y), `${x},${y}`).toBe(at(96 - x, y))
      }
    }
    // 픽토그램은 남/녀가 다르다 — 남자 다리 4px(33..36 · 38..41) vs 여자 다리 3px(56..58 · 60..62), 사이 1px은 꺼짐
    expect(at(33, 60)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(36, 60)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(37, 60)).toBe(0) // 남자 다리 사이 1px
    expect(at(55, 60)).toBe(0) // 여자 다리 바깥
    expect(at(56, 60)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(58, 60)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(59, 60)).toBe(0) // 여자 다리 사이 1px
    expect(at(62, 60)).toBe(LOADING_ART_LEVELS.pictogram)
    expect(at(63, 60)).toBe(0) // 여자 다리 바깥
    // 빈 구멍 안 말고 창 밖(모서리)은 꺼져 있다
    expect(at(0, 0)).toBe(0)
    expect(at(95, 109)).toBe(0) // 마지막 행(높이 110)도 빈칸
    expect(at(95, 108)).toBe(0) // 오른쪽 아래 모서리(리플 바깥)
    // raw 바이트 = packGray4(픽셀) — 96×110/2 = 5,280B · 캐시된 같은 배열
    const raw = loadingArtRawBytes()
    expect(raw).toHaveLength((LOADING_ART_WIDTH * LOADING_ART_HEIGHT) / 2)
    expect(raw).toHaveLength(5280) // 96×110/2 = 5,280B
    expect(raw[0]).toBe((at(0, 0) << 4) | at(1, 0))
    expect(renderLoadingArtGray4()).toBe(px) // 캐시
  })

  it('휴대폰으로 표기 — `폰에서` 가 아니라 `휴대폰에서`, `오프라인 도로 팩` 용어 통일 (v0.5.4)', () => {
    expect(EXPECTED.ko[0]).toContain('휴대폰에서')
    expect(EXPECTED.ko.join(' ')).not.toMatch(/(^|\s)폰에서/)
    const notice = buildLoadingNotice('ko')
    expect(notice.lines.map((l) => l.text).join(' ')).toContain('휴대폰에서')
    // v0.5.4 UX-01 — `지역 팩` → `오프라인 도로 팩`(폰 [오프라인 도로 팩] 화면과 같은 낱말)
    expect(notice.lines[1].text).toContain('오프라인 도로 팩')
    expect(notice.lines.join(' ')).not.toContain('지역 팩')
    expect(buildLoadingNotice('en').lines.map((l) => l.text).join(' ')).not.toContain('region pack')
    expect(buildLoadingNotice('ja').lines.map((l) => l.text).join(' ')).not.toContain('地域パック')
  })
})
