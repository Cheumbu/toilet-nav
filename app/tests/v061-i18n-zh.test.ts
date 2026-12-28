/**
 * v0.6.1 — 중국어 간체(zh-Hans) · 번체(zh-Hant) 전면 지원 검증.
 *
 *  - 5개 국어 사전 완성(en·ko·ja·zh-Hans·zh-Hant) · G2 글리프 표에 있는 글자만 사용 · 이모지·금지 문자 없음
 *  - 로케일 감지: zh-TW/HK/MO/Hant* → zh-Hant, 그 외 zh* → zh-Hans
 *  - 실측 폭(Pretext/G2 156px) — 전 기동×거리 2줄 지침 잘림 0 · 목록 행 ≤560px & ≤63 UTF-8바이트 ·
 *    로딩 2줄 가운데 정렬 · 상세 ≤8줄 · 메시지 카드 ≤500px · OS 메뉴 ≤32바이트
 */
import { describe, expect, it } from 'vitest'
import { en, MESSAGES, SUPPORTED_LANGUAGES, zhHans, zhHant, type MessageKey } from '../src/i18n/index.ts'
import { isGlyphSupported, fitLinePx, textWidthPx, wrapTextPx } from '../src/glasses/metrics.ts'
import { stripEmoji, utf8ByteLength } from '../src/glasses/text-guard.ts'
import {
  DETAIL_BODY_LINES, DETAIL_CARD_TEXT_PX, DETAIL_TEXT_LINE_BUDGET, DETAIL_TEXT_PX, LIST_MAX_ROWS, LIST_ROW_TEXT_PX,
  MESSAGE_CARD_TEXT_PX, MOVE_DIR_WIDTH_PX, buildDetailView, buildListView, buildLoadingView, buildMessageView,
  buildMoveBody, buildMoveHeader, listRow, type DisplayEntry, type ViewOpts,
} from '../src/glasses/view.ts'
import { ROUTE_DIR_WIDTH_PX, ROUTE_TEXT_PX, buildRouteMoveTexts, routeNoticeText, straightFallbackStateLines, type RouteFallbackKind, type RouteNoticeKind } from '../src/glasses/route-view.ts'
import { approachParts, instructionFor, MANEUVER_WORDS, type Lang3 } from '../src/core/routing/maneuver.ts'
import type { ManeuverType } from '../src/core/routing/types.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { diagText, DIAG_TEXT } from '../src/diag-i18n.ts'
import { describeStartupResult } from '../src/diag.ts'
import { ROAD_PACKS_TEXT, REGION_NAME_ZH, regionDisplayName } from '../src/phone-road-packs.ts'
import { LANGUAGE_LABELS } from '../src/i18n/index.ts'

const ZH: Array<'zh-Hans' | 'zh-Hant'> = ['zh-Hans', 'zh-Hant']
const NOW = new Date('2026-12-27T07:00:00+09:00')
const FORBIDDEN = /[⏱⌖░▓—]/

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

const f1 = fac({ id: 'a', lat: 35.1152, lon: 129.0433, name: '서울시청 본관 B1층 시민청 출입구', opening_hours: 'Mo-Su 07:00-22:00', fee: null, wheelchair: 'yes', changing_table: 'yes', access: 'public', sourceBadge: 'seoul-detail' })
const f2 = fac({ id: 'b', lat: 35.1152, lon: 129.0460, name: '아주 아주 긴 이름의 공공 화장실 시설 이름 테스트용 시설명입니다 '.repeat(3).trim(), opening_hours: 'Mo-Fr 06:00-22:00; Sa,Su 08:00-20:00', fee: 'yes', wheelchair: 'limited', access: 'customers' })
const f3 = fac({ id: 'c', lat: 35.1190, lon: 129.0422, name: '', opening_hours: null, fee: null, wheelchair: null, access: 'customers' })

describe('v0.6.1 중국어 간·번체 사전 — 5개 국어 완성', () => {
  it('SUPPORTED_LANGUAGES 와 MESSAGES·LANGUAGE_LABELS 가 5개 국어를 가진다', () => {
    expect([...SUPPORTED_LANGUAGES]).toEqual(['en', 'ko', 'ja', 'zh-Hans', 'zh-Hant'])
    expect(Object.keys(MESSAGES).sort()).toEqual(['en', 'ja', 'ko', 'zh-Hans', 'zh-Hant'])
    expect(LANGUAGE_LABELS['zh-Hans']).toBe('简体中文')
    expect(LANGUAGE_LABELS['zh-Hant']).toBe('繁體中文')
    expect(LANGUAGE_LABELS.ko).toBe('한국어')
    expect(LANGUAGE_LABELS.ja).toBe('日本語')
    expect(LANGUAGE_LABELS.en).toBe('English')
  })

  it('zh-Hans·zh-Hant 사전의 모든 글자가 G2 글리프 표에 있고 이모지·금지 문자가 없다', () => {
    const keys = Object.keys(en) as MessageKey[]
    for (const [name, dict] of [['zh-Hans', zhHans], ['zh-Hant', zhHant]] as const) {
      expect(Object.keys(dict).sort()).toEqual([...keys].sort())
      for (const k of keys) {
        const v = dict[k]
        expect(v.trim().length, `${name}.${k}`).toBeGreaterThan(0)
        expect(v, `${name}.${k}`).not.toMatch(FORBIDDEN)
        expect(stripEmoji(v), `${name}.${k}`).toBe(v)
        for (const ch of v) {
          const cp = ch.codePointAt(0)!
          if (cp === 32 || cp === 10) continue
          expect(isGlyphSupported(cp), `${name}.${k} '${ch}' U+${cp.toString(16)}`).toBe(true)
        }
      }
    }
  })

  it('간체·번체가 서로 다른 표기다(제목·상태·방향·힌트)', () => {
    expect(zhHans.appTitle).toBe('公共厕所')
    expect(zhHant.appTitle).toBe('公共廁所')
    expect(zhHans.statusOpen).toBe('开放')
    expect(zhHant.statusOpen).toBe('開放')
    expect(zhHans.hintList).toBe('点按: 打开 · 双击: 退出')
    expect(zhHant.hintList).toBe('點按: 開啟 · 雙擊: 結束')
    expect(zhHans.directionNE).toBe('东北')
    expect(zhHant.directionNE).toBe('東北')
    expect(zhHans.creditSeoul).toContain('首尔')
    expect(zhHant.creditSeoul).toContain('首爾')
  })

  it('OS 컨텍스트 메뉴 라벨(menu*)이 32 UTF-8 바이트 이하다', () => {
    const menuKeys = (Object.keys(en) as MessageKey[]).filter((k) => k.startsWith('menu'))
    expect(menuKeys.length).toBeGreaterThan(10)
    for (const [name, dict] of [['zh-Hans', zhHans], ['zh-Hant', zhHant]] as const) {
      for (const k of menuKeys) expect(utf8ByteLength(dict[k]), `${name}.${k} ${dict[k]}`).toBeLessThanOrEqual(32)
    }
  })

  it('폰 진단 문구(diag-i18n)도 5개 국어 · 중국어 제목·버튼·상태', () => {
    expect(Object.keys(DIAG_TEXT).sort()).toEqual(['en', 'ja', 'ko', 'zh-Hans', 'zh-Hant'])
    for (const lang of ZH) {
      const T = diagText(lang)
      expect(T.appTitle.length).toBeGreaterThan(0)
      expect(T.retryBtn.length).toBeGreaterThan(0)
      expect(T.copyBtn.length).toBeGreaterThan(0)
      expect(T.langLabel.length).toBeGreaterThan(0)
      expect(T.langAuto.length).toBeGreaterThan(0)
      expect(T.feedbackTitle.length).toBeGreaterThan(0)
      expect(T.feedbackForm.length).toBeGreaterThan(0)
      expect(T.feedbackNote.length).toBeGreaterThan(0)
      expect(T.statusLabel('ok')).not.toBe('')
      expect(T.osEventLabel(0)).not.toBe('')
      expect(T.viewLabel('list')).not.toBe('')
      expect(T.reportTitle('0.6.1')).toContain('0.6.1')
    }
    expect(diagText('zh-Hans').appTitle).toBe('公共厕所导航')
    expect(diagText('zh-Hant').appTitle).toBe('公共廁所導航')
    expect(diagText('zh-Hans').retryBtn).toBe('重试')
    expect(diagText('zh-Hant').retryBtn).toBe('重試')
    expect(describeStartupResult(0, 'zh-Hans')).toBe('成功(0)')
    expect(describeStartupResult(1, 'zh-Hant')).toBe('invalid(1) — 容器版面無效')
    expect(describeStartupResult(null, 'zh-Hans')).toBe('无响应')
  })

  it('오프라인 도로 팩 문구·도시 이름 중국어 라벨', () => {
    for (const lang of ZH) {
      const T = ROAD_PACKS_TEXT[lang]
      expect(T.title.length).toBeGreaterThan(0)
      expect(T.download.length).toBeGreaterThan(0)
      expect(T.noSpace.length).toBeGreaterThan(0)
    }
    expect(ROAD_PACKS_TEXT['zh-Hans'].title).toBe('离线地图')
    expect(ROAD_PACKS_TEXT['zh-Hant'].title).toBe('離線地圖')
    expect(REGION_NAME_ZH['jp-tokyo']['zh-Hans']).toBe('东京')
    expect(REGION_NAME_ZH['jp-tokyo']['zh-Hant']).toBe('東京')
    expect(REGION_NAME_ZH['gb-london']['zh-Hant']).toBe('倫敦')
    const tokyo = { id: 'jp-tokyo', cc: 'jp', flag: '', name: { ko: '도쿄', en: 'Tokyo', ja: '東京' } } as any
    expect(regionDisplayName(tokyo, 'zh-Hans')).toBe('东京')
    expect(regionDisplayName(tokyo, 'zh-Hant')).toBe('東京')
    expect(regionDisplayName(tokyo, 'ko')).toBe('도쿄')
    const unknown = { id: 'xx-nowhere', cc: 'xx', flag: '', name: { ko: '어디', en: 'Nowhere', ja: 'どこか' } } as any
    expect(regionDisplayName(unknown, 'zh-Hans')).toBe('Nowhere') // 모르는 도시는 영어 이름 fallback
  })
})

describe('v0.6.1 중국어 실측 폭 검증 — 잘림 0건', () => {
  it('목록 행 — 최대 5줄, 각 행 실측 폭 ≤ 560px, UTF-8 바이트 ≤ 63B(SDK 목록 항목 상한)', () => {
    for (const lang of ZH) {
      const opts: ViewOpts = { lang, now: NOW }
      const entries = Array.from({ length: 8 }, (_, i) => entry(i % 3 === 0 ? f1 : i % 3 === 1 ? f2 : f3, 25 + i * 30, 90))
      const v = buildListView(entries, opts)
      expect(v.rows.length).toBe(LIST_MAX_ROWS)
      for (const r of v.rows) {
        expect(textWidthPx(r), r).toBeLessThanOrEqual(LIST_ROW_TEXT_PX)
        expect(utf8ByteLength(r), `${lang} ${r}`).toBeLessThanOrEqual(63)
        expect(r).not.toContain('\n')
      }
      expect(textWidthPx(v.header)).toBeLessThanOrEqual(576)
      expect(textWidthPx(v.hint)).toBeLessThanOrEqual(576)
      // 이름 없는 시설(unnamedFacility) 중국어 표기
      expect(v.rows[2]).toContain(lang === 'zh-Hans' ? '未命名厕所' : '未命名廁所')
      // 실제 긴 이름 행은 말줄임(…)으로 63B 안에 들어간다
      const longRow = listRow(entry(f2, 25, 90), opts)
      expect(utf8ByteLength(longRow)).toBeLessThanOrEqual(63)
    }
  })

  it('상세 — 본문 ≤3줄·텍스트 8줄 이내, 카드 ≤552px, 본문·출처·힌트 ≤560px', () => {
    for (const lang of ZH) {
      for (const [f, d] of [[f1, 25], [f2, 1800], [f3, 2500]] as Array<[DisplayFacility, number]>) {
        const v = buildDetailView(entry(f, d, 326.6), { lang, now: NOW, headingFresh: true, headingDeg: 250, accuracyM: 12 })
        expect(v.body.length, `${lang} ${f.id}`).toBeLessThanOrEqual(DETAIL_BODY_LINES)
        expect(v.textLines).toBeLessThanOrEqual(DETAIL_TEXT_LINE_BUDGET)
        expect(textWidthPx(v.cardTitle)).toBeLessThanOrEqual(DETAIL_CARD_TEXT_PX)
        expect(textWidthPx(v.cardDir)).toBeLessThanOrEqual(DETAIL_CARD_TEXT_PX)
        for (const ln of [...v.body, ...v.credit, v.hint]) expect(textWidthPx(ln), ln).toBeLessThanOrEqual(DETAIL_TEXT_PX)
      }
      // 상태·운영시간·태그 본문이 중국어다
      const v1 = buildDetailView(entry(f1, 25, 326.6), { lang, now: NOW })
      expect(v1.cardDir).toContain(lang === 'zh-Hans' ? '开放' : '開放')
      expect(v1.body[0]).toContain(lang === 'zh-Hans' ? '按运营时间开放' : '按營運時間開放')
      expect(v1.credit).toContain(lang === 'zh-Hans' ? '首尔: KOGL第1类' : '首爾: KOGL第1類')
    }
  })

  it('이동 화면 — 방향 열 156px: 1줄 어휘·2줄 상태·3줄 기준 모두 안에 들어가고 잘림 0 (모든 heading×bearing)', () => {
    for (const lang of ZH) {
      for (const heading of [0, 90, 250, null] as Array<number | null>) {
        for (const bearing of [0, 45, 90, 180, 270, 326.6]) {
          const opts: ViewOpts = { lang, now: NOW, headingFresh: heading != null, headingDeg: heading, accuracyM: 10, startDistanceM: 120 }
          const e = entry(f1, 25, bearing)
          const h = buildMoveHeader(e, opts)
          expect(textWidthPx(h.word), `${lang} ${h.word}`).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
          expect(fitLinePx(h.word, MOVE_DIR_WIDTH_PX)).toBe(h.word)
          const stateLines = wrapTextPx(h.state, MOVE_DIR_WIDTH_PX)
          expect(stateLines.length).toBeLessThanOrEqual(2)
          for (const ln of stateLines) {
            expect(textWidthPx(ln)).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
            expect(fitLinePx(ln, MOVE_DIR_WIDTH_PX), `${lang} state ${ln}`).toBe(ln)
          }
          expect(textWidthPx(h.basis)).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
          const b = buildMoveBody(e, opts)
          for (const s of [b.name, b.status, b.progress ?? '', b.disclaimer, b.hint]) expect(textWidthPx(s)).toBeLessThanOrEqual(576)
        }
      }
      // 상대 8구간 어휘가 중국어다
      const words = Array.from({ length: 8 }, (_, i) => buildMoveHeader(entry(f1, 120, i * 45), { lang, now: NOW, headingFresh: true, headingDeg: 0 }).word)
      expect(words).toEqual(lang === 'zh-Hans'
        ? ['前方', '右前方', '右侧', '右后方', '后方', '左后方', '左侧', '左前方']
        : ['前方', '右前方', '右側', '右後方', '後方', '左後方', '左側', '左前方'])
      // 도착 어휘는 방향 열 예산 안에서 잘리지 않는다
      const arrived = buildMoveHeader(entry(f1, 12, 90), { lang, now: NOW, headingFresh: true, headingDeg: 0 })
      expect(arrived.arrived).toBe(true)
      expect(arrived.word).toBe(lang === 'zh-Hans' ? '已到达' : '已抵達')
      expect(textWidthPx(arrived.word)).toBeLessThanOrEqual(MOVE_DIR_WIDTH_PX)
    }
  })

  it('메시지 카드 — 모든 키 중 제목·부제·행동 줄이 500px 안에 들어간다', () => {
    for (const lang of ZH) {
      const dict = lang === 'zh-Hans' ? zhHans : zhHant
      for (const k of Object.keys(en) as MessageKey[]) {
        const m = buildMessageView(lang, k, 'hintLoading', 'retry')
        expect(textWidthPx(m.title), `${lang}.${k}`).toBeLessThanOrEqual(MESSAGE_CARD_TEXT_PX)
        expect(fitLinePx(m.title, MESSAGE_CARD_TEXT_PX)).toBe(m.title)
        // 500px 안에 들어가는 문구는 잘리지 않고 원문 그대로다
        // v0.7.1 F-06 — 의도적 2줄(\n 포함) 문구는 카드 제목에서 공백으로 평탄화된다
        if (dict[k].includes('\n')) expect(m.title, `${lang}.${k}`).toBe(dict[k].replace(/\n/g, ' '))
        else if (textWidthPx(dict[k]) <= MESSAGE_CARD_TEXT_PX) expect(m.title, `${lang}.${k}`).toBe(dict[k])
      }
      for (const k of ['noNearby', 'noNearbyAll', 'locationUnavailable', 'loadError'] as MessageKey[]) {
        const m = buildMessageView(lang, k, k === 'noNearby' ? 'noNearbySub' : 'locationUnavailableSub', k === 'noNearby' ? 'expand' : 'retry')
        expect(textWidthPx(m.sub)).toBeLessThanOrEqual(MESSAGE_CARD_TEXT_PX)
        expect(textWidthPx(m.action)).toBeLessThanOrEqual(MESSAGE_CARD_TEXT_PX)
        expect(m.action).not.toContain('…')
      }
    }
  })

  it('로딩 화면 — 중국어 확정 2줄이 560px 안에서 1줄씩 · 가운데 정렬 · fits', () => {
    for (const lang of ZH) {
      const l = buildLoadingView(lang)
      expect(l.fits).toBe(true)
      expect(l.notice).toHaveLength(2)
      expect(l.notice[0].text).toBe(lang === 'zh-Hans' ? '如需更详细的地图，建议在手机上' : '如需更詳細的地圖，建議在手機上')
      expect(l.notice[1].text).toBe(lang === 'zh-Hans' ? '下载离线道路包。' : '下載離線道路包。')
      for (const n of l.notice) {
        expect(n.textW).toBeLessThanOrEqual(560)
        expect(wrapTextPx(n.text, 560)).toEqual([n.text])
        expect(n.x).toBe(Math.floor((576 - n.textW) / 2))
        expect(Math.abs(n.x + n.textW / 2 - 288)).toBeLessThanOrEqual(1)
      }
      expect(l.title.text).toBe(lang === 'zh-Hans' ? '公厕导航' : '公廁導航')
      expect(l.title.textW).toBeLessThanOrEqual(560)
      expect(l.hint.text).toBe(lang === 'zh-Hans' ? '双击: 退出' : '雙擊: 結束')
    }
  })

  it('회전 지침(2줄 분리) — zh-Hans·zh-Hant 전 기동×거리 156px 안, 잘림 0', () => {
    const TYPES: ManeuverType[] = ['depart', 'straight', 'left', 'right', 'slight_left', 'slight_right', 'sharp_left', 'sharp_right', 'uturn', 'roundabout', 'stairs', 'crossing', 'arrive', 'unknown']
    for (const lang of ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as Lang3[]) {
      for (const m of TYPES) for (const d of [0, 5, 10, 15, 16, 50, 120, 200, 500, 999, 1000, 1500, 9999]) {
        const p = approachParts(m, d, lang)
        expect(textWidthPx(p.dir), `${lang} ${m} dir ${p.dir}`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
        expect(textWidthPx(p.dist), `${lang} ${m} ${d} dist ${p.dist}`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
        expect(fitLinePx(p.dir, ROUTE_DIR_WIDTH_PX)).toBe(p.dir)
        expect(fitLinePx(p.dist, ROUTE_DIR_WIDTH_PX)).toBe(p.dist)
        for (const s of [p.dir, p.dist]) for (const ch of s) if (ch !== ' ') expect(isGlyphSupported(ch.codePointAt(0)!)).toBe(true)
      }
    }
    for (const lang of ZH) {
      for (const t of TYPES) expect(MANEUVER_WORDS[t][lang].length).toBeGreaterThan(0)
      expect(instructionFor('right', 50)[lang]).toBe(lang === 'zh-Hans' ? '50m后右转' : '50m後右轉')
    }
  })

  it('길 따라 화면·폴백·재탐색 안내 — 중국어 문구가 156px/572px 예산 안, 잘림 0', () => {
    const mk = (over: any = {}) => ({
      hasFix: true, alongM: 0, remainingM: 320, totalM: 400, crossTrackM: 0, offRoute: false, offRouteForMs: 0, arrived: false, near: false,
      segIndex: 0, t: 0, snapped: { lat: 35.1152, lon: 129.0422 }, nextStepIndex: 1, nextStep: null, nextManeuver: 'right', distanceToNextStepM: 50, etaSec: 240, ...over,
    })
    for (const lang of ZH) {
      for (const m of ['straight', 'right', 'sharp_right', 'left', 'unknown', 'arrive', 'crossing', 'uturn'] as ManeuverType[]) {
        for (const off of [false, true]) {
          const rt = buildRouteMoveTexts({ lang, state: mk({ nextManeuver: m, distanceToNextStepM: m === 'arrive' ? 0 : 50, arrived: m === 'arrive', offRoute: off }), headingFresh: true, provider: 'ors', status: 'active' })
          expect(fitLinePx(rt.dirWord, ROUTE_DIR_WIDTH_PX), `${lang} ${m} ${rt.dirWord}`).toBe(rt.dirWord)
          expect(rt.dirWord).not.toContain('…')
          expect(fitLinePx(rt.dirDist, ROUTE_DIR_WIDTH_PX)).toBe(rt.dirDist)
          expect(rt.dirState.split('\n')).toHaveLength(2)
          for (const ln of rt.bodyInfo.split('\n')) expect(textWidthPx(ln)).toBeLessThanOrEqual(ROUTE_TEXT_PX)
        }
      }
      for (const k of ['no_key', 'offline', 'timeout', 'rate_limited', 'forbidden', 'unauthorized', 'network_error', 'bad_response', 'daily_cap', 'manual_limit', 'off_route', 'tmap_abroad'] as RouteFallbackKind[]) {
        for (const ln of straightFallbackStateLines(lang, k, 1000, 1000)) {
          expect(textWidthPx(ln), `${lang} ${k} ${ln}`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
          expect(fitLinePx(ln, ROUTE_DIR_WIDTH_PX), `${lang} ${k} ${ln}`).toBe(ln) // 잘림 없음
        }
      }
      for (const k of ['cooldown', 'manual_limit', 'offline', 'daily_cap', 'network_error', 'no_key', 'tmap_abroad', 'busy', 'off_route', 'no_route'] as RouteNoticeKind[]) {
        const s = routeNoticeText(lang, k, 18)
        expect(textWidthPx(s)).toBeLessThanOrEqual(ROUTE_TEXT_PX)
        expect(fitLinePx(s, ROUTE_TEXT_PX)).toBe(s)
      }
    }
  })
})
