/**
 * v0.7.0 회귀 테스트 — 내비게이션 엔진 5단 분리 통합
 *  - ⑥ RouteTracker: 순방향 탐색 창(평행 구간 점프 방지) · 후퇴 보류/확인 · provider/폴리라인 거리 비율 보정(종점 0)
 *  - ③ fix 당 tracker.update 정확히 1회 · O-1 경로 약도 재전송 차단 · 도로선 회전 재요청 0회
 *  - ① single-flight · ①②③④⑤ 결합 흐름(직선 78→76→74, 재탐색 없음·API 0회)
 *  - 추가 지시(#54945): 경로 탐색 중(요청 중/재탐색 중) 하단 힌트에 더블탭 뒤로가기 표시(5개 국어) +
 *    탐색 중 더블탭 → 상세 복귀·진행 중 경로 요청 취소(늦은 결과 무시)
 */
import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { RouteTracker } from '../src/core/routing/tracker.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { haversineM } from '../src/core/geo.ts'
import { CID, ToiletGlassesPlugin, toPagePayload, toSdkPage, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import { glassesLanguage, t } from '../src/i18n/index.ts'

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
    async getAppLocation(o?: unknown) { calls.getAppLocation.push(o); return withAcc(locResponse) },
    async startAppLocationUpdates(o?: unknown) { calls.startUpdates.push(o); return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, emit: (ev: any) => listeners.forEach((l) => l(ev)), loc: (l: any) => locCb?.(withAcc(l)), setLocResponse: (l: any) => { locResponse = withAcc(l) } }
}

const F1_COORD = offset(BASE.lat, BASE.lon, 78, 0)
const F1: DisplayFacility = {
  id: 'osm:n1', name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
  wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'], source_updated_at: null, location_confidence: 0.9,
  layer: 'odbl', lat: F1_COORD[1], lon: F1_COORD[0],
} as DisplayFacility
const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon], [BASE.lat, BASE.lon + 0.002]] }]

/** 동쪽 직선 3구간 가상 도보 경로 */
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
  roads?: RoadLine[] | null
  routeImpl?: (req: RouteRequest) => Promise<RouteResult>
  roadsImpl?: (lat: number, lon: number, o?: { spanM?: number; signal?: AbortSignal }) => Promise<RoadLine[] | null>
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const calls: RouteRequest[] = []
  const routeCalls: Array<{ req: RouteRequest; signal: AbortSignal }> = []
  const impl = opts.routeImpl ?? (async (req: RouteRequest) => eastRoute(req))
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: id === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
    fetchRoute: (req, signal) => { routeCalls.push({ req, signal }); return impl(req) },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now, cacheOriginRadiusM: 0, cacheTtlMs: 0, minIntervalMs: 30_000 })
  const fb = fakeBridge()
  const roadLoads: Array<{ lat: number; lon: number; spanM?: number }> = []
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: (lat, lon, o) => {
      roadLoads.push({ lat, lon, spanM: o?.spanM })
      if (opts.roadsImpl) return opts.roadsImpl(lat, lon, o)
      return Promise.resolve(opts.roads === undefined ? ROADS : opts.roads)
    },
    lang: opts.lang ?? 'ko', now, unlockDelayMs: 1, imageMinIntervalMs: 0,
    routingSettings: store, routingManager: manager,
    flags: { inputReliabilityV3: false },
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, store, manager, calls, routeCalls, roadLoads,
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
const imageCount = (fb: ReturnType<typeof fakeBridge>, id: number) => fb.calls.image.filter((x) => x.containerID === id).length
function expectValidPage(plugin: ToiletGlassesPlugin): void {
  expect(validateEvenHubPageContainer(toPagePayload(toSdkPage(plugin.buildSpec())))).toEqual({ valid: true })
}

describe('v0.7.0 RouteTracker — 순방향 창·후퇴 확인·거리 비율 보정', () => {
  it('순방향 탐색 창 — 앞으로 25m 를 넘는 평행 구간(먼 구간)으로 점프하지 않는다', () => {
    // 동 100m → 북 50m → 서 100m (평행 구간이 50m 위에 겹친다)
    const P0 = ll(0, 0), P1 = ll(100, 0), P2 = ll(100, 50), P3 = ll(0, 50)
    const route: RouteResult = {
      provider: 'ors', distance: 250, duration: 200, polyline: [P0, P1, P2, P3],
      steps: [
        { distance: 100, duration: 80, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
        { distance: 50, duration: 40, maneuverType: 'left', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 1 },
        { distance: 100, duration: 80, maneuverType: 'left', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 2 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 3 },
      ],
      fetchedAt: 1, origin: P0, destination: P3, attribution: 'ORS · OSM 도보경로',
    }
    const t = RouteTracker.fromRoute(route)
    // 출발 후 20m 지점(동 20, 북 0)에서 확립
    const first = t.update({ lat: ll(20, 0)[1], lon: ll(20, 0)[0], accuracy: 8 }, 1000)
    expect(first.alongM).toBeCloseTo(20, 0)
    // 같은 지점에서 50m 북쪽(서쪽 평행 구간 위, along ≈ 210)에 해당하는 위치가 들어와도 창 안(±)에서 찾는다
    const ghost = t.update({ lat: ll(20, 50)[1], lon: ll(20, 50)[0], accuracy: 8 }, 2000)
    expect(ghost.alongM).toBeLessThan(60) // 먼 구간(≈210m)으로 점프하지 않음
  })

  it('후퇴 1~3m 보류 / 3~8m 는 후속 3 fix 확인 후 반영(강제 단조 감소 없음)', () => {
    const route: RouteResult = {
      provider: 'ors', distance: 100, duration: 80, polyline: [ll(0, 0), ll(50, 0), ll(100, 0)],
      steps: [
        { distance: 100, duration: 80, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 2 },
      ],
      fetchedAt: 1, origin: ll(0, 0), destination: ll(100, 0), attribution: 'x',
    }
    const t = RouteTracker.fromRoute(route)
    t.update({ lat: ll(40, 0)[1], lon: ll(40, 0)[0], accuracy: 5 }, 1000)
    // 2m 후퇴(38m) — 보류
    const b1 = t.update({ lat: ll(38, 0)[1], lon: ll(38, 0)[0], accuracy: 5 }, 2000)
    expect(b1.alongM).toBeCloseTo(40, 0)
    // 5m 후퇴(35m) — 3 fix 확인 전까지 보류
    const b2 = t.update({ lat: ll(35, 0)[1], lon: ll(35, 0)[0], accuracy: 5 }, 3000)
    expect(b2.alongM).toBeCloseTo(40, 0)
    const b3 = t.update({ lat: ll(35, 0)[1], lon: ll(35, 0)[0], accuracy: 5 }, 4000)
    expect(b3.alongM).toBeCloseTo(40, 0)
    const b4 = t.update({ lat: ll(35, 0)[1], lon: ll(35, 0)[0], accuracy: 5 }, 5000)
    expect(b4.alongM).toBeCloseTo(35, 0) // 세 번째 확인 fix 에서 후퇴 반영
  })

  it('provider 거리(150m) vs 폴리라인 누적거리(120m) 비율 보정 — 종점에 도달하면 남은 거리가 0', () => {
    const route: RouteResult = {
      provider: 'ors', distance: 150, duration: 120, polyline: [ll(0, 0), ll(60, 0), ll(120, 0)],
      steps: [
        { distance: 120, duration: 100, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 2 },
      ],
      fetchedAt: 1, origin: ll(0, 0), destination: ll(120, 0), attribution: 'x',
    }
    const t = RouteTracker.fromRoute(route)
    const start = t.update({ lat: ll(0, 0)[1], lon: ll(0, 0)[0], accuracy: 5 }, 1000)
    expect(start.remainingM).toBeCloseTo(150, 0)
    expect(start.geometryTotalM).toBeCloseTo(120, 0)
    // 중간(폴리라인 60m) → 비율 50% → 남은 75m
    const mid = t.update({ lat: ll(60, 0)[1], lon: ll(60, 0)[0], accuracy: 5 }, 2000)
    expect(mid.remainingM).toBeCloseTo(75, 0)
    // 종점(폴리라인 120m) → 남은 0 (예전 totalM=max(provider,geometry) 처럼 30m 가 남지 않는다)
    const end = t.update({ lat: ll(120, 0)[1], lon: ll(120, 0)[0], accuracy: 5 }, 3000)
    expect(end.remainingM).toBe(0)
  })

  it('도착 해제 히스테리시스 — arrived 후 32m 를 넘어야 풀린다', () => {
    const route: RouteResult = {
      provider: 'ors', distance: 100, duration: 80, polyline: [ll(0, 0), ll(100, 0)],
      steps: [
        { distance: 100, duration: 80, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 1 },
      ],
      fetchedAt: 1, origin: ll(0, 0), destination: ll(100, 0), attribution: 'x',
    }
    const t = RouteTracker.fromRoute(route)
    t.update({ lat: ll(85, 0)[1], lon: ll(85, 0)[0], accuracy: 5 }, 1000)
    expect(t.update({ lat: ll(85, 0)[1], lon: ll(85, 0)[0], accuracy: 5 }, 2000).arrived).toBe(true)
    // 25m 남음(>20 이지만 <32) → arrived 유지
    expect(t.update({ lat: ll(75, 0)[1], lon: ll(75, 0)[0], accuracy: 5 }, 3000).arrived).toBe(true)
    // 35m 남음(>32) → 해제
    expect(t.update({ lat: ll(65, 0)[1], lon: ll(65, 0)[0], accuracy: 5 }, 4000).arrived).toBe(false)
  })
})

describe('v0.7.0 플러그인 통합 — fix 당 1회 · O-1 · 도로 재요청 0회', () => {
  it('경로 모드 — fix 당 tracker.update 정확히 1회, v1.0.0 3m·3초 티어로 약도 갱신(1°/5m 토큰 없음 · O-1) · 도로 재요청 0회', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.routeCalls).toHaveLength(1)
    const tracker = (s.plugin as any).routeTracker as RouteTracker
    const orig = tracker.update.bind(tracker)
    let updates = 0
    tracker.update = ((...args: Parameters<RouteTracker['update']>) => { updates++; return orig(...args) }) as any

    const sketches0 = imageCount(s.fb, CID.sketch)
    const roads0 = s.roadLoads.length
    const dials0 = imageCount(s.fb, CID.dial)
    const upgrades0 = s.fb.calls.upgrade.length
    const nextTurn0 = s.plugin.snapshot().displayedNextTurnM!
    expect(nextTurn0).toBe(80)

    // 2m 씩 전진 + 1° 씩 heading 흔들림 — 표시 남은 거리(2m 단계) 글자는 즉시 갱신,
    // 약도는 v1.0.0(#1 adaptiveSketch) 기준(3m 이동 · 3초 티어)을 넘은 3번째 fix(t=3,000ms·6m)에서 1장 갱신된다
    for (let i = 1; i <= 3; i++) {
      s.advance(1000)
      const p = eastPoint(i * 2)
      s.fb.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90 + i, timestamp: s.nowMs() })
      await sleep(20)
    }
    expect(updates).toBe(3) // fix 수 = tracker.update 횟수
    expect(s.plugin.snapshot().displayedRemainingM!).toBeLessThan(78)
    expect(s.fb.calls.upgrade.length).toBeGreaterThan(upgrades0) // bodyInfo 남은 거리 글자 갱신
    // v1.0.0(#1) 3m 기준 — 4m 지점에서 기준점이 한 번 옮겨졌지만 같은 1e-4 셀(≈9m)이라 약도 키는 그대로(재전송 0)
    // v1.2.0 — 2 m/s 보행은 빠른 걸음(≥1.9 m/s) → PRECISION 전환: 모드 토큰이 키에 들어가 예약 티어(3초) 1장이 새 모드로 그려진다(추가 프레임 0)
    expect(imageCount(s.fb, CID.sketch)).toBeLessThanOrEqual(sketches0 + 1)
    expect(s.roadLoads.length).toBe(roads0)

    // 12m 전진 — 다음 회전 거리 표시(단계형: 30~100m 5m 단위 → 66m → 65m)가 바뀌어 다이얼 재전송, 약도도 갱신(3m 기준 · 새 셀)
    for (let i = 4; i <= 6; i++) {
      s.advance(1000)
      const p = eastPoint(i * 2)
      s.fb.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90 + i, timestamp: s.nowMs() })
      await sleep(20)
    }
    expect(updates).toBe(6)
    expect(s.plugin.snapshot().displayedNextTurnM!).toBe(65)
    expect(imageCount(s.fb, CID.dial)).toBeGreaterThan(dials0)
    expect(imageCount(s.fb, CID.sketch)).toBeGreaterThan(sketches0)
    // 도로선 재요청 0회(같은 커버리지)
    expect(s.roadLoads.length).toBe(roads0)
    // 도로선 재요청 0회(같은 커버리지)
    expect(s.roadLoads.length).toBe(roads0)

    // 15° 이상 회전 — 약도는 다시 그려지지만 도로선 요청은 그대로 0회(roadDataKey 에 heading 없음)
    const sketches1 = imageCount(s.fb, CID.sketch)
    for (let i = 0; i < 4; i++) {
      s.fb.loc({ ...eastPoint(12), heading: 130, timestamp: s.nowMs() })
      await sleep(15)
    }
    expect(updates).toBe(6 + 4)
    expect(imageCount(s.fb, CID.sketch)).toBeGreaterThan(sketches1)
    expect(s.roadLoads.length).toBe(roads0)
    expectValidPage(s.plugin)
  })

  it('직선 모드 — 위치 갱신마다 표시 거리·다이얼·진행 막대가 같은 스냅샷 값을 쓰고 외부 API 호출은 0', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(s.plugin.snapshot().displayedDistanceM).toBe(78)
    s.advance(1000)
    s.fb.loc({ ...eastPoint(3), heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    const disp = s.plugin.snapshot().displayedDistanceM!
    expect(disp).toBe(76)
    expect((s.plugin as any).dialModel.distanceText).toBe('76m')
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toBe('직선 방향\n이동 중')
    expect(s.calls).toHaveLength(0)
  })
})

describe('v0.7.0 추가 지시(#54945) — 경로 탐색 중 더블탭 뒤로가기 표시', () => {
  it('5개 국어 hintMoveRequesting 에 뒤로가기 힌트가 있고, 572px 안에 들어가며 기존 더블탭 용어와 일관된다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const) {
      const l = glassesLanguage(lang)
      const hint = t(l, 'hintMoveRequesting')
      const detail = t(l, 'hintDetail')
      const marker = detail.split('·')[1]?.trim() ?? '' // 기존 더블탭 뒤로가기 문구(예: `더블탭: 뒤로`)
      expect(marker.length).toBeGreaterThan(0)
      expect(hint, `${lang}: ${hint}`).toContain(marker)
      expect(textWidthPx(hint), `${lang} width ${hint}`).toBeLessThanOrEqual(572)
      expect(fitLinePx(hint, 572), `${lang} truncation`).toBe(hint)
    }
    expect(t('ko', 'hintMoveRequesting')).toBe('경로 요청 중 · 더블탭: 뒤로')
    expect(t('en', 'hintMoveRequesting')).toBe('Routing… · Double-tap: back')
    expect(t('ja', 'hintMoveRequesting')).toBe('ルート取得中 · ダブルタップ: 戻る')
    expect(t('zh-Hans', 'hintMoveRequesting')).toBe('正在请求路线 · 双击: 返回')
    expect(t('zh-Hant', 'hintMoveRequesting')).toBe('正在請求路線 · 雙擊: 返回')
  })

  it('v0.7.0 상태 문구 5개 국어 — 위치 보정 중 · 위치 약함 · 잠시 멈춤 · 자동 재탐색(findingRoute 제거)', () => {
    const keys = ['locating', 'weakGps', 'paused', 'autoReroute'] as const // v0.7.1 F-06 — 미사용 findingRoute 제거
    for (const lang of ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const) {
      const l = glassesLanguage(lang)
      for (const k of keys) {
        const s = t(l, k)
        expect(s.length, `${lang}/${k}`).toBeGreaterThan(0)
        expect(textWidthPx(s), `${lang}/${k} width`).toBeLessThanOrEqual(156)
      }
    }
    expect(t('ko', 'locating')).toBe('위치 보정 중')
    expect(t('ko', 'weakGps')).toBe('위치 약함')
    expect(t('ko', 'paused')).toBe('잠시 멈춤')
  })

  it('경로 요청 중 화면(직선 위 요청·경로 재탐색)의 하단 힌트에 더블탭 뒤로가기가 보인다', async () => {
    let release!: (r: RouteResult) => void
    let first = true
    const s = await setup({
      routeImpl: (req) => {
        if (first) {
          first = false
          return new Promise<RouteResult>((resolve) => { release = () => resolve(eastRoute(req)) })
        }
        return Promise.resolve(eastRoute(req))
      },
    })
    await toMove(s.plugin)
    const p = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(5)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'hintMove')).toBe('경로 요청 중 · 더블탭: 뒤로')
    expectValidPage(s.plugin)

    // 더블탭 → 탐색 중단 없이 상세로 복귀, 진행 중 경로 요청은 취소·늦은 결과 무시
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')
    // 늦게 도착한 경로 결과는 화면·상태를 바꾸지 않는다
    release(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.routeCalls[0].signal.aborted).toBe(true)

    // 다시 이동 화면에 들어가 새 요청(쿨다운 30초 뒤)을 하면 정상적으로 경로가 잡힌다
    await toMove(s.plugin)
    s.advance(31_000)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.plugin.snapshot().moveMode).toBe('route')
  })

  it('경로 재탐색 중(경로 화면 위)에도 하단 힌트에 더블탭 뒤로가기가 보이고, 더블탭으로 상세 복귀한다', async () => {
    let releaseReroute!: (r: RouteResult) => void
    let n = 0
    const s = await setup({
      routeImpl: (req) => {
        n++
        if (n === 1) return Promise.resolve(eastRoute(req))
        return new Promise<RouteResult>((resolve) => { releaseReroute = () => resolve(eastRoute(req)) })
      },
    })
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    // 화면 잠금(실시간) 해제 + 쿨다운 30초 경과 뒤 재탐색
    for (let i = 0; i < 80 && s.plugin.snapshot().locked; i++) await sleep(20)
    s.advance(31_000)
    await sleep(15)
    const p = s.plugin.handleEvent({ menuItemClickEvent: { itemID: 2 } })
    await sleep(30)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    const spec = s.plugin.buildSpec()
    // v0.9.1 — 재탐색 중 힌트: `재탐색 중 · 더블탭: 뒤로`(5개 국어)
    expect(textOf(spec, 'hintMove')).toBe('재탐색 중 · 더블탭: 뒤로')
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n재탐색 중…')
    expectValidPage(s.plugin)
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('back')
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    // v0.7.1 F-01 — 요청만 취소되고 기존 활성 경로는 유지된다
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    releaseReroute(eastRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    expect(await p).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
  })
})
