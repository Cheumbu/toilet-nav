import { describe, expect, it } from 'vitest'
import { ROUTE_DIR_WIDTH_PX, ROUTE_TEXT_PX, attributionKey, buildRouteMoveTexts, routeNoticeText, straightBadgeStateLines, straightFallbackStateLines, straightRequestingStateLines, type RouteFallbackKind, type RouteNoticeKind } from '../src/glasses/route-view.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import { approachParts, approachInstruction } from '../src/core/routing/maneuver.ts'
import type { TrackerState } from '../src/core/routing/tracker.ts'
import type { ManeuverType } from '../src/core/routing/types.ts'
import { isGlyphSupported } from '../src/glasses/metrics.ts'

const LANGS = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const
const FORBIDDEN = /[⏱⌖░▓—]/

function state(over: Partial<TrackerState> = {}): TrackerState {
  return {
    hasFix: true,
    alongM: 0,
    remainingM: 320,
    totalM: 400,
    crossTrackM: 0,
    offRoute: false,
    offRouteForMs: 0,
    arrived: false,
    near: false,
    segIndex: 0,
    t: 0,
    snapped: { lat: 35.1152, lon: 129.0422 },
    nextStepIndex: 1,
    nextStep: null,
    nextManeuver: 'right',
    distanceToNextStepM: 50,
    etaSec: 240,
    ...over,
  }
}

const MANEUVERS: ManeuverType[] = ['straight', 'left', 'right', 'slight_left', 'slight_right', 'sharp_left', 'sharp_right', 'uturn', 'roundabout', 'stairs', 'crossing', 'arrive', 'unknown']

describe('도보 경로 화면 문구 — 156px/572px 예산, 잘림(…) 없음, 3개 언어 글리프', () => {
  it('모든 회전 어휘가 156px 안에 들어간다 — 3개 언어, 임박·일반 거리', () => {
    for (const lang of LANGS) {
      for (const m of MANEUVERS) {
        for (const d of [0, 10, 15, 50, 120, 1500]) {
          if (m === 'arrive') continue // 도착 문구는 bodyInfo(572px)에 전체 표시, dirWord 는 arriveWord 사용
          const s = approachInstruction(m, d, lang)
          expect(textWidthPx(s), `${lang} ${m} ${d}: ${s}`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
          expect(fitLinePx(s, ROUTE_DIR_WIDTH_PX), `${lang} ${m} ${d}: ${s}`).toBe(s) // 잘림 없음
        }
      }
    }
  })

  it('v0.5.4 UX-15·16 — 2줄 분리(approachParts): 방향 어휘·거리 구문 모두 156px 안에 들어간다 (모든 기동·거리, 잘림 0)', () => {
    for (const lang of LANGS) {
      for (const m of MANEUVERS) {
        for (const d of [0, 5, 10, 15, 16, 50, 120, 200, 500, 999, 1000, 1500, 9999]) {
          const p = approachParts(m, d, lang)
          expect(textWidthPx(p.dir), `${lang} ${m} dir`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
          expect(textWidthPx(p.dist), `${lang} ${m} ${d} dist`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
          expect(fitLinePx(p.dir, ROUTE_DIR_WIDTH_PX), `${lang} ${m} dir: ${p.dir}`).toBe(p.dir)
          expect(fitLinePx(p.dist, ROUTE_DIR_WIDTH_PX), `${lang} ${m} ${d} dist: ${p.dist}`).toBe(p.dist)
          expect(p.dir).not.toContain('…')
          expect(p.dist).not.toContain('…')
        }
      }
    }
    // 예시 — 방향/거리 2행
    expect(approachParts('sharp_right', 500, 'ko')).toEqual({ dir: '크게 우회전', dist: '500m 후' })
    expect(approachParts('sharp_right', 500, 'en')).toEqual({ dir: 'Sharp right', dist: 'In 500m' })
    expect(approachParts('sharp_right', 500, 'ja')).toEqual({ dir: '急右折', dist: '500m先' })
    expect(approachParts('right', 50, 'ko')).toEqual({ dir: '우회전', dist: '50m 후' })
    expect(approachParts('right', 50, 'en')).toEqual({ dir: 'Turn right', dist: 'In 50m' })
    expect(approachParts('right', 50, 'ja')).toEqual({ dir: '右折', dist: '50m先' })
    expect(approachParts('right', 10, 'ko')).toEqual({ dir: '우회전', dist: '곧' })
    expect(approachParts('right', 10, 'en')).toEqual({ dir: 'Turn right', dist: 'Soon' })
    expect(approachParts('right', 10, 'ja')).toEqual({ dir: '右折', dist: 'まもなく' })
    expect(approachParts('straight', 120, 'en')).toEqual({ dir: 'Straight', dist: 'In 120m' })
    expect(approachParts('straight', 4, 'ko').dist).toBe('')
    expect(approachParts('arrive', 0, 'en')).toEqual({ dir: 'Arrived', dist: '' })
    expect(approachParts('unknown', 50, 'ko')).toEqual({ dir: '경로 확인', dist: '' })
    // v0.6.1 — 중국어 간·번체 2줄 분리
    expect(approachParts('right', 50, 'zh-Hans')).toEqual({ dir: '右转', dist: '50m后' })
    expect(approachParts('right', 50, 'zh-Hant')).toEqual({ dir: '右轉', dist: '50m後' })
    expect(approachParts('right', 10, 'zh-Hans')).toEqual({ dir: '右转', dist: '即将' })
    expect(approachParts('sharp_right', 500, 'zh-Hant')).toEqual({ dir: '右急轉', dist: '500m後' })
    expect(approachParts('straight', 120, 'zh-Hans')).toEqual({ dir: '直行', dist: '120m后' })
    expect(approachParts('arrive', 0, 'zh-Hans')).toEqual({ dir: '已到达', dist: '' })
    expect(approachParts('unknown', 50, 'zh-Hant')).toEqual({ dir: '查看路線', dist: '' })
  })

  it('길 따라 화면 텍스트 — dirWord·dirDist·dirState 2줄·dirBasis ≤156, bodyInfo ≤572, 잘림 없음', () => {
    for (const lang of LANGS) {
      for (const maneuver of ['straight', 'right', 'sharp_right', 'left', 'unknown', 'arrive'] as ManeuverType[]) {
        for (const offRoute of [false, true]) {
          for (const st of ['active', 'rerouting'] as const) {
            const rt = buildRouteMoveTexts({
              lang,
              state: state({ nextManeuver: maneuver, distanceToNextStepM: maneuver === 'arrive' ? 0 : 50, arrived: maneuver === 'arrive', offRoute }),
              headingFresh: true,
              provider: 'ors',
              status: st,
            })
            expect(fitLinePx(rt.dirWord, ROUTE_DIR_WIDTH_PX), `${lang}/${maneuver}`).toBe(rt.dirWord)
            expect(textWidthPx(rt.dirWord)).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
            expect(fitLinePx(rt.dirDist, ROUTE_DIR_WIDTH_PX), `${lang}/${maneuver} dirDist`).toBe(rt.dirDist)
            expect(textWidthPx(rt.dirDist)).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
            const lines = rt.dirState.split('\n')
            expect(lines).toHaveLength(2)
            for (const ln of lines) {
              expect(textWidthPx(ln), `${lang} dirState ${ln}`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
              expect(fitLinePx(ln, ROUTE_DIR_WIDTH_PX), `${lang} dirState ${ln}`).toBe(ln) // 잘림 없음
            }
            expect(textWidthPx(rt.dirBasis)).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
            for (const ln of rt.bodyInfo.split('\n')) {
              expect(textWidthPx(ln), `${lang} bodyInfo ${ln}`).toBeLessThanOrEqual(ROUTE_TEXT_PX)
              expect(fitLinePx(ln, ROUTE_TEXT_PX), `${lang} bodyInfo ${ln}`).toBe(ln)
            }
            expect(rt.bodyInfo).toContain(attributionKey('ors') === 'routeAttributionOrs' ? (lang === 'ko' ? 'ORS · OSM 도보경로' : lang === 'en' ? 'ORS · OSM walk route' : lang === 'ja' ? 'ORS · OSM 徒歩ルート' : lang === 'zh-Hans' ? 'ORS · OSM步行路线' : 'ORS · OSM步行路線') : '')
          }
        }
      }
    }
  })

  it('길 따라 배지·상태 문구 — ko 길 따라 / en Follow route / ja ルート案内, 오프로드는 경로 이탈 · 재탐색', () => {
    const ko = buildRouteMoveTexts({ lang: 'ko', state: state({ offRoute: true }), headingFresh: true, provider: 'ors', status: 'active' })
    expect(ko.dirState).toBe('경로 탐색\n경로 이탈 · 재탐색')
    // v0.5.4 — 경로 이탈 상태에서는 오래된 회전 지시를 정상처럼 보여 주지 않는다(다이얼 거리 숫자도 숨김)
    expect(ko.dirWord).toBe('경로 이탈')
    expect(ko.dirDist).toBe('')
    expect(ko.dial.distanceText).toBe('')
    const koOn = buildRouteMoveTexts({ lang: 'ko', state: state(), headingFresh: true, provider: 'ors', status: 'active' })
    expect(koOn.dirWord).toBe('우회전')
    expect(koOn.dirDist).toBe('50m 후')
    expect(koOn.dial).toMatchObject({ mode: 'arrow', arrowDeg: 90, distanceText: '50m' })
    const en = buildRouteMoveTexts({ lang: 'en', state: state(), headingFresh: true, provider: 'ors', status: 'active' })
    expect(en.dirState).toBe('Find route\nTracking route')
    expect(en.dirWord).toBe('Turn right')
    expect(en.dirDist).toBe('In 50m')
    const ja = buildRouteMoveTexts({ lang: 'ja', state: state(), headingFresh: true, provider: 'ors', status: 'active' })
    expect(ja.dirState).toBe('ルート検索\nルート追跡')
    expect(ja.dirWord).toBe('右折')
    expect(ja.dirDist).toBe('50m先')
    const tmap = buildRouteMoveTexts({ lang: 'ko', state: state(), headingFresh: true, provider: 'tmap', status: 'active' })
    expect(tmap.bodyInfo.split('\n')[1]).toBe('TMAP 보행자')
    // heading 없음 → 북쪽 기준
    const north = buildRouteMoveTexts({ lang: 'ko', state: state(), headingFresh: false, provider: 'ors', status: 'active' })
    expect(north.dirBasis).toBe('북쪽 기준')
    // 도착 → ◆, 거리 숫자 없음. 영어 dirWord 는 156px 예산으로 `Arrived`, bodyInfo 에 `Arrived · look around`
    const arrived = buildRouteMoveTexts({ lang: 'ko', state: state({ arrived: true, near: true, nextManeuver: 'arrive', distanceToNextStepM: 0, remainingM: 0 }), headingFresh: true, provider: 'ors', status: 'active' })
    expect(arrived.dial).toEqual({ mode: 'target', arrowDeg: 0, distanceText: '' })
    expect(arrived.dirWord).toBe('도착 · 주변 확인')
    expect(arrived.dirDist).toBe('')
    const arrivedEn = buildRouteMoveTexts({ lang: 'en', state: state({ arrived: true, near: true, nextManeuver: 'arrive', distanceToNextStepM: 0, remainingM: 0 }), headingFresh: true, provider: 'ors', status: 'active' })
    expect(arrivedEn.dirWord).toBe('Arrived')
    expect(arrivedEn.bodyInfo.split('\n')[0]).toBe('Arrived · look around')
  })

  it('v0.5.4 재탐색 거절·안내 문구 — 3개 언어, 572px 안에 들어가고 잘림 없음(cooldown 은 초 채움)', () => {
    const kinds: RouteNoticeKind[] = ['cooldown', 'manual_limit', 'offline', 'daily_cap', 'network_error', 'no_key', 'tmap_abroad', 'busy', 'off_route', 'no_route']
    for (const lang of LANGS) {
      for (const k of kinds) {
        const s = routeNoticeText(lang, k, 18)
        expect(s.length).toBeGreaterThan(0)
        expect(textWidthPx(s), `${lang}/${k}: ${s}`).toBeLessThanOrEqual(ROUTE_TEXT_PX)
        expect(fitLinePx(s, ROUTE_TEXT_PX)).toBe(s)
        expect(s).not.toMatch(FORBIDDEN)
        for (const ch of s) {
          if (ch === ' ') continue
          expect(isGlyphSupported(ch.codePointAt(0)!), `${lang} '${ch}' in ${s}`).toBe(true)
        }
      }
    }
    expect(routeNoticeText('ko', 'cooldown', 18)).toBe('18초 후 재탐색 가능')
    expect(routeNoticeText('ko', 'manual_limit')).toBe('재탐색 한도 · 경로 유지')
    expect(routeNoticeText('ko', 'offline')).toBe('연결 안 됨 · 경로 유지')
  })

  it('폴백 문구 전 종류 — 3개 언어 모두 156px 안, 잘림 없음, 직선 방향으로 전환 → 직선 방향 배지', () => {
    const kinds: RouteFallbackKind[] = ['no_key', 'offline', 'timeout', 'rate_limited', 'forbidden', 'unauthorized', 'network_error', 'bad_response', 'daily_cap', 'manual_limit', 'off_route']
    for (const lang of LANGS) {
      for (const k of kinds) {
        const switching = straightFallbackStateLines(lang, k, 1000, 1000)
        expect(switching).toHaveLength(2)
        for (const ln of switching) {
          expect(textWidthPx(ln), `${lang}/${k}/${ln}`).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
          expect(fitLinePx(ln, ROUTE_DIR_WIDTH_PX), `${lang}/${k}/${ln}`).toBe(ln) // 잘림 없음
          expect(ln).not.toMatch(FORBIDDEN)
          for (const ch of ln) {
            if (ch === ' ') continue
            expect(isGlyphSupported(ch.codePointAt(0)!), `${lang} '${ch}' in ${ln}`).toBe(true)
          }
        }
        expect(switching[1]).not.toBe('') // 두 번째 줄: 전환 또는 직선 방향 배지
        const later = straightFallbackStateLines(lang, k, 1000 + 6000, 1000)
        expect(later[1]).not.toBe(switching[1]) // 6초 뒤 배지로 바뀐다
        expect(fitLinePx(later[1], ROUTE_DIR_WIDTH_PX)).toBe(later[1])
      }
      const req = straightRequestingStateLines(lang)
      for (const ln of req) expect(textWidthPx(ln)).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
      const badge = straightBadgeStateLines(lang, lang === 'ko' ? '이동 중' : lang === 'en' ? 'On the way' : '移動中')
      expect(badge).toHaveLength(2)
      for (const ln of badge) expect(textWidthPx(ln)).toBeLessThanOrEqual(ROUTE_DIR_WIDTH_PX)
    }
  })
})
