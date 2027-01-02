/**
 * v0.9.1 Beta — 통합 패치 회귀 테스트.
 *
 *  ① MoveInteractionModel — 5개 국어 힌트·배너·메뉴 정합성 · 단일 탭 = 보기 전환 고정(재탐색은 메뉴에서만)
 *  ② MAP_POLICY — z14 상세 약도 정책 상수 · 상한(건물 120 · 정점 8,000) · 폴백
 *  ③ z14 상세 파서·로더 — 건물/골목/공원/라벨 선택 파싱 · 6 MiB 상세 캐시 · 8 MiB 세션 메모리 예산
 *  ④ 한국 roads/kr + OFM z14 병행 — 기본 간선은 그대로, 상세는 나중에 합성 · 실패 시 무중단 폴백
 *  ⑤ 적응형 축척바(25/50/100m) · 라벨 최대 1개(최소 11px · 회전 없음 · 겹침 회피)
 *  ⑥ plugin 통합 — 보기 전환(지도↔방향) · 메뉴 순서(뒤로→재탐색→상세→새로고침) · details 게이트
 */
import { describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  DEFAULT_FEATURE_FLAGS,
  MAP_POLICY,
  SKETCH_HEIGHT,
  SKETCH_WIDTH,
} from '../src/config.ts'
import { MESSAGES, SUPPORTED_LANGUAGES, glassesLanguage, t, type MessageKey } from '../src/i18n/index.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import {
  ROUTE_MENU_ENTRIES,
  resolveMoveInteraction,
  type MoveInteractionInput,
} from '../src/glasses/move-interaction.ts'
import {
  adaptiveScaleBar,
  drawMapLabel,
  labelTextSupported,
  renderSketchGray4,
} from '../src/glasses/sketch.ts'
import { LABEL_FONT_HEIGHT } from '../src/glasses/label-font.generated.ts'
import {
  DIRECTION_CARD_HEIGHT,
  DIRECTION_CARD_WIDTH,
  directionCardKey,
  directionCardRawBytes,
  renderDirectionCardGray4,
} from '../src/glasses/direction-view.ts'
import {
  buildDetailGeometry,
  buildSketchModel,
  type RoadLine,
  type SketchDetailSource,
} from '../src/core/roads.ts'
import {
  DetailByteBudget,
  mergeOfmDetailTiles,
  parseOfmDetailTile,
  ringAreaM2,
  type DetailLoadResult,
} from '../src/data/ofm-detail.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import { latLonToTile, ofmTileUrl, tilePointToLatLon } from '../src/data/ofm.ts'
import { ToiletGlassesPlugin, type PageSpec } from '../src/glasses/plugin.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'

const NOW0 = new Date('2026-12-29T12:00:00+09:00').getTime()
const BASE = { lat: 35.1578, lon: 129.0596 } // 부산 서면역
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const baseInput: MoveInteractionInput = {
  pageEpoch: 3,
  interactionEpoch: 1,
  routeActive: false,
  routeStatus: 'idle',
  arrived: false,
  offRoute: false,
  autoLimitReached: false,
  routingAvailable: true,
  viewMode: 'map',
  fallbackKind: null,
}

// =========================================================================== ① MoveInteractionModel
describe('v0.9.1 ① MoveInteractionModel — 5개 국어 힌트·배너·메뉴 정합성', () => {
  it('직선·키 있음 — 탭 = 경로 탐색 시작 · 더블탭 = 뒤로 · 힌트 `탭: 경로 탐색 · 더블탭: 뒤로`', () => {
    const m = resolveMoveInteraction({ ...baseInput })
    expect(m.mode).toBe('straight-key')
    expect(m.tapAction).toBe('startRoute')
    expect(m.doubleTapAction).toBe('back')
    expect(m.hintKey).toBe('hintMoveRouteStart')
    expect(m.bannerKey).toBeNull()
    expect(m.rerouteViaMenuOnly).toBe(true)
    expect(m.menuActions.map((e) => e.action)).toEqual(['back', 'startRoute', 'refreshDirect'])
    expect(m.pageEpoch).toBe(3)
    expect(m.interactionEpoch).toBe(1)
  })

  it('직선·키 없음 — 탭 = 키 안내 · 힌트 `탭: 키 안내 · 더블탭: 뒤로`', () => {
    const m = resolveMoveInteraction({ ...baseInput, routingAvailable: false })
    expect(m.mode).toBe('straight-no-key')
    expect(m.tapAction).toBe('keyHelp')
    expect(m.hintKey).toBe('hintMove')
    expect(m.menuActions.map((e) => e.labelKey)).toEqual(['menuBack', 'menuRefreshDirect', 'menuKeyHelp'])
  })

  it('경로 보행 중 — 탭 = 보기 전환 고정(지도↔방향) · 이탈/상한이어도 탭 의미가 바뀌지 않는다', () => {
    const route = resolveMoveInteraction({ ...baseInput, routeActive: true, routeStatus: 'active' })
    expect(route.mode).toBe('route')
    expect(route.tapAction).toBe('toggleView')
    expect(route.hintKey).toBe('hintMoveRoute')
    expect(route.bannerKey).toBeNull()
    expect(route.menuActions.map((e) => e.action)).toEqual(['back', 'reroute', 'toDirect', 'refresh'])
    expect(route.menuActions.map((e) => e.labelKey)).toEqual(['menuBack', 'menuReroute', 'menuToDirect', 'menuRefreshLocation'])

    // 방향 보기 중에는 반대 힌트
    const dir = resolveMoveInteraction({ ...baseInput, routeActive: true, routeStatus: 'active', viewMode: 'direction' })
    expect(dir.hintKey).toBe('hintMoveRouteDirection')
    expect(dir.viewMode).toBe('direction')
    expect(dir.tapAction).toBe('toggleView')

    // 경로 이탈 — 배너만 바뀌고 탭은 여전히 보기 전환(오발 재탐색 0)
    const off = resolveMoveInteraction({ ...baseInput, routeActive: true, routeStatus: 'active', offRoute: true })
    expect(off.bannerKey).toBe('routeBanner')
    expect(off.tapAction).toBe('toggleView')

    // 자동 재탐색 3회 상한 — 상한 배너로 바뀌어도 탭은 보기 전환
    const lim = resolveMoveInteraction({
      ...baseInput, routeActive: true, routeStatus: 'active', offRoute: true, autoLimitReached: true,
    })
    expect(lim.bannerKey).toBe('routeBannerLimit')
    expect(lim.tapAction).toBe('toggleView')
    expect(lim.menuActions.map((e) => e.action)).toEqual(['back', 'reroute', 'toDirect', 'refresh'])
  })

  it('재탐색 중 · 도착 — 탭 무시, 힌트 `재탐색 중/도착 · 더블탭: 뒤로`', () => {
    const rerouting = resolveMoveInteraction({ ...baseInput, routeActive: true, routeStatus: 'requesting', offRoute: true })
    expect(rerouting.mode).toBe('route-rerouting')
    expect(rerouting.tapAction).toBe('none')
    expect(rerouting.hintKey).toBe('hintMoveRerouting')
    expect(rerouting.bannerKey).toBe('routeBanner')
    expect(rerouting.menuActions.map((e) => e.action)).toEqual(['cancelRoute'])

    const arrived = resolveMoveInteraction({ ...baseInput, routeActive: true, routeStatus: 'active', arrived: true, offRoute: true })
    expect(arrived.mode).toBe('route-arrived')
    expect(arrived.tapAction).toBe('none')
    expect(arrived.hintKey).toBe('hintMoveArrived')
    expect(arrived.bannerKey).toBeNull()
    expect(arrived.menuActions.map((e) => e.action)).toEqual(['toDirect'])
  })

  it('직선 요청 중 · 실패 폴백(일반/TMAP 해외) 상태', () => {
    const req = resolveMoveInteraction({ ...baseInput, routeStatus: 'requesting' })
    expect(req.mode).toBe('straight-requesting')
    expect(req.tapAction).toBe('none')
    expect(req.hintKey).toBe('hintMoveRequesting')
    expect(req.menuActions.map((e) => e.action)).toEqual(['cancelRoute'])

    const fb = resolveMoveInteraction({ ...baseInput, routeStatus: 'fallback', fallbackKind: 'network_error' })
    expect(fb.mode).toBe('straight-fallback')
    expect(fb.tapAction).toBe('retry')
    expect(fb.hintKey).toBe('hintMoveRetry')
    expect(fb.menuActions.map((e) => e.action)).toEqual(['retry', 'keepDirect'])

    const abroad = resolveMoveInteraction({ ...baseInput, routeStatus: 'fallback', fallbackKind: 'tmap_abroad' })
    expect(abroad.tapAction).toBe('none')
    expect(abroad.hintKey).toBe('routeTmapAbroadHint')
  })

  it('v0.9.2 메뉴 순서 상수 — 뒤로 → 경로 재탐색 → 직선으로 전환 → 위치 새로고침', () => {
    expect(ROUTE_MENU_ENTRIES.map((e) => e.labelKey)).toEqual(['menuBack', 'menuReroute', 'menuToDirect', 'menuRefreshLocation'])
    expect(ROUTE_MENU_ENTRIES.map((e) => e.action)).toEqual(['back', 'reroute', 'toDirect', 'refresh'])
  })

  it('모든 힌트·배너·메뉴 문구가 5개 국어에 있고 572px 이내 · 잘림 0 · 메뉴 이름 32 UTF-8B 이하', () => {
    const hintKeys: MessageKey[] = [
      'hintMove', 'hintMoveRoute', 'hintMoveRouteDirection', 'hintMoveRouteStart', 'hintMoveRequesting',
      'hintMoveRerouting', 'hintMoveArrived', 'hintMoveRetry', 'routeTmapAbroadHint',
    ]
    const menuKeys: MessageKey[] = ['menuBack', 'menuDetail', 'menuReroute', 'menuRefresh', 'menuRefreshLocation', 'menuStartRoute', 'menuRefreshDirect', 'menuKeyHelp', 'menuCancelRoute', 'menuRetryAgain', 'menuKeepDirect', 'menuToDirect']
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(Object.keys(MESSAGES[lang]).sort(), lang).toEqual(Object.keys(MESSAGES.en).sort())
      const l = glassesLanguage(lang)
      for (const k of hintKeys) {
        const s = t(l, k)
        expect(textWidthPx(s), `${lang}.${k} ${s}`).toBeLessThanOrEqual(572)
        expect(fitLinePx(s, 572), `${lang}.${k}`).toBe(s)
        expect(s, `${lang}.${k}`).not.toMatch(/종료|exit|終了|退出|結束/i)
      }
      for (const k of menuKeys) {
        const s = t(l, k)
        expect(new TextEncoder().encode(s).length, `${lang}.${k}`).toBeLessThanOrEqual(32)
      }
      // 배너 — 거리 자리를 채워도 572px 이내
      const b = t(l, 'routeBanner', { dist: lang === 'ko' ? '45m' : '45m' })
      expect(textWidthPx(b), `${lang}.routeBanner ${b}`).toBeLessThanOrEqual(572)
      expect(fitLinePx(b, 572)).toBe(b)
      const lim = t(l, 'routeBannerLimit')
      expect(textWidthPx(lim), `${lang}.routeBannerLimit`).toBeLessThanOrEqual(572)
    }
  })

  it('5개 국어 핵심 문구 — 더블탭: 뒤로 통일 · 보기 전환 힌트 · 배너 `메뉴=재탐색`', () => {
    expect(t('ko', 'hintMoveRoute')).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    expect(t('en', 'hintMoveRoute')).toBe('Tap: direction · Double-tap: back')
    expect(t('ja', 'hintMoveRoute')).toBe('タップ: 方向表示 · ダブルタップ: 戻る')
    expect(t('zh-Hans', 'hintMoveRoute')).toBe('点按: 方向视图 · 双击: 返回')
    expect(t('zh-Hant', 'hintMoveRoute')).toBe('點按: 方向檢視 · 雙擊: 返回')

    expect(t('ko', 'hintMoveRouteDirection')).toBe('탭: 지도 보기 · 더블탭: 뒤로')
    expect(t('en', 'hintMoveRouteDirection')).toBe('Tap: map · Double-tap: back')
    expect(t('ja', 'hintMoveRouteDirection')).toBe('タップ: 地図表示 · ダブルタップ: 戻る')
    expect(t('zh-Hans', 'hintMoveRouteDirection')).toBe('点按: 地图视图 · 双击: 返回')
    expect(t('zh-Hant', 'hintMoveRouteDirection')).toBe('點按: 地圖檢視 · 雙擊: 返回')

    expect(t('ko', 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
    expect(t('en', 'hintMove')).toBe('Tap: key help · Double-tap: back')
    expect(t('ja', 'hintMove')).toBe('タップ: キー案内 · ダブルタップ: 戻る')
    expect(t('zh-Hans', 'hintMove')).toBe('点按: 密钥说明 · 双击: 返回')
    expect(t('zh-Hant', 'hintMove')).toBe('點按: 金鑰說明 · 雙擊: 返回')

    expect(t('ko', 'hintMoveRerouting')).toBe('재탐색 중 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveArrived')).toBe('도착 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveRetry')).toBe('탭: 재시도 · 더블탭: 뒤로')
    expect(t('ko', 'routeTmapAbroadHint')).toBe('ORS 또는 직선 안내 · 더블탭: 뒤로')

    expect(t('ko', 'routeBanner', { dist: '45m' })).toBe('경로 이탈 45m · 메뉴에서 재탐색')
    expect(t('en', 'routeBanner', { dist: '45m' })).toBe('Off route 45m · Reroute in menu')
    expect(t('ja', 'routeBanner', { dist: '45m' })).toBe('経路逸脱 45m · メニューで再検索')
    expect(t('zh-Hans', 'routeBanner', { dist: '45m' })).toBe('偏离路线 45m · 在菜单中重新规划')
    expect(t('zh-Hant', 'routeBanner', { dist: '45m' })).toBe('偏離路線 45m · 在選單中重新規劃')
    expect(t('ko', 'routeBannerLimit')).toBe('자동 재탐색 3회 완료 · 메뉴에서 재탐색')
    expect(t('ko', 'hintLongPressMenu')).toBe('길게: 메뉴')
    expect(t('ko', 'menuRefreshLocation')).toBe('위치 새로고침')
    expect(t('en', 'menuRefreshLocation')).toBe('Refresh location')
    expect(t('ko', 'menuToDirect')).toBe('직선으로 전환')

    expect(t('ko', 'menuBack')).toBe('뒤로')
    expect(t('ko', 'menuDetail')).toBe('상세')
    expect(t('en', 'menuBack')).toBe('Back')
    expect(t('en', 'menuDetail')).toBe('Details')
    expect(t('ja', 'menuBack')).toBe('戻る')
    expect(t('zh-Hans', 'menuBack')).toBe('返回')
    expect(t('zh-Hant', 'menuBack')).toBe('返回')
  })
})

// =========================================================================== ② MAP_POLICY
describe('v0.9.1 ② MAP_POLICY — 상세 약도 정책 상수', () => {
  it('Zoom·타일·캐시·메모리 상한 · allowZoom15=false', () => {
    expect(MAP_POLICY.baseZoom).toBe(13)
    expect(MAP_POLICY.detailZoom).toBe(14)
    expect(MAP_POLICY.allowZoom15).toBe(false)
    expect(MAP_POLICY.maxTiles).toBe(4)
    expect(MAP_POLICY.concurrency).toBe(2)
    expect(MAP_POLICY.detailCacheMaxBytes).toBe(6 * 1024 * 1024)
    expect(MAP_POLICY.sessionMemMaxBytes).toBe(8 * 1024 * 1024)
    expect(MAP_POLICY.detailCacheLayer).toBe('ofm-detail')
    expect(MAP_POLICY.allowDetailInKorea).toBe(true)
    expect(MAP_POLICY.allowBackgroundPrefetch).toBe(false)
  })

  it('렌더 상한·밝기 위계 — 건물 120/정점 8,000 · 골목 최소 2px · 공원 1 · 건물 2/4 · 라벨 1개 11px+ · 축척 25/50/100', () => {
    expect(MAP_POLICY.buildingMaxCount).toBe(120)
    expect(MAP_POLICY.buildingMaxVertices).toBe(8000)
    expect(MAP_POLICY.buildingMinAreaM2).toBeGreaterThanOrEqual(20)
    expect(MAP_POLICY.buildingMinAreaM2).toBeLessThanOrEqual(50)
    expect(MAP_POLICY.buildingMinScreenPx2).toBe(9)
    expect(MAP_POLICY.buildingFillBrightness).toBeGreaterThanOrEqual(2)
    expect(MAP_POLICY.buildingFillBrightness).toBeLessThanOrEqual(3)
    expect(MAP_POLICY.buildingOutlineBrightness).toBe(4)
    expect(MAP_POLICY.minorMinPx).toBe(2)
    expect(MAP_POLICY.minorBrightness).toBeGreaterThanOrEqual(5)
    expect(MAP_POLICY.minorBrightness).toBeLessThanOrEqual(6)
    expect(MAP_POLICY.detailSimplifyTolM).toBe(5)
    expect(MAP_POLICY.parkBrightness).toBeGreaterThanOrEqual(1)
    expect(MAP_POLICY.parkBrightness).toBeLessThanOrEqual(2)
    expect(MAP_POLICY.labelMaxCount).toBe(1)
    expect(MAP_POLICY.labelMinPx).toBe(11)
    expect([...MAP_POLICY.scaleBarStepsM]).toEqual([25, 50, 100])
    expect(LABEL_FONT_HEIGHT).toBeGreaterThanOrEqual(MAP_POLICY.labelMinPx)
    // 기본값 headingUp 은 절대 유지
    expect(DEFAULT_FEATURE_FLAGS.headingUp).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.detailSketchV1).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.ofmDetailKoreaV1).toBe(true)
    expect(APP_VERSION).toBe('1.4.1')
  })
})

// =========================================================================== ② 상세 지오메트리 상한
describe('v0.9.1 ② buildDetailGeometry — 면적 필터 · 건물 120/정점 8,000 클램프', () => {
  // 화면 px ↔ 위경도(역변환) — proj 는 10,000 px = 1° 로 단순화
  const toLatLon = (px: number, py: number): [number, number] => [BASE.lat - (py - 72) / 10000, BASE.lon + (px - 144) / 10000]
  const proj = (lat: number, lon: number): [number, number] => [Math.round((lon - BASE.lon) * 10000 * 10) / 10 + 144, Math.round((BASE.lat - lat) * 10000 * 10) / 10 + 72]
  const square = (cx: number, cy: number, half: number): Array<[number, number]> => [
    toLatLon(cx - half, cy - half), toLatLon(cx + half, cy - half), toLatLon(cx + half, cy + half), toLatLon(cx - half, cy + half),
  ]
  const sourceOf = (over: Partial<SketchDetailSource>): SketchDetailSource => ({
    buildings: [], parks: [], water: [], minor: [], label: null, ...over,
  })

  it('화면 면적 9px² 미만 건물은 버리고, 큰 것부터 그린다', () => {
    const g = buildDetailGeometry(sourceOf({
      buildings: [square(144, 72, 1.5), square(100, 72, 8), square(200, 72, 12)], // half 1.5 → 3×3=9(경계) · half 8 → 256 · half 12 → 576
    }), proj, SKETCH_WIDTH, SKETCH_HEIGHT)!
    expect(g.buildings.length).toBe(3) // 9px² 이상(경계 포함)
    expect(g.buildings[0]).toEqual(square(200, 72, 12).map(([la, lo]) => proj(la, lo))) // 가장 큰 것 먼저
    const g2 = buildDetailGeometry(sourceOf({ buildings: [square(144, 72, 1), square(144, 72, 2)] }), proj, SKETCH_WIDTH, SKETCH_HEIGHT)!
    expect(g2.buildings.length).toBe(1) // half 1 → 2×2=4px² 버림 · half 2 → 4×4=16px² 유지
  })

  it('건물이 120개를 넘으면 큰 것부터 120개만 남기고 clampedByCount 표시', () => {
    const buildings: Array<Array<[number, number]>> = []
    for (let i = 0; i < 150; i++) buildings.push(square(20 + (i % 15) * 18, 20 + Math.floor(i / 15) * 12, 3 + (i % 4)))
    const g = buildDetailGeometry(sourceOf({ buildings }), proj, SKETCH_WIDTH, SKETCH_HEIGHT)!
    expect(g.stats.buildingCount).toBe(120)
    expect(g.buildings.length).toBe(120)
    expect(g.stats.buildingsClampedByCount).toBe(true)
    expect(g.stats.buildingVertices).toBeLessThanOrEqual(8000)
  })

  it('건물 정점 합이 8,000개를 넘지 않는다(정점 많은 링에서 클램프)', () => {
    const buildings: Array<Array<[number, number]>> = []
    for (let i = 0; i < 110; i++) {
      // 90 정점링 × 110개 = 9,900 → 8,000 상한에서 멈춰야 한다
      const ring: Array<[number, number]> = []
      const cx = 30 + (i % 11) * 22
      const cy = 24 + Math.floor(i / 11) * 12
      for (let k = 0; k < 90; k++) {
        const a = (k / 90) * Math.PI * 2
        ring.push(toLatLon(cx + Math.cos(a) * 2.5, cy + Math.sin(a) * 2.5))
      }
      buildings.push(ring)
    }
    const g = buildDetailGeometry(sourceOf({ buildings }), proj, SKETCH_WIDTH, SKETCH_HEIGHT)!
    expect(g.stats.buildingVertices).toBeLessThanOrEqual(8000)
    expect(g.stats.buildingsClampedByVertices).toBe(true)
    expect(g.stats.buildingCount).toBe(Math.floor(8000 / 90))
  })

  it('골목·공원 클램프 · 라벨은 화면 안일 때만 1개', () => {
    const minor = Array.from({ length: 300 }, () => ({
      kind: 'minor' as const,
      points: [toLatLon(20, 100), toLatLon(260, 100)] as Array<[number, number]>,
    }))
    const parks = Array.from({ length: 60 }, (_, i) => square(20 + (i % 10) * 26, 20 + Math.floor(i / 10) * 20, 8))
    const g = buildDetailGeometry(sourceOf({
      minor, parks, label: { text: '서면', lat: BASE.lat, lon: BASE.lon, kind: 'station' },
    }), proj, SKETCH_WIDTH, SKETCH_HEIGHT)!
    expect(g.minor.length).toBe(MAP_POLICY.minorMaxLines)
    expect(g.stats.minorClamped).toBe(true)
    expect(g.parks.length).toBe(MAP_POLICY.parkMaxCount)
    expect(g.label).toMatchObject({ text: '서면', kind: 'station' })
    // 화면 밖 라벨은 버린다
    const out = buildDetailGeometry(sourceOf({ label: { text: '서면', lat: BASE.lat + 0.02, lon: BASE.lon, kind: 'station' } }), proj, SKETCH_WIDTH, SKETCH_HEIGHT)
    expect(out).toBeNull()
    // 상세 없음 → null(기존 약도 그대로 — 무중단 폴백)
    expect(buildDetailGeometry(null, proj, SKETCH_WIDTH, SKETCH_HEIGHT)).toBeNull()
  })
})

// =========================================================================== ⑤ 축척바·라벨·렌더
describe('v0.9.1 ⑤ 적응형 축척바(25/50/100m) · 라벨(최대 1개 · 11px+ · 겹침 회피) · 상세 렌더', () => {
  it('축척바 — span 에 따라 25/50/100m 중 막대 길이 24~64px 안에 드는 가장 큰 단계', () => {
    expect(adaptiveScaleBar(150)).toEqual({ meters: 25, px: 48 })
    expect(adaptiveScaleBar(300)).toEqual({ meters: 50, px: 48 })
    expect(adaptiveScaleBar(340)).toEqual({ meters: 50, px: 42 })
    expect(adaptiveScaleBar(600)).toEqual({ meters: 100, px: 48 })
    expect(adaptiveScaleBar(1000)).toEqual({ meters: 100, px: 29 })
    for (const span of [150, 300, 500, 750, 1000]) {
      const bar = adaptiveScaleBar(span)
      expect([25, 50, 100]).toContain(bar.meters)
      expect(bar.px).toBeGreaterThanOrEqual(24)
      expect(bar.px).toBeLessThanOrEqual(64)
    }
  })

  it('축척바를 하단 좌측에 그린다(밝기 12 막대 + 끝 눈금)', () => {
    const model = buildSketchModel({
      center: BASE, self: null, target: null, spanM: 300,
      lines: [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.003]] }],
    })
    const px = renderSketchGray4(model)
    // 하단 좌측(y = h-8) 막대가 span 300 → 50m → 48px
    let onBar = 0
    for (let x = 8; x <= 8 + 48; x++) if (px[(SKETCH_HEIGHT - 8) * SKETCH_WIDTH + x] === 12) onBar++
    expect(onBar).toBeGreaterThan(40)
    // 막대 끝 눈금(±5px)
    expect(px[(SKETCH_HEIGHT - 8 - 5) * SKETCH_WIDTH + 8]).toBe(12)
  })

  it('라벨 — 11px 이상 · 회전 없음(가로로 길다) · 글리프 없는 글자는 그리지 않는다', () => {
    expect(labelTextSupported('서면')).toBe(true)
    expect(labelTextSupported('중앙대로')).toBe(true)
    expect(labelTextSupported('Unknown Place')).toBe(true)
    expect(labelTextSupported('無名')).toBe(false) // 글리프 없는 CJK — 과밀·깨진 글자 방지
    const buf = new Uint8Array(288 * 144)
    const rect = drawMapLabel(buf, 288, 144, '서면', 144, 72, { bannerH: 0, compass: [266, 22, 15], target: null, self: null })
    expect(rect).not.toBeNull()
    expect(rect!.x1 - rect!.x0).toBeGreaterThan(rect!.y1 - rect!.y0) // 가로쓰기 · 회전 없음
    expect(rect!.y1 - rect!.y0).toBeGreaterThanOrEqual(MAP_POLICY.labelMinPx)
    let bright = 0
    for (const v of buf) if (v === 12) bright++
    expect(bright).toBeGreaterThan(10)
  })

  it('라벨 겹침 회피 — 나침반과 겹치는 자리는 피해 옮기거나, 모두 막히면 생략', () => {
    const buf = new Uint8Array(288 * 144)
    // 나침반(266,22) 가까이에 앵커 → 아래 등 다른 자리로 옮긴다
    const moved = drawMapLabel(buf, 288, 144, '서면', 250, 40, { bannerH: 0, compass: [266, 22, 15], target: null, self: null })
    expect(moved).not.toBeNull()
    expect(moved!.x1 < 266 - 15 || moved!.y0 > 22 + 15 || moved!.x0 > 266 + 15 || moved!.y1 < 22 - 15).toBe(true)
    // 배너가 전체를 덮는 극단 상황(화면이 막혀 피할 자리 없음) — 0행동으로 null
    expect(drawMapLabel(new Uint8Array(288 * 144), 288, 144, '서면', 144, 72, { bannerH: 140, compass: [266, 22, 15], target: null, self: null })).toBeNull()
  })

  it('상세 렌더 — 공원 채움 1 · 건물 채움 2/외곽선 4 · 골목 5~6(최소 2px) · 도로·표식 위계 유지', () => {
    const detail: SketchDetailSource = {
      buildings: [[
        [BASE.lat + 0.00005, BASE.lon - 0.00005], [BASE.lat + 0.00005, BASE.lon + 0.00005],
        [BASE.lat - 0.00005, BASE.lon + 0.00005], [BASE.lat - 0.00005, BASE.lon - 0.00005],
      ]],
      parks: [[
        [BASE.lat + 0.00012, BASE.lon + 0.00003], [BASE.lat + 0.00012, BASE.lon + 0.00010],
        [BASE.lat + 0.00005, BASE.lon + 0.00010], [BASE.lat + 0.00005, BASE.lon + 0.00003],
      ]],
      water: [],
      minor: [{ kind: 'footway', points: [[BASE.lat - 0.00010, BASE.lon - 0.00025], [BASE.lat - 0.00010, BASE.lon + 0.00025]] }],
      label: null,
    }
    const model = buildSketchModel({ center: BASE, self: null, target: null, lines: null, spanM: 300, detail })
    expect(model.detail).not.toBeNull()
    expect(model.detail!.stats.buildingCount).toBe(1)
    const px = renderSketchGray4(model)
    const count = (v: number) => Array.from(px).filter((x) => x === v).length
    expect(count(4)).toBeGreaterThan(20) // 건물 외곽선
    expect(count(2)).toBeGreaterThan(20) // 건물 채움
    expect(count(1)).toBeGreaterThan(10) // 공원 채움
    // 골목/보행로 — 밝기 6 이 최소 2px 두께(빛번짐 방지)
    const rowHits = (y: number) => { let n = 0; for (let x = 0; x < SKETCH_WIDTH; x++) if (px[y * SKETCH_WIDTH + x] === 6) n++; return n }
    const hits = Array.from({ length: SKETCH_HEIGHT }, (_, y) => rowHits(y)).filter((n) => n > 30)
    expect(hits.length).toBeGreaterThanOrEqual(2) // 2px 이상 두께
  })

  it('POI 는 그리지 않는다 — 상세 소스에 POI 필드 자체가 없다 · 큰길 렌더(2-pass 연석·중앙선)는 그대로', () => {
    const lines: RoadLine[] = [{
      classCode: 3,
      points: [[BASE.lat, BASE.lon - 0.002], [BASE.lat, BASE.lon + 0.002]],
    }]
    const model = buildSketchModel({ center: BASE, self: BASE, target: null, lines, spanM: 300, headingDeg: 20 })
    const px = renderSketchGray4(model)
    // 연석(밝기 8)이 있는 큰길 2-pass — heading-up 회전(20°)에서도 그려진다
    expect(Array.from(px).some((v) => v === 8 || v === 10)).toBe(true)
    expect(model.headingDeg).toBe(20) // heading-up 유지(북쪽 고정 아님)
    expect(model.northDeg).toBe(340)
    // 상세 소스 키에는 poi 가 없다
    const src: SketchDetailSource = { buildings: [], parks: [], water: [], minor: [], label: null }
    expect(Object.keys(src).sort()).toEqual(['buildings', 'label', 'minor', 'parks', 'water'])
  })

  it('방향 보기 카드 — 288×144 4-bit · 같은 DialModel 이면 같은 키 · 화살표+거리 숫자', () => {
    const model = { mode: 'arrow' as const, arrowDeg: 90, distanceText: '45m' }
    const px = renderDirectionCardGray4(model)
    expect(px.length).toBe(DIRECTION_CARD_WIDTH * DIRECTION_CARD_HEIGHT)
    expect(Math.max(...px)).toBe(15)
    expect(Array.from(px).filter((v) => v === 15).length).toBeGreaterThan(150) // 큰 화살표
    expect(directionCardKey(model)).toBe(directionCardKey({ ...model }))
    expect(directionCardKey(model)).not.toBe(directionCardKey({ ...model, arrowDeg: 180 }))
    expect(directionCardKey(model)).not.toBe(directionCardKey({ mode: 'target', arrowDeg: 0, distanceText: '' }))
    const arrived = renderDirectionCardGray4({ mode: 'target', arrowDeg: 0, distanceText: '' })
    expect(Array.from(arrived).filter((v) => v === 15).length).toBeGreaterThan(500) // ◆
  })
})

// =========================================================================== ③ z14 파서·로더·캐시 예산
function varint(n: number): number[] {
  const out: number[] = []
  let v = n >>> 0
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  out.push(v)
  return out
}
function tagBytes(field: number, wire: number): number[] {
  return varint((field << 3) | wire)
}
function strField(field: number, s: string): number[] {
  const b = Array.from(new TextEncoder().encode(s))
  return [...tagBytes(field, 2), ...varint(b.length), ...b]
}
function bytesField(field: number, b: number[]): number[] {
  return [...tagBytes(field, 2), ...varint(b.length), ...b]
}
function varintField(field: number, n: number): number[] {
  return [...tagBytes(field, 0), ...varint(n)]
}
function packed(field: number, nums: number[]): number[] {
  const body = nums.flatMap(varint)
  return [...tagBytes(field, 2), ...varint(body.length), ...body]
}
function zigzag(n: number): number {
  return ((n << 1) ^ (n >> 31)) >>> 0
}

interface TestFeature {
  layer: 'building' | 'transportation' | 'park' | 'landcover' | 'water' | 'poi' | 'transportation_name'
  props: Record<string, string | number>
  type: 1 | 2 | 3
  points: Array<[number, number]>
}

/** 최소 MVT 타일 인코더 — 테스트용(Synthetic) */
function makeDetailMvt(features: TestFeature[], extent = 4096): Uint8Array {
  const layers = new Map<string, TestFeature[]>()
  for (const f of features) {
    if (!layers.has(f.layer)) layers.set(f.layer, [])
    layers.get(f.layer)!.push(f)
  }
  const layerMsgs: number[][] = []
  for (const [name, feats] of layers) {
    const keys: string[] = []
    const values: Array<string | number> = []
    const keyIdx = (s: string) => {
      let i = keys.indexOf(s)
      if (i < 0) {
        keys.push(s)
        i = keys.length - 1
      }
      return i
    }
    const valIdx = (v: string | number) => {
      let i = values.indexOf(v)
      if (i < 0) {
        values.push(v)
        i = values.length - 1
      }
      return i
    }
    const valueMsg = (v: string | number): number[] => (typeof v === 'number' ? varintField(4, v) : strField(1, v))
    const featureMsgs: number[][] = []
    for (const f of feats) {
      const tags: number[] = []
      for (const [k, v] of Object.entries(f.props)) tags.push(keyIdx(k), valIdx(v))
      const geom: number[] = []
      if (f.type === 1) {
        geom.push((1 & 0x7) | (1 << 3), zigzag(f.points[0][0]), zigzag(f.points[0][1]))
      } else if (f.type === 2) {
        geom.push((1 & 0x7) | (1 << 3), zigzag(f.points[0][0]), zigzag(f.points[0][1]))
        geom.push((2 & 0x7) | ((f.points.length - 1) << 3))
        let px = f.points[0][0]
        let py = f.points[0][1]
        for (let i = 1; i < f.points.length; i++) {
          geom.push(zigzag(f.points[i][0] - px), zigzag(f.points[i][1] - py))
          px = f.points[i][0]
          py = f.points[i][1]
        }
      } else {
        geom.push((1 & 0x7) | (1 << 3), zigzag(f.points[0][0]), zigzag(f.points[0][1]))
        geom.push((2 & 0x7) | ((f.points.length - 1) << 3))
        let px = f.points[0][0]
        let py = f.points[0][1]
        for (let i = 1; i < f.points.length; i++) {
          geom.push(zigzag(f.points[i][0] - px), zigzag(f.points[i][1] - py))
          px = f.points[i][0]
          py = f.points[i][1]
        }
        geom.push((7 & 0x7) | (1 << 3)) // ClosePath
      }
      const fm = [...packed(2, tags), ...varintField(3, f.type), ...packed(4, geom)]
      featureMsgs.push(fm)
    }
    layerMsgs.push([
      ...varintField(15, 2),
      ...strField(1, name),
      ...featureMsgs.flatMap((fm) => bytesField(2, fm)),
      ...keys.flatMap((k) => strField(3, k)),
      ...values.flatMap((v) => bytesField(4, valueMsg(v))),
      ...varintField(5, extent),
    ])
  }
  return new Uint8Array(layerMsgs.flatMap((lm) => bytesField(3, lm)))
}

const TX = 14065
const TY = 6480 // 부산 서면역 z14 타일
const PX = 2048
const PY = 2048
const CENTER_LL = tilePointToLatLon(14, TX, TY, PX, PY, 4096)

function sampleDetailTile(): Uint8Array {
  return makeDetailMvt([
    // 큰 건물(약 40m × 40m) — 남는다
    { layer: 'building', props: { class: 'yes' }, type: 3, points: [[PX - 40, PY - 40], [PX + 40, PY - 40], [PX + 40, PY + 40], [PX - 40, PY + 40]] },
    // 아주 작은 건물(약 5m × 5m) — 최소 면적 미만으로 버려진다
    { layer: 'building', props: { class: 'yes' }, type: 3, points: [[PX + 120, PY - 5], [PX + 130, PY - 5], [PX + 130, PY + 5], [PX + 120, PY + 5]] },
    // 골목
    { layer: 'transportation', props: { class: 'minor' }, type: 2, points: [[PX - 300, PY], [PX + 300, PY]] },
    // 보행로(2.5m 폭)
    { layer: 'transportation', props: { class: 'footway' }, type: 2, points: [[PX, PY - 300], [PX, PY + 300]] },
    // 간선(상세에서 제외 — 기존 z13 이 맡는다)
    { layer: 'transportation', props: { class: 'primary' }, type: 2, points: [[PX - 400, PY - 100], [PX + 400, PY - 100]] },
    // 터널 골목 — 버린다
    { layer: 'transportation', props: { class: 'service', brunnel: 'tunnel' }, type: 2, points: [[PX - 200, PY - 200], [PX + 200, PY - 200]] },
    // 공원
    { layer: 'park', props: { class: 'park' }, type: 3, points: [[PX - 300, PY + 100], [PX - 100, PY + 100], [PX - 100, PY + 300], [PX - 300, PY + 300]] },
    // landcover — 잔디만
    { layer: 'landcover', props: { class: 'grass' }, type: 3, points: [[PX + 200, PY + 100], [PX + 300, PY + 100], [PX + 300, PY + 200], [PX + 200, PY + 200]] },
    { layer: 'landcover', props: { class: 'sand' }, type: 3, points: [[PX + 400, PY + 100], [PX + 500, PY + 100], [PX + 500, PY + 200], [PX + 400, PY + 200]] },
    // 물
    { layer: 'water', props: { class: 'river' }, type: 3, points: [[PX - 80, PY + 300], [PX + 80, PY + 300], [PX + 80, PY + 400], [PX - 80, PY + 400]] },
    // 역(라벨 후보) · 상점 POI(무시)
    { layer: 'poi', props: { class: 'railway', subclass: 'subway', name: '서면' }, type: 1, points: [[PX - 10, PY - 60]] },
    { layer: 'poi', props: { class: 'shop', subclass: 'convenience', name: '세븐일레븐' }, type: 1, points: [[PX + 20, PY + 20]] },
    // 핵심 도로명(역이 있으면 라벨은 역 우선)
    { layer: 'transportation_name', props: { class: 'primary', name: '중앙대로' }, type: 2, points: [[PX - 400, PY - 100], [PX + 400, PY - 100]] },
  ])
}

describe('v0.9.1 ③ z14 상세 파서 — 선택적 레이어 파싱 · POI 전면 제외 · 라벨 1개', () => {
  const parsed = parseOfmDetailTile(sampleDetailTile(), 14, TX, TY)

  it('건물 — 최소 면적(MAP_POLICY.buildingMinAreaM2) 이상만 · 작은 건물 버림', () => {
    expect(parsed.buildings.length).toBe(1)
    expect(ringAreaM2(parsed.buildings[0])).toBeGreaterThan(MAP_POLICY.buildingMinAreaM2)
  })

  it('골목·보행로만 — 간선(primary) · 터널은 제외 · 5m 단순화', () => {
    expect(parsed.minor.map((l) => l.kind).sort()).toEqual(['footway', 'minor'])
    expect(parsed.minor.every((l) => l.points.length >= 2)).toBe(true)
  })

  it('공원(park + landcover green) · 물 — sand landcover 는 버린다', () => {
    expect(parsed.parks.length).toBe(2)
    expect(parsed.water.length).toBe(1)
  })

  it('라벨 — 역 이름 우선(서면) · 상점 POI 는 라벨 후보에도 없다', () => {
    expect(parsed.stations.length).toBe(1)
    expect(parsed.stations[0]).toMatchObject({ text: '서면', kind: 'station' })
    expect(parsed.roads.length).toBe(1)
    expect(parsed.roads[0]).toMatchObject({ text: '중앙대로', rank: 3 })
    const bb: [number, number, number, number] = [CENTER_LL[0] - 0.003, CENTER_LL[1] - 0.003, CENTER_LL[0] + 0.003, CENTER_LL[1] + 0.003]
    const merged = mergeOfmDetailTiles([parsed], bb)
    expect(merged.label).toMatchObject({ text: '서면', kind: 'station' })
    expect(merged.buildings.length).toBe(1)
    expect(merged.minor.length).toBe(2)
    expect(merged.parks.length).toBe(2)
    // 역이 없으면 핵심 도로명이 라벨
    const roadOnly = mergeOfmDetailTiles([{ ...parsed, stations: [] }], bb)
    expect(roadOnly.label).toMatchObject({ text: '중앙대로', kind: 'road' })
  })

  it('깨진 타일 · 빈 타일 → 예외 없이 빈 결과(폴백)', () => {
    const broken = parseOfmDetailTile(new Uint8Array([1, 2, 3, 4]), 14, TX, TY)
    expect(broken.buildings).toEqual([])
    expect(broken.minor).toEqual([])
    expect(mergeOfmDetailTiles([broken], [0, 0, 1, 1]).label).toBeNull()
  })
})

describe('v0.9.1 ③ 상세 로더 — z14 제한 조회 · 6 MiB/8 MiB 예산 · 실패 폴백', () => {
  const TEMPLATE = 'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'
  const SRC = [{ id: 'github-pages' as const, baseUrl: 'https://example.invalid' }]

  function makeLoader(over: { fail?: boolean; sent?: string[]; cache?: MemoryLayerCache } = {}) {
    const bytes = sampleDetailTile()
    const ofmFetch = (async (url: string | URL) => {
      const u = String(url)
      over.sent?.push(u)
      if (u === 'https://tiles.openfreemap.org/planet') {
        return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
      }
      if (over.fail) return new Response('nope', { status: 503 })
      if (u === ofmTileUrl(TEMPLATE, 14, TX, TY)) return new Response(bytes as unknown as BodyInit, { status: 200 })
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const cache = over.cache ?? new MemoryLayerCache()
    const loader = new ToiletDataLoader({
      sources: SRC, cache, fetchImpl: ofmFetch, ofmFetchImpl: ofmFetch,
      ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet', ofmTemplate: TEMPLATE,
      hostTimeoutMs: 4000, totalTimeoutMs: 15000,
    })
    return { loader, cache }
  }

  it('z14 타일 1장 → 상세 소스(건물·골목·공원·물·라벨) · z15 요청 0', async () => {
    const sent: string[] = []
    const { loader, cache } = makeLoader({ sent })
    const res = await loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('ready')
    expect(res.missing).toEqual([])
    expect(res.tiles.length).toBeGreaterThanOrEqual(1)
    expect(res.tiles.some((t) => t.status === 'ok')).toBe(true)
    const src = res.source
    expect(src).not.toBeNull()
    expect(src!.buildings.length).toBe(1)
    expect(src!.minor.length).toBe(2)
    expect(src!.parks.length).toBe(2)
    expect(src!.water.length).toBe(1)
    expect(src!.label).toMatchObject({ text: '서면' })
    const tiles = sent.filter((u) => u.endsWith('.pbf'))
    expect(tiles.length).toBeGreaterThanOrEqual(1)
    expect(tiles.length).toBeLessThanOrEqual(MAP_POLICY.maxTiles)
    expect(tiles.every((u) => /\/14\/\d+\/\d+\.pbf$/.test(u))).toBe(true) // z14 고정 · z15 금지
    expect(sent.filter((u) => /\/15\//.test(u))).toEqual([])
    // 상세 전용 캐시 레이어(ofm-detail) — 일반 20 MiB 공용 'ofm' 레이어와 섞이지 않는다
    expect(await cache.layerBytes('ofm-detail')).toBeGreaterThan(0)
    expect(await cache.layerBytes('ofm')).toBe(0)
    // 두 번째 호출은 세션 메모리 재사용 — 새 타일 요청 0
    const before = sent.length
    const again = await loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(again.status).toBe('ready')
    expect(again.source!.buildings.length).toBe(1)
    expect(sent.length).toBe(before)
  })

  it('요청 실패 → status failed · source null · missing 타일 · retryAt(백오프) — 예외 없음', async () => {
    const { loader } = makeLoader({ fail: true })
    const res = await loader.loadDetailSketchAround(CENTER_LL[0], CENTER_LL[1], { spanM: 300 })
    expect(res.status).toBe('failed')
    expect(res.source).toBeNull()
    expect(res.missing.length).toBeGreaterThanOrEqual(1)
    expect(res.retryAt).toBeGreaterThan(0)
  })

  it('DetailByteBudget — 상한을 넘으면 가장 오래된 키부터 돌려준다(상세 6 MiB · 세션 8 MiB)', () => {
    const b = new DetailByteBudget(1000)
    expect(b.admit('a', 400)).toEqual([])
    expect(b.admit('b', 400)).toEqual([])
    expect(b.bytes).toBe(800)
    expect(b.admit('c', 400)).toEqual(['a']) // 1200 > 1000 → a 축출 · 순서 [b, c]
    expect(b.bytes).toBe(800)
    expect(b.admit('c', 400)).toEqual([]) // 같은 키 갱신 — 여전히 800
    expect(b.admit('d', 400)).toEqual(['b']) // [c, d]
    expect(b.admit('e', 800)).toEqual(['c', 'd']) // 400+400+800 → 오래된 것부터
    // v0.9.2(GM-20) — 새 항목 자체가 상한 초과 → 기존 항목을 비우지 않고 저장 거부
    expect(b.admit('big', 1200)).toEqual([])
    expect(b.has('big')).toBe(false)
    expect(b.bytes).toBe(800) // e(800) 그대로 유지
    expect(b.keys()).toEqual(['e'])
    expect(b.admit('d', 500)).toEqual(['e']) // 기존 키 이름 e → d 교체(구 키가 먼저 나감)
    const six = new DetailByteBudget(MAP_POLICY.detailCacheMaxBytes)
    expect(six.admit('x', 6 * 1024 * 1024)).toEqual([]) // 정확히 6 MiB 허용
    expect(six.admit('y', 1)).toEqual(['x'])
  })
})

// =========================================================================== ④⑥ plugin 통합 — 한국 병행 · 보기 전환 · 메뉴
function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '서면 화장실', access: 'public', opening_hours: null, timezone: null,
    fee: null, wheelchair: null, changing_table: null, source_refs: [], source_updated_at: null,
    location_confidence: null, layer: 'odbl', tags: [], displayName: '서면 화장실',
    ...over,
  } as unknown as DisplayFacility
}

function fakeBridge() {
  let locCb: ((l: any) => void) | null = null
  const calls: { startup: any[]; rebuild: any[]; text: any[]; images: any[]; shutdown: number[]; getAppLocation: any[] } = {
    startup: [], rebuild: [], text: [], images: [], shutdown: [], getAppLocation: [],
  }
  const bridge = {
    async createStartUpPageContainer(c: any) { calls.startup.push(c); return 0 },
    async rebuildPageContainer(c: any) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: any) { calls.text.push(c); return true },
    async updateImageRawData(d: any) { calls.images.push(d); return { result: 0 } },
    onEvenHubEvent(_cb: (e: any) => void) { return () => {} },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation(o?: any) { calls.getAppLocation.push(o ?? {}); return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(l) }
}

const KR_LINES: RoadLine[] = [
  { classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.003]] },
]
const DETAIL_SOURCE: SketchDetailSource = {
  buildings: [[
    [BASE.lat + 0.0005, BASE.lon - 0.0006], [BASE.lat + 0.0005, BASE.lon + 0.0006],
    [BASE.lat - 0.0005, BASE.lon + 0.0006], [BASE.lat - 0.0005, BASE.lon - 0.0006],
  ]],
  parks: [],
  water: [],
  minor: [{ kind: 'minor', points: [[BASE.lat + 0.001, BASE.lon - 0.001], [BASE.lat + 0.001, BASE.lon + 0.001]] }],
  label: { text: '서면', lat: BASE.lat, lon: BASE.lon, kind: 'station' },
}

function detailResultOk(source: SketchDetailSource): DetailLoadResult {
  return {
    status: 'ready', source,
    tiles: [{ key: '14/0/0', z: 14, x: 0, y: 0, bbox: [BASE.lat - 0.05, BASE.lon - 0.05, BASE.lat + 0.05, BASE.lon + 0.05], status: 'ok' }],
    missing: [], retryAt: null,
  }
}

async function setupPlugin(opts: { detail?: SketchDetailSource | null; flags?: Record<string, boolean>; detailAutoLive?: () => boolean } = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const fb = fakeBridge()
  let detailCalls = 0
  let roadCalls = 0
  const F1 = fac({ id: 'osm:n1', lat: BASE.lat, lon: BASE.lon + 78 / 111320 / Math.cos((BASE.lat * Math.PI) / 180), name: '서면 화장실' })
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => { roadCalls++; return KR_LINES },
    loadDetail: async () => {
      detailCalls++
      if (opts.detail === null) {
        return { status: 'failed', source: null, tiles: [{ key: '14/0/0', z: 14, x: 0, y: 0, bbox: [BASE.lat - 0.05, BASE.lon - 0.05, BASE.lat + 0.05, BASE.lon + 0.05], status: 'failed' }], missing: ['14/0/0'], retryAt: NOW0 + 30_000 } as DetailLoadResult
      }
      return detailResultOk(opts.detail === undefined ? DETAIL_SOURCE : opts.detail)
    },
    ...(opts.detailAutoLive ? { detailAutoLive: opts.detailAutoLive } : {}),
    lang: 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    flags: { inputReliabilityV3: false, ...(opts.flags ?? {}) },
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, calls: fb.calls,
    detailCalls: () => detailCalls,
    roadCalls: () => roadCalls,
    async toMove() {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
      await sleep(4)
      await plugin.handleEvent({ sysEvent: { eventType: 0 } })
      await sleep(30)
    },
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

describe('v0.9.1 ④⑥ plugin — 한국 roads/kr + OFM z14 병행 · 무중단 폴백 · 보기 전환 · 메뉴 순서', () => {
  it('한국 이동 화면에서도 기본 roads/kr 간선 위에 z14 상세를 병행 합성한다', async () => {
    const s = await setupPlugin()
    await s.toMove()
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.roadCalls()).toBeGreaterThanOrEqual(1)
    expect(s.detailCalls()).toBeGreaterThanOrEqual(1)
    const sketch = (s.plugin as any).sketch
    expect(sketch.mode).toBe('roads')
    expect(sketch.lines.length).toBe(KR_LINES.length) // 기본 간선 유지
    expect(sketch.detail).not.toBeNull()
    expect(sketch.detail.stats.buildingCount).toBe(1)
    expect(sketch.detail.stats.minorLines).toBe(1)
    expect(s.plugin.snapshot().detailBuildings).toBe(1)
    expect(s.plugin.snapshot().detailLabel).toBe('서면')
    // heading-up 기본값 유지 — heading(90)이 있으면 sketch.headingDeg 가 null 이 아니다
    expect(sketch.headingDeg).not.toBeNull()
  })

  it('상세 실패(null) → 기존 roads/kr 간선 약도 그대로(무중단 폴백)', async () => {
    const s = await setupPlugin({ detail: null })
    await s.toMove()
    expect(s.detailCalls()).toBeGreaterThanOrEqual(1)
    const sketch = (s.plugin as any).sketch
    expect(sketch.mode).toBe('roads')
    expect(sketch.lines.length).toBe(KR_LINES.length)
    expect(sketch.detail ?? null).toBeNull()
    expect(s.plugin.snapshot().detailBuildings).toBe(0)
  })

  it('detailSketchV1=false(롤백) → 상세를 요청하지 않는다', async () => {
    const s = await setupPlugin({ flags: { detailSketchV1: false } })
    await s.toMove()
    expect(s.detailCalls()).toBe(0)
    expect((s.plugin as any).sketch.detail ?? null).toBeNull()
  })

  it('경로 보행 중 단일 탭은 보기 전환(지도↔방향) — 도보 API 호출 0 · 더블탭은 뒤로', async () => {
    const s = await setupPlugin()
    await s.toMove()
    // 직선: 탭 = 경로 탐색 시작(키 없음 → 키 안내 폴백)
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
    // 경로 활성 상태를 직접 만든다(내부 상태 주입 — 라우팅 관리자 없이 화면 모델만 검증)
    const p: any = s.plugin as any
    p.moveMode = 'route'
    p.routeStatus = 'active'
    p.routeResult = { provider: 'ors', coordinates: [], distanceM: 100, durationSec: 80 }
    p.routeTracker = { points: [{ lat: BASE.lat, lon: BASE.lon }, { lat: BASE.lat, lon: BASE.lon + 0.001 }], update: () => null }
    p.routeState = {
      segIndex: 0, snapped: { lat: BASE.lat, lon: BASE.lon }, remainingM: 100, etaSec: 80, distanceToNextStepM: 50,
      nextStepIndex: 0, nextManeuver: null, arrived: false, offRoute: false, offRouteDistanceM: 0, nearestPoint: null,
      nextStep: null, offRouteSuspect: false,
    }
    p.dialModel = { mode: 'arrow', arrowDeg: 90, distanceText: '50m' }
    await p.renderPage()
    await sleep(5)
    let spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().moveInteraction!.mode).toBe('route')
    expect(s.plugin.snapshot().moveInteraction!.tapAction).toBe('toggleView')
    expect(textOf(spec, 'hintMove')).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    expect(spec.menu!.map((m) => m.name)).toEqual(['뒤로', '경로 재탐색', '직선으로 전환', '위치 새로고침'])

    // 탭 = 보기 전환(방향 보기) — hint 가 반대가 되고 같은 288×144 컨테이너가 방향 카드로 바뀐다
    const res = await s.plugin.handleEvent({ textEvent: { eventType: 0 } })
    await sleep(30)
    expect(res).toBe('updated')
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')
    spec = s.plugin.buildSpec()
    expect(textOf(spec, 'hintMove')).toBe('탭: 지도 보기 · 더블탭: 뒤로')
    // 방향 보기 카드가 이미지 컨테이너(sketch)로 전송됐다 — 같은 288×144 영역이 방향 카드로 교체
    const sketchPushes = s.calls.images.filter((im: any) => im.containerName === 'sketch')
    expect(sketchPushes.length).toBeGreaterThanOrEqual(1)
    const lastPacked = sketchPushes[sketchPushes.length - 1].imageData
    const dm = (s.plugin as any).dialModel as { mode: 'arrow' | 'target'; arrowDeg: number; distanceText: string }
    expect(lastPacked).toEqual(directionCardRawBytes(dm))

    // 한 번 더 탭 → 지도 보기로 복귀
    expect(await s.plugin.handleEvent({ textEvent: { eventType: 0 } })).toBe('updated')
    await sleep(30)
    expect(s.plugin.snapshot().moveViewMode).toBe('map')
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('탭: 방향 보기 · 더블탭: 뒤로')

    // 더블탭 = 한 단계 뒤로(상세 화면, 경로 유지)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: 3 } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().routeActive).toBe(true)
  })

  it('이탈 배너 중에도 탭 = 보기 전환 · 배너 문구 `경로 이탈 45m · 복귀 방향으로 ↘`(v1.0.0) · 힌트에 길게: 메뉴 1회', async () => {
    const s = await setupPlugin()
    await s.toMove()
    const p: any = s.plugin as any
    p.moveMode = 'route'
    p.routeStatus = 'active'
    p.routeResult = { provider: 'ors', coordinates: [], distanceM: 100, durationSec: 80 }
    p.routeTracker = { points: [{ lat: BASE.lat, lon: BASE.lon }, { lat: BASE.lat, lon: BASE.lon + 0.001 }], update: () => null }
    p.routeState = {
      segIndex: 0, snapped: { lat: BASE.lat, lon: BASE.lon }, remainingM: 100, etaSec: 80, distanceToNextStepM: 50,
      nextStepIndex: 0, nextManeuver: null, arrived: false, offRoute: true, offRouteDistanceM: 45, nearestPoint: { lat: BASE.lat, lon: BASE.lon },
      nextStep: null, offRouteSuspect: false,
    }
    p.dialModel = { mode: 'arrow', arrowDeg: 90, distanceText: '50m' }
    await p.renderPage()
    await sleep(5)
    // v1.0.0(#11 localRejoinHint) — 이탈 배너는 로컬 복귀 방향 화살표(경로 선분 투영 · API 0회)를 함께 보여 준다
    const banner = s.plugin.snapshot().routeBanner!
    expect(banner).toMatch(/^경로 이탈 45m · 복귀 방향으로 [↑↗→↘↓↙←↖]$/)
    const spec = s.plugin.buildSpec()
    // v0.9.2(MX-01) — 이탈 배너 동안 메뉴(길게) 발견성 문구 1회
    expect(textOf(spec, 'hintMove')).toBe('탭: 방향 보기 · 더블탭: 뒤로 · 길게: 메뉴')
    expect(spec.menu!.map((m) => m.name)).toEqual(['뒤로', '경로 재탐색', '직선으로 전환', '위치 새로고침'])
    // 탭 → 보기 전환(재탐색 아님) — 방향 카드는 이탈 배너 문구를 포함해 그린다(D-07)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: 0 } })).toBe('updated')
    await sleep(30)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')
    const dirPushes = s.calls.images.filter((im: any) => im.containerName === 'sketch')
    expect(dirPushes.length).toBeGreaterThanOrEqual(1)
    expect(dirPushes[dirPushes.length - 1].imageData).toEqual(directionCardRawBytes(p.dialModel, 288, 144, banner))
  })
})
