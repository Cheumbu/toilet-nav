/**
 * v0.7.1 Beta 안정화 패치 회귀 테스트 — 3회차 4인 사용성 감사 P1·합의 항목
 *  - F-01: 요청 취소 ↔ 이동 세션 수명 분리(활성 경로 보존 · 재진입 재요청 0 · 다른 시설/목록 종료)
 *  - F-05: tripEpoch · requestId · settingsRevision · consentRevision 검증(동의 철회·키 삭제·provider 변경·타임아웃 늦은 응답 폐기)
 *  - F-02: accuracy 결측(unknown) 안전 정책 + near 역설 제거
 *  - F-03·F-18: 위치 지연 중간 안내(3~5s · 5~10s · ≥10s · 복귀) · poor 고정 해제 · DEAD 첫 푸시 즉시 복귀
 *  - F-10: `여기서 ○○` 행동 단계(신뢰 fix 일 때만) · F-09: 다이얼 숫자 라벨
 *  - F-04: 스트림 진단 카운터 · 이탈 후 누수 0
 *  - F-11: 정지 중 거리 고정 대칭성
 *  - F-06: 다국어 폭/줄바꿈/단위 통일 · findingRoute 제거
 *  - F-07·F-12·F-14·F-16·F-17·F-19: 위치 권한 안내 · 이탈 의심 · 키 설정 연결 · 조건부 로딩 안내 · tc2 · 고지 정합
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { buildSketchModel, type RoadLine, type SketchModel } from '../src/core/roads.ts'
import { COMPASS_CX, COMPASS_CY, COMPASS_R, renderSketchGray4, ROAD_CENTERLINE_V, ROAD_PX_MAX, ROAD_PX_MIN, ROAD_WIDTH_M, roadWidthPx, SKETCH_TARGET_MARGIN, WC_BADGE_H, WC_BADGE_W } from '../src/glasses/sketch.ts'
import { RouteTracker } from '../src/core/routing/tracker.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { arrivalState, haversineM } from '../src/core/geo.ts'
import { LocationEstimator } from '../src/core/location/estimator.ts'
import { LocationInputManager } from '../src/core/location/source.ts'
import { DisplayHysteresis, NavigationEngine } from '../src/core/navigation/engine.ts'
import { approachInstruction, approachParts, formatStepDistance } from '../src/core/routing/maneuver.ts'
import { buildRouteMoveTexts } from '../src/glasses/route-view.ts'
import { mapLegendText } from '../src/glasses/view.ts'
import { CID, MOVE_DIAL_LABEL_Y, ToiletGlassesPlugin, toPagePayload, toSdkPage, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import { SUPPORTED_LANGUAGES, glassesLanguage, t, en } from '../src/i18n/index.ts'
import { buildDiagSteps, createPluginDiag, type DiagSnapshot } from '../src/diag.ts'
import { mountPhoneDiag } from '../src/phone-diag.ts'

const NOW0 = new Date('2026-12-28T18:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const DOUBLE = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  return [lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320), lat + northM / 110540]
}
function ll(eastM: number, northM: number): Coord {
  return offset(BASE.lat, BASE.lon, eastM, northM)
}
function eastPoint(eastM: number): { latitude: number; longitude: number } {
  const c = offset(BASE.lat, BASE.lon, eastM, 0)
  return { latitude: c[1], longitude: c[0] }
}

function fakeBridge(opts: { locResponse?: any } = {}) {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], getAppLocation: [] as any[], startUpdates: [] as any[] }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  let locResponse: any = opts.locResponse ?? null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) { calls.image.push(d); return 0 },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1) }
    },
    async shutDownPageContainer() { return true },
    async getAppLocation(o?: unknown) { calls.getAppLocation.push(o); return opts.locResponse === undefined ? withAcc(locResponse) : locResponse },
    async startAppLocationUpdates(o?: unknown) { calls.startUpdates.push(o); return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, emit: (ev: any) => listeners.forEach((l) => l(ev)), loc: (l: any) => locCb?.(withAcc(l)), locRaw: (l: any) => locCb?.(l), setLocResponse: (l: any) => { locResponse = withAcc(l) } }
}

const F1_COORD = offset(BASE.lat, BASE.lon, 78, 0)
const F1: DisplayFacility = {
  id: 'osm:n1', name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
  wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'], source_updated_at: null, location_confidence: 0.9,
  layer: 'odbl', lat: F1_COORD[1], lon: F1_COORD[0],
} as DisplayFacility
const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon], [BASE.lat, BASE.lon + 0.002]] }]

function eastRoute(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const lon0 = req.origin[0], lat0 = req.origin[1], lon3 = req.destination[0], lat3 = req.destination[1]
  const p0 = req.origin as Coord
  const p1: Coord = [lon0 + (lon3 - lon0) / 3, lat0 + (lat3 - lat0) / 3]
  const p2: Coord = [lon0 + ((lon3 - lon0) * 2) / 3, lat0 + ((lat3 - lat0) * 2) / 3]
  const p3 = req.destination as Coord
  const distance = haversineM(lat0, lon0, lat3, lon3)
  return {
    provider, distance, duration: Math.round(distance), polyline: [p0, p1, p2, p3],
    steps: [
      { distance, duration: Math.round(distance), maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0, location: p0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': 'Arrived', 'zh-Hant': 'Arrived' }, geometryIndex: 3, location: p3 },
    ],
    fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: provider === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
  }
}

interface SetupOpts {
  lang?: string
  key?: string | null
  consent?: boolean
  tmapKey?: string | null
  initialLocation?: any
  locResponse?: any
  routeImpl?: (req: RouteRequest) => Promise<RouteResult>
  roads?: RoadLine[] | null
  moveLocationPollMs?: number
  showLoadingNotice?: () => boolean | Promise<boolean>
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  if (opts.key !== null) await store.setKey('ors', opts.key ?? 'eyTESTKEY1234567890')
  if (opts.tmapKey) await store.setKey('tmap', opts.tmapKey)
  if (opts.consent !== false) await store.setConsent()
  const calls: RouteRequest[] = []
  const routeCalls: Array<{ req: RouteRequest; signal: AbortSignal }> = []
  const impl = opts.routeImpl ?? (async (req: RouteRequest) => eastRoute(req))
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: id === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
    fetchRoute: (req, signal) => { routeCalls.push({ req, signal }); return impl(req) },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now, cacheOriginRadiusM: 0, cacheTtlMs: 0, minIntervalMs: 30_000 })
  const fb = fakeBridge({ ...(opts.locResponse !== undefined ? { locResponse: opts.locResponse } : {}) })
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: opts.initialLocation !== undefined ? opts.initialLocation : withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => (opts.roads === undefined ? ROADS : opts.roads),
    lang: opts.lang ?? 'ko', now, unlockDelayMs: 1, imageMinIntervalMs: 0,
    routingSettings: store, routingManager: manager,
    // v1.4.1 — v1.4.0 잠금·탭 가드 계약 고정
    flags: { inputReliabilityV3: false },
    ...(opts.moveLocationPollMs != null ? { moveLocationPollMs: opts.moveLocationPollMs } : {}),
    ...(opts.showLoadingNotice ? { showLoadingNotice: opts.showLoadingNotice } : {}),
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, store, manager, calls, routeCalls,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
  }
}

async function toMove(plugin: ToiletGlassesPlugin): Promise<void> {
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
  await sleep(5)
  await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(10)
  expect(plugin.snapshot().view).toBe('move')
}
const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
function expectValidPage(plugin: ToiletGlassesPlugin): void {
  expect(validateEvenHubPageContainer(toPagePayload(toSdkPage(plugin.buildSpec())))).toEqual({ valid: true })
}

// =========================================================================== F-02 GPS accuracy·near 역설
describe('v0.7.1 F-02 — accuracy 결측(unknown) 안전 정책 · near 역설 제거', () => {
  it('geo.arrivalState — 나쁜 정확도 감산 금지(65m·50m 역설 → approach), 양호(≤15m)만 감산', () => {
    expect(arrivalState(65, 50)).toBe('approach')
    expect(arrivalState(45, 30)).toBe('approach')
    expect(arrivalState(32, 13)).toBe('near') // 32 − 13 = 19 ≤ 20
    expect(arrivalState(33, 16)).toBe('approach') // acc > 15 → 감산 없음
    expect(arrivalState(25, 0)).toBe('near')
    expect(arrivalState(20, 0)).toBe('arrived') // 20m 이내 · 정확도 양호 → arrived (geo 단순 헬퍼)
    // accuracy 미제공(null/undefined)도 감산하지 않으며 20~30m 는 near
    expect(arrivalState(65, undefined)).toBe('approach')
    expect(arrivalState(26, undefined)).toBe('near')
  })

  it('추정기 — unknown 은 0m 가정 없이 approx=true, 데드존·이상치 게이트 적용, poor 3-fix 재초기화 플래그', () => {
    const est = new LocationEstimator()
    const a = est.ingest({ ...eastPoint(0) }, 1000)
    expect(a?.quality).toBe('unknown')
    expect(a?.approx).toBe(true)
    expect(a?.accuracy).toBeNull()
    // 데드존 — unknown + 1m 미만 이동은 추정 위치 고정
    const b = est.ingest({ ...eastPoint(0.4) }, 2000)
    expect(b?.movedM).toBeLessThan(1)
    expect(b?.lat).toBeCloseTo(a!.lat, 6)
    // 이상치 — unknown + 100m/1s 급점프는 격리
    const c = est.ingest({ ...eastPoint(100) }, 3000)
    expect(c?.outlierRejected).toBe(true)
    expect(c?.lat).toBeCloseTo(a!.lat, 4)
    // poor(26m) 3연속 → 제한 재초기화(reinitializedFromPoor)
    const p = new LocationEstimator()
    p.ingest({ ...eastPoint(0), accuracy: 8 }, 1000)
    p.ingest({ ...eastPoint(40), accuracy: 30 }, 2000)
    p.ingest({ ...eastPoint(41), accuracy: 30 }, 3000)
    const third = p.ingest({ ...eastPoint(42), accuracy: 30 }, 4000)
    expect(third?.reinitializedFromPoor).toBe(true)
    expect(third?.approx).toBe(true)
  })

  it('도착 상태 머신 — accuracy 미제공(unknown)은 연속 4 fix 확인 전까지 arrived 금지(checking 유지 · v1.0.0)', async () => {
    const here = { id: 'osm:n9', name: '코앞 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: ['osm:n9'], source_updated_at: null, location_confidence: 0.9, layer: 'odbl', lat: BASE.lat, lon: BASE.lon + 9 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320) } as DisplayFacility
    let nowMs = NOW0
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date(nowMs) })
    await store.load()
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      // accuracy 미제공(unknown) — 0m 로 가정하지 않는다
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: NOW0 },
      loadFacilities: async () => ({ facilities: [here], region: 'kr', regions: ['kr'] }),
      loadRoadLines: async () => null,
      lang: 'ko', now: () => new Date(nowMs), unlockDelayMs: 1, imageMinIntervalMs: 0,
      routingSettings: store,
      flags: { inputReliabilityV3: false },
    })
    await plugin.start()
    await sleep(5)
    // fix 1(초기) 은 start() 에서 ingest
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(10)
    expect(plugin.snapshot().view).toBe('move')
    // v1.0.0(#12 arrivalV2) — 9m 앞 + 정확도 미제공(unknown) → `목적지 근처 · 위치 확인 중` + 거리 `~` 표시
    expect(textOf(plugin.buildSpec(), 'dirState')).toContain('목적지 근처')
    expect((plugin as any).dialModel.distanceText).toContain('~')
    // fix 2, fix 3 — 아직 near(곧 도착), arrived 아님
    nowMs += 1000
    fb.locRaw({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: nowMs })
    await sleep(15)
    nowMs += 1000
    fb.locRaw({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: nowMs })
    await sleep(15)
    expect(plugin.snapshot().navArrival).not.toBe('arrived')
    // v1.0.0(#12 arrivalV2) — 정확도 미제공(unknown)은 `checking`(목적지 근처 · 위치 확인 중)으로만 둔다
    expect(plugin.snapshot().navArrival).toBe('checking')
    // fix 4 — 연속 4 fix 확인 → arrived
    nowMs += 1000
    fb.locRaw({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: nowMs })
    await sleep(15)
    expect(plugin.snapshot().navArrival).toBe('arrived')
    expect(textOf(plugin.buildSpec(), 'dirWord')).toBe('도착')
    expect(textOf(plugin.buildSpec(), 'dirState')).toBe('주변 확인')
  })
})

// =========================================================================== F-10 여기서 ○○ · F-09 다이얼 라벨
describe('v0.7.1 F-10 — `여기서 ○○` 행동 단계(신뢰 fix·신선·회전 직전)', () => {
  /** 동쪽 50m 지점에서 우회전하는 경로(도착은 78m) */
  function turnRoute(req: RouteRequest): RouteResult {
    const p0 = req.origin as Coord
    const p1 = ll(50, 0)
    const p2 = ll(78, 0)
    const total = haversineM(p0[1], p0[0], p2[1], p2[0])
    return {
      provider: 'ors', distance: total, duration: Math.round(total), polyline: [p0, p1, p2],
      steps: [
        { distance: 50, duration: 40, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
        { distance: 28, duration: 22, maneuverType: 'right', instruction: { ko: '우회전', en: 'Right', ja: '右折', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 1 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 2 },
      ],
      fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: 'ORS · OSM 도보경로',
    }
  }

  it('회전 5m 이내 + good accuracy → maneuverPhase `here` → `여기서 우회전` · v0.8.1 다이얼 숫자는 비우고 라벨 `여기서` · poor/unknown 은 here 아님', () => {
    const route = turnRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] })
    const tracker = RouteTracker.fromRoute(route)
    const eng = new NavigationEngine({ staleMs: 10_000 })
    eng.resetTrip('route')
    const good = { lat: 0, lon: 0, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const at = (m: number) => { const p = ll(m, 0); return { lat: p[1], lon: p[0], accuracy: 8 } }
    // 47m — 회전(50m)까지 3m
    const st = tracker.update(at(47), 1000)
    expect(st.distanceToNextStepM).toBeLessThanOrEqual(5)
    // v1.0.0(#8) — `여기서` 는 연속 2 fix 일관성(정확도 ≤25m): 첫 fix 는 imminent
    const snap1 = eng.updateRoute({ est: { ...good, ...at(47) }, state: st, directDistanceM: 31, headingDeg: 90, nowMs: 1000, routeRevision: 1, provider: 'ors' })
    expect(snap1.maneuverPhase).toBe('imminent')
    const snap = eng.updateRoute({ est: { ...good, ...at(47) }, state: st, directDistanceM: 31, headingDeg: 90, nowMs: 1500, routeRevision: 1, provider: 'ors' })
    expect(snap.maneuverPhase).toBe('here')
    const rt = buildRouteMoveTexts({
      lang: 'ko', state: st, headingFresh: true, provider: 'ors', status: 'active',
      display: { nextTurnM: snap.displayedNextTurnM ?? undefined, remainingM: snap.displayedRemainingM ?? undefined, approx: snap.approx, maneuverPhase: snap.maneuverPhase },
    })
    expect(rt.dirWord).toBe('여기서 우회전')
    expect(rt.dirDist).toBe('')
    // v0.8.1 — `10m`↔`여기서 우회전` 모순 제거: here 면 다이얼 거리 숫자를 비우고 라벨을 `여기서`로 바꾼다
    expect(rt.dial.distanceText).toBe('')
    expect(rt.hereNow).toBe(true)
    // 표시·문자열 156px 예산
    for (const lang of SUPPORTED_LANGUAGES) {
      const r = buildRouteMoveTexts({ lang, state: st, headingFresh: true, provider: 'ors', status: 'active', display: { nextTurnM: 10, maneuverPhase: 'here' } })
      expect(textWidthPx(r.dirWord), `${lang} ${r.dirWord}`).toBeLessThanOrEqual(156)
      expect(fitLinePx(r.dirWord, 156)).toBe(r.dirWord)
    }
    // poor accuracy → here 아님(imminent: `곧`)
    const poorEst = { ...good, ...at(47), accuracy: 40, quality: 'poor' as const, approx: true }
    const poorSnap = eng.updateRoute({ est: poorEst, state: st, directDistanceM: 31, headingDeg: 90, nowMs: 2000, routeRevision: 1, provider: 'ors' })
    expect(poorSnap.maneuverPhase).not.toBe('here')
    const poorRt = buildRouteMoveTexts({ lang: 'ko', state: st, headingFresh: true, provider: 'ors', status: 'active', display: { nextTurnM: 10, maneuverPhase: poorSnap.maneuverPhase } })
    expect(poorRt.dirWord).toBe('우회전')
    expect(poorRt.dirDist).toBe('곧')
    // unknown accuracy → here 아님
    const unkEst = { ...good, ...at(47), accuracy: null, quality: 'unknown' as const, approx: true }
    const unkSnap = eng.updateRoute({ est: unkEst, state: st, directDistanceM: 31, headingDeg: 90, nowMs: 3000, routeRevision: 1, provider: 'ors' })
    expect(unkSnap.maneuverPhase).not.toBe('here')
  })

  it('플러그인 경로 화면 — 회전 5m 이내에서 `여기서 우회전` + 다이얼 라벨 `회전까지`(F-09)', async () => {
    const s = await setup({ routeImpl: async (req) => turnRoute(req) })
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.plugin.snapshot().moveMode).toBe('route')
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dialLabel')).toBe('회전까지')
    const label = spec.texts.find((x) => x.name === 'dialLabel')!
    expect(label).toMatchObject({ y: MOVE_DIAL_LABEL_Y, textColor: 2, zOrderIndex: 9 })
    expect(label.x).toBeGreaterThanOrEqual(0)
    expect(label.x + label.w).toBeLessThanOrEqual(132)
    // 47m 지점으로 이동 — 회전 3m 전 → v1.0.0(#8) 연속 2 fix 일관성 뒤 `여기서 우회전`
    s.advance(1000)
    s.fb.loc({ ...eastPoint(47), heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().maneuverPhase).toBe('imminent') // 첫 fix — 일관성 대기
    s.advance(300)
    s.fb.loc({ ...eastPoint(47), heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    spec = s.plugin.buildSpec()
    const snap = s.plugin.snapshot()
    expect(snap.maneuverPhase).toBe('here')
    expect(textOf(spec, 'dirWord')).toBe('여기서 우회전')
    expect(textOf(spec, 'dirDist')).toBe('')
    expectValidPage(s.plugin) // 컨테이너 10개(텍스트 8 + 이미지 2) SDK valid
    expect(spec.texts).toHaveLength(8)
    expect(spec.images).toHaveLength(2)
  })

  it('F-09 다이얼 라벨 — 직선 화면 `목적지까지`, 경로 화면 `회전까지`, 5개 국어 132px 이내, 도착 시 빈 문자열', async () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      expect(textWidthPx(t(l, 'dialLabelTurn')), `${lang} turn`).toBeLessThanOrEqual(132)
      expect(textWidthPx(t(l, 'dialLabelDest')), `${lang} dest`).toBeLessThanOrEqual(132)
      expect(t(l, 'dialLabelTurn').length).toBeGreaterThan(0)
      expect(t(l, 'dialLabelDest').length).toBeGreaterThan(0)
    }
    expect(t('ko', 'dialLabelTurn')).toBe('회전까지')
    expect(t('ko', 'dialLabelDest')).toBe('목적지까지')
    const s = await setup()
    await toMove(s.plugin)
    expect(textOf(s.plugin.buildSpec(), 'dialLabel')).toBe('목적지까지')
  })
})

// =========================================================================== F-03·F-18 위치 지연 중간 안내 · poor · DEAD 복귀
describe('v0.7.1 F-03·F-18 — 위치 지연 중간 안내 · poor 고정 해제 · DEAD 첫 푸시 즉시 복귀', () => {
  it('엔진 health 전이 — delay → checking → locating → 새 fix 에서 recovered(3초) → live', () => {
    const eng = new NavigationEngine({ staleMs: 10_000 })
    eng.resetTrip('straight')
    const est = { lat: BASE.lat, lon: BASE.lon, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const a = eng.updateStraight({ est, directDistanceM: 78, headingDeg: 90, nowMs: 1000 })
    expect(a.locationHealth).toBe('live')
    expect(a.locating).toBe(false)
    // 3~5초 공백 → delay(위치 갱신 지연) · locating 아님
    const d = eng.setLocationHealth('delay', 4500)!
    expect(d.locationHealth).toBe('delay')
    expect(d.locating).toBe(false)
    // 5~10초 → checking
    const c = eng.setLocationHealth('checking', 6500)!
    expect(c.locationHealth).toBe('checking')
    // ≥10초 → locating(위치 보정 중)
    const l = eng.setLocationHealth('locating', 11_000)!
    expect(l.locating).toBe(true)
    expect(l.locationHealth).toBe('locating')
    // 새 fix 도착 → recovered 3초
    const r = eng.updateStraight({ est: { ...est, seq: 2 }, directDistanceM: 76, headingDeg: 90, nowMs: 12_000 })
    expect(r.locationHealth).toBe('recovered')
    expect(r.locating).toBe(false)
    expect(eng.recoveredUntil).toBe(12_000 + 3000)
    // recovered 시간 안의 다음 fix — 여전히 recovered
    const r2 = eng.updateStraight({ est: { ...est, seq: 3 }, directDistanceM: 74, headingDeg: 90, nowMs: 13_000 })
    expect(r2.locationHealth).toBe('recovered')
    // 3초가 지난 뒤 fix → live
    const live = eng.updateStraight({ est: { ...est, seq: 4 }, directDistanceM: 72, headingDeg: 90, nowMs: 16_000 })
    expect(live.locationHealth).toBe('live')
  })

  it('플러그인 통합 — v1.0.0(#9): 3초 공백 `위치 갱신 중` → 5~10초 `GPS 지연 · N초 전` → 10초 `위치 신호 대기` → fix `위치 갱신 완료` → 3초 뒤 정상', async () => {
    const s = await setup({ moveLocationPollMs: 15, locResponse: null })
    await toMove(s.plugin)
    expect(s.plugin.snapshot().locationHealth).toBe('live')
    // 3.5초 공백 — `위치 갱신 중`
    s.advance(3500)
    await sleep(80)
    expect(s.plugin.snapshot().locationHealth).toBe('delay')
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toContain('위치 갱신 중')
    // 6초 공백 — `GPS 지연 · N초 전`
    s.advance(2500)
    await sleep(80)
    expect(s.plugin.snapshot().locationHealth).toBe('checking')
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toContain('GPS 지연 · 6초 전')
    // 10.5초 공백 → locating(위치 신호 대기)
    s.advance(4500)
    await sleep(80)
    expect(s.plugin.snapshot().navLocating).toBe(true)
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toContain('위치 신호 대기')
    // 새 fix → 위치 갱신 완료(3초)
    s.fb.loc({ ...eastPoint(3), heading: 90, timestamp: s.nowMs() })
    await sleep(30)
    expect(s.plugin.snapshot().locationHealth).toBe('recovered')
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toContain('위치 갱신 완료')
    // 3초 표시가 지나면(새 fix 가 오는 중) 정상 상태 줄로 복귀
    s.advance(1500)
    s.fb.loc({ ...eastPoint(4), heading: 90, timestamp: s.nowMs() })
    await sleep(30)
    s.advance(1800)
    await sleep(80)
    expect(s.plugin.snapshot().locationHealth).toBe('live')
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toContain('이동 중')
    expectValidPage(s.plugin)
  })

  it('F-03 poor 3-fix 후 `~NNm` 무한 고정 완화 — poor 는 10m 단계로 계속 갱신, 정확도 회복 시 즉시 재동기화', () => {
    const eng = new NavigationEngine({ staleMs: 10_000 })
    eng.resetTrip('straight')
    const good = { lat: BASE.lat, lon: BASE.lon, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const poor = { ...good, accuracy: 35, quality: 'poor' as const, approx: true }
    const a = eng.updateStraight({ est: good, directDistanceM: 78, headingDeg: 90, nowMs: 1000 })
    expect(a.displayedDistanceM).toBe(78)
    const p1 = eng.updateStraight({ est: poor, directDistanceM: 52, headingDeg: 90, nowMs: 2000 })
    expect(p1.displayedDistanceM).toBe(50) // poor 10m 단계 — 78 에 고정되지 않는다
    expect(p1.approx).toBe(true)
    expect(p1.weakGps).toBe(true)
    const p2 = eng.updateStraight({ est: poor, directDistanceM: 41, headingDeg: 90, nowMs: 3000 })
    expect(p2.displayedDistanceM).toBe(40)
    // 정확도 회복 → force 재동기화(후퇴 확인 없이 즉시)
    const rec = eng.updateStraight({ est: { ...good, seq: 5 }, directDistanceM: 47, headingDeg: 90, nowMs: 4000 })
    expect(rec.displayedDistanceM).toBe(48) // good 2m 단계(47 → 48) · 고정 해제되어 즉시 반영
    expect(rec.approx).toBe(false)
  })

  it('F-18 DEAD 진입 뒤 첫 푸시가 오면 즉시 폴링·백오프를 정리하고 DEGRADED(또는 LIVE)로 복귀한다', async () => {
    let nowMs = 1000
    const mgr = new LocationInputManager({
      bridge: { async getAppLocation() { return null }, async startAppLocationUpdates() { return true }, async stopAppLocationUpdates() { return true } },
      now: () => nowMs,
      tickMs: 10,
      pollIntervalMs: 20,
      pollTimeoutMs: 10,
      watchdogMs: 15,
      pushLiveMs: 80,
      pushDegradedGapMs: 40,
      pushDeadMs: 60,
      backoffMs: [20, 40, 80],
      resubscribeMs: 1000,
      deadPollFailures: 2,
    })
    mgr.startSession()
    mgr.notifyPush({ latitude: BASE.lat, longitude: BASE.lon, accuracy: 8, timestamp: nowMs })
    // 시간을 흘려 DEAD 진입(푸시 없음 + 폴링 실패)
    for (let i = 0; i < 12; i++) {
      nowMs += 30
      await sleep(25)
    }
    expect(mgr.stats().phase).toBe('push_dead')
    expect(mgr.stats().backoffMs).toBeGreaterThan(0)
    // 첫 푸시 — 즉시 백오프 0·pollFailures 0·deadRecoveries 1, DEGRADED 로 복귀
    const first = mgr.notifyPush({ latitude: BASE.lat, longitude: BASE.lon, accuracy: 8, timestamp: nowMs })
    expect(first).toBe(true)
    expect(mgr.stats().deadRecoveries).toBe(1)
    expect(mgr.stats().backoffMs).toBe(0)
    expect(mgr.stats().pollFailures).toBe(0)
    expect(mgr.stats().phase).toBe('push_degraded')
    // 2연속 신선 푸시 → LIVE
    nowMs += 30
    mgr.notifyPush({ latitude: BASE.lat, longitude: BASE.lon, accuracy: 8, timestamp: nowMs })
    expect(mgr.stats().phase).toBe('push_live')
    mgr.stopSession()
  })

  it('위치 지연 안내 문구 — 5개 국어 156px 이내', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const k of ['locDelay', 'locChecking', 'locRecovered'] as const) {
        const str = t(l, k)
        expect(str.length, `${lang}/${k}`).toBeGreaterThan(0)
        expect(textWidthPx(str), `${lang}/${k} ${str}`).toBeLessThanOrEqual(156)
        expect(fitLinePx(str, 156)).toBe(str)
      }
    }
    expect(t('ko', 'locDelay')).toBe('위치 갱신 지연')
    expect(t('ko', 'locChecking')).toBe('위치 확인 중')
    expect(t('ko', 'locRecovered')).toBe('위치 복구')
  })
})

// =========================================================================== F-01 수명 분리
describe('v0.7.1 F-01 — 요청 취소 ↔ 이동 세션 수명 분리', () => {
  it('활성 경로 중 더블탭(뒤로) → 상세 · 경로는 유지되고 같은 시설로 재진입하면 재요청 0회로 이어 쓴다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.routeCalls).toHaveLength(1)
    const epochAfterRoute = s.plugin.snapshot().tripEpoch
    for (let i = 0; i < 80 && s.plugin.snapshot().locked; i++) await sleep(20) // 실시간 잠금 해제
    // 더블탭 → 상세(종료 아님) · 이동 세션·활성 경로는 그대로
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().tripEpoch).toBe(epochAfterRoute)
    // 상세 탭 → 이동 화면 재진입 — 기존 경로를 그대로 이어 쓴다(새 API 요청 0)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })).toBe('moved')
    await sleep(10)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.routeCalls).toHaveLength(1)
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toContain('경로 탐색')
    expect(textOf(spec, 'dirWord')).toBe('직진') // 동쪽 직선 경로 — 경로 화면이 그대로 이어진다
    // 다시 더블탭(상세) → 더블탭(목록) → 이동 세션 종료
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(5)
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().routeActive).toBe(false)
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().tripEpoch).toBeGreaterThan(epochAfterRoute)
  })

  it('첫 요청 중 더블탭 — 요청만 취소(상태 복원) · 늦은 응답 무시 · 재진입 뒤 새 요청 정상', async () => {
    let release!: (r: RouteResult) => void
    const s = await setup({
      routeImpl: (req) => new Promise<RouteResult>((resolve) => { release = () => resolve(eastRoute(req)) }),
    })
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    expect(s.plugin.snapshot().pendingRequest).toBe(true)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().pendingRequest).toBe(false)
    // 늦은 응답 — 화면·상태를 덮지 않는다
    release(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.routeCalls[0].signal.aborted).toBe(true)
  })

  it('재탐색 요청 취소(메뉴) — 요청만 취소되고 기존 활성 경로·추적기는 유지된다', async () => {
    let release!: (r: RouteResult) => void
    let n = 0
    const s = await setup({
      routeImpl: (req) => {
        n++
        if (n === 1) return Promise.resolve(eastRoute(req))
        return new Promise<RouteResult>((resolve) => { release = () => resolve(eastRoute(req)) })
      },
    })
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    for (let i = 0; i < 80 && s.plugin.snapshot().locked; i++) await sleep(20)
    s.advance(31_000)
    await sleep(15)
    const p = s.plugin.handleEvent({ menuItemClickEvent: { itemID: 2 } })
    await sleep(30)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    // 힌트에 `재탐색 중 · 더블탭: 뒤로` — 5개 국어 572px
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('재탐색 중 · 더블탭: 뒤로')
    for (const lang of SUPPORTED_LANGUAGES) {
      const h = t(glassesLanguage(lang), 'hintMoveRerouting')
      expect(textWidthPx(h), `${lang} ${h}`).toBeLessThanOrEqual(572)
      expect(fitLinePx(h, 572)).toBe(h)
    }
    expect(await (s.plugin as any).cancelPendingRoute()).toBe('cancelled')
    await sleep(5)
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.plugin.snapshot().pendingRequest).toBe(false)
    release(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.plugin.snapshot().moveMode).toBe('route')
  })

  it('다른 시설을 고르면 이전 이동 세션 종료 · 같은 시설 재선택은 같은 trip 유지', async () => {
    const F2_COORD = offset(BASE.lat, BASE.lon, -60, 0)
    const F2: DisplayFacility = { ...F1, id: 'osm:n2', name: '서쪽 화장실', lat: F2_COORD[1], lon: F2_COORD[0] } as DisplayFacility
    let nowMs = NOW0
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date(nowMs) })
    await store.load()
    await store.setProvider('ors'); await store.setKey('ors', 'eyTESTKEY1234567890'); await store.setConsent()
    const manager = new RoutingManager({ settings: store, providers: {
      ors: { id: 'ors', attribution: 'ORS · OSM 도보경로', fetchRoute: async (req) => eastRoute(req) },
      tmap: { id: 'tmap', attribution: 'TMAP 보행자', fetchRoute: async (req) => eastRoute(req, 'tmap') },
    }, now: () => new Date(nowMs), cacheOriginRadiusM: 0, cacheTtlMs: 0, minIntervalMs: 30_000 })
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: NOW0 }),
      loadFacilities: async () => ({ facilities: [F1, F2], region: 'kr', regions: ['kr'] }),
      loadRoadLines: async () => ROADS,
      lang: 'ko', now: () => new Date(nowMs), unlockDelayMs: 1, imageMinIntervalMs: 0,
      routingSettings: store, routingManager: manager,
      flags: { inputReliabilityV3: false },
    })
    await plugin.start()
    await sleep(5)
    // F1 이동 → 경로
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(10)
    expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    const epoch1 = plugin.snapshot().tripEpoch
    for (let i = 0; i < 80 && plugin.snapshot().locked; i++) await sleep(20)
    // 상세로(경로 유지) → 목록 → F2(가까운 서쪽 시설) 선택 → F2 이동
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    await sleep(5)
    await sleep(20)
    expect(await plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    await sleep(5)
    expect(plugin.snapshot().view).toBe('list')
    expect(plugin.snapshot().tripEpoch).toBeGreaterThan(epoch1)
    expect(plugin.snapshot().routeActive).toBe(false)
    await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    expect(plugin.snapshot().view).toBe('detail')
    expect(await plugin.handleEvent({ sysEvent: { eventType: CLICK } })).toBe('moved')
    await sleep(10)
    expect(plugin.snapshot().view).toBe('move')
    expect(plugin.snapshot().routeActive).toBe(false)
    expect(plugin.snapshot().moveMode).toBe('straight')
  })
})

// =========================================================================== F-05 설정·동의·키 변경 경합
describe('v0.7.1 F-05 — 동의 철회·키 삭제·provider 변경·타임아웃 늦은 응답 폐기', () => {
  function pendingSetup() {
    const rel: { fn: ((r: RouteResult) => void) | null } = { fn: null }
    let n = 0
    return {
      rel,
      opts: {
        routeImpl: (req: RouteRequest): Promise<RouteResult> => {
          void n
          return new Promise<RouteResult>((resolve) => { rel.fn = () => resolve(eastRoute(req)) })
        },
      },
    }
  }

  it('진행 중 요청에 동의 철회 → 즉시 취소·직전 상태 복원 · 늦은 응답 폐기 · 추가 전송 0회', async () => {
    const { rel, opts } = pendingSetup()
    const s = await setup(opts)
    const revBefore = s.store.revision
    const consentBefore = s.store.consentRevision
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    expect(await s.store.withdrawConsent()).toBe(true)
    expect(s.store.revision).toBeGreaterThan(revBefore)
    expect(s.store.consentRevision).toBeGreaterThan(consentBefore)
    await s.plugin.applyRoutingMode()
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().pendingRequest).toBe(false)
    expect(s.plugin.snapshot().routingAvailable).toBe(false)
    rel.fn?.(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    await sleep(10)
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeActive).toBe(false)
    expect(s.routeCalls).toHaveLength(1) // 추가 전송 0
    expect(s.plugin.snapshot().view).toBe('move')
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
  })

  it('진행 중 요청에 키 삭제 → 요청 취소 · 늦은 응답 폐기 · 모드 basic 전환 후 힌트 즉시 반영', async () => {
    const { rel, opts } = pendingSetup()
    const s = await setup(opts)
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    await s.store.deleteKey('ors')
    await s.plugin.applyRoutingMode()
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().pendingRequest).toBe(false)
    expect(s.plugin.snapshot().routingAvailable).toBe(false)
    rel.fn?.(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    await sleep(10)
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeActive).toBe(false)
    expect(s.routeCalls).toHaveLength(1)
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
  })

  it('진행 중 요청에 provider 변경(ors→tmap) → ORS 응답 폐기 · 새 요청 자동 전송 없음', async () => {
    const { rel, opts } = pendingSetup()
    const s = await setup({ ...opts, tmapKey: 'eyTMAPKEY1234567890' })
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    await s.store.setProvider('tmap')
    await s.plugin.applyRoutingMode()
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().pendingRequest).toBe(false)
    rel.fn?.(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    await sleep(10)
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.routeCalls).toHaveLength(1) // 자동 재전송 없음
    // 사용자가 다시 탭하면 새 provider(tmap)로 요청 — 쿨다운(30초) 뒤
    s.advance(31_000)
    await sleep(10)
    const p2 = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.routeCalls).toHaveLength(2)
    expect(s.routeCalls[1].req.destination[1]).toBeCloseTo(F1.lat, 5)
    rel.fn?.(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }, 'tmap'))
    expect(await p2).toBe('routed')
    expect(s.plugin.snapshot().moveMode).toBe('route')
  })

  it('applyRoutingMode 가 불리지 않아도(설정만 바뀜) 응답 반영 직전 검증에서 폐기하고 직전 상태로 복원한다', async () => {
    const { rel, opts } = pendingSetup()
    const s = await setup(opts)
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    await s.store.withdrawConsent() // onChanged/applyRoutingMode 없이 저장소만 변경
    rel.fn?.(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    await sleep(10)
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().pendingRequest).toBe(false)
    expect(s.routeCalls).toHaveLength(1)
    expect(s.plugin.snapshot().view).toBe('move')
  })

  it('manager 타임아웃은 실제 경합 — abort 를 무시하는 늦은 응답은 폐기되고 inFlight 가 풀린다', async () => {
    let nowMs = NOW0
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date(nowMs) })
    await store.load(); await store.setProvider('ors'); await store.setKey('ors', 'eyTESTKEY1234567890'); await store.setConsent()
    let releaseLate!: (r: RouteResult) => void
    const slow: RoutingProvider = {
      id: 'ors', attribution: 'ORS · OSM 도보경로',
      fetchRoute: () => new Promise<RouteResult>((resolve) => { releaseLate = () => resolve(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] })) }),
    }
    const manager = new RoutingManager({ settings: store, providers: { ors: slow, tmap: slow }, now: () => new Date(nowMs), timeoutMs: 25, cacheOriginRadiusM: 0, cacheTtlMs: 60_000, minIntervalMs: 0 })
    const out = await manager.requestRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat], destinationId: 'osm:n1' }, { reason: 'initial' })
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.kind).toBe('timeout')
    expect((manager as any).inFlight).toBe(false)
    // 늦게 도착한 응답 — 캐시·상태를 덮지 않는다
    releaseLate(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    await sleep(5)
    expect((manager as any).cache).toBeNull()
    // 같은 시각대의 후속 요청은 busy 가 아니다(타임아웃이 요청 잠금을 풀었다)
    const out2 = await manager.requestRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat], destinationId: 'osm:n1' }, { reason: 'initial' })
    if (!out2.ok) expect(out2.kind).not.toBe('busy')
  })
})

// =========================================================================== F-04 진단 · 누수 0
describe('v0.7.1 F-04 — 백그라운드 추적 생명주기 · 진단 카운터', () => {
  it('이동 중 진단 카운터(BLE 최근 1분 · 스트림 단계 · 백오프 · 재구독)와 이탈 후 폴링 0·타이머 정리', async () => {
    const s = await setup({ moveLocationPollMs: 15, locResponse: null })
    await toMove(s.plugin)
    s.fb.loc({ ...eastPoint(2), heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    s.advance(1000)
    s.fb.loc({ ...eastPoint(4), heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    const d1 = s.plugin.getDiagnostics()
    expect(d1.bleFixesLastMin).toBeGreaterThanOrEqual(2)
    expect(typeof d1.locationPhase).toBe('string')
    expect(d1.locationBackoffSec).toBe(0)
    expect(d1.locationResubscribes).toBe(0)
    expect(s.plugin.snapshot().bleFixesLastMin).toBeGreaterThanOrEqual(2)
    // 진단 화면 location 행에 스트림 문구가 표시된다
    const steps = buildDiagSteps({ version: '0.7.1', bridge: { status: 'ok', attempts: 1, elapsedMs: 100, error: null }, plugin: s.plugin.getDiagnostics(), bootErrors: [], startedAt: 1, updatedAt: 2 }, 'ko')
    const locStep = steps.find((x) => x.key === 'location')!
    expect(locStep.text).toContain('스트림')
    expect(locStep.text).toContain('최근 1분 BLE')
    expect(locStep.text).toContain('재구독')
    // 이동 화면 이탈 → 세션 종료 · 타이머·대기 요청 정리(누수 0)
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    const stats = (s.plugin as any).source.stats()
    expect(stats.sessionActive).toBe(false)
    expect(stats.phase).toBe('idle')
    expect((s.plugin as any).source.timer).toBeNull()
    const pollsAfter = s.fb.calls.getAppLocation.length
    for (let i = 0; i < 6; i++) { s.advance(2000); await sleep(25) }
    expect(s.fb.calls.getAppLocation.length).toBe(pollsAfter)
    expect(s.plugin.getDiagnostics().locationPhase).toBe('idle')
  })
})

// =========================================================================== F-11 정지 대칭성
describe('v0.7.1 F-11 — 정지 확정(paused) 중 표시 거리 고정 대칭성', () => {
  it('DisplayHysteresis — 정지 중 감소·증가 모두 고정, 이동 복귀 시 최신 추정값으로 즉시 재동기화', () => {
    const h = new DisplayHysteresis()
    expect(h.update(80, 'good', 'moving', 0).shownM).toBe(80)
    // 정지 중 감소 — 고정(야금야금 줄지 않는다)
    expect(h.update(76, 'good', 'stationary', 1000).shownM).toBe(80)
    // 정지 중 증가 — 고정(대칭)
    expect(h.update(84, 'good', 'stationary', 2000).shownM).toBe(80)
    expect(h.update(74, 'good', 'stationary', 3000).shownM).toBe(80)
    // 이동 복귀 → 즉시 재동기화(후퇴 확인 없음)
    expect(h.update(74, 'good', 'moving', 4000).shownM).toBe(74)
  })

  it('엔진 — paused 스냅샷에서 표시 거리·다이얼 값이 한쪽으로도 움직이지 않는다', () => {
    const eng = new NavigationEngine({ staleMs: 10_000 })
    eng.resetTrip('straight')
    const good = { lat: BASE.lat, lon: BASE.lon, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const a = eng.updateStraight({ est: good, directDistanceM: 80, headingDeg: 90, nowMs: 1000 })
    expect(a.displayedDistanceM).toBe(80)
    const s1 = eng.updateStraight({ est: { ...good, motion: 'stationary', seq: 2 }, directDistanceM: 76, headingDeg: 90, nowMs: 2000 })
    expect(s1.paused).toBe(true)
    expect(s1.displayedDistanceM).toBe(80)
    const s2 = eng.updateStraight({ est: { ...good, motion: 'stationary', seq: 3 }, directDistanceM: 84, headingDeg: 90, nowMs: 3000 })
    expect(s2.displayedDistanceM).toBe(80)
    // 이동 복귀 → 즉시 재동기화
    const m = eng.updateStraight({ est: { ...good, seq: 4 }, directDistanceM: 76, headingDeg: 90, nowMs: 4000 })
    expect(m.paused).toBe(false)
    expect(m.displayedDistanceM).toBe(76)
  })
})

// =========================================================================== F-06 다국어 폭·단위·키 정리
describe('v0.7.1 F-06 — 다국어 문구 폭·줄바꿈·단위 통일 · findingRoute 제거', () => {
  it('도착 문구 5개 국어 — 의도적 2줄 정리(각 줄 156px 이내), nearWord 는 156px 이내', () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const k of ['arriveConfirm', 'nearConfirm'] as const) {
        const s = t(l, k)
        for (const ln of s.split('\n')) {
          expect(textWidthPx(ln), `${lang}/${k}: ${ln}`).toBeLessThanOrEqual(156)
          expect(fitLinePx(ln, 156)).toBe(ln)
        }
      }
      expect(textWidthPx(t(l, 'nearWord')), `${lang} nearWord`).toBeLessThanOrEqual(156)
      expect(t(l, 'nearWord').length).toBeGreaterThan(0)
    }
    const enNear = glassesLanguage('en')
    expect(t(enNear, 'nearConfirm')).toContain('\n')
    expect(t(enNear, 'arriveConfirm')).toContain('\n')
    expect(t(glassesLanguage('ja'), 'nearConfirm')).toContain('\n')
    expect(t(glassesLanguage('zh-Hans'), 'nearConfirm')).toContain('\n')
    expect(t(glassesLanguage('zh-Hant'), 'nearConfirm')).toContain('\n')
  })

  it('거리 단위 — 1000m 는 `1km` 축약(말줄임 없음), imperial 은 ft/mi 로 통일', () => {
    expect(formatStepDistance(994)).toBe('990m')
    expect(formatStepDistance(999)).toBe('1km') // 10m 반올림이 1000 경계 → `1km`
    expect(formatStepDistance(1000)).toBe('1km')
    expect(formatStepDistance(1500)).toBe('1.5km')
    expect(formatStepDistance(2500)).toBe('2.5km')
    expect(formatStepDistance(100, true)).toBe('330 ft')
    expect(formatStepDistance(1000, true)).toBe('0.6 mi')
    // 모든 기동·거리·언어·단위에서 156px 이내 · `…` 없음
    const maneuvers = ['straight', 'left', 'right', 'slight_left', 'slight_right', 'sharp_left', 'sharp_right', 'uturn', 'roundabout', 'stairs', 'crossing', 'depart'] as const
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const m of maneuvers) {
        for (const d of [10, 50, 120, 999, 1000, 1500, 2500]) {
          for (const imp of [false, true]) {
            const s = approachInstruction(m, d, lang, imp)
            expect(textWidthPx(s), `${lang}/${m}/${d}/${imp}: ${s}`).toBeLessThanOrEqual(156)
            expect(s).not.toContain('…')
            const p = approachParts(m, d, lang, 'approach', imp)
            expect(textWidthPx(p.dir), `${lang}/${m} dir`).toBeLessThanOrEqual(156)
            expect(textWidthPx(p.dist), `${lang}/${m}/${d} dist: ${p.dist}`).toBeLessThanOrEqual(156)
          }
        }
      }
    }
  })

  it('경로 모드 en-US(imperial) 단위 통일 — dirDist·다이얼·남은 거리 모두 ft/mi', () => {
    const st: any = { arrived: false, offRoute: false, offRouteSuspect: false, nextManeuver: 'right', distanceToNextStepM: 50, remainingM: 78, etaSec: 60, nextStepIndex: 1, steps: [] }
    const rt = buildRouteMoveTexts({
      lang: 'en', state: st, headingFresh: true, provider: 'ors', status: 'active', imperial: true,
      display: { nextTurnM: 50, remainingM: 78, approx: false, maneuverPhase: 'approach' },
    })
    expect(rt.dirWord).toBe('Turn right')
    expect(rt.dirDist).toBe('In 160 ft')
    expect(rt.dial.distanceText).toBe('160 ft')
    expect(rt.bodyInfo.split('\n')[0]).toContain('260 ft')
    expect(rt.bodyInfo.split('\n')[0]).not.toMatch(/\d+m\b/)
    expect(textWidthPx(rt.dirDist)).toBeLessThanOrEqual(156)
  })

  it('미사용 findingRoute 키 제거 — 5개 사전 키 일치 · 없음', async () => {
    const keys = Object.keys(en)
    expect(keys).not.toContain('findingRoute')
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(Object.keys((await import('../src/i18n/index.ts')).MESSAGES[lang as 'en']).sort()).toEqual([...keys].sort())
    }
  })

  it('dirDist 1000m 말줄임 없음 — `1km` 축약(dirDist), 다이얼 `1.0 km`, 잘림 0', () => {
    const st: any = { arrived: false, offRoute: false, offRouteSuspect: false, nextManeuver: 'straight', distanceToNextStepM: 1000, remainingM: 1500, etaSec: 900, nextStepIndex: 1, steps: [] }
    const rt = buildRouteMoveTexts({ lang: 'ko', state: st, headingFresh: true, provider: 'ors', status: 'active' })
    expect(rt.dirDist).toBe('1km 후')
    expect(fitLinePx(rt.dirDist, 156)).toBe(rt.dirDist)
    expect(rt.dial.distanceText).toBe('1.0 km') // 다이얼은 formatDistance(한 칸 여유) · 방향 열은 156px 예산으로 `1km` 축약
  })
})

// =========================================================================== F-07·F-12·F-14·F-16·F-17·F-19
describe('v0.7.1 F-07·F-12·F-14·F-16·F-17·F-19 — 최소 UX 복구 · 고지 정합', () => {
  it('F-07 위치 권한 안내 — 위치 없음이면 v0.9.4 단독 실행 안내(`위치 잡는 중…`)가 먼저 뜨고, 권한 카드 줄 5개 국어 500px 안 + 진단 폰 설정 안내 유지', async () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      expect(textWidthPx(t(l, 'cardActionLocation')), `${lang}`).toBeLessThanOrEqual(500)
      expect(t(l, 'cardActionLocation').length).toBeGreaterThan(0)
      for (const k of ['cardActionLocating', 'cardActionPermission', 'cardActionPhoneFirst'] as const) {
        expect(textWidthPx(t(l, k)), `${lang}.${k}`).toBeLessThanOrEqual(500)
        expect(t(l, k).length).toBeGreaterThan(0)
      }
    }
    expect(t('ko', 'cardActionLocation')).toBe('폰 설정에서 위치 권한을 켜 주세요')
    const s = await setup({ initialLocation: null, key: null })
    const spec = s.plugin.buildSpec()
    expect(spec.kind).toBe('message')
    // v0.9.4 — 위치 없음은 오류 카드가 아니라 `위치 잡는 중…` 안내 카드(자동 재시도 뒤 폰 먼저 열기 카드)
    expect(textOf(spec, 'msgCard')).toBe('위치 잡는 중…\n휴대폰을 켜 두면 잠시 뒤 자동으로 시작해요')
    expect(textOf(spec, 'msgHint')).toBe('더블탭: 종료')
    expectValidPage(s.plugin)
    // 진단의 위치 오류 안내에도 폰 설정 안내가 들어간다
    const diag = createPluginDiag()
    diag.location = 'unavailable'
    const steps = buildDiagSteps({ version: '0.7.1', bridge: { status: 'ok', attempts: 1, elapsedMs: 100, error: null }, plugin: diag, bootErrors: [], startedAt: 1, updatedAt: 2 }, 'ko')
    const locStep = steps.find((x) => x.key === 'location')!
    expect(locStep.text).toContain('폰 설정에서 위치 권한을 켜 주세요')
  })

  it('F-12 경로 이탈 의심 — 30m 밖 4초 지속·신뢰 fix 면 `경로 확인`(이탈 확정 전) · 10초 후 경로 이탈 · 자동 재탐색 없음', () => {
    const route: RouteResult = {
      provider: 'ors', distance: 200, duration: 160, polyline: [ll(0, 0), ll(100, 0), ll(200, 0)],
      steps: [
        { distance: 200, duration: 160, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 2 },
      ],
      fetchedAt: 1, origin: ll(0, 0), destination: ll(200, 0), attribution: 'x',
    }
    const t0 = 1000
    const tr = RouteTracker.fromRoute(route)
    tr.update({ lat: ll(20, 0)[1], lon: ll(20, 0)[0], accuracy: 8 }, t0)
    // 40m 북쪽(이탈) — 4초 경과 시점
    const at = (now: number, acc = 8) => tr.update({ lat: ll(20, 40)[1], lon: ll(20, 40)[0], accuracy: acc }, now)
    const s1 = at(t0 + 1000)
    expect(s1.offRoute).toBe(false)
    expect(s1.offRouteSuspect).toBe(false) // 4초 미만(offSince = t0+1000)
    const s4 = at(t0 + 5000) // 이탈 후 4초 경과
    expect(s4.offRoute).toBe(false)
    expect(s4.offRouteSuspect).toBe(true)
    // 상태 줄 — `경로 탐색\n경로 확인` (5개 국어 156px 이내)
    const rt = buildRouteMoveTexts({ lang: 'ko', state: s4, headingFresh: true, provider: 'ors', status: 'active' })
    expect(rt.dirState).toBe('경로 탐색\n경로 확인')
    for (const lang of SUPPORTED_LANGUAGES) {
      expect(textWidthPx(t(glassesLanguage(lang), 'routeCheck')), `${lang}`).toBeLessThanOrEqual(156)
    }
    // 10초 경과 → 경로 이탈 확정(기존 30m·10초 계약 유지)
    const s11 = at(t0 + 12_000) // 이탈 후 11초 경과 → 확정
    expect(s11.offRoute).toBe(true)
    expect(s11.offRouteSuspect).toBe(false)
    // 신뢰 fix 가 아니면(unknown accuracy) 의심 표시 없음 — 최소 방어
    const tr2 = RouteTracker.fromRoute(route)
    tr2.update({ lat: ll(20, 0)[1], lon: ll(20, 0)[0], accuracy: 8 }, t0)
    const u = tr2.update({ lat: ll(20, 40)[1], lon: ll(20, 40)[0], accuracy: undefined }, t0 + 5000)
    expect(u.offRouteSuspect).toBe(false)
  })

  it('F-14 키 설정 연결 — 키 없이 탭하면 keyHelpAt 기록·진단 배너 표시, 키 저장 즉시 힌트가 `탭: 경로 탐색`으로 바뀐다', async () => {
    const s = await setup({ key: null, consent: false })
    await toMove(s.plugin)
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
    // 탭 → no_key 거절(직선은 route_failed 폴백) + keyHelpAt 기록
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('route_failed')
    expect(s.plugin.snapshot().keyHelpAt).not.toBeNull()
    expect(s.plugin.getDiagnostics().keyHelpAt).not.toBeNull()
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
    expect(s.plugin.snapshot().routeStatus).toBe('fallback')
    // 키 저장 + 1회 동의 → applyRoutingMode → 안경 힌트 즉시 반영
    await s.store.setKey('ors', 'eyTESTKEY1234567890')
    await s.store.setConsent()
    await s.plugin.applyRoutingMode()
    await sleep(10)
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toBe('탭: 경로 탐색 · 더블탭: 뒤로')
    // 폰 진단 배너 — 키 없을 때만 보인다
    const RoutingManager2 = RoutingManager
    void RoutingManager2
    const snap: DiagSnapshot = {
      version: '0.7.1', bridge: { status: 'ok', attempts: 1, elapsedMs: 100, error: null },
      plugin: { ...createPluginDiag(), keyHelpAt: s.nowMs(), location: 'ok', data: 'ok', view: 'move' },
      bootErrors: [], startedAt: 1, updatedAt: 2,
    }
    // 최소 DOM 스텁(phone-diag 의 mount 사용)
    class FakeEl {
      className = ''; hidden = false; dataset: Record<string, string> = {}; attrs: Record<string, string> = {}; style: Record<string, string> = {}; listeners: Record<string, Array<() => void>> = {}; children: FakeEl[] = []; private _t = ''; parent: FakeEl | null = null
      constructor(public tag: string) {}
      get textContent() { return this.children.length && !this._t ? this.children.map((c) => c.textContent).join('') : this._t }
      set textContent(v: string) { this._t = v; this.children = [] }
      get firstElementChild() { return this.children[0] ?? null }
      get lastElementChild() { return this.children[this.children.length - 1] ?? null }
      appendChild(c: FakeEl) { c.parent = this; this.children.push(c); return c }
      append(...n: FakeEl[]) { n.forEach((x) => this.appendChild(x)) }
      removeChild(c: FakeEl) { this.children = this.children.filter((x) => x !== c); return c }
      replaceChildren(...n: FakeEl[]) { this.children = []; n.forEach((x) => this.appendChild(x)) }
      remove() { this.parent?.removeChild(this) }
      setAttribute(k: string, v: string) { this.attrs[k] = v }
      addEventListener(t: string, cb: () => void) { (this.listeners[t] ||= []).push(cb) }
      click() { for (const cb of this.listeners.click ?? []) cb() }
      find(pred: (e: FakeEl) => boolean): FakeEl | null { if (pred(this)) return this; for (const c of this.children) { const r = c.find(pred); if (r) return r } return null }
    }
    const origDoc = (globalThis as any).document
    try {
      ;(globalThis as any).document = { createElement: (tag: string) => new FakeEl(tag), body: new FakeEl('body') }
      const root = new FakeEl('div')
      const store2 = new RoutingSettingsStore(createMemoryRoutingStorage())
      await store2.load() // 키 없음
      const view = mountPhoneDiag(root as any, { onRetry: () => {}, lang: 'ko', routing: { settings: store2, manager: s.manager as any, lang: 'ko' } })
      view.update(snap)
      const banner = root.find((e) => e.className.includes('tn-keyhelp-banner'))!
      expect(banner.hidden).toBe(false)
      // 키가 생기면 배너 숨김
      await store2.setKey('ors', 'eyTESTKEY1234567890')
      view.update({ ...snap, plugin: { ...(snap.plugin ?? createPluginDiag()), keyHelpAt: null } })
      expect(banner.hidden).toBe(true)
    } finally {
      ;(globalThis as any).document = origDoc
    }
  })

  it('F-16 로딩 안내 조건부 — showLoadingNotice=false 면 오프라인 도로 팩 안내 2줄 생략(텍스트 3개), 기본은 기존 5개', async () => {
    const s = await setup({ showLoadingNotice: () => false })
    const loading = (s.plugin as any).loadingSpec() as PageSpec
    expect(loading.kind).toBe('loading')
    expect(loading.texts.map((x) => x.name)).toEqual(['loadingTitle', 'loadingDots', 'loadingHint'])
    expect(loading.images).toHaveLength(1)
    expect(validateEvenHubPageContainer(toPagePayload(toSdkPage(loading)))).toEqual({ valid: true })
    const s2 = await setup()
    const loading2 = (s2.plugin as any).loadingSpec() as PageSpec
    expect(loading2.texts.map((x) => x.name)).toEqual(['loadingTitle', 'loadingDots', 'loadingNotice1', 'loadingNotice2', 'loadingHint'])
  })

  it('F-17 힌트 가독성 — 모든 화면 힌트 줄 textColor 2', async () => {
    const s = await setup()
    const loading = (s.plugin as any).loadingSpec() as PageSpec
    expect(loading.texts.find((x) => x.name === 'loadingHint')!.textColor).toBe(2)
    const list = s.plugin.buildSpec()
    expect(list.texts.find((x) => x.name === 'listHint')!.textColor).toBe(2)
    await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(5)
    expect(s.plugin.buildSpec().texts.find((x) => x.name === 'detailHint')!.textColor).toBe(2)
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(10)
    expect(s.plugin.buildSpec().texts.find((x) => x.name === 'hintMove')!.textColor).toBe(2)
  })

  it('F-19 고지 정합 — 네트워크 안내 문구(직선 안내=경로 API 0회이지 네트워크 0회 아님) · 로밍 요금 안내', async () => {
    const mod = await import('../src/phone-routing-settings.ts')
    const packs = await import('../src/phone-road-packs.ts')
    void mod; void packs
    // phone-routing-settings 의 5개 언어 안내 문자열은 text dict 내부 — 실제 DOM 구독으로 확인
    const store = new RoutingSettingsStore(createMemoryRoutingStorage())
    await store.load()
    const manager = new RoutingManager({ settings: store })
    class FE { className = ''; hidden = false; dataset: Record<string, string> = {}; attrs: Record<string, string> = {}; listeners: Record<string, Array<() => void>> = {}; children: FE[] = []; private _t = ''; type = ''; value = ''; placeholder = ''; checked = false; disabled = false; parent: FE | null = null; href = ''; target = ''; rel = ''; id = ''
      constructor(public tag: string) {}
      get textContent() { return this.children.length && !this._t ? this.children.map((c) => c.textContent).join('') : this._t }
      set textContent(v: string) { this._t = v; this.children = [] }
      get firstElementChild() { return this.children[0] ?? null }
      get lastElementChild() { return this.children[this.children.length - 1] ?? null }
      appendChild(c: FE) { c.parent = this; this.children.push(c); return c }
      append(...n: FE[]) { n.forEach((x) => this.appendChild(x)) }
      removeChild(c: FE) { this.children = this.children.filter((x) => x !== c); return c }
      replaceChildren(...n: FE[]) { this.children = []; n.forEach((x) => this.appendChild(x)) }
      remove() { this.parent?.removeChild(this) }
      setAttribute(k: string, v: string) { this.attrs[k] = v }
      addEventListener(t: string, cb: () => void) { (this.listeners[t] ||= []).push(cb) }
      click() { for (const cb of this.listeners.click ?? []) cb() }
      focus() {}
      find(pred: (e: FE) => boolean): FE | null { if (pred(this)) return this; for (const c of this.children) { const r = c.find(pred); if (r) return r } return null }
      querySelectorAll() { return [] as FE[] }
      set innerHTML(v: string) { this._t = v; this.children = [] }
      get innerHTML() { return '' }
    }
    const origDoc = (globalThis as any).document
    try {
      ;(globalThis as any).document = { createElement: (tag: string) => new FE(tag), body: new FE('body') }
      const container = new FE('div')
      const view = mod.mountPhoneRoutingSettings(container as any, { settings: store, manager, lang: 'ko' }) as any
      const text = container.textContent
      expect(text).toContain('경로 API')
      expect(text).toContain('네트워크')
      // 동의 철회 버튼 존재
      const withdraw = container.find((e) => e.className.includes('tn-routing-withdraw'))!
      expect(withdraw.textContent).toBe('동의 철회')
      await sleep(10)
      expect(withdraw.disabled).toBe(true) // 동의 없음 → 비활성
      expect(container.find((e) => e.className.includes('tn-routing-network-note'))!.textContent).toContain('경로 API')
      // F-19 로밍 안내 — 5개 언어 toggleNote 에 로밍/데이터 요금 안내
      for (const lang of SUPPORTED_LANGUAGES) {
        expect(packs.ROAD_PACKS_TEXT[lang as 'en'].toggleNote).toMatch(/漫游|漫遊|roaming|로밍|ローミング/)
      }
      view
    } finally {
      ;(globalThis as any).document = origDoc
    }
  })
})


// =========================================================================== #55093·#55154 약도 마커·범례·도로 가독성
describe('v0.7.1 #55093·#55347(2안) — 약도 마커(▲/◎ · [WC] 뱃지) · 1줄 범례 · 실제 도로폭/케이싱/중앙선/쉐브론/N 나침반', () => {
  const W = 288
  const H = 144
  const CX = W / 2
  const CY = H / 2
  const CENTER = { lat: 35.1152, lon: 129.0422 }
  const pxAt = (img: Uint8Array, x: number, y: number): number => img[Math.round(y) * W + Math.round(x)]
  const eastTarget = (m: number) => ({ lat: CENTER.lat, lon: CENTER.lon + m / (Math.cos((CENTER.lat * Math.PI) / 180) * 111320) })
  const baseModel = (over: Partial<Parameters<typeof buildSketchModel>[0]> = {}) =>
    buildSketchModel({ center: CENTER, self: CENTER, target: eastTarget(30), lines: null, spanM: 300, ...over })

  it('내 위치 — 신선한 heading(heading-up)이면 채워진 화살촉 ▲, north-up 이면 이중 링+중심점 ◎ (자동 전환)', () => {
    const arrow = renderSketchGray4(baseModel({ headingDeg: 90 }))
    const ring = renderSketchGray4(baseModel({ headingDeg: null }))
    // heading-up — 채워진 화살촉(꼭지 위·밑변 넓음) + 밝기 15 + 검정 헤일로
    expect(pxAt(arrow, CX, CY - 6)).toBe(15) // 꼭지
    expect(pxAt(arrow, CX - 4, CY + 2)).toBe(15) // 채워진 몸통
    expect(pxAt(arrow, CX - 2, CY)).toBe(15)
    expect(pxAt(arrow, CX + 6, CY - 4)).toBe(0) // 삼각형 밖
    expect(pxAt(arrow, CX, CY - 9)).toBe(0) // 헤일로(끝 위)
    // north-up — 이중 링 + 중심점(가운데 링 사이가 비어 있다)
    expect(pxAt(ring, CX, CY)).toBe(15) // 중심점
    expect(pxAt(ring, CX - 2, CY)).toBe(0) // 링 사이 — 화살촉(채움)과 다르다
    expect(pxAt(ring, CX - 3, CY)).toBe(15) // 안쪽 링
    expect(pxAt(ring, CX - 6, CY)).toBe(15) // 바깥 링
    expect(pxAt(ring, CX - 8, CY)).toBe(0) // 헤일로 밖
    // 두 모양은 같은 좌표 집합이 아니다 — 0.5초에 구분되는 픽셀 차별화
    let diff = 0
    for (let y = CY - 9; y <= CY + 9; y++) for (let x = CX - 9; x <= CX + 9; x++) if (pxAt(arrow, x, y) !== pxAt(ring, x, y)) diff++
    expect(diff).toBeGreaterThan(40)
  })

  it('[WC] 뱃지 — 검정 배경 + 밝은 1px 테두리 + 5×7 픽셀 글자(19×13px), 직선·경로 약도 공통', () => {
    const lines: RoadLine[] = [{ classCode: 3, points: [[CENTER.lat, CENTER.lon - 0.0015], [CENTER.lat, CENTER.lon + 0.0015]] }]
    const straight = buildSketchModel({ center: CENTER, self: CENTER, target: eastTarget(30), lines, spanM: 300, headingDeg: 90 })
    const routeModel: SketchModel = { ...straight, route: { passed: [[20, 100], [80, 100]], ahead: [[144, 72], [250, 72]], nextTurn: null } }
    const straightImg = renderSketchGray4(straight)
    const routeImg = renderSketchGray4(routeModel)
    const [tx, ty] = straight.target!
    const x0 = Math.round(tx) - Math.floor(WC_BADGE_W / 2)
    const y0 = Math.round(ty) - Math.floor(WC_BADGE_H / 2)
    for (const img of [straightImg, routeImg]) {
      expect(pxAt(img, x0, y0)).toBe(15) // 테두리
      expect(pxAt(img, x0 + 18, y0 + 12)).toBe(15)
      expect(pxAt(img, x0 - 1, y0)).toBe(0) // 헤일로
      expect(pxAt(img, x0 + 2, y0 + 2)).toBe(0) // 검정 배경
      expect(pxAt(img, x0 + 4, y0 + 3)).toBe(15) // W 첫 행 픽셀
      expect(pxAt(img, x0 + 11, y0 + 3)).toBe(15) // C 첫 행 픽셀
      expect(pxAt(img, x0 + 9, y0 + 3)).toBe(0) // 글자 사이 간격
    }
    // 경로선이 뱃지 아래를 지나가도 뱃지가 위에 올라와 동일하게 보인다
    for (let dy = 0; dy < WC_BADGE_H; dy++) for (let dx = 0; dx < WC_BADGE_W; dx++) expect(pxAt(routeImg, x0 + dx, y0 + dy)).toBe(pxAt(straightImg, x0 + dx, y0 + dy))
  })

  it('내 위치 헤일로 — 도로 위에서도 표식 주변이 1px 검정(0)으로 분리된다', () => {
    // heading 90°(heading-up) 회전으로 남북 도로가 화면에서 수평으로 중심을 지난다
    const lines: RoadLine[] = [{ classCode: 3, points: [[CENTER.lat - 0.002, CENTER.lon], [CENTER.lat + 0.002, CENTER.lon]] }]
    const m = baseModel({ lines, headingDeg: 90 })
    const img = renderSketchGray4(m)
    // 도로 안쪽 노면(2) 또는 중앙 점선(5) 위에서 화살촉 헤일로가 도로를 지운 자리는 0
    expect([2, ROAD_CENTERLINE_V]).toContain(pxAt(img, CX - 40, CY))
    expect([2, ROAD_CENTERLINE_V]).toContain(pxAt(img, CX + 40, CY))
    expect(pxAt(img, CX - 4, CY)).toBe(0) // 화살촉 바깥 1px 헤일로 자리 — 도로를 지웠다
    expect(pxAt(img, CX + 4, CY)).toBe(0)
    expect(pxAt(img, CX - 5, CY)).toBe(0) // 아래로 넓어지는 화살촉(dy=1 반폭 4)의 헤일로
    expect([2, ROAD_CENTERLINE_V]).toContain(pxAt(img, CX - 6, CY)) // 헤일로 밖 도로는 그대로
    expect([2, ROAD_CENTERLINE_V]).toContain(pxAt(img, CX + 6, CY))
  })

  it('#55347(2안) 실제 도로폭(m→px) 비례 — spanM·classCode 별 픽셀 폭이 비례해 줄고 2~22px 로 클램프된다', () => {
    // 폭 매핑: classCode(1 motorway 22m · 2 trunk 18m · 3 primary 14m · 4 secondary 10m · 5 tertiary 7m · 11~15 link 6~4m)
    expect(ROAD_WIDTH_M[1]).toBe(22)
    expect(ROAD_WIDTH_M[3]).toBe(14)
    expect(ROAD_WIDTH_M[5]).toBe(7)
    expect(ROAD_WIDTH_M[15]).toBe(4)
    const m300 = 300 / W
    const m1000 = 1000 / W
    expect(roadWidthPx(1, m300)).toBeCloseTo(21.1, 1)
    expect(roadWidthPx(3, m300)).toBeCloseTo(13.4, 1)
    expect(roadWidthPx(5, m300)).toBeCloseTo(6.7, 1)
    expect(roadWidthPx(15, m300)).toBeCloseTo(3.8, 1)
    expect(roadWidthPx(3, m1000)).toBeCloseTo(4.0, 1)
    expect(roadWidthPx(1, m1000)).toBeCloseTo(6.3, 1)
    expect(roadWidthPx(15, 5000 / W)).toBe(ROAD_PX_MIN) // 클램프 하한 2px
    expect(roadWidthPx(1, 50 / W)).toBe(ROAD_PX_MAX) // 클램프 상한 22px
    // 렌더 픽셀 폭 — spanM 300 vs 1000 에서 class 1·3·15 의 실제 도로 픽셀 수가 비례해 줄어든다 (마커·나침반 없는 순수 도로)
    const render = (classCode: number, spanM: number) => {
      const lines: RoadLine[] = [{ classCode: classCode as RoadLine['classCode'], points: [[CENTER.lat - 0.02, CENTER.lon], [CENTER.lat + 0.02, CENTER.lon]] }]
      const m = buildSketchModel({ center: CENTER, lines, spanM, headingDeg: null })
      return renderSketchGray4(m)
    }
    const widthAt = (img: Uint8Array) => {
      let n = 0
      for (let x = CX - 25; x <= CX + 25; x++) if (pxAt(img, x, 30) !== 0) n++
      return n
    }
    // span 300: 22m→21px, 14m→13px, 4m→4px · span 1000: 22m→6px, 14m→4px, 4m→2px
    expect(widthAt(render(1, 300))).toBe(21)
    expect(widthAt(render(3, 300))).toBe(13)
    expect(widthAt(render(15, 300))).toBe(4)
    expect(widthAt(render(1, 1000))).toBe(6)
    expect(widthAt(render(3, 1000))).toBe(4)
    expect(widthAt(render(15, 1000))).toBe(2)
  })

  it('#55347 2-pass 케이싱 + 중앙선 — 바깥 경계(큰길 8·일반 6·골목 5) + 안쪽 노면(큰길 2·일반 1) 파내기, 넓은 큰길만 중앙 점선(5)', () => {
    const render = (classCode: number) => {
      const lines: RoadLine[] = [{ classCode: classCode as RoadLine['classCode'], points: [[CENTER.lat - 0.02, CENTER.lon], [CENTER.lat + 0.02, CENTER.lon]] }]
      const img = renderSketchGray4(buildSketchModel({ center: CENTER, lines, spanM: 300, headingDeg: null }))
      let lo = CX
      let hi = CX
      for (let x = CX - 25; x <= CX + 25; x++) if (pxAt(img, x, 30) !== 0) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
      const dashRows = (() => { let n = 0; for (let y = 10; y < 134; y++) if (pxAt(img, CX, y) === ROAD_CENTERLINE_V) n++; return n })()
      return { img, lo, hi, dashRows }
    }
    // 큰길(primary 14m → 13px): 케이싱 8 이 양쪽 가장자리 1px · 안쪽 노면 2 · 중앙 점선 5(4선/8공백)
    const major = render(3)
    expect(major.hi - major.lo + 1).toBe(13)
    expect(pxAt(major.img, major.lo, 30)).toBe(8)
    expect(pxAt(major.img, major.hi, 30)).toBe(8)
    expect(pxAt(major.img, major.lo + 1, 30)).toBe(2) // 안쪽 노면(파내기)
    expect(pxAt(major.img, major.hi - 1, 30)).toBe(2)
    expect(major.dashRows).toBeGreaterThan(30) // 점선 행 수(대략 4/12 비율)
    expect(major.dashRows).toBeLessThan(55)
    // 일반(tertiary 7m → 7px): 케이싱 6 · 안쪽 1 · 점선 없음(pxW < 10)
    const general = render(5)
    expect(general.hi - general.lo + 1).toBe(7)
    expect(pxAt(general.img, general.lo, 30)).toBe(6)
    expect(pxAt(general.img, general.hi, 30)).toBe(6)
    expect(pxAt(general.img, CX, 30)).toBe(1)
    expect(general.dashRows).toBe(0)
    // 램프·골목(link 15 = 4m → 4px): 케이싱 5 · 안쪽 1 (innerW 1.64 ≥ 1.2)
    const minor = render(15)
    expect(minor.hi - minor.lo + 1).toBe(4)
    expect(pxAt(minor.img, minor.lo, 30)).toBe(5)
    expect(pxAt(minor.img, minor.hi, 30)).toBe(5)
    expect(pxAt(minor.img, minor.lo + 1, 30)).toBe(1)
    expect(minor.dashRows).toBe(0)
    // spanM 1000 의 큰길(pxW 4.0 → innerW 1.8 → 2px) — 노면 파내기 유지, 점선은 없음
    const far = renderSketchGray4(buildSketchModel({ center: CENTER, lines: [{ classCode: 3, points: [[CENTER.lat - 0.05, CENTER.lon], [CENTER.lat + 0.05, CENTER.lon]] }], spanM: 1000, headingDeg: null }))
    let nonzero = 0
    for (let x = CX - 10; x <= CX + 10; x++) if (pxAt(far, x, 30) !== 0) nonzero++
    expect(nonzero).toBe(4)
    expect(pxAt(far, CX, 30)).toBe(2) // 안쪽 노면
  })

  it('#55347 교차로 2-pass — 같은 큰길끼리 교차할 때 내부에 케이싱 교차선이 남지 않고 노면이 매끈히 이어진다', () => {
    const lines: RoadLine[] = [
      { classCode: 3, points: [[CENTER.lat, CENTER.lon - 0.0012], [CENTER.lat, CENTER.lon + 0.0012]] }, // 가로
      { classCode: 3, points: [[CENTER.lat - 0.0012, CENTER.lon], [CENTER.lat + 0.0012, CENTER.lon]] }, // 세로
    ]
    const img = renderSketchGray4(buildSketchModel({ center: CENTER, lines, spanM: 300, headingDeg: null }))
    // 중심 내부(안쪽 노면 9×9)는 노면 2 또는 중앙 점선 5 뿐 — 밝은 케이싱 8 이 교차선처럼 남지 않는다
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const v = pxAt(img, CX + dx, CY + dy)
        expect([2, ROAD_CENTERLINE_V], `(${dx},${dy})=${v}`).toContain(v)
      }
    }
    // 바깥 경계(8)는 십자 실루엣 외곽(안쪽 노면 밴드 바깥)에만 남는다
    expect(pxAt(img, CX - 8, CY - 6)).toBe(8) // 가로 팔 위쪽 경계
    expect(pxAt(img, CX + 8, CY - 6)).toBe(8)
    expect(pxAt(img, CX - 8, CY + 6)).toBe(8) // 가로 팔 아래쪽 경계
    expect(pxAt(img, CX - 6, CY - 8)).toBe(8) // 세로 팔 왼쪽 경계
    expect(pxAt(img, CX + 6, CY - 8)).toBe(8)
    expect(pxAt(img, CX - 6, CY + 8)).toBe(8) // 세로 팔 오른쪽 경계
    // 십자 바깥(모서리)은 비어 있다
    expect(pxAt(img, CX - 8, CY - 8)).toBe(0)
    expect(pxAt(img, CX + 8, CY + 8)).toBe(0)
  })

  it('#55347 ahead — 밝기 15 · 두께 3px + 양옆 1px 검정 헤일로 + 쉐브론 절단(27px 간격) · passed 7·2px · nextTurn 링', () => {
    const m: SketchModel = {
      mode: 'roads', width: W, height: H, spanM: 300, mPerPx: 300 / W, lines: [], target: null, self: null,
      route: { passed: [[60, 40], [60, 100]], ahead: [[200, 40], [200, 100]], nextTurn: [240, 60] },
    }
    const img = renderSketchGray4(m)
    // ahead(세로 x=200, y=40..100) — y=48(쉐브론 밖) 가로 단면: 헤일로 198,202 · 밝기 15 199..201
    expect(pxAt(img, 198, 48)).toBe(0)
    expect(pxAt(img, 199, 48)).toBe(15)
    expect(pxAt(img, 200, 48)).toBe(15)
    expect(pxAt(img, 201, 48)).toBe(15)
    expect(pxAt(img, 202, 48)).toBe(0)
    // 쉐브론 절단 — 첫 18px 지점(꼭지 y=40+18+3=61), 27px 간격(다음 꼭지 y=88)
    expect(pxAt(img, 200, 61)).toBe(0) // 꼭지
    expect(pxAt(img, 199, 60)).toBe(0) // 왼팔
    expect(pxAt(img, 201, 60)).toBe(0) // 오른팔
    expect(pxAt(img, 200, 58)).toBe(15) // 절단 위는 그대로
    expect(pxAt(img, 200, 70)).toBe(15) // 절단 사이는 그대로
    expect(pxAt(img, 200, 88)).toBe(0) // 27px 뒤 다음 쉐브론 꼭지
    // passed(x=60) — 밝기 7 · 두께 2px
    expect(pxAt(img, 60, 60)).toBe(7)
    expect(pxAt(img, 61, 60)).toBe(7)
    expect(pxAt(img, 62, 60)).toBe(0)
    // nextTurn(240,60) — 검정 원 + 밝기 15 링
    expect(pxAt(img, 240, 60)).toBe(0)
    expect(pxAt(img, 240 - 3, 60)).toBe(15)
    expect(pxAt(img, 240 + 3, 60)).toBe(15)
    // ahead 가 굵어진 도로(큰길 13px: 케이싱 8·노면 2·점선 5)를 가로지를 때도 헤일로가 도로를 지운다
    const roadLines: RoadLine[] = [{ classCode: 3, points: [[CENTER.lat - 0.02, CENTER.lon], [CENTER.lat + 0.02, CENTER.lon]] }]
    const roadBase = buildSketchModel({ center: CENTER, lines: roadLines, spanM: 300, headingDeg: null })
    const m2: SketchModel = { ...roadBase, route: { passed: [], ahead: [[120, 60], [260, 60]], nextTurn: null } }
    const img2 = renderSketchGray4(m2)
    expect(pxAt(img2, 144, 57)).not.toBe(0) // ahead 밖 — 도로(노면 2/점선 5)
    expect(pxAt(img2, 144, 58)).toBe(0) // 헤일로(위) — 도로를 지웠다
    expect(pxAt(img2, 144, 59)).toBe(15)
    expect(pxAt(img2, 144, 60)).toBe(15)
    expect(pxAt(img2, 144, 61)).toBe(15)
    expect(pxAt(img2, 144, 62)).toBe(0) // 헤일로(아래)
    expect(pxAt(img2, 144, 63)).not.toBe(0) // ahead 밖 도로
  })

  it('#55221·#55226 우상단 원형 `N` 나침반 뱃지 — (266,22) r=13, 검정 배경 + 링 9 + 북쪽 침 15 + 남쪽 꼬리 6 + 5×5 픽셀 N', () => {
    const img = renderSketchGray4(baseModel({ headingDeg: null })) // northDeg 0
    expect([COMPASS_CX, COMPASS_CY, COMPASS_R]).toEqual([266, 22, 13])
    expect(pxAt(img, COMPASS_CX, COMPASS_CY)).not.toBe(0) // 침이 중심을 지난다
    expect(pxAt(img, COMPASS_CX, COMPASS_CY - 6)).toBe(15) // 북쪽 침
    expect(pxAt(img, COMPASS_CX, COMPASS_CY + 6)).toBe(6) // 남쪽 꼬리
    expect(pxAt(img, COMPASS_CX - 12, COMPASS_CY)).toBe(9) // 테두리 링
    expect(pxAt(img, COMPASS_CX + 12, COMPASS_CY)).toBe(9)
    expect(pxAt(img, COMPASS_CX - 3, COMPASS_CY - 12)).toBe(0) // N 백킹(검정 7×7)
    expect(pxAt(img, COMPASS_CX - 2, COMPASS_CY - 14)).toBe(15) // N 글자 왼쪽 위(264,8)
    expect(pxAt(img, COMPASS_CX + 2, COMPASS_CY - 14)).toBe(15) // N 글자 오른쪽 위(268,8)
    expect(pxAt(img, COMPASS_CX, COMPASS_CY - 12)).toBe(15) // N 가운데(266,10)
    // 뱃지 밖 1px 여유(검정) — (266,22-14) 위는 배경
    expect(pxAt(img, COMPASS_CX, COMPASS_CY - 15)).toBe(0)
  })

  it('1줄 범례 — 실제 기호(▲ heading-up / ◎ north-up)와 모드(굵은 선=경로)에 맞춰 5개 국어, 572px 이내·잘림 0', () => {
    expect(mapLegendText('ko', { arrow: true, route: false })).toBe('▲ 나 · [WC] 화장실')
    expect(mapLegendText('ko', { arrow: false, route: true })).toBe('◎ 나 · [WC] 화장실 · 굵은 선=경로')
    expect(mapLegendText('en', { arrow: true, route: true })).toBe('▲ You · [WC] Toilet · Bold=Route')
    for (const lang of SUPPORTED_LANGUAGES) {
      const l = glassesLanguage(lang)
      for (const arrow of [true, false]) {
        for (const route of [false, true]) {
          const s = mapLegendText(lang, { arrow, route })
          expect(textWidthPx(s), `${lang}/${arrow}/${route}: ${s}`).toBeLessThanOrEqual(572)
          expect(fitLinePx(s, 572), `${lang}/${arrow}/${route}`).toBe(s)
        }
        // 경로 모드 안내 줄: 출처 + 범례 ≤ 572 (두 provider 모두)
        for (const prov of ['routeAttributionOrs', 'routeAttributionTmap'] as const) {
          const combined = `${t(l, prov)} · ${mapLegendText(lang, { arrow, route: true })}`
          expect(textWidthPx(combined), `${lang}/${prov}: ${combined}`).toBeLessThanOrEqual(572)
          expect(fitLinePx(combined, 572)).toBe(combined)
        }
        // 직선 모드 안내 줄: 약도 고지 + 범례 ≤ 572 (도로 없음 변형 포함)
        for (const disc of ['sketchDisclaimer', 'sketchDisclaimerNoRoads'] as const) {
          const combined = `${t(l, disc)} · ${mapLegendText(lang, { arrow, route: false })}`
          expect(textWidthPx(combined), `${lang}/${disc}`).toBeLessThanOrEqual(572)
          expect(fitLinePx(combined, 572)).toBe(combined)
        }
      }
    }
  })

  it('플러그인 이동 화면 — 직선 범례(▲ 나 · [WC] 화장실)·경로 범례(굵은 선=경로) · heading 없으면 ◎ 로 자동 전환', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('약도 · 안내 아님 · ▲ 나 · [WC] 화장실')
    expect(s.plugin.snapshot().sketchAnchorKey).not.toBeNull()
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    await sleep(10)
    const bi = textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')
    expect(bi[1]).toBe('ORS · OSM 도보경로 · ▲ 나 · [WC] 화장실 · 굵은 선=경로 · 2.5D')
    expect(bi[1].length).toBeGreaterThan(0)
    expectValidPage(s.plugin)
    // heading 이 없는 기기(north-up) → ◎ 기호로 범례 자동 전환(가짜 방향 표시 없음)
    const s2 = await setup({ initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, timestamp: NOW0 }) })
    await toMove(s2.plugin)
    expect(textOf(s2.plugin.buildSpec(), 'bodyInfo')).toContain('약도 · 안내 아님 · ◎ 나 · [WC] 화장실')
    expect((s2.plugin as any).sketch?.headingDeg).toBeNull()
  })
})
