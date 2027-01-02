/**
 * v0.8.0 Beta — 경로 이탈 반자동 재탐색(A안 상단 반전 띠 배너 + 로컬 복귀 점선 + N 나침반 하향)
 *                 + 옵트인 자동 재탐색 3중 안전장치 회귀 테스트.
 *
 *  - 이탈 상태 머신: 신뢰 fix 30m 밖 10초 연속 진입 · 20m 이하 연속 2 fix 해제(히스테리시스)
 *    정지(paused)/실내 고정(>50m)/위치 보정(locating) 중 타이머 미시작
 *  - 약도: 상단 반전 띠(y=0..23, 밝기 15 배경 + 검정 0 픽셀 비트맵 글자 · 5개 국어) · N 나침반 y=38 자동 하향 ·
 *    [WC]·self 표식 배너 아래로 클램프 · self→nearestPoint 밝기 15 로컬 복귀 점선(API 0회)
 *  - 옵트인 자동 재탐색(기본 OFF → 자동 API 호출 0회): 35m·10초 · 30초 쿨다운 · 이동당 3회 상한 → 반자동 강등
 *    동의 철회·키 삭제 즉시 차단 · 수동 예산과 분리
 *  - 단일 탭 = 재탐색 · 더블탭 = 상세(경로 유지) · 재탐색 중 문구
 *  - 이동 화면 힌트 더블탭 안내(5개 국어 · 572px) · 폰 설정 자동 재탐색 토글(기본 OFF)
 */
import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import {
  APP_VERSION,
  COMPASS_CY_OFFROUTE,
  ROUTE_AUTO_COOLDOWN_MS,
  ROUTE_AUTO_MAX_PER_TRIP,
  ROUTE_AUTO_OFFROUTE_HOLD_MS,
  ROUTE_AUTO_OFFROUTE_M,
  ROUTE_OFFROUTE_RELEASE_FIXES,
  ROUTE_OFFROUTE_RELEASE_M,
  SKETCH_BANNER_H,
} from '../src/config.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { RouteTracker } from '../src/core/routing/tracker.ts'
import { AutoRerouteGuard } from '../src/core/routing/auto-reroute.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, ROUTING_STORAGE_KEYS, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { NavigationEngine } from '../src/core/navigation/engine.ts'
import { buildRouteSketchModel, type RoadLine, type SketchModel } from '../src/core/roads.ts'
import {
  BANNER_H,
  BANNER_MARKER_MIN_CY,
  BANNER_PAD_X,
  COMPASS_CX,
  COMPASS_CY,
  COMPASS_CY_BANNER,
  bannerTextWidthPx,
  renderSketchGray4,
} from '../src/glasses/sketch.ts'
import { RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { ToiletGlassesPlugin, toSdkPage, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import { MESSAGES, SUPPORTED_LANGUAGES, glassesLanguage, t, type MessageKey } from '../src/i18n/index.ts'
import { PHONE_ROUTING_TEXT } from '../src/phone-routing-settings.ts'
import { createPluginDiag } from '../src/diag.ts'

const NOW0 = new Date('2026-12-27T16:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 } // 부산역
const CLICK = 0
const DOUBLE = 3

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  const la = lat + northM / 110540
  const lo = lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320)
  return [lo, la]
}
const F1_COORD = offset(BASE.lat, BASE.lon, 80, 40)
const F1: any = {
  id: 'osm:n1', name: '부산역 화장실', lat: F1_COORD[1], lon: F1_COORD[0], access: 'public', opening_hours: '24/7',
  timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'],
  source_updated_at: null, location_confidence: 0.9, layer: 'odbl',
}
const ROADS: RoadLine[] = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.044]] }]
const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }

/** 요청 출발지 기준 동 50m → 북 40m → 동 30m (총 120m) 가상 경로 */
function syntheticRoute(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const lat = req.origin[1]
  const lon = req.origin[0]
  const p0 = req.origin
  const p1 = offset(lat, lon, 50, 0)
  const p2 = offset(lat, lon, 50, 40)
  const p3 = offset(lat, lon, 80, 40)
  return {
    provider, distance: 120, duration: 90, polyline: [p0, p1, p2, p3],
    steps: [
      { distance: 50, duration: 37, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0, location: p0 },
      { distance: 40, duration: 30, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: p1 },
      { distance: 30, duration: 23, maneuverType: 'left', instruction: INSTR, geometryIndex: 2, location: p2 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 3, location: p3 },
    ],
    fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: provider === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
  }
}

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as number[] }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) { calls.image.push(d); return 0 },
    onEvenHubEvent(cb: (e: any) => void) { listeners.push(cb); return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1) } },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(l) }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** v0.9.1 — OS 컨텍스트 메뉴 선택(itemID) — 경로 재탐색은 메뉴 2번에서만 */
async function pickMenu(plugin: any, id: number): Promise<any> {
  await sleep(5)
  return plugin.handleEvent({ menuItemClickEvent: { itemID: id } })
}
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)
const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

interface SetupOpts {
  lang?: string
  autoReroute?: boolean
  key?: string | null
  consent?: boolean
  initialLocation?: any
  /** v1.3.0 — P0 롤백 플래그(이 파일의 plugin 통합 테스트는 v1.2 동작 고정) */
  flags?: Record<string, boolean>
}
async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  if (opts.key !== null) await store.setKey('ors', opts.key ?? 'eyTESTKEY1234567890')
  if (opts.consent !== false) await store.setConsent()
  if (opts.autoReroute === true) await store.setAutoReroute(true)
  else if (opts.autoReroute === false) await store.setAutoReroute(false) // v1.0.0 — 미저장 기본 ON 이므로 명시 '0'
  const calls: Array<{ req: RouteRequest; key: string; provider: ProviderId }> = []
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (req: RouteRequest) => { calls.push({ req, key: 'k', provider: id }); return Promise.resolve(syntheticRoute(req, id)) },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc(opts.initialLocation ?? { latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: opts.lang ?? 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    // v1.3.0 — 이 파일은 v1.2.0 경로(이동당 3회 · 35m·10초)를 고정한다 → P0 롤백 플래그로 v1 경로 검증
    flags: { inputReliabilityV3: false, rerouteV2: false, positionTrackingV2: false, ...(opts.flags ?? {}) },
    routingSettings: store,
    routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, store, manager, calls,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    /** 1초 뒤 한 지점으로 이동(걷는 중 — 2.5m 이상 이동해 estimator 가 moving 유지) */
    async fix(lat: number, lon: number, heading = 0) {
      nowMs += 1000
      fb.loc(withAcc({ latitude: lat, longitude: lon, heading, timestamp: nowMs }))
      await sleep(13)
    },
  }
}

async function startRoute(s: Awaited<ReturnType<typeof setup>>): Promise<void> {
  await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
  await sleep(3)
  await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(3)
  await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
  await sleep(5)
}

/** BASE 에서 경로(동 50 → 북 40 → 동 30)를 따라 걷다가 북쪽으로 40m+ 이탈: 2.5m/s 로 계속 북진 */
async function walkOffRoute(s: Awaited<ReturnType<typeof setup>>, opts: { startNorthM?: number; steps: number; xEastM?: number }): Promise<void> {
  let north = opts.startNorthM ?? 40
  for (let i = 0; i < opts.steps; i++) {
    const p = offset(BASE.lat, BASE.lon, opts.xEastM ?? 10, north)
    await s.fix(p[1], p[0], 0)
    north += 2.5
  }
}

const pxAt = (px: Uint8Array, x: number, y: number, w = 288): number => px[y * w + x]

// =========================================================================== 1. 경로 이탈 상태 머신
describe('v0.8.0 경로 이탈 상태 머신 (RouteTracker)', () => {
  const route: RouteResult = {
    provider: 'ors', distance: 200, duration: 160, polyline: [offset(0, 0, 0, 0), offset(0, 0, 100, 0), offset(0, 0, 100, 0)].slice(0, 2).map((c) => c),
    steps: [
      { distance: 200, duration: 160, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 1 },
    ],
    fetchedAt: 1, origin: [0, 0], destination: offset(0, 0, 100, 0), attribution: 'x',
  }
  const O = (e: number, n: number): { lat: number; lon: number } => {
    const la = n / 110540
    const lo = e / 111320
    return { lat: la, lon: lo }
  }
  const off = (n: number, acc: number | undefined = 8) => ({ ...O(20, n), accuracy: acc })
  /** accuracy 속성이 없는(unknown) 위치 */
  const offUnknown = (n: number) => ({ ...O(20, n), accuracy: undefined })

  it('신뢰 fix(accuracy ≤ 15m) 로 30m 밖 10초 연속 → offRoute · offRouteDistanceM · nearestPoint', () => {
    expect(ROUTE_OFFROUTE_RELEASE_M).toBe(20)
    expect(ROUTE_OFFROUTE_RELEASE_FIXES).toBe(2)
    const tr = RouteTracker.fromRoute(route)
    tr.update(off(40), 1000)
    expect(tr.update(off(40), 5000).offRoute).toBe(false)
    expect(tr.update(off(40), 10_999).offRoute).toBe(false)
    const st = tr.update(off(40), 11_000) // 10초 지속
    expect(st.offRoute).toBe(true)
    expect(st.offRouteDistanceM).toBeCloseTo(40, 0)
    expect(st.nearestPoint).not.toBeNull()
    expect(st.nearestPoint!.lat).toBeCloseTo(0, 3) // 경로(y=0)의 가장 가까운 점
    expect(st.nearestPoint!.lon).toBeCloseTo(20 / 111320, 4)
  })

  it('유효한 신뢰 fix 가 아니면(accuracy 미제공 · 30m · 60m) 이탈로 치지 않는다', () => {
    for (const acc of [undefined, 30, 60] as const) {
      const tr = RouteTracker.fromRoute(route)
      for (let t = 0; t <= 20_000; t += 2000) {
        const st = acc === undefined ? tr.update(offUnknown(45), t + 1000) : tr.update(off(45, acc), t + 1000)
        expect(st.offRoute, `acc=${acc} t=${t}`).toBe(false)
      }
    }
  })

  it('복귀 히스테리시스 — 20m 이하는 연속 2 fix 에서만 해제, 1 fix · 25m(20~30m 사이)는 유지', () => {
    const tr = RouteTracker.fromRoute(route)
    tr.update(off(45), 0)
    expect(tr.update(off(45), 10_000).offRoute).toBe(true)
    // 25m (20m 초과 30m 이하) — 이탈 유지
    expect(tr.update(off(25), 11_000).offRoute).toBe(true)
    // 첫 20m 이하 fix — 아직 유지(연속 2 fix 필요)
    expect(tr.update(off(5), 12_000).offRoute).toBe(true)
    // 중간에 다시 25m 밖 → 카운터 리셋
    expect(tr.update(off(25), 13_000).offRoute).toBe(true)
    expect(tr.update(off(5), 14_000).offRoute).toBe(true)
    const done = tr.update(off(5), 15_000)
    expect(done.offRoute).toBe(false)
    expect(done.offRouteDistanceM).toBe(0)
    expect(done.nearestPoint).toBeNull()
  })

  it('정지(paused) · 실내 고정(accuracy > 50m) · 위치 보정(locating) 중에는 타이머를 새로 올리지 않는다', () => {
    // paused
    const p1 = RouteTracker.fromRoute(route)
    for (let t = 0; t <= 15_000; t += 1000) expect(p1.update(off(45), t, { paused: true }).offRoute).toBe(false)
    // paused 해제 후 걷기 시작 → 새 타이머 10초
    expect(p1.update(off(45), 16_000, { paused: false }).offRoute).toBe(false)
    expect(p1.update(off(45), 25_000, { paused: false }).offRoute).toBe(false)
    expect(p1.update(off(45), 26_000, { paused: false }).offRoute).toBe(true)
    // indoor hold (> 50m)
    const p2 = RouteTracker.fromRoute(route)
    for (let t = 0; t <= 15_000; t += 1000) expect(p2.update(off(45, 60), t).offRoute).toBe(false)
    // locating
    const p3 = RouteTracker.fromRoute(route)
    for (let t = 0; t <= 15_000; t += 1000) expect(p3.update(off(45), t, { locating: true }).offRoute).toBe(false)
  })

  it('NavigationSnapshot 이 offRouteDistanceM · nearestPoint 를 싣는다 (직선 모드는 0 · null)', () => {
    const est: any = { lat: 0, lon: 0, accuracy: 8, quality: 'good', motion: 'moving', seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const engine = new NavigationEngine()
    const st = RouteTracker.fromRoute(route)
    st.update(off(45), 0)
    const s = st.update(off(45), 10_000)
    const snap = engine.updateRoute({ est, state: s, directDistanceM: 100, headingDeg: 0, nowMs: 10_000, routeRevision: 1 })
    expect(snap.offRoute).toBe(true)
    expect(snap.offRouteDistanceM).toBeCloseTo(45, 0)
    expect(snap.nearestPoint).not.toBeNull()
    const straight = engine.updateStraight({ est, directDistanceM: 100, headingDeg: 0, nowMs: 11_000 })
    expect(straight.offRouteDistanceM).toBe(0)
    expect(straight.nearestPoint).toBeNull()
  })
})

// =========================================================================== 2. A안 상단 반전 띠 배너 · 나침반 하향 · 로컬 복귀 점선
describe('v0.8.0 A안 상단 반전 띠 배너 · N 나침반 하향 · 로컬 복귀 점선', () => {
  const BANNERS = [
    '경로 이탈 40m · 탭=재탐색',
    '자동 재탐색 3회 완료 · 탭=재탐색',
    'Off route 40m · Tap=reroute',
    'Auto reroute 3/3 · Tap=reroute',
    '経路逸脱 40m · タップ=再検索',
    '自動再検索 3回完了 · タップ=再検索',
    '偏离路线 40m · 点按=重新规划',
    '自动重新规划 3次 · 点按=重新规划',
    '偏離路線 40m · 點按=重新規劃',
    '自動重新規劃 3次 · 點按=重新規劃',
  ]

  it('배너 높이 24px · 문구 5개 국어(거리 변형 포함)가 288px 약도 폭 안에 들어간다', () => {
    expect(SKETCH_BANNER_H).toBe(24)
    expect(BANNER_H).toBe(24)
    expect(COMPASS_CY_OFFROUTE).toBe(38)
    expect(COMPASS_CY_BANNER).toBe(38)
    expect(COMPASS_CY).toBe(22)
    for (const s of BANNERS) {
      expect(bannerTextWidthPx(s), s).toBeLessThanOrEqual(288 - BANNER_PAD_X * 2)
    }
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const dist of ['5m', '40m', '120m', '1.2 km', '130 ft', '1.2 mi']) {
        const distUsed = lang === 'ko' || lang === 'ja' || lang.startsWith('zh') ? (dist.includes('ft') || dist.includes('mi') ? '40m' : dist) : dist
        const txt = t(lang, 'routeBanner', { dist: distUsed })
        expect(bannerTextWidthPx(txt), `${lang} ${txt}`).toBeLessThanOrEqual(288 - BANNER_PAD_X * 2)
      }
      const lim = t(lang, 'routeBannerLimit')
      expect(bannerTextWidthPx(lim), `${lang} ${lim}`).toBeLessThanOrEqual(288 - BANNER_PAD_X * 2)
    }
  })

  const baseModel = (over: Partial<SketchModel> = {}): SketchModel => ({
    mode: 'dots', width: 288, height: 144, spanM: 300, mPerPx: 300 / 288, lines: [],
    target: null, self: [144, 120], headingDeg: 0, northDeg: 0, ...over,
  })

  it('상단 반전 띠 — y=0..23 100% 폭 밝기 15 배경 + 검정 0 픽셀 글자, y=24 아래는 안 덮는다', () => {
    const px = renderSketchGray4(baseModel({ banner: '경로 이탈 40m · 탭=재탐색' }))
    // 첫 줄은 글자 줄 위 여백 — 전부 밝기 15
    for (let x = 0; x < 288; x++) expect(pxAt(px, x, 0)).toBe(15)
    // 띠 전체(0..23)는 15 배경 아니면 0 글자만 있다
    let zeros = 0
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 288; x++) {
        const v = pxAt(px, x, y)
        expect(v === 15 || v === 0, `(${x},${y})=${v}`).toBe(true)
        if (v === 0) zeros++
      }
    }
    expect(zeros).toBeGreaterThan(200) // 실제 글자 픽셀이 그려졌다
    // 마지막 띠 줄 y=23 은 다시 밝기 15 위주
    let bandBottomBright = 0
    for (let x = 0; x < 288; x++) if (pxAt(px, x, 23) === 15) bandBottomBright++
    expect(bandBottomBright).toBeGreaterThan(240)
    // 띠 밖 아래(y=24)는 배경 0 (점 약도 반지름 밖)
    expect(pxAt(px, 2, 24)).toBe(0)
    expect(pxAt(px, 2, 30)).toBe(0)
  })

  it('배너가 없을 때는 상단 띠를 그리지 않고 N 나침반은 기본 위치 (266,22)', () => {
    const px = renderSketchGray4(baseModel())
    expect(pxAt(px, COMPASS_CX, COMPASS_CY - 6)).toBe(15) // 북쪽 침
    expect(pxAt(px, COMPASS_CX, COMPASS_CY + 6)).toBe(6) // 남쪽 꼬리
    expect(pxAt(px, COMPASS_CX - 12, COMPASS_CY)).toBe(9) // 테두리 링
    expect(pxAt(px, 2, 0)).toBe(0)
  })

  it('배너가 떠 있으면 N 나침반이 배너 아래 y=38 로 자동 하향 — 배너·나침반이 겹치지 않는다', () => {
    const px = renderSketchGray4(baseModel({ banner: '경로 이탈 40m · 탭=재탐색' }))
    expect(pxAt(px, COMPASS_CX, COMPASS_CY_BANNER - 6)).toBe(15) // 북쪽 침
    expect(pxAt(px, COMPASS_CX, COMPASS_CY_BANNER + 6)).toBe(6) // 남쪽 꼬리
    expect(pxAt(px, COMPASS_CX - 12, COMPASS_CY_BANNER)).toBe(9) // 테두리 링
    expect(pxAt(px, COMPASS_CX + 12, COMPASS_CY_BANNER)).toBe(9)
    // 기존 위치(y=22)에는 나침반 링(9)이 없다 — 띠가 덮었다
    expect(pxAt(px, COMPASS_CX - 12, COMPASS_CY)).not.toBe(9)
    // 띠 행(0..23) 안에 나침반 링(9)·남쪽 꼬리(6)가 단 하나도 없다
    for (let y = 0; y < 24; y++) for (let x = 230; x < 288; x++) {
      const v = pxAt(px, x, y)
      expect(v === 15 || v === 0, `compass in band (${x},${y})=${v}`).toBe(true)
    }
    // 나침반 뱃지(반지름 13 + 1px 여유)의 맨 위 픽셀도 y=24 이상
    expect(pxAt(px, COMPASS_CX, COMPASS_CY_BANNER - 14)).not.toBe(9)
    expect(pxAt(px, COMPASS_CX, COMPASS_CY_BANNER - 13)).toBeGreaterThanOrEqual(0)
  })

  it('[WC] 화장실 뱃지와 내 위치 표식은 배너 아래로 내려가 절대 가려지지 않는다', () => {
    // 목표가 배너 영역 위(상단 중앙)에 있는 모델
    const px = renderSketchGray4(baseModel({ banner: '경로 이탈 40m · 탭=재탐색', target: [144, 6], self: [144, 10] }))
    expect(BANNER_MARKER_MIN_CY).toBeGreaterThanOrEqual(24 + 6 + 1)
    // [WC] 뱃지 테두리(19×13)가 y = minCy-6 에서 시작 — 그 행이 밝은 테두리
    const top = BANNER_MARKER_MIN_CY - Math.floor(13 / 2)
    expect(top).toBeGreaterThanOrEqual(24)
    expect(pxAt(px, 144 - 9, top)).toBe(15)
    expect(pxAt(px, 144 + 9, top)).toBe(15)
    // 띠 안에는 여전히 15·0 만 있다([WC] 검정 배경이 띠에 뚫리지 않는다)
    for (let y = 0; y < 24; y++) for (let x = 120; x < 170; x++) {
      const v = pxAt(px, x, y)
      expect(v === 15 || v === 0, `(${x},${y})=${v}`).toBe(true)
    }
    // 내 위치 화살촉 꼭지(cy-7)도 배너 아래
    expect(BANNER_MARKER_MIN_CY - 7).toBeGreaterThanOrEqual(24)
  })

  it('로컬 복귀 점선 — self → nearestPoint 밝기 15 점선(재탐색·API 호출 0회)', () => {
    const px = renderSketchGray4(baseModel({ banner: null, self: [144, 110], returnPoint: [144, 60] }))
    let bright = 0
    for (let y = 60; y <= 110; y++) {
      if (pxAt(px, 144, y) === 15 || pxAt(px, 145, y) === 15) bright++
    }
    expect(bright).toBeGreaterThan(10) // 2×2 점선 블록이 이어진다
    // 점선은 중간에 끊김(점선)이 있다 — 모든 행이 밝지는 않다
    expect(bright).toBeLessThan(51)
    // 배너와 함께 그려도 배너 영역 위는 띠가 덮는다
    const withBanner = renderSketchGray4(baseModel({ banner: '경로 이탈 40m · 탭=재탐색', self: [144, 110], returnPoint: [144, 6] }))
    for (let x = 140; x <= 150; x++) {
      const v = pxAt(withBanner, x, 10)
      expect(v === 15 || v === 0).toBe(true)
    }
  })

  it('buildRouteSketchModel — 이탈 상태의 nearestPoint 를 복귀점으로 옮기고 배너 문구를 싣는다', () => {
    const route: RouteResult = {
      provider: 'ors', distance: 100, duration: 80, polyline: [offset(BASE.lat, BASE.lon, 0, 0), offset(BASE.lat, BASE.lon, 100, 0)],
      steps: [
        { distance: 100, duration: 80, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 1 },
      ],
      fetchedAt: 1, origin: offset(BASE.lat, BASE.lon, 0, 0), destination: offset(BASE.lat, BASE.lon, 100, 0), attribution: 'x',
    }
    const tr = RouteTracker.fromRoute(route)
    const offPt = offset(BASE.lat, BASE.lon, 20, 45)
    tr.update({ lat: offPt[1], lon: offPt[0], accuracy: 8 }, 1000)
    const st = tr.update({ lat: offPt[1], lon: offPt[0], accuracy: 8 }, 11_000)
    expect(st.offRoute).toBe(true)
    const model = buildRouteSketchModel({
      center: { lat: offPt[1], lon: offPt[0] }, target: { lat: F1.lat, lon: F1.lon }, lines: ROADS,
      width: 288, height: 144, spanM: 300, headingDeg: 0, tracker: tr, state: st, banner: '경로 이탈 45m · 탭=재탐색',
    })
    expect(model.banner).toBe('경로 이탈 45m · 탭=재탐색')
    expect(model.returnPoint).not.toBeNull()
    expect(model.self).not.toBeNull()
    // self 는 중심(144,72), 경로는 북쪽 45m 아래(같은 경도)라 복귀점은 화면 아래쪽으로 투영된다
    expect(Math.abs(model.self![0] - 144)).toBeLessThan(1)
    expect(model.returnPoint![1]).toBeGreaterThan(model.self![1])
    const px = renderSketchGray4(model)
    // 상단 띠 + 검정 글자
    expect(pxAt(px, 0, 0)).toBe(15)
    let zerosInBand = 0
    for (let y = 0; y < 24; y++) for (let x = 0; x < 288; x++) if (pxAt(px, x, y) === 0) zerosInBand++
    expect(zerosInBand).toBeGreaterThan(100)
    // 점선 15 픽셀이 self 와 복귀점 사이에 있다
    let dotted = 0
    const x0 = Math.round(model.self![0])
    const y0 = Math.round(model.self![1])
    const y1 = Math.round(model.returnPoint![1])
    for (let y = y0 + 1; y < Math.min(144, y1); y++) if (pxAt(px, x0, y) === 15 || pxAt(px, x0 + 1, y) === 15) dotted++
    expect(dotted).toBeGreaterThan(2)
  })

  it('RenderScheduler — 배너 문구가 바뀌면 약도를 다시 기준하고, 약도 키에 배너가 들어간다', () => {
    const s = new RenderScheduler()
    const a = { lat: BASE.lat, lon: BASE.lon, headingDeg: 0, spanM: 300, modal: 'route' as const, facilityId: 'osm:n1', routeRevision: 1, nextStepIndex: 1, offRoute: true, arrived: false, roadTag: 'R3', bannerText: '경로 이탈 40m · 탭=재탐색' }
    expect(s.needsReanchor(a, { ...a, bannerText: '경로 이탈 40m · 탭=재탐색' })).toBe(false)
    expect(s.needsReanchor(a, { ...a, bannerText: '경로 이탈 45m · 탭=재탐색' })).toBe(true)
    expect(s.buildSketchKey({ ...a, bannerText: '경로 이탈 40m · 탭=재탐색' })).not.toBe(s.buildSketchKey({ ...a, bannerText: '경로 이탈 45m · 탭=재탐색' }))
    // 배너가 없으면 기존 10토큰 키 그대로
    const clean = { ...a, offRoute: false, bannerText: undefined }
    expect(s.buildSketchKey(clean).split('|')).toHaveLength(10)
  })
})

// =========================================================================== 3. 옵트인 자동 재탐색 3중 안전장치 (정책 유닛)
describe('v0.8.0 옵트인 자동 재탐색 — 3중 안전장치 (AutoRerouteGuard)', () => {
  const base = {
    nowMs: 0, tripEpoch: 1, enabled: true, routeActive: true, arrived: false,
    offRoute: true, offRouteDistanceM: 40, trustedFix: true, paused: false, locating: false,
  }
  it('상수 — 35m · 10초 · 30초 · 3회', () => {
    expect(ROUTE_AUTO_OFFROUTE_M).toBe(35)
    expect(ROUTE_AUTO_OFFROUTE_HOLD_MS).toBe(10_000)
    expect(ROUTE_AUTO_COOLDOWN_MS).toBe(30_000)
    expect(ROUTE_AUTO_MAX_PER_TRIP).toBe(3)
  })

  it('기본 OFF(enabled=false)에서는 절대 eligible 이 되지 않는다', () => {
    const g = new AutoRerouteGuard()
    for (let ms = 0; ms <= 120_000; ms += 1000) {
      expect(g.evaluate({ ...base, enabled: false, nowMs: ms })).toBe('disabled')
    }
    expect(g.autoCount).toBe(0)
    expect(g.lastAttempt).toBeNull()
  })

  it('35m 이상 · 10초 연속 + 신뢰 fix + 정지/위치보정 아님 → eligible', () => {
    const g = new AutoRerouteGuard()
    expect(g.evaluate({ ...base, offRouteDistanceM: 34.9, nowMs: 0 })).toBe('idle') // 35m 미만
    expect(g.evaluate({ ...base, offRouteDistanceM: 40, nowMs: 1000 })).toBe('hold') // 타이머 시작
    expect(g.evaluate({ ...base, offRouteDistanceM: 40, nowMs: 10_999 })).toBe('hold') // 9.999초
    expect(g.evaluate({ ...base, offRouteDistanceM: 40, nowMs: 11_000 })).toBe('eligible')
    // 중간에 정지·위치 보정·비신뢰 fix → 타이머 재시작
    const g2 = new AutoRerouteGuard()
    expect(g2.evaluate({ ...base, nowMs: 0 })).toBe('hold')
    expect(g2.evaluate({ ...base, nowMs: 5000, paused: true })).toBe('idle')
    expect(g2.evaluate({ ...base, nowMs: 6000 })).toBe('hold')
    expect(g2.evaluate({ ...base, nowMs: 12_000, trustedFix: false })).toBe('idle')
    expect(g2.evaluate({ ...base, nowMs: 13_000 })).toBe('hold')
    expect(g2.evaluate({ ...base, nowMs: 22_999 })).toBe('hold')
    expect(g2.evaluate({ ...base, nowMs: 23_000 })).toBe('eligible')
    expect(g2.evaluate({ ...base, nowMs: 23_000, locating: true })).toBe('idle')
  })

  it('30초 쿨다운 — 직전 자동 시도로부터 30초 안에는 eligible 이 되지 않는다', () => {
    const g = new AutoRerouteGuard()
    g.evaluate({ ...base, nowMs: 0 })
    expect(g.evaluate({ ...base, nowMs: 10_000 })).toBe('eligible')
    g.noteAttempt(10_000)
    expect(g.autoCount).toBe(1)
    // 곧바로 다시 35m+ 10초 이탈
    expect(g.evaluate({ ...base, nowMs: 11_000 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 21_000 })).toBe('cooldown') // 10초 경과, 그러나 30초 전
    expect(g.evaluate({ ...base, nowMs: 39_999 })).toBe('cooldown')
    expect(g.evaluate({ ...base, nowMs: 40_000 })).toBe('eligible') // 10_000 + 30_000
  })

  it('이동당 최대 3회 — 3회 도달 후 반자동으로 강등(limit) · 새 tripEpoch 에서 초기화', () => {
    const g = new AutoRerouteGuard()
    let t = 0
    for (let i = 1; i <= 3; i++) {
      g.evaluate({ ...base, nowMs: t })
      t += 10_000
      expect(g.evaluate({ ...base, nowMs: t }), `attempt ${i}`).toBe('eligible')
      g.noteAttempt(t)
      expect(g.autoCount).toBe(i)
      t += 30_000
    }
    expect(g.limitReached).toBe(true)
    g.evaluate({ ...base, nowMs: t })
    expect(g.evaluate({ ...base, nowMs: t + 20_000 })).toBe('limit')
    // 새 이동(tripEpoch) → 횟수 초기화
    expect(g.evaluate({ ...base, tripEpoch: 2, nowMs: t + 21_000 })).toBe('hold')
    expect(g.evaluate({ ...base, tripEpoch: 2, nowMs: t + 31_000 })).toBe('eligible')
    expect(g.autoCount).toBe(0)
  })
})

// =========================================================================== 4. 플러그인 통합 — 배너·탭·더블탭·자동 재탐색 차단·카운터
describe('v0.8.0 플러그인 통합 — 반자동 배너 · 자동 재탐색 기본 OFF/옵트인 · 제스처', () => {
  it('버전 0.9.1 · 진단 카운터 초기값 0', () => {
    expect(APP_VERSION).toBe('1.4.2')
    const d = createPluginDiag()
    expect(d.autoRerouteCount).toBe(0)
    expect(d.manualRerouteCount).toBe(0)
    expect(d.offRouteEvents).toBe(0)
  })

  it('기본 OFF — 40m+ 이탈 10초 지속 뒤에도 자동 API 호출 0회 · 반자동 배너 + 복귀 점선 · 단일 탭 재탐색', async () => {
    const s = await setup({ autoReroute: false })
    await startRoute(s)
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().autoRerouteSetting).toBe(false)
    // 6초 이탈(아직 확정 전)
    await walkOffRoute(s, { steps: 6 })
    expect(s.plugin.snapshot().routeOffRoute).toBe(false)
    // 10초 경과 → 이탈 확정
    await walkOffRoute(s, { startNorthM: 40 + 6 * 2.5, steps: 5 })
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    expect(s.plugin.snapshot().offRouteEvents).toBe(1)
    expect(s.plugin.snapshot().routeOffRouteDistanceM).toBeGreaterThan(35)
    expect(s.plugin.snapshot().routeNearestPoint).not.toBeNull()
    // 자동 모드 OFF — 20초를 더 이탈 상태로 걸어도 자동 호출 0회
    await walkOffRoute(s, { startNorthM: 40 + 11 * 2.5, steps: 12 })
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(0)
    const diag = s.plugin.getDiagnostics()
    expect(diag.autoRerouteCount).toBe(0)
    expect(diag.offRouteEvents).toBe(1)
    // 반자동 배너 문구 + 약도 픽셀(상단 반전 띠) + N 나침반 하향 + 복귀 점선
    const banner = s.plugin.snapshot().routeBanner
    // v1.0.0(#11 localRejoinHint) — 배너에 로컬 복귀 방향 화살표(API 0회)
    expect(banner).toMatch(/^경로 이탈 \d+m · 복귀 방향으로 [↑↗→↘↓↙←↖]$/)
    const sketch = (s.plugin as any).sketch as SketchModel
    expect(sketch.banner).toBe(banner)
    expect(sketch.returnPoint).not.toBeNull()
    const img = s.plugin.previewImages().find((i) => i.name === 'sketch')!
    expect(img.pixels[0]).toBe(15) // 상단 띠 밝기 15
    let bandZeros = 0
    for (let y = 0; y < 24; y++) for (let x = 0; x < 288; x++) if (img.pixels[y * 288 + x] === 0) bandZeros++
    expect(bandZeros).toBeGreaterThan(100)
    expect(img.pixels[(COMPASS_CY_BANNER - 6) * 288 + COMPASS_CX]).toBe(15) // N 나침반 배너 아래
    // 화면 문구: 경로 이탈 상태 표시 + 탭=방향 보기 고정 · 더블탭=뒤로(재탐색은 OS 메뉴에서만)
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n경로 이탈 · 재탐색')
    expect(textOf(spec, 'hintMove')).toBe('탭: 방향 보기 · 더블탭: 뒤로 · 길게: 메뉴') // v0.9.2(MX-01) 이탈 배너 중 발견성 1회
    expect(validateEvenHubPageContainer(toSdkPage(spec))).toEqual({ valid: true })
    // v0.9.1 — 이탈 배너 중에도 단일 탭은 보기 전환 고정(오발 재탐색 0회)
    s.advance(31_000)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('updated')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')
    expect(s.plugin.snapshot().manualRerouteCount).toBe(0)
    // 재탐색은 OS 컨텍스트 메뉴 2번에서만 (30초 간격 경과) — manualRerouteCount +1, 자동 카운터는 0
    expect(await pickMenu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(2)
    expect(s.plugin.snapshot().manualRerouteCount).toBe(1)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(0)
    expect(s.plugin.snapshot().routeOffRoute).toBe(false)
    expect(s.plugin.snapshot().routeBanner).toBeNull()
  })

  it('더블탭 = 상세로(경로 유지) — 이탈 배너 중 힌트·경로 그대로, API 0회', async () => {
    const s = await setup({ autoReroute: false })
    await startRoute(s)
    await walkOffRoute(s, { steps: 12 })
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().routeActive).toBe(true) // F-01 — 보기만 되돌림, 활성 경로 유지
    expect(s.calls).toHaveLength(1)
  })

  it('옵트인 ON — 35m·10초 조건을 채우면 자동 재탐색 1회 · 30초 쿨다운 · 3회 상한 뒤 반자동 강등(탭 재탐색)', async () => {
    const s = await setup({ autoReroute: true })
    expect(s.store.autoReroute).toBe(true)
    await s.plugin.applyRoutingMode()
    await startRoute(s)
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().autoRerouteActive).toBe(true)
    // 이탈 확정(10초)까지는 자동 호출 없음
    await walkOffRoute(s, { steps: 9 })
    expect(s.plugin.snapshot().routeOffRoute).toBe(false)
    expect(s.calls).toHaveLength(1)
    await walkOffRoute(s, { startNorthM: 40 + 9 * 2.5, steps: 3 })
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    expect(s.plugin.snapshot().autoRerouteCount).toBe(0) // 35m·10초 강화 조건 진행 중
    // 계속 35m+ 이탈로 걷는다 — 10초가 차면 자동 재탐색
    let north = 40 + 12 * 2.5
    // 35m·10초 조건(T0+22s)은 채워도 라우팅 관리자 최소 간격(30초)이 끝날 때까지 기다린다 → T0+30s 자동 호출
    for (let i = 0; i < 26 && s.plugin.snapshot().autoRerouteCount === 0; i++) {
      const p = offset(BASE.lat, BASE.lon, 10, north)
      await s.fix(p[1], p[0], 0)
      north += 2.5
      await sleep(5)
    }
    expect(s.plugin.snapshot().autoRerouteCount).toBe(1)
    await sleep(40) // 자동 재탐색 요청 응답 처리
    expect(s.calls).toHaveLength(2)
    expect(s.plugin.snapshot().routeOffRoute).toBe(false) // 새 경로 적용
    expect(s.manager.autoReroutesUsed()).toBe(1)
    expect(s.manager.manualReroutesUsed()).toBe(0) // 자동은 수동 예산과 별도
    expect(s.plugin.getDiagnostics().autoRerouteCount).toBe(1)
  })

  it('동의 철회 · 키 삭제 시 자동 재탐색 즉시 차단(호출 0회) · 설정 OFF 로 되돌리면 같은 이탈에서 호출 0회', async () => {
    // ① 동의 철회
    const s = await setup({ autoReroute: true })
    await startRoute(s)
    await s.store.withdrawConsent()
    await s.plugin.applyRoutingMode()
    await sleep(5)
    expect(s.plugin.snapshot().autoRerouteActive).toBe(false)
    await walkOffRoute(s, { steps: 30 })
    expect(s.calls).toHaveLength(1) // 초기 1회 외 자동 0회
    expect(s.plugin.snapshot().autoRerouteCount).toBe(0)
    // ② 키 삭제
    const s2 = await setup({ autoReroute: true })
    await startRoute(s2)
    await s2.store.deleteKey('ors')
    await s2.plugin.applyRoutingMode()
    await sleep(5)
    expect(s2.plugin.snapshot().autoRerouteActive).toBe(false)
    await walkOffRoute(s2, { steps: 30 })
    expect(s2.calls).toHaveLength(1)
    expect(s2.plugin.snapshot().autoRerouteCount).toBe(0)
  })

  it('옵트인 ON 이어도 3회 상한에 닿으면 자동 호출을 멈추고 `자동 재탐색 3회 완료 · 메뉴=재탐색` 배너로 강등된다', async () => {
    const s = await setup({ autoReroute: true })
    await startRoute(s)
    expect(s.calls).toHaveLength(1)
    // 3회 자동 재탐색까지: 매 사이클 이탈(35m+ 10초 + 30초 쿨다운) → 자동 호출 1회
    let north = 40
    const walkNorthUntil = async (done: () => boolean, maxSteps: number): Promise<number> => {
      let steps = 0
      while (!done() && steps < maxSteps) {
        const p = offset(BASE.lat, BASE.lon, 10, north)
        await s.fix(p[1], p[0], 0)
        north += 2.5
        steps++
        await sleep(3)
      }
      return steps
    }
    let totalSteps = 0
    for (let c = 1; c <= 3; c++) {
      const used = await walkNorthUntil(() => s.plugin.snapshot().autoRerouteCount >= c, 80)
      totalSteps += used
      await sleep(60) // 자동 재탐색 요청 응답 처리
      expect(s.plugin.snapshot().autoRerouteCount, `auto ${c}`).toBe(c)
      expect(s.calls).toHaveLength(1 + c)
    }
    expect(s.manager.autoReroutesUsed()).toBe(3)
    expect(s.manager.manualReroutesUsed()).toBe(0) // 수동 예산은 그대로 3회 남아 있다
    expect(s.plugin.snapshot().autoLimitReached).toBe(true)
    // 4번째 이탈 — 자동 호출 없음 + 상한 배너로 강등
    await walkOffRoute(s, { startNorthM: north, steps: 40 })
    expect(s.calls).toHaveLength(4) // 자동 3 + 초기 1 그대로
    expect(s.plugin.snapshot().autoRerouteCount).toBe(3)
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    expect(s.plugin.snapshot().routeBanner).toBe('자동 재탐색 3회 완료 · 메뉴에서 재탐색')
    const sketch = (s.plugin as any).sketch as SketchModel
    expect(sketch.banner).toBe('자동 재탐색 3회 완료 · 메뉴에서 재탐색')
    // 반자동 강등 — 30초 이상 지난 뒤 OS 메뉴 2번으로 수동 재탐색이 그대로 동작한다(수동 예산 미소진)
    s.advance(31_000)
    expect(await pickMenu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(5)
    expect(s.plugin.snapshot().manualRerouteCount).toBe(1)
    expect(s.manager.manualReroutesUsed()).toBe(1)
    expect(totalSteps).toBeGreaterThan(0)
  })

  it('재탐색 중 문구 — 요청 중에는 `재탐색 중 · 더블탭: 뒤로` 와 경로 유지', async () => {
    let release!: (r: RouteResult) => void
    const s = await setup({ autoReroute: false })
    // 두 번째 요청만 지연시킨다
    let count = 0
    const orig = (s.manager as any).providers.ors.fetchRoute
    ;(s.manager as any).providers.ors.fetchRoute = (req: RouteRequest, signal: AbortSignal, key: string) => {
      count++
      if (count === 1) return orig(req, signal, key)
      return new Promise<RouteResult>((resolve) => { release = () => resolve(syntheticRoute(req, 'ors')) })
    }
    await startRoute(s)
    expect(s.calls).toHaveLength(1)
    s.advance(31_000)
    s.manager.invalidateCache() // 캐시 적중이 아닌 실제 재요청이 되도록
    const pending = s.plugin.handleEvent({ menuItemClickEvent: { itemID: 2 } })
    await sleep(10)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'hintMove')).toBe('재탐색 중 · 더블탭: 뒤로')
    expect(textOf(spec, 'dirState')).toContain('재탐색 중…')
    expect(s.plugin.snapshot().routeActive).toBe(true) // 기존 경로 유지
    release(syntheticRoute({ origin: [0, 0], destination: F1_COORD.map(Number) as unknown as Coord }))
    await pending
    expect(s.plugin.snapshot().routeStatus).toBe('active')
  })
})

// =========================================================================== 5. i18n — 배너 · 힌트 더블탭 안내 (5개 국어 · 572px)
describe('v0.8.0 i18n — 이탈 배너 · 자동 재탐색 상한 · 이동 화면 더블탭 힌트(5개 국어)', () => {
  it('routeBanner · routeBannerLimit — 5개 국어 키 일치 · 572px 이내 · 잘림 0', () => {
    const keys = ['routeBanner', 'routeBannerLimit'] as const
    for (const k of keys) {
      for (const lang of SUPPORTED_LANGUAGES) {
        expect(MESSAGES[lang][k], `${lang}.${k}`).toBeTruthy()
        expect(Object.keys(MESSAGES[lang]).sort()).toEqual(Object.keys(MESSAGES.en).sort())
      }
    }
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      const b = t(l, 'routeBanner', { dist: '40m' })
      expect(textWidthPx(b), `${lang} banner`).toBeLessThanOrEqual(572)
      expect(fitLinePx(b, 572)).toBe(b)
      const lim = t(l, 'routeBannerLimit')
      expect(textWidthPx(lim), `${lang} limit`).toBeLessThanOrEqual(572)
      expect(fitLinePx(lim, 572)).toBe(lim)
      expect(b).toContain('40m')
      expect(b).not.toContain('{dist}')
    }
    expect(t('ko', 'routeBanner', { dist: '40m' })).toBe('경로 이탈 40m · 메뉴에서 재탐색')
    expect(t('ko', 'routeBannerLimit')).toBe('자동 재탐색 3회 완료 · 메뉴에서 재탐색')
  })

  it('v0.9.1 — 이동 화면 힌트 통일: `더블탭: 뒤로` · 경로 보행 중 탭은 보기 전환(방향 ↔ 지도) — 5개 국어', () => {
    expect(t('ko', 'hintMoveRoute')).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveRouteDirection')).toBe('탭: 지도 보기 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveRouteStart')).toBe('탭: 경로 탐색 · 더블탭: 뒤로')
    expect(t('ko', 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveRerouting')).toBe('재탐색 중 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveArrived')).toBe('도착 · 더블탭: 뒤로')
    expect(t('ko', 'hintMoveRetry')).toBe('탭: 재시도 · 더블탭: 뒤로')
    expect(t('ko', 'routeTmapAbroadHint')).toBe('ORS 또는 직선 안내 · 더블탭: 뒤로')
    expect(t('en', 'hintMoveRoute')).toBe('Tap: direction · Double-tap: back')
    expect(t('en', 'hintMoveRouteDirection')).toBe('Tap: map · Double-tap: back')
    expect(t('en', 'hintMoveRouteStart')).toBe('Tap: find route · Double-tap: back')
    expect(t('ja', 'hintMoveRoute')).toBe('タップ: 方向表示 · ダブルタップ: 戻る')
    expect(t('ja', 'hintMoveRouteDirection')).toBe('タップ: 地図表示 · ダブルタップ: 戻る')
    expect(t('ja', 'hintMoveRouteStart')).toBe('タップ: ルート検索 · ダブルタップ: 戻る')
    expect(t('zh-Hans', 'hintMoveRoute')).toBe('点按: 方向视图 · 双击: 返回')
    expect(t('zh-Hans', 'hintMoveRouteDirection')).toBe('点按: 地图视图 · 双击: 返回')
    expect(t('zh-Hans', 'hintMoveRouteStart')).toBe('点按: 搜索路线 · 双击: 返回')
    expect(t('zh-Hant', 'hintMoveRoute')).toBe('點按: 方向檢視 · 雙擊: 返回')
    expect(t('zh-Hant', 'hintMoveRouteDirection')).toBe('點按: 地圖檢視 · 雙擊: 返回')
    expect(t('zh-Hant', 'hintMoveRouteStart')).toBe('點按: 搜尋路線 · 雙擊: 返回')
    // 더블탭은 앱 종료가 아니라 `뒤로` — 5개 국어 모두 종료 문구가 아니다
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const k of ['hintMove', 'hintMoveRoute', 'hintMoveRouteDirection', 'hintMoveRouteStart', 'hintMoveRerouting', 'hintMoveArrived', 'hintMoveRetry', 'routeTmapAbroadHint'] as const) {
        expect(t(lang, k), `${lang}.${k}`).not.toMatch(/종료|exit|終了|退出|結束/i)
      }
    }
  })

  it('모든 이동 화면 힌트에 더블탭 안내가 있고 5개 국어 모두 572px 이내 · 잘림 0', () => {
    const keys: MessageKey[] = [
      'hintMove', 'hintMoveRoute', 'hintMoveRouteDirection', 'hintMoveRouteStart', 'hintMoveRequesting', 'hintMoveRerouting',
      'hintMoveArrived', 'hintMoveRetry', 'routeTmapAbroadHint',
    ]
    const doubleTap: Record<string, RegExp> = {
      ko: /더블탭: (상세|뒤로)/,
      en: /Double-tap: (details|back)/i,
      ja: /ダブルタップ: (詳細|戻る)/,
      'zh-Hans': /双击: (详情|返回)/,
      'zh-Hant': /雙擊: (詳情|返回)/,
    }
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const k of keys) {
        const s = t(l, k)
        expect(s, `${lang}.${k}`).toMatch(doubleTap[l])
        expect(textWidthPx(s), `${lang}.${k} = ${s}`).toBeLessThanOrEqual(572)
        expect(fitLinePx(s, 572), `${lang}.${k}`).toBe(s)
        expect(s.endsWith('…'), `${lang}.${k}`).toBe(false) // 잘림 없음 (문구 자체의 말줄임은 허용)
      }
    }
  })

  it('폰 설정 자동 재탐색 토글 — 5개 국어 라벨·설명(30초 간격·최대 3회)이 있다', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const T = PHONE_ROUTING_TEXT[lang as keyof typeof PHONE_ROUTING_TEXT]
      expect(T, lang).toBeTruthy()
      expect(T.autoTitle.length, `${lang} title`).toBeGreaterThan(0)
      expect(T.autoDesc.length, `${lang} desc`).toBeGreaterThan(10)
      expect(T.autoDesc, `${lang} desc`).toMatch(/30/)
      expect(T.autoDesc, `${lang} desc`).toMatch(/3/)
    }
    expect(PHONE_ROUTING_TEXT.ko.autoTitle).toBe('자동 재탐색')
    expect(PHONE_ROUTING_TEXT.ko.autoDesc).toContain('경로를 크게 벗어났을 때')
    expect(PHONE_ROUTING_TEXT.ko.autoDesc).toContain('30초 간격')
    expect(PHONE_ROUTING_TEXT.ko.autoDesc).toContain('최대 3회')
  })
})

// =========================================================================== 6. 설정 저장/복원 · v1.0.0 기본값 ON(명시 '0' 이면 OFF)
describe("v1.0.0 설정 — 자동 재탐색(v0.8.0 옵트인 → v1.0.0 기본 ON · 미저장 시 true · 명시 '0' 이면 OFF)", () => {
  it('기본값 ON — 저장된 값이 없으면 autoReroute=true · load() 뒤에도 true · 저장값은 비어 있다', async () => {
    const storage = createMemoryRoutingStorage()
    const store = new RoutingSettingsStore(storage)
    expect(store.autoReroute).toBe(true)
    await store.load()
    expect(store.autoReroute).toBe(true)
    expect(store.snapshot().autoReroute).toBe(true)
    expect(store.autoRerouteExplicit).toBe(false)
    expect(storage.dump()[ROUTING_STORAGE_KEYS.autoReroute] ?? '').toBe('')
  })

  it("setAutoReroute — 켜면 '1' · 끄면 '0' (명시 OFF) · settingsRevision 증가 · 다시 load() 해도 유지", async () => {
    const storage = createMemoryRoutingStorage()
    const store = new RoutingSettingsStore(storage)
    await store.load()
    const rev0 = store.revision
    expect(await store.setAutoReroute(true)).toBe(true)
    expect(store.autoReroute).toBe(true)
    expect(store.revision).toBe(rev0 + 1)
    expect(storage.dump()[ROUTING_STORAGE_KEYS.autoReroute]).toBe('1')
    // 앱 재시작(같은 저장소로 새 스토어) → 복원
    const again = new RoutingSettingsStore(storage)
    await again.load()
    expect(again.autoReroute).toBe(true)
    // 끄면 '0' — 미저장 기본 ON 을 덮는 명시 OFF
    expect(await again.setAutoReroute(false)).toBe(true)
    expect(again.autoReroute).toBe(false)
    expect(again.autoRerouteExplicit).toBe(true)
    expect(storage.dump()[ROUTING_STORAGE_KEYS.autoReroute]).toBe('0')
    const third = new RoutingSettingsStore(storage)
    await third.load()
    expect(third.autoReroute).toBe(false)
    // 롤백 플래그(autoRerouteDefault=false) → v0.9.6 처럼 미저장은 OFF
    const legacy = new RoutingSettingsStore(createMemoryRoutingStorage(), { autoRerouteDefault: false })
    await legacy.load()
    expect(legacy.autoReroute).toBe(false)
  })
})
