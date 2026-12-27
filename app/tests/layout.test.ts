import { describe, expect, it } from 'vitest'
import { en, ja, ko, zhHans, zhHant, type MessageKey } from '../src/i18n/index.ts'
import { advance1of16, fitLinePx, fitTextPx, isGlyphSupported, LINE_HEIGHT, linesThatFit, textWidthPx, wrapTextPx } from '../src/glasses/metrics.ts'
import { stripEmoji } from '../src/glasses/text-guard.ts'
import {
  DETAIL_BODY_LINES,
  DETAIL_CARD_TEXT_PX,
  DETAIL_TEXT_LINE_BUDGET,
  DETAIL_TEXT_PX,
  LIST_MAX_ROWS,
  LIST_ROW_TEXT_PX,
  MOVE_DIR_WIDTH_PX,
  LOADING_DOTS_FRAMES,
  buildDetailView,
  buildListView,
  buildLoadingView,
  buildMessageView,
  buildMoveBody,
  buildMoveHeader,
  buildMoveHeaderLegacy,
  detailLineCount,
  relativeMessageKey,
  type DisplayEntry,
  type ViewOpts,
} from '../src/glasses/view.ts'
import { RELATIVE_KEYS } from '../src/core/geo.ts'
import { DIAL_HEIGHT, DIAL_WIDTH, HEADING_EMA_ALPHA, IMAGE_MIN_INTERVAL_MS, SKETCH_HEIGHT, SKETCH_MIN_ROTATE_DEG, SKETCH_WIDTH } from '../src/config.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'

const NOW = new Date('2026-12-27T07:00:00+09:00') // 일요일 아침 KST

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.85,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

function entry(f: DisplayFacility, distanceM: number, bearingDeg: number): DisplayEntry {
  return { facility: f, distanceM, bearingDeg }
}

const LANGS = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const

describe('실측 폭 텍스트 엔진 (pretext 0.1.4 폰트 데이터)', () => {
  it('한글 18px · 라틴 대문자 14px · 소문자/숫자 12px · 블록 20px · 줄높이 27px', () => {
    expect(LINE_HEIGHT).toBe(27)
    expect(textWidthPx('가')).toBe(18)
    expect(textWidthPx('한')).toBe(18)
    expect(textWidthPx('A')).toBe(14)
    expect(textWidthPx('a')).toBe(12)
    expect(textWidthPx('0')).toBe(12)
    expect(textWidthPx('m')).toBe(16)
    expect(textWidthPx('─')).toBe(20)
    expect(textWidthPx('█')).toBe(20)
    expect(textWidthPx('▁')).toBe(20)
    expect(textWidthPx('↑')).toBe(14)
    expect(textWidthPx('…')).toBe(10)
    expect(textWidthPx('')).toBe(0)
    expect(advance1of16(0xac00)).toBeGreaterThan(0) // 가
    expect(advance1of16(0x1f6bb)).toBe(-1) // 🚻 — G2 폰트에 없음
  })

  it('576px 에 한글 32자, 552px 에 30자 — 26단위(한글 13자) 과보수 가드보다 약 2.4배', () => {
    expect(textWidthPx('가'.repeat(32))).toBe(576)
    expect(wrapTextPx('가'.repeat(32), 576)).toHaveLength(1)
    expect(wrapTextPx('가'.repeat(33), 576)).toHaveLength(2)
    expect(textWidthPx('가'.repeat(30))).toBe(540)
    expect(wrapTextPx('가'.repeat(30), 552)).toHaveLength(1)
    expect(wrapTextPx('가'.repeat(31), 552)).toHaveLength(2)
  })

  it('wrapTextPx — 공백·한글 경계에서 나누고, 각 줄 폭이 예산을 넘지 않는다', () => {
    const s = '요금 미확인 · 휠체어 가능 · 기저귀 교환대 · 공공 이용'
    const lines = wrapTextPx(s, 220)
    expect(lines.length).toBeGreaterThan(1)
    for (const ln of lines) {
      expect(textWidthPx(ln)).toBeLessThanOrEqual(220)
      expect(ln.trim().length).toBeGreaterThan(0)
    }
    expect(lines.join(' ').replace(/\s+/g, ' ')).toBe(s) // 공백 위치에서 나뉘면 내용이 보존된다
    // \n 은 문단 경계로 유지
    expect(wrapTextPx('첫 줄\n둘째 줄', 500)).toEqual(['첫 줄', '둘째 줄'])
    // 빈 문단 유지
    expect(wrapTextPx('a\n\nb', 500)).toEqual(['a', '', 'b'])
    // 한 글자가 예산보다 커도 무한 루프 없이 진행
    const wide = wrapTextPx('████', 15)
    expect(wide.join('')).toBe('████')
  })

  it('fitTextPx — 예산 안이면 그대로, 넘치면 … 말줄임(fitLinePx 는 한 줄)', () => {
    expect(fitTextPx('짧음', 500)).toBe('짧음')
    const out = fitTextPx('가'.repeat(40), 200)
    expect(textWidthPx(out)).toBeLessThanOrEqual(200)
    expect(out.endsWith('…')).toBe(true)
    const one = fitLinePx('가'.repeat(40), 200)
    expect(one).not.toContain('\n')
    expect(textWidthPx(one)).toBeLessThanOrEqual(200)
    expect(linesThatFit(82)).toBe(3)
    expect(linesThatFit(27)).toBe(1)
    expect(linesThatFit(26)).toBe(0)
  })
})

describe('ko/en/ja/zh-Hans/zh-Hant 5개 언어 글리프·금지 문자 검증', () => {
  const dicts: Array<[string, Record<MessageKey, string>]> = [['ko', ko], ['en', en], ['ja', ja], ['zh-Hans', zhHans], ['zh-Hant', zhHant]]
  const FORBIDDEN = /[⏱⌖░▓—]/

  it('사전의 모든 글자가 G2 폰트 글리프 표에 있고(폭 > 0), 이모지·금지 문자(⏱⌖░▓—)가 없다', () => {
    for (const [lang, dict] of dicts) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value, `${lang}.${key}`).not.toMatch(FORBIDDEN)
        expect(stripEmoji(value), `${lang}.${key} 이모지`).toBe(value)
        for (const ch of value) {
          const cp = ch.codePointAt(0)!
          if (cp === 32 || cp === 10) continue
          expect(isGlyphSupported(cp), `${lang}.${key} 글자 ${ch} (U+${cp.toString(16)})`).toBe(true)
        }
      }
    }
  })

  it('목록·상세·이동·메시지·로딩 문구도 3개 언어에서 금지 문자·미지원 글리프가 없다', () => {
    for (const lang of LANGS) {
      const opts: ViewOpts = { lang, now: NOW, headingFresh: true, headingDeg: 250, accuracyM: 10, startDistanceM: 120 }
      const f = fac({ id: 'x', lat: 35.1152, lon: 129.0433, name: '서울시청 본간 B1층 시민청 출입구', opening_hours: 'Mo-Su 07:00-22:00', fee: null, wheelchair: 'limited', changing_table: 'yes', access: 'customers', sourceBadge: 'seoul-detail' })
      const e = entry(f, 25, 326.6)
      const views: string[] = [
        ...buildListView([e], opts).rows,
        buildListView([e], opts).header,
        buildDetailView(e, opts).cardTitle,
        buildDetailView(e, opts).cardDir,
        ...buildDetailView(e, opts).body,
        ...buildDetailView(e, opts).credit,
        buildDetailView(e, opts).hint,
        buildMoveHeader(e, opts).word,
        buildMoveHeader(e, opts).state,
        buildMoveHeader(e, opts).basis,
        buildMoveBody(e, opts).name,
        buildMoveBody(e, opts).status,
        buildMoveBody(e, opts).progress ?? '',
        buildMoveBody(e, opts).disclaimer,
        buildMoveBody(e, opts).hint,
        // v0.5.3 로딩 화면 1안 — 앱 이름 · 로딩 점(3프레임 모두) · 안내 2줄 · 힌트
        buildLoadingView(lang).title.text,
        ...LOADING_DOTS_FRAMES,
        ...buildLoadingView(lang).notice.map((n) => n.text),
        buildLoadingView(lang).hint.text,
      ]
      for (const k of Object.keys(en) as MessageKey[]) {
        const m = buildMessageView(lang, k, 'hintMove')
        views.push(m.title, m.sub)
      }
      for (const s of views) {
        expect(s, `${lang}`).not.toMatch(FORBIDDEN)
        for (const ch of s) {
          if (ch === ' ' || ch === '\n') continue
          expect(isGlyphSupported(ch.codePointAt(0)!), `${lang} '${ch}' in ${s}`).toBe(true)
        }
      }
    }
  })
})

describe('목록 · 상세 · 이동 레이아웃 — 실측 폭 예산 (5개 언어)', () => {
  const f1 = fac({ id: 'a', lat: 35.1152, lon: 129.0433, name: '서울시청 본관 B1층 시민청 출입구', opening_hours: 'Mo-Su 07:00-22:00', fee: null, wheelchair: 'yes', changing_table: 'yes', access: 'public', sourceBadge: 'seoul-detail' })
  const f2 = fac({ id: 'b', lat: 35.1152, lon: 129.0460, name: '아주 아주 긴 이름의 공공 화장실 시설 이름 테스트용 시설명입니다 '.repeat(3).trim(), opening_hours: 'Mo-Fr 06:00-22:00; Sa,Su 08:00-20:00', fee: 'yes', wheelchair: 'limited', access: 'customers' })
  const f3 = fac({ id: 'c', lat: 35.1190, lon: 129.0422, name: '', opening_hours: null, fee: null, wheelchair: null, access: 'customers' })

  it('목록 — 최대 5줄, 각 행 폭 ≤ 560px', () => {
    for (const lang of LANGS) {
      const opts: ViewOpts = { lang, now: NOW }
      const entries = Array.from({ length: 8 }, (_, i) => entry(i % 3 === 0 ? f1 : i % 3 === 1 ? f2 : f3, 25 + i * 30, 90))
      const v = buildListView(entries, opts)
      expect(v.rows.length).toBe(LIST_MAX_ROWS)
      for (const r of v.rows) {
        expect(textWidthPx(r)).toBeLessThanOrEqual(LIST_ROW_TEXT_PX)
        expect(r).not.toContain('\n')
      }
      expect(textWidthPx(v.separator)).toBeLessThanOrEqual(576)
      expect(textWidthPx(v.header)).toBeLessThanOrEqual(576)
      expect(textWidthPx(v.hint)).toBeLessThanOrEqual(576)
      expect(v.listHeight).toBe(v.rows.length * 40)
    }
  })

  it('상세 — 텍스트 8줄 이내(구분선 제외), 카드 2줄, 본문 ≤3줄, 출처 ≤2줄, 모든 줄 폭 ≤ 552px', () => {
    for (const lang of LANGS) {
      for (const [f, d] of [[f1, 25], [f2, 1800], [f3, 2500]] as Array<[DisplayFacility, number]>) {
        const opts: ViewOpts = { lang, now: NOW, headingFresh: true, headingDeg: 250, accuracyM: 12 }
        const v = buildDetailView(entry(f, d, 326.6), opts)
        expect(v.body.length).toBeLessThanOrEqual(DETAIL_BODY_LINES)
        expect(v.credit.length).toBeLessThanOrEqual(2)
        expect(detailLineCount(v)).toBe(2 + v.body.length + v.credit.length + 1)
        expect(v.textLines).toBeLessThanOrEqual(DETAIL_TEXT_LINE_BUDGET)
        expect(v.textLines).toBe(detailLineCount(v))
        expect(textWidthPx(v.cardTitle)).toBeLessThanOrEqual(DETAIL_CARD_TEXT_PX)
        expect(textWidthPx(v.cardDir)).toBeLessThanOrEqual(DETAIL_CARD_TEXT_PX)
        for (const ln of v.body) expect(textWidthPx(ln)).toBeLessThanOrEqual(DETAIL_TEXT_PX)
        for (const ln of v.credit) expect(textWidthPx(ln)).toBeLessThanOrEqual(DETAIL_TEXT_PX)
        expect(textWidthPx(v.hint)).toBeLessThanOrEqual(DETAIL_TEXT_PX)
      }
    }
  })

  it('상세 — 긴 이름은 잘리지 않고 말줄임, 영어 상세는 8줄 이내로 줄바꿈된다', () => {
    const v = buildDetailView(entry(f2, 1800, 10), { lang: 'en', now: NOW })
    expect(v.cardTitle.endsWith('…')).toBe(true)
    expect(textWidthPx(v.cardTitle)).toBeLessThanOrEqual(DETAIL_CARD_TEXT_PX)
    expect(v.textLines).toBeLessThanOrEqual(8)
    const vKo = buildDetailView(entry(f1, 25, 326.6), { lang: 'ko', now: NOW })
    expect(vKo.cardTitle).toBe('서울시청 본관 B1층 시민청 출입구') // 실측 274px — 30자까지 안 잘림
    expect(vKo.cardDir).toBe('↖ 25m · 북서 · 열림')
    expect(vKo.credit).toContain('서울: 공공누리 제1유형')
  })

  it('이동 — 방향 열(156px): 1줄 어휘·2줄 상태(최대 2줄)·3줄 기준, 3개 언어 모두 넘치지 않는다', () => {
    for (const lang of LANGS) {
      for (const heading of [0, 90, 250, null] as Array<number | null>) {
        for (const bearing of [0, 45, 90, 180, 270, 326.6]) {
          const opts: ViewOpts = { lang, now: NOW, headingFresh: heading != null, headingDeg: heading, accuracyM: 10, startDistanceM: 120 }
          const e = entry(f1, 25, bearing)
          const h = buildMoveHeader(e, opts)
          expect(textWidthPx(h.word)).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
          const stateLines = wrapTextPx(h.state, MOVE_DIR_WIDTH_PX)
          expect(stateLines.length).toBeLessThanOrEqual(2)
          for (const ln of stateLines) expect(textWidthPx(ln)).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
          expect(textWidthPx(h.basis)).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
          expect(textWidthPx(fitLinePx(h.word, MOVE_DIR_WIDTH_PX))).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
          const b = buildMoveBody(e, opts)
          for (const s of [b.name, b.status, b.progress ?? '', b.disclaimer, b.hint]) {
            expect(textWidthPx(s)).toBeLessThanOrEqual(576)
          }
          // 진행 막대는 20칸(█/▁), fontSize 문제의 ░▓ 없음
          expect(b.progress!).toMatch(/^[^█▁]*[█▁]{20}$/)
        }
      }
    }
  })

  it('이동 — 상대 8구간 어휘가 목표 방위에 따라 나온다 (heading 0 기준, 3개 언어)', () => {
    for (const lang of LANGS) {
      for (let i = 0; i < 8; i++) {
        const bearing = i * 45
        const h = buildMoveHeader(entry(f1, 120, bearing), { lang, now: NOW, headingFresh: true, headingDeg: 0 })
        expect(h.word).toBe(buildMoveHeader(entry(f1, 120, bearing), { lang, now: NOW, headingFresh: false }).word === '' ? '' : h.word)
        expect(h.word).not.toBe('')
        expect(h.basisKind).toBe('heading')
        // 절대 방위로 빌드하면 CARDINAL
        const abs = buildMoveHeader(entry(f1, 120, bearing), { lang, now: NOW, headingFresh: false })
        expect(abs.basisKind).toBe('north')
        expect(abs.word).toBe(buildMoveHeader(entry(f1, 120, bearing), { lang, now: NOW, headingFresh: false }).word)
      }
      // ko 기준 정확한 어휘 매핑 (heading 0 → bearing = 상대 각)
      if (lang === 'ko') {
        const expectWords = ['바로 앞', '오른쪽 앞', '오른쪽', '오른쪽 뒤', '뒤쪽', '왼쪽 뒤', '왼쪽', '왼쪽 앞']
        for (let i = 0; i < 8; i++) {
          expect(buildMoveHeader(entry(f1, 120, i * 45), { lang, now: NOW, headingFresh: true, headingDeg: 0 }).word).toBe(expectWords[i])
        }
      }
    }
    expect(RELATIVE_KEYS.every((k) => relativeMessageKey(k).startsWith('rel'))).toBe(true)
  })

  it('이동 — 도착(near/arrived) 상태 문구 · 진행 막대 규칙', () => {
    const near = buildMoveHeader(entry(f1, 25, 90), { lang: 'ko', now: NOW, headingFresh: true, headingDeg: 0, startDistanceM: 100 })
    expect(near.arrival).toBe('near')
    expect(near.state).toBe('곧 도착 · 주변 확인')
    expect(near.arrived).toBe(false)
    expect(buildMoveBody(entry(f1, 25, 90), { lang: 'ko', now: NOW, startDistanceM: 100 }).progress).toMatch(/^도착까지 █{5}▁{15}$/)
    const arrived = buildMoveHeader(entry(f1, 12, 90), { lang: 'ko', now: NOW, headingFresh: true, headingDeg: 0 })
    expect(arrived.arrived).toBe(true)
    expect(arrived.word).toBe('도착')
    expect(arrived.state).toBe('주변 확인')
    expect(arrived.distanceText).toBe('') // 도착이면 다이얼에 거리 숫자 대신 ◆ 아이콘
    expect(buildMoveBody(entry(f1, 12, 90), { lang: 'ko', now: NOW, startDistanceM: 100 }).progress).toBeNull()
    // 이동 시작 거리가 15m 미만이면 진행 막대 없음
    expect(buildMoveBody(entry(f1, 25, 90), { lang: 'ko', now: NOW, startDistanceM: 10 }).progress).toBeNull()
    // 시작 25m → 20칸 가득, 남은 25m 가 다시 20칸
    expect(buildMoveBody(entry(f1, 25, 90), { lang: 'ko', now: NOW, startDistanceM: 25 }).progress).toMatch(/^도착까지 █{20}$/)
    // 멀어져도 1칸 이상·20칸 이하
    expect(buildMoveBody(entry(f1, 500, 90), { lang: 'ko', now: NOW, startDistanceM: 100 }).progress).toMatch(/^도착까지 █{20}$/)
    // v0.2.1 호환 헤더
    const legacy = buildMoveHeaderLegacy(entry(f1, 100, 90), { lang: 'ko', now: NOW, headingFresh: true, headingDeg: 0 })
    expect(legacy.top).toBe('→ 100m · 진행 방향')
  })

  it('메시지·로딩 — 카드·로딩 문구 폭이 컨테이너 안에 들어간다 (3개 언어)', () => {
    for (const lang of LANGS) {
      const l = buildLoadingView(lang)
      expect(l.fits).toBe(true)
      expect(textWidthPx(l.title.text)).toBeLessThanOrEqual(560)
      expect(textWidthPx(l.dots.text)).toBeLessThanOrEqual(560)
      expect(textWidthPx(l.hint.text)).toBeLessThanOrEqual(560)
      for (const n of l.notice) expect(textWidthPx(n.text)).toBeLessThanOrEqual(560)
      for (const k of ['locationUnavailable', 'noNearby', 'noNearbyAll', 'loadError', 'loading'] as MessageKey[]) {
        const m = buildMessageView(lang, k, 'locationUnavailableSub')
        expect(textWidthPx(m.title)).toBeLessThanOrEqual(500)
        expect(textWidthPx(m.sub)).toBeLessThanOrEqual(500)
      }
    }
  })

  it('화면·이미지 크기 · 방향 안정화 기본값', () => {
    expect(DIAL_WIDTH).toBe(132)
    expect(DIAL_HEIGHT).toBe(144)
    expect(SKETCH_WIDTH).toBe(288)
    expect(SKETCH_HEIGHT).toBe(144)
    expect(HEADING_EMA_ALPHA).toBe(0.3)
    expect(SKETCH_MIN_ROTATE_DEG).toBe(15)
    expect(IMAGE_MIN_INTERVAL_MS).toBe(1000)
  })
})
