/**
 * v0.6.5 회귀 테스트 — 이동 중 실시간 거리 갱신.
 *
 * 사용자 제보: "재탐색 안 누르면 이동할 때 거리 표기가 실시간으로 안 바뀐다 — 78m 남았으면 앞으로 가면 줄어야지"
 *  - route 모드: routeRenderKey 버킷 10m → 2m(100m 미만)/5m(100m 이상) → 3m 전진마다 남은 거리·다이얼이 줄어든다(API 0회 추가, 재탐색 없음)
 *  - straight 모드: 2m 단위 직선 거리 다이얼·텍스트 갱신(약도·도로선은 기존 8m/centerKey 기준 유지)
 *  - 이동 화면 백업 폴링(getAppLocation): 푸시가 2초 이상 끊기면 2초 뒤 1회 호출, 정상 1초 푸시 중엔 중복 호출 없음,
 *    goBack/stop 하면 완전히 정지
 *  - 위치 스트림 구독 옵션: intervalMs 1000 · distanceFilter 2
 *  - openMove · 재탐색: 최신 위치를 먼저 시도(실패/null 이면 기존 위치 유지)
 */
import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { haversineM } from '../src/core/geo.ts'
import {
  CID,
  ToiletGlassesPlugin,
  liveDistanceBucket,
  toPagePayload,
  toSdkPage,
  type GlassesBridgeLike,
  type PageSpec,
} from '../src/glasses/plugin.ts'
import {
  LOCATION_DISTANCE_FILTER_M,
  LOCATION_UPDATE_INTERVAL_MS,
  MOVE_LIVE_BUCKET_FAR_M,
  MOVE_LIVE_BUCKET_NEAR_M,
  MOVE_LOCATION_POLL_MS,
  MOVE_LOCATION_STALE_MS,
} from '../src/config.ts'

const NOW0 = new Date('2026-12-28T17:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 } // 부산역
const CLICK = 0
const DOUBLE = 3

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  const la = lat + northM / 110540
  const lo = lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320)
  return [lo, la]
}

/** BASE 기준 동쪽 eastM 지점의 좌표 */
function east(eastM: number): { latitude: number; longitude: number } {
  const c = offset(BASE.lat, BASE.lon, eastM, 0)
  return { latitude: c[1], longitude: c[0] }
}

// 시설은 BASE 동쪽 78m — 사용자 제보의 "78m"
const F1_COORD = offset(BASE.lat, BASE.lon, 78, 0)
const F1: DisplayFacility = {
  id: 'osm:n1', name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
  wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'], source_updated_at: null, location_confidence: 0.9,
  layer: 'odbl', lat: F1_COORD[1], lon: F1_COORD[0],
} as DisplayFacility

const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon], [BASE.lat, BASE.lon + 0.002]] }]

/** 요청 출발지(동쪽으로 78m 전방 시설)까지 동쪽 직선 3구간 가상 도보 경로 — 남은 거리 78m·예상 60초 */
function eastRoute(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const lon0 = req.origin[0]
  const lat0 = req.origin[1]
  const lon3 = req.destination[0]
  const lat3 = req.destination[1]
  const p0 = req.origin as Coord
  const p1: Coord = [lon0 + (lon3 - lon0) / 3, lat0 + (lat3 - lat0) / 3]
  const p2: Coord = [lon0 + ((lon3 - lon0) * 2) / 3, lat0 + ((lat3 - lat0) * 2) / 3]
  const p3 = req.destination as Coord
  const distance = haversineM(lat0, lon0, lat3, lon3)
  const duration = Math.round(distance)
  return {
    provider,
    distance,
    duration,
    polyline: [p0, p1, p2, p3],
    steps: [
      { distance, duration, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0, location: p0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착 · 주변 확인', en: 'Arrived · look around', ja: '到着 · 周りを確認', 'zh-Hans': 'Arrived', 'zh-Hant': 'Arrived' }, geometryIndex: 3, location: p3 },
    ],
    fetchedAt: 1,
    origin: req.origin,
    destination: req.destination,
    attribution: provider === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
  }
}

function fakeBridge(opts: { locResponse?: any } = {}) {
  const calls = {
    create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[],
    getAppLocation: [] as any[], startUpdates: [] as any[],
  }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  let locResponse: any = opts.locResponse ?? null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) {
      calls.create.push(c)
      return 0
    },
    async rebuildPageContainer(c: unknown) {
      calls.rebuild.push(c)
      return true
    },
    async textContainerUpgrade(c: unknown) {
      calls.upgrade.push(c)
      return true
    },
    async updateImageRawData(d: unknown) {
      calls.image.push(d)
      return 0
    },
    onEvenHubEvent(cb: (e: any) => void) {
      listeners.push(cb)
      return () => {
        const i = listeners.indexOf(cb)
        if (i >= 0) listeners.splice(i, 1)
      }
    },
    async shutDownPageContainer() {
      return true
    },
    async getAppLocation(options?: unknown) {
      calls.getAppLocation.push(options)
      return withAcc(locResponse)
    },
    async startAppLocationUpdates(options?: unknown) {
      calls.startUpdates.push(options)
      return true
    },
    async stopAppLocationUpdates() {
      return true
    },
    onAppLocationChanged(cb: (l: any) => void) {
      locCb = cb
      return () => {
        locCb = null
      }
    },
  }
  return {
    bridge,
    calls,
    emit: (ev: any) => listeners.forEach((l) => l(ev)),
    loc: (l: any) => locCb?.(withAcc(l)),
    setLocResponse: (l: any) => {
      locResponse = withAcc(l)
    },
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** v0.9.1 — OS 컨텍스트 메뉴 선택(itemID) — 경로 재탐색은 메뉴 2번에서만 */
async function pickMenu(plugin: any, id: number) {
  await sleep(5)
  return plugin.handleEvent({ menuItemClickEvent: { itemID: id } })
}
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

interface SetupOpts {
  lang?: string
  provider?: ProviderId
  key?: string | null
  consent?: boolean
  initialLocation?: any
  routeImpl?: (req: RouteRequest, signal: AbortSignal, key: string) => Promise<RouteResult>
  roads?: RoadLine[] | null
  moveLocationPollMs?: number
  moveLocationStaleMs?: number
  imageMinIntervalMs?: number
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  const provider = opts.provider ?? 'ors'
  await store.setProvider(provider)
  if (opts.key !== null) await store.setKey(provider, opts.key ?? 'eyTESTKEY1234567890')
  if (opts.consent !== false) await store.setConsent()

  const calls: Array<{ req: RouteRequest; key: string; signal: AbortSignal; provider: ProviderId }> = []
  const impl = opts.routeImpl ?? (async (req: RouteRequest) => eastRoute(req, provider))
  const mk = (id: ProviderId): RoutingProvider => ({
    id,
    attribution: id === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
    fetchRoute: (req, signal, key) => {
      calls.push({ req, key, signal, provider: id })
      return impl(req, signal, key)
    },
  })
  const manager = new RoutingManager({
    settings: store,
    providers: { ors: mk('ors'), tmap: mk('tmap') },
    now,
    // 테스트에서는 1m 라도 출발지가 바뀌면 새 경로 요청으로 본다(재탐색 출발지 좌표 검증)
    cacheOriginRadiusM: 0,
  })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc(opts.initialLocation ?? { latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => (opts.roads === undefined ? ROADS : opts.roads),
    lang: opts.lang ?? 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: opts.imageMinIntervalMs ?? 0,
    routingSettings: store,
    routingManager: manager,
    ...(opts.moveLocationPollMs != null ? { moveLocationPollMs: opts.moveLocationPollMs } : {}),
    ...(opts.moveLocationStaleMs != null ? { moveLocationStaleMs: opts.moveLocationStaleMs } : {}),
  })
  await plugin.start()
  await sleep(5)
  return {
    fb,
    plugin,
    store,
    manager,
    calls,
    advance(ms: number) {
      nowMs += ms
    },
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

function expectValidPage(plugin: ToiletGlassesPlugin): void {
  const spec = plugin.buildSpec()
  const page = toSdkPage(spec)
  expect(validateEvenHubPageContainer(toPagePayload(page))).toEqual({ valid: true })
}

describe('v0.6.5 실시간 거리 버킷 · 위치 스트림 옵션', () => {
  it('liveDistanceBucket — 100m 미만은 2m, 100m 이상은 5m 버킷', () => {
    expect(MOVE_LIVE_BUCKET_NEAR_M).toBe(2)
    expect(MOVE_LIVE_BUCKET_FAR_M).toBe(5)
    expect(liveDistanceBucket(78)).toBe(39)
    expect(liveDistanceBucket(76)).toBe(38)
    expect(liveDistanceBucket(75)).toBe(38)
    expect(liveDistanceBucket(74)).toBe(37)
    expect(liveDistanceBucket(99)).toBe(50)
    expect(liveDistanceBucket(100)).toBe(20)
    expect(liveDistanceBucket(105)).toBe(21)
    expect(liveDistanceBucket(1000)).toBe(200)
    expect(liveDistanceBucket(Number.NaN)).toBe(0)
    expect(MOVE_LOCATION_POLL_MS).toBe(2000)
    expect(MOVE_LOCATION_STALE_MS).toBe(2000)
  })

  it('startAppLocationUpdates 옵션 — intervalMs 1000 · distanceFilter 2 (기존 5m → 2m)', async () => {
    const s = await setup()
    expect(LOCATION_UPDATE_INTERVAL_MS).toBe(1000)
    expect(LOCATION_DISTANCE_FILTER_M).toBe(2)
    expect(s.fb.calls.startUpdates.length).toBeGreaterThanOrEqual(1)
    expect(s.fb.calls.startUpdates[0]).toMatchObject({ intervalMs: 1000, distanceFilter: 2 })
  })
})

describe('v0.7.0 route 모드 — 재탐색 없이 3m 전진할 때마다 표시 남은 거리·다음 회전 거리가 줄어든다', () => {
  it('78m → 76m → 72m: bodyInfo 표시 남은 거리·다이얼(단계형 v1.0.0 5m 다음 회전 거리, dirDist 와 같은 값)이 갱신되고 외부 도보 API 호출은 추가 0회', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveMode).toBe('route')

    let spec = s.plugin.buildSpec()
    // v0.7.0 — 표시 남은 거리(2m 단계)와 다음 회전 거리(10m 단위·다이얼과 dirDist 공유)를 분리해서 표시한다
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('남은 78m · 약 1분')
    expect(textOf(spec, 'dirDist')).toBe('80m 후')
    expect((s.plugin as any).dialModel.distanceText).toBe('80m')
    expectValidPage(s.plugin)

    // 3m 전진 — 적응형 EMA(미제공 accuracy α 0.65) 추정으로 남은 거리 76m
    s.advance(1000)
    const p3 = east(3)
    s.fb.loc({ latitude: p3.latitude, longitude: p3.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().routeRemainingM).toBeCloseTo(76, 0)
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('남은 76m · 약 1분')
    // v1.0.0(#8) 단계형 — 30~100m 는 5m 단위: 78−3 = 75m
    expect((s.plugin as any).dialModel.distanceText).toBe('75m')
    expect(textOf(spec, 'dirDist')).toBe('75m 후') // 다이얼 숫자와 같은 값 공유
    expect(s.calls).toHaveLength(1) // 재탐색 없음 — 외부 API 호출 0회 추가
    expect(s.plugin.snapshot().routeStatus).toBe('active')

    // 3m 더 전진(6m) — 다음 회전 거리 원시 72m(5m 단위 70m)지만 다이얼 cadence(1,500ms) 안이라 표시는 75m 유지
    s.advance(1000)
    const p6 = east(6)
    s.fb.loc({ latitude: p6.latitude, longitude: p6.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().routeRemainingM).toBeCloseTo(73, 0)
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('남은 72m · 약 1분')
    expect((s.plugin as any).dialModel.distanceText).toBe('75m')
    expect(textOf(spec, 'dirDist')).toBe('75m 후')
    // 1초 더 — cadence 가 지나면(v1.0.0 단계형 5m) 다음 회전 거리 표시가 70m 로 줄어든다
    s.advance(1000)
    const p9 = east(9)
    s.fb.loc({ latitude: p9.latitude, longitude: p9.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    spec = s.plugin.buildSpec()
    expect((s.plugin as any).dialModel.distanceText).toBe('70m')
    expect(textOf(spec, 'dirDist')).toBe('70m 후')
    expect(s.calls).toHaveLength(1)
    // 이동 중 전체 rebuild 없이 텍스트 업그레이드로만 갱신됐다
    const rebuilds = s.fb.calls.rebuild.length
    await sleep(1)
    expect(s.fb.calls.rebuild.length).toBe(rebuilds)
    expectValidPage(s.plugin)
  })

  it('100m 이상 구간은 5m 버킷(외부 API 0회) — 5m 전진하면 남은 거리·다이얼이 줄어든다', async () => {
    // 시설을 BASE 동쪽 120m 로 두고 5m 씩 전진
    const farCoord = offset(BASE.lat, BASE.lon, 120, 0)
    const farFacility: DisplayFacility = { ...F1, id: 'osm:far', lat: farCoord[1], lon: farCoord[0] }
    let nowMs = NOW0
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date(nowMs) })
    await store.load()
    await store.setProvider('ors')
    await store.setKey('ors', 'eyTESTKEY1234567890')
    await store.setConsent()
    const calls: RouteRequest[] = []
    const mk = (id: ProviderId): RoutingProvider => ({
      id,
      attribution: 'ORS · OSM 도보경로',
      fetchRoute: async (req) => {
        calls.push(req)
        return eastRoute(req, id)
      },
    })
    const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now: () => new Date(nowMs) })
    const fb = fakeBridge()
    const plugin = new ToiletGlassesPlugin({
      bridge: fb.bridge,
      initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 90, timestamp: NOW0 }),
      loadFacilities: async () => ({ facilities: [farFacility], region: 'kr', regions: ['kr'] }),
      loadRoadLines: async () => ROADS,
      lang: 'ko',
      now: () => new Date(nowMs),
      unlockDelayMs: 1,
      imageMinIntervalMs: 0,
      routingSettings: store,
      routingManager: manager,
    })
    await plugin.start()
    await sleep(5)
    await toMove(plugin)
    expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(calls).toHaveLength(1)
    expect(textOf(plugin.buildSpec(), 'bodyInfo').split('\n')[0]).toBe('남은 120m · 약 2분')
    expect((plugin as any).dialModel.distanceText).toBe('120m')

    nowMs += 1000
    const p5 = east(5)
    fb.loc({ latitude: p5.latitude, longitude: p5.longitude, heading: 90, timestamp: nowMs })
    await sleep(20)
    expect(textOf(plugin.buildSpec(), 'bodyInfo').split('\n')[0]).toBe('남은 115m · 약 2분')
    // v0.7.0 — 다이얼은 다음 회전 거리(10m 단위 표시값)를 dirDist 와 공유한다: 116.75m → 120m 구간
    expect((plugin as any).dialModel.distanceText).toBe('120m')
    expect(textOf(plugin.buildSpec(), 'dirDist')).toBe('120m 후')
    expect(plugin.snapshot().displayedRemainingM).toBe(115)
    expect(calls).toHaveLength(1)
  })
})

describe('v0.6.5 straight 모드 — 2m 단위로 다이얼 거리·텍스트가 바로 줄어든다', () => {
  it('78m → 75m → 72m: 재탐색 없이 다이얼 숫자·진행 막대가 줄고 외부 API 호출은 0회', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(s.plugin.snapshot().moveMode).toBe('straight')

    let spec = s.plugin.buildSpec()
    expect((s.plugin as any).dialModel.distanceText).toBe('78m')
    expect(textOf(spec, 'bodyInfo')).toMatch(/도착까지 █{20}▁{0}/)
    const upgrades0 = s.fb.calls.upgrade.length
    const sketches0 = s.fb.calls.image.filter((x) => x.containerID === CID.sketch).length

    // 3m 전진 — 적응형 EMA(α 0.65) 추정 거리 76m(2m 표시 단계)
    s.advance(1000)
    const p3 = east(3)
    s.fb.loc({ latitude: p3.latitude, longitude: p3.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    spec = s.plugin.buildSpec()
    expect((s.plugin as any).dialModel.distanceText).toBe('76m')
    expect(s.plugin.snapshot().displayedDistanceM).toBe(76)
    // 진행 막대는 아직 20/20 칸 그대로(76/77.9 = 0.975 → 20칸) — 글자 변화 없이 다이얼만 갱신된다
    expect(s.calls).toHaveLength(0) // 도보 경로 API 요청 없음(재탐색 없음)
    // 3m 미만(같은 셀)이라 약도는 다시 만들지 않는다 — v1.0.0(#1) 기준 3m
    expect(s.fb.calls.image.filter((x) => x.containerID === CID.sketch).length).toBe(sketches0)

    // 3m 더 → 72m (진행 막대 19/20 — v0.7.1 α 0.72)
    s.advance(1000)
    const p6 = east(6)
    s.fb.loc({ latitude: p6.latitude, longitude: p6.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    spec = s.plugin.buildSpec()
    expect((s.plugin as any).dialModel.distanceText).toBe('72m')
    expect(textOf(spec, 'bodyInfo')).toMatch(/도착까지 █{18}▁{2}/)
    expect(s.fb.calls.upgrade.length).toBeGreaterThan(upgrades0)
    expect(s.calls).toHaveLength(0)
    // v1.0.0(#1 adaptiveSketch) — 3m 이동 기준을 넘어 약도 1장 갱신
    expect(s.fb.calls.image.filter((x) => x.containerID === CID.sketch).length).toBe(sketches0 + 1)
    expectValidPage(s.plugin)
  })

  it('2m 미만의 미세한 이동(1m 미만)은 같은 버킷이라 다시 그리지 않는다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    const upgrades0 = s.fb.calls.upgrade.length
    const images0 = s.fb.calls.image.length
    s.advance(1000)
    const p05 = east(0.4)
    s.fb.loc({ latitude: p05.latitude, longitude: p05.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.fb.calls.upgrade.length).toBe(upgrades0)
    expect(s.fb.calls.image.length).toBe(images0)
  })

  it('다이얼 폭주 방지 — 이미지 최소 간격 안의 연속 2m 갱신은 텍스트만 먼저, 다이얼은 간격이 지나면 최신 숫자 1장만 보낸다', async () => {
    const s = await setup({ imageMinIntervalMs: 40 })
    await toMove(s.plugin)
    // openMove 의 다이얼(78m) 전송이 끝난 뒤 기준
    await sleep(20)
    const dials0 = s.fb.calls.image.filter((x) => x.containerID === CID.dial).length
    expect(dials0).toBeGreaterThanOrEqual(1)
    const upgrades0 = s.fb.calls.upgrade.length

    // 간격 안에 3m 씩 두 번 이동 — 텍스트는 바로, 다이얼 이미지는 아직 보내지 않고 대기
    s.advance(10)
    const p3 = east(3)
    s.fb.loc({ latitude: p3.latitude, longitude: p3.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(8)
    s.advance(10)
    const p6 = east(6)
    s.fb.loc({ latitude: p6.latitude, longitude: p6.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(8)
    expect(s.fb.calls.upgrade.length).toBeGreaterThan(upgrades0)
    expect(s.fb.calls.image.filter((x) => x.containerID === CID.dial).length).toBe(dials0)
    expect(s.plugin.snapshot().pendingImages).toBeGreaterThan(0)
    // v0.7.0 — 표시 거리 74m(EMA α 0.65, 2m 단계)가 최신 대기 값
    expect((s.plugin as any).dialModel.distanceText).toBe('72m')

    // 간격이 지나면 대기하던 최신 다이얼(74m) 1장만 전송
    s.advance(60)
    await sleep(90)
    expect(s.fb.calls.image.filter((x) => x.containerID === CID.dial).length).toBe(dials0 + 1)
    expect(s.plugin.snapshot().pendingImages).toBe(0)
  })
})

describe('v0.6.5 이동 화면 백업 위치 폴링(getAppLocation)', () => {
  it('푸시가 멈추면 2초 이상 지난 뒤 getAppLocation 을 1회 호출해 거리가 줄고, goBack 후에는 완전히 멈춘다', async () => {
    const s = await setup({ moveLocationPollMs: 10 })
    await toMove(s.plugin)
    expect(s.plugin.snapshot().moveLocationPolling).toBe(true)
    // openMove 가 최신 위치를 한 번 시도(null → 기존 위치 유지)
    expect(s.fb.calls.getAppLocation.length).toBe(1)
    expect((s.plugin as any).dialModel.distanceText).toBe('78m')

    // v0.7.0 → v1.0.0(#4) 상태 머신 — 2초 공백까지 PUSH_LIVE(폴링 0회), 2초 공백부터 PUSH_DEGRADED(백업 폴링 시작)
    await sleep(45)
    expect(s.fb.calls.getAppLocation.length).toBe(1)
    s.advance(1000)
    await sleep(45)
    expect(s.plugin.snapshot().locationPhase).toBe('push_live')
    expect(s.fb.calls.getAppLocation.length).toBe(1) // 1초 공백은 아직 LIVE

    // 2초 공백 → PUSH_DEGRADED: getAppLocation 1회(timeoutMs 2000)로 76m 지점을 받는다
    const p3 = east(3)
    s.fb.setLocResponse({ latitude: p3.latitude, longitude: p3.longitude, heading: 90, timestamp: s.nowMs() + 2000 })
    s.advance(1000)
    await sleep(70)
    expect(s.plugin.snapshot().locationPhase).toBe('push_degraded')
    expect(s.fb.calls.getAppLocation.length).toBe(2)
    expect(s.fb.calls.getAppLocation.at(-1)).toMatchObject({ timeoutMs: 2000 })
    expect((s.plugin as any).dialModel.distanceText).toBe('76m')
    expect(s.plugin.getDiagnostics().locationPolls).toBe(1)
    expect(s.plugin.getDiagnostics().lastLocationFixAt).toBe(s.nowMs())

    // 폴링 수신은 '푸시'가 아니다 — 시간이 더 흐르지 않으면 같은 간격 안에서 다시 호출하지 않는다
    await sleep(50)
    expect(s.fb.calls.getAppLocation.length).toBe(2)

    // 더 전진: 2초 뒤 폴링이 다시 돌아 74m 로 줄인다
    const p6 = east(6)
    s.fb.setLocResponse({ latitude: p6.latitude, longitude: p6.longitude, heading: 90, timestamp: s.nowMs() + 2000 })
    s.advance(2000)
    await sleep(70)
    expect(s.fb.calls.getAppLocation.length).toBe(3)
    expect((s.plugin as any).dialModel.distanceText).toBe('72m')
    expect(s.plugin.getDiagnostics().locationPolls).toBe(2)

    // goBack(더블탭) → 상세로 돌아가고 폴링은 완전히 정지
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().moveLocationPolling).toBe(false)
    const afterBack = s.fb.calls.getAppLocation.length
    s.advance(5000)
    await sleep(70)
    expect(s.fb.calls.getAppLocation.length).toBe(afterBack)
  })

  it('onAppLocationChanged 가 1초마다 정상 수신되면 백업 폴링은 getAppLocation 을 중복 호출하지 않는다', async () => {
    const s = await setup({ moveLocationPollMs: 10 })
    await toMove(s.plugin)
    const base = s.fb.calls.getAppLocation.length // openMove 1회

    for (let i = 1; i <= 4; i++) {
      s.advance(1000)
      const p = east(i * 3)
      s.fb.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
      await sleep(30) // 실제 폴링 타이머가 여러 번 돌 기회 — 그래도 최근 수신이 2초 이내라 호출 없음
      expect(s.fb.calls.getAppLocation.length).toBe(base)
    }
    // 1초 × 4 = 4번 × 3m = 12m 전진 → EMA 추정(α 0.65) 남은 거리 ~69.5m → 표시 68m
    expect((s.plugin as any).dialModel.distanceText).toBe('68m')
    expect(s.plugin.snapshot().locationPhase).toBe('push_live')
    expect(s.plugin.getDiagnostics().locationPolls).toBe(0)
  })

  it('stop() 하면 백업 폴링이 해제되고 이후 getAppLocation 호출이 없다', async () => {
    const s = await setup({ moveLocationPollMs: 10 })
    await toMove(s.plugin)
    expect(s.plugin.snapshot().moveLocationPolling).toBe(true)
    s.plugin.stop()
    expect(s.plugin.snapshot().moveLocationPolling).toBe(false)
    const afterStop = s.fb.calls.getAppLocation.length
    s.advance(5000)
    await sleep(60)
    expect(s.fb.calls.getAppLocation.length).toBe(afterStop)
  })
})

describe('v0.6.5 openMove · 재탐색 — 최신 위치를 먼저 시도', () => {
  it('openMove 는 getAppLocation 을 먼저 호출해 새 좌표로 거리를 계산한다(실패/null 이면 기존 위치 유지)', async () => {
    const s = await setup()
    const p30 = east(30)
    s.fb.setLocResponse({ latitude: p30.latitude, longitude: p30.longitude, heading: 90, timestamp: NOW0 })
    await toMove(s.plugin)
    expect(s.fb.calls.getAppLocation.length).toBe(1)
    expect(s.fb.calls.getAppLocation[0]).toMatchObject({ timeoutMs: 2000 })
    // 30m 지점에서 열었으므로 남은 48m
    expect((s.plugin as any).dialModel.distanceText).toBe('48m')

    // null 이면 기존 위치를 그대로 쓴다
    const s2 = await setup()
    await toMove(s2.plugin)
    expect((s2.plugin as any).dialModel.distanceText).toBe('78m')
  })

  it('재탐색은 getAppLocation 으로 최신 위치를 먼저 받아 출발지로 쓴다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0].req.origin[0]).toBeCloseTo(BASE.lon, 6)
    expect(s.calls[0].req.origin[1]).toBeCloseTo(BASE.lat, 6)

    // 쿨다운(30초) 뒤, 브리지가 6m 앞 좌표를 돌려준다 → 재탐색 출발지가 그 좌표
    s.advance(31_000)
    await sleep(5)
    const p6 = east(6)
    s.fb.setLocResponse({ latitude: p6.latitude, longitude: p6.longitude, heading: 90, timestamp: s.nowMs() })
    expect(await pickMenu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1].req.origin[0]).toBeCloseTo(p6.longitude, 6)
    expect(s.calls[1].req.origin[1]).toBeCloseTo(p6.latitude, 6)
    // 새 경로: 6m 지점 → 78m 시설 = 남은 72m
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')[0]).toBe('남은 72m · 약 1분')
  })

  it('getAppLocation 이 실패해도 재탐색은 기존 위치로 그대로 진행한다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    // 6m 앞으로 푸시가 한 번 들어와 위치가 갱신된 상태
    s.advance(1000)
    const p6 = east(6)
    s.fb.loc({ latitude: p6.latitude, longitude: p6.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    s.advance(31_000)
    await sleep(5)
    s.fb.bridge.getAppLocation = async () => {
      throw new Error('location bridge down')
    }
    expect(await pickMenu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(2)
    // 최신 조회는 실패했으니 마지막으로 받은 푸시를 반영한 추정 위치(EMA α 0.65 — p6 에서 2m 안쪽)를 출발지로 쓴다
    expect(haversineM(BASE.lat, BASE.lon, s.calls[1].req.origin[1], s.calls[1].req.origin[0])).toBeGreaterThan(1)
    expect(haversineM(p6.latitude, p6.longitude, s.calls[1].req.origin[1], s.calls[1].req.origin[0])).toBeLessThan(3.5)
  })
})
