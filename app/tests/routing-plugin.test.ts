import { describe, expect, it } from 'vitest'
import { validateEvenHubPageContainer } from '@evenrealities/even_hub_sdk'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RoutingError, type Coord, type ProviderId, type RouteRequest, type RouteResult, type RoutingProvider } from '../src/core/routing/types.ts'
import { REDACTED } from '../src/core/routing/redact.ts'
import {
  ToiletGlassesPlugin,
  toPagePayload,
  toSdkPage,
  type GlassesBridgeLike,
  type PageSpec,
  type PluginEventResult,
} from '../src/glasses/plugin.ts'

const NOW0 = new Date('2026-12-27T16:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 } // 부산역
const CLICK = 0
const DOUBLE = 3
const LONG_PRESS = 9

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  const la = lat + northM / 110540
  const lo = lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320)
  return [lo, la]
}

const F1_COORD = offset(BASE.lat, BASE.lon, 80, 40)

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.9,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

const F1 = fac({ id: 'osm:n1', lat: F1_COORD[1], lon: F1_COORD[0] })
const ROADS: RoadLine[] = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.044]] }]

/** 요청 출발지 기준 동 50m → 북 40m → 동 30m (총 120m, 예상 90초) 가상 경로 */
function syntheticRoute(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const lat = req.origin[1]
  const lon = req.origin[0]
  const p0 = req.origin
  const p1 = offset(lat, lon, 50, 0)
  const p2 = offset(lat, lon, 50, 40)
  const p3 = offset(lat, lon, 80, 40)
  return {
    provider,
    distance: 120,
    duration: 90,
    polyline: [p0, p1, p2, p3],
    steps: [
      { distance: 50, duration: 37, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0, location: p0 },
      { distance: 40, duration: 30, maneuverType: 'right', instruction: { ko: '40m 후 우회전', en: 'Turn right in 40m', ja: '40m先を右折', 'zh-Hans': 'Turn right in 40m', 'zh-Hant': 'Turn right in 40m' }, geometryIndex: 1, location: p1 },
      { distance: 30, duration: 23, maneuverType: 'left', instruction: { ko: '30m 후 좌회전', en: 'Turn left in 30m', ja: '30m先を左折', 'zh-Hans': 'Turn left in 30m', 'zh-Hant': 'Turn left in 30m' }, geometryIndex: 2, location: p2 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착 · 주변 확인', en: 'Arrived · look around', ja: '到着 · 周りを確認', 'zh-Hans': 'Arrived · look around', 'zh-Hant': 'Arrived · look around' }, geometryIndex: 3, location: p3 },
    ],
    fetchedAt: 1,
    origin: req.origin,
    destination: req.destination,
    attribution: provider === 'tmap' ? 'TMAP 보행자' : 'ORS · OSM 도보경로',
  }
}

function fakeBridge(initialLocation: any = null) {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as number[] }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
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
    async shutDownPageContainer(mode?: number) {
      calls.shutdown.push(mode ?? 0)
      return true
    },
    async getAppLocation() {
      return withAcc(initialLocation)
    },
    async startAppLocationUpdates() {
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
  return { bridge, calls, emit: (ev: any) => listeners.forEach((l) => l(ev)), loc: (l: any) => locCb?.(withAcc(l)) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** v0.9.1 — OS 컨텍스트 메뉴 선택(itemID) — 경로 재탐색은 메뉴 2번에서만 일어난다 */
async function pickMenu(plugin: any, id: number): Promise<PluginEventResult> {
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
  timeoutMs?: number
  routeImpl?: (req: RouteRequest, signal: AbortSignal, key: string) => Promise<RouteResult>
  initialLocation?: any
  /** v0.5.0 글로벌 테스트 — 기본 [F1]·kr */
  facilities?: DisplayFacility[]
  region?: string
  /** 기본 ROADS · null 이면 해외처럼 도로 없음 */
  roads?: RoadLine[] | null
  /** v1.3.0 — P0 롤백 플래그 */
  flags?: Record<string, boolean>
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
  const impl = opts.routeImpl ?? (async (req: RouteRequest) => syntheticRoute(req, provider))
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
    timeoutMs: opts.timeoutMs,
  })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc(opts.initialLocation ?? { latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: opts.facilities ?? [F1], region: opts.region ?? 'kr', regions: [opts.region ?? 'kr'] }),
    loadRoadLines: async () => (opts.roads === undefined ? ROADS : opts.roads),
    lang: opts.lang ?? 'ko',
    now,
    unlockDelayMs: 1,
    imageMinIntervalMs: 0,
    flags: { inputReliabilityV3: false, ...(opts.flags ?? {}) },
    routingSettings: store,
    routingManager: manager,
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
      // heading 타임스탬프도 함께 늘려 신선도 유지
    },
    nowMs: () => nowMs,
  }
}

async function toMove(plugin: ToiletGlassesPlugin): Promise<void> {
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
  await sleep(3)
  await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(3)
}

function expectValidPage(plugin: ToiletGlassesPlugin): void {
  const spec = plugin.buildSpec()
  const page = toSdkPage(spec)
  expect(validateEvenHubPageContainer(toPagePayload(page))).toEqual({ valid: true })
  for (const t of page.textObject as any[]) {
    expect(t.xPosition).toBeGreaterThanOrEqual(0)
    expect(t.xPosition + t.width).toBeLessThanOrEqual(576)
    expect(t.yPosition + t.height).toBeLessThanOrEqual(288)
  }
}

describe('안경 도보 경로 모드 (v0.4.0 BYOK)', () => {
  it('키가 없으면 이동 화면은 v0.3.0 그대로 — 탭은 키 안내(호출 0회) + `폰에서 키 설정` 한 줄', async () => {
    const s = await setup({ key: null })
    await toMove(s.plugin)
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('이동 중')
    expect(textOf(spec, 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로')
    expect(s.plugin.snapshot().routingAvailable).toBe(false)

    // v0.5.1 — 단독 롱프레스(9)는 기록만: 호출도 상태 변경도 없다
    const lp = await s.plugin.handleEvent({ textEvent: { eventType: LONG_PRESS } })
    expect(lp).toBe('ignored')
    expect(s.calls).toHaveLength(0)
    expect(s.plugin.snapshot().routeStatus).toBe('idle')

    // 탭 = 키 설정 안내(no_key 폴백 안내, API 호출 0회)
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('route_failed')
    expect(s.calls).toHaveLength(0)
    spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeStatus).toBe('fallback')
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
    expect(textOf(spec, 'dirState')).toBe('폰에서 키 설정\n직선 방향으로 전환')
    expect(textOf(spec, 'hintMove')).toBe('탭: 키 안내 · 더블탭: 뒤로') // 키 없는 사용자: 기본 모드 그대로
    expectValidPage(s.plugin)
  })

  it('키가 있는데 동의가 없으면 보내지 않는다 — no_key 폴백과 같은 안내', async () => {
    const s = await setup({ consent: false })
    await toMove(s.plugin)
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('route_failed')
    expect(s.calls).toHaveLength(0)
    expect(s.plugin.snapshot().routeFallbackKind).toBe('no_key')
  })

  it('키가 설정된 직선 이동 화면 — `직선 방향` 배지 + 탭: 길 따라 안내', async () => {
    const s = await setup()
    await toMove(s.plugin)
    const spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().routingAvailable).toBe(true)
    expect(textOf(spec, 'dirState')).toBe('직선 방향\n이동 중')
    expect(textOf(spec, 'hintMove')).toBe('탭: 경로 탐색 · 더블탭: 뒤로')
    expectValidPage(s.plugin)
  })

  it('탭(직선·키 있음) → 첫 호출 안내(`경로 서비스로 좌표 전송 중…`) → 도보 경로 모드(2줄: 우회전 / 50m 후 · 경로 추적 · 남은 거리·출처)', async () => {
    let release!: (r: RouteResult) => void
    const s = await setup()
    s.manager.getDailyUsage()
    // provider 가 응답하기 전까지 붙잡아 두는 요청
    let first = true
    const pendingImpl = (req: RouteRequest) => {
      if (first) {
        first = false
        return new Promise<RouteResult>((resolve) => {
          release = () => resolve(syntheticRoute(req))
        })
      }
      return Promise.resolve(syntheticRoute(req))
    }
    const s2 = await setup({ routeImpl: pendingImpl })
    await toMove(s2.plugin)
    const p = s2.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(5)
    // 요청 중 화면 — 첫 호출 고지 한 줄, 탭은 무시
    expect(s2.plugin.snapshot().routeStatus).toBe('requesting')
    let spec = s2.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n경로 요청 중…')
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('경로 서비스로 좌표 전송 중…')
    expect(textOf(spec, 'hintMove')).toBe('경로 요청 중 · 더블탭: 뒤로') // v0.7.0 — 탐색 중 더블탭 뒤로가기 표시
    expect(await s2.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('ignored')
    expectValidPage(s2.plugin)

    release(syntheticRoute({ origin: [BASE.lon, BASE.lat], destination: [F1.lon, F1.lat] }))
    const res = await p
    expect(res).toBe('routed')
    expect(s2.calls).toHaveLength(1)
    expect(s2.calls[0].req.origin).toEqual([BASE.lon, BASE.lat])
    expect(s2.calls[0].req.destination).toEqual([F1.lon, F1.lat])
    expect(s2.calls[0].key).toBe('eyTESTKEY1234567890')

    spec = s2.plugin.buildSpec()
    expect(s2.plugin.snapshot().moveMode).toBe('route')
    expect(s2.plugin.snapshot().routeStatus).toBe('active')
    expect(s2.plugin.snapshot().routeNextManeuver).toBe('right')
    expect(s2.plugin.snapshot().routeDistanceToNextM).toBeCloseTo(50, 0)
    expect(textOf(spec, 'dirWord')).toBe('우회전')
    expect(textOf(spec, 'dirDist')).toBe('50m 후') // v0.5.4 — 방향/거리 2줄 분리
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n경로 추적')
    expect(textOf(spec, 'dirBasis')).toBe('진행 방향')
    expect(textOf(spec, 'bodyName')).toBe('부산역 화장실')
    const info = textOf(spec, 'bodyInfo').split('\n')
    expect(info[0]).toBe('남은 120m · 약 2분')
    expect(info[1]).toBe('ORS · OSM 도보경로 · ▲ 나 · [WC] 화장실 · 굵은 선=경로 · 2.5D')
    expect(textOf(spec, 'hintMove')).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    // 다이얼: 다음 회전(우회전 90°) + 50m
    const dialModel = (s2.plugin as any).dialModel
    expect(dialModel).toMatchObject({ mode: 'arrow', arrowDeg: 90, distanceText: '50m' })
    expectValidPage(s2.plugin)

    // 실제 픽셀 — 도보 경로 약도: 앞으로 갈 경로(v0.7.1 #55154 — 밝기 15 · 두께 3px + 검정 헤일로) 픽셀이 있고, 크기는 288×144 그대로
    const imgs = s2.plugin.previewImages()
    const sketch = imgs.find((i) => i.name === 'sketch')!
    expect(sketch.w).toBe(288)
    expect(sketch.h).toBe(144)
    expect(sketch.pixels.filter((v) => v === 15).length).toBeGreaterThan(20)
    expect(sketch.pixels.filter((v) => v === 15).length).toBeGreaterThan(0) // ◎/◆ 표식
    expect(imgs.find((i) => i.name === 'dial')!.pixels.some((v) => v === 15)).toBe(true)
    expect(s2.calls).toHaveLength(1) // s(별도 인스턴스) 호출 없음
    expect(s.calls).toHaveLength(0)
  })

  it('길 따라 추적 — 1초 위치 갱신은 API 호출 0회, 남은 거리·다음 회전이 바뀐다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.calls).toHaveLength(1)

    // 동 20m(경로 20m 지점)로 이동
    s.advance(2000)
    s.fb.loc({ latitude: BASE.lat, longitude: offset(BASE.lat, BASE.lon, 20, 0)[0], heading: 90, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.calls).toHaveLength(1) // API 호출 없음
    let spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().routeDistanceToNextM).toBeCloseTo(30, 0)
    expect(textOf(spec, 'dirWord')).toBe('우회전')
    // v1.0.0(#8) — 30m 이하는 `곧 ○○`(임박 30m)
    expect(textOf(spec, 'dirDist')).toBe('곧')
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('남은 100m · 약 1분')
    expect((s.plugin as any).dialModel.distanceText).toBe('30m')

    // 첫 회전(동 50m) 을 지나 북 10m: along 60m → 다음은 좌회전(90m) 30m 앞
    s.advance(2000)
    const p60 = offset(BASE.lat, BASE.lon, 50, 10)
    s.fb.loc({ latitude: p60[1], longitude: p60[0], heading: 0, timestamp: s.nowMs() })
    await sleep(15)
    spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().routeNextManeuver).toBe('left')
    expect(textOf(spec, 'dirWord')).toBe('좌회전')
    expect(textOf(spec, 'dirDist')).toBe('곧')
    expect((s.plugin as any).dialModel).toMatchObject({ mode: 'arrow', arrowDeg: 270, distanceText: '30m' })
    expect(s.calls).toHaveLength(1)
    expectValidPage(s.plugin)
  })

  it('도착 판정은 경로 남은 거리 기준 — 남은 15m 에서 ◆ · 도착 · 주변 확인', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    // along 105m (동 50 → 북 40 → 동 15)
    const p = offset(BASE.lat, BASE.lon, 65, 40)
    s.advance(5000)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs(), accuracy: 5 })
    await sleep(15)
    // v0.7.0 — 도착 상태 머신: ≤20m + 경로 남은 거리 확인 + 연속 2 fix 일치에서 arrived 확정
    expect(s.plugin.snapshot().routeArrived).toBe(false)
    s.advance(1000)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs(), accuracy: 5 })
    await sleep(15)
    const spec = s.plugin.buildSpec()
    expect(s.plugin.snapshot().routeArrived).toBe(true)
    expect(s.plugin.snapshot().dialMode).toBe('target')
    expect(textOf(spec, 'dirWord')).toBe('도착 · 주변 확인')
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n경로 추적')
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('도착 · 주변 확인')
    expect(textOf(spec, 'bodyInfo').split('\n')[1]).toBe('ORS · OSM 도보경로 · ▲ 나 · [WC] 화장실 · 굵은 선=경로 · 평면')
    expect(s.calls).toHaveLength(1)
    expectValidPage(s.plugin)
  })

  it('경로 이탈 — 30m 밖 10초 지속이면 `경로 이탈 · 재탐색`, 탭하면 수동 재탐색(호출 1회 추가)', async () => {
    // v1.3.0 — 이 테스트는 v1.2 이탈 판정(30m·10초)을 고정한다(롤백 플래그)
    const s = await setup({ flags: { rerouteV2: false, positionTrackingV2: false } })
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(s.calls).toHaveLength(1)
    // 경로에서 북쪽 45m 떨어진 지점 — v0.8.0: 걷는 중(정지 아님) 이탈만 10초 뒤 확정된다
    const offNow = (i: number) => offset(BASE.lat, BASE.lon, 10, 40 + i * 2.5)
    s.advance(1000)
    const o0 = offNow(0)
    s.fb.loc({ latitude: o0[1], longitude: o0[0], heading: 0, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().routeOffRoute).toBe(false)
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toBe('경로 탐색\n경로 추적')
    // 1초 간격으로 2.5m씩 걸으며 경로 밖 40m+ 이탈 유지 → 10초 지속
    for (let i = 1; i <= 11; i++) {
      s.advance(1000)
      const p = offNow(i)
      s.fb.loc({ latitude: p[1], longitude: p[0], heading: 0, timestamp: s.nowMs() })
      await sleep(12)
    }
    expect(s.plugin.snapshot().routeOffRoute).toBe(true)
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toBe('경로 탐색\n경로 이탈 · 재탐색')
    expect(s.calls).toHaveLength(1) // 자동 재탐색 없음

    // 최소 간격 30초 뒤 — v0.9.1: 단일 탭은 보기 전환 고정(호출 0) · 재탐색은 OS 메뉴 2에서만
    s.advance(31_000)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: LONG_PRESS } })).toBe('ignored')
    expect(s.calls).toHaveLength(1)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('updated')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveViewMode).toBe('direction')
    const res = await pickMenu(s.plugin, 2)
    expect(res).toBe('routed')
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1].req.origin[1]).toBeCloseTo(offNow(11)[1], 3) // 현재 위치 기준
    expect(s.plugin.snapshot().routeOffRoute).toBe(false)
    expectValidPage(s.plugin)
  })

  it('v0.5.4 수동 재탐색은 여정당 3회(실제 요청만 차감) — 4번째는 호출 없이 거절이고 기존 경로를 유지한다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(s.calls).toHaveLength(1)
    await sleep(5) // rebuild 잠금(1ms) 해제
    // 1) 같은 자리에서 바로 재탐색(메뉴 2) → 캐시 적중: 호출 0·차감 0 (BUG-06 — 캐시 적중은 횟수를 쓰지 않는다)
    expect(await pickMenu(s.plugin, 2)).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.manager.manualReroutesUsed()).toBe(0)
    // 2) 35m 이동 후 30초 안 재탐색 → 쿨다운 거절: 호출 0·차감 0·경로 유지 + `N초 후 재탐색 가능`
    s.fb.loc({ latitude: offset(BASE.lat, BASE.lon, 35, 0)[1], longitude: offset(BASE.lat, BASE.lon, 35, 0)[0], heading: 90, timestamp: s.nowMs() })
    await sleep(12)
    expect(await pickMenu(s.plugin, 2)).toBe('ignored')
    expect(s.calls).toHaveLength(1)
    expect(s.manager.manualReroutesUsed()).toBe(0)
    expect(s.plugin.snapshot().routeNotice).toBe('cooldown')
    expect(s.plugin.snapshot().moveMode).toBe('route')
    const cooldownSpec = s.plugin.buildSpec()
    expect(textOf(cooldownSpec, 'bodyInfo').split('\n')[2]).toMatch(/^\d+초 후 재탐색 가능$/)
    expect(textOf(cooldownSpec, 'dirWord')).toBe('우회전') // 경로 지시 유지
    for (let i = 1; i <= 3; i++) {
      // 35m 씩 이동(캐시 25m 밖) + 31초 뒤 수동 재탐색(메뉴 2)
      const p = offset(BASE.lat, BASE.lon, 35 * i, 0)
      s.fb.loc({ latitude: p[1], longitude: p[0], heading: 0, timestamp: s.nowMs() })
      await sleep(12)
      s.advance(31_000)
      const res = await pickMenu(s.plugin, 2)
      expect(res).toBe('routed')
      expect(s.calls).toHaveLength(1 + i)
      expect(s.manager.manualReroutesUsed()).toBe(i)
    }
    const p4 = offset(BASE.lat, BASE.lon, 140, 0)
    s.fb.loc({ latitude: p4[1], longitude: p4[0], heading: 90, timestamp: s.nowMs() })
    await sleep(12)
    s.advance(31_000)
    const res = await pickMenu(s.plugin, 2)
    expect(res).toBe('ignored') // v0.5.4 — 거절 ≠ 실패
    expect(s.calls).toHaveLength(4) // 호출 없음
    expect(s.plugin.snapshot().moveMode).toBe('route') // 경로 유지
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.plugin.snapshot().routeNotice).toBe('manual_limit')
    expect(s.plugin.snapshot().routeFallbackKind).toBeNull()
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'bodyInfo').split('\n')[2]).toBe('재탐색 한도 · 경로 유지')
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n경로 추적')
    expect(s.plugin.snapshot().routeArrived).toBe(false)
  })

  it('v0.5.4 재탐색 거절 안내 — 오프라인·일일상한·네트워크 실패도 기존 경로를 버리지 않는다', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(s.calls).toHaveLength(1)
    await sleep(5) // rebuild 잠금 해제
    // 오프라인 재탐색 — 호출 0회, 경로 유지 + `연결 안 됨 · 경로 유지`
    ;(s.manager as any).onlineFn = () => false
    s.advance(31_000)
    expect(await pickMenu(s.plugin, 2)).toBe('ignored')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeNotice).toBe('offline')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')[2]).toBe('연결 안 됨 · 경로 유지')
    // 안내 시간(5초)이 지나면 사라지고 경로 화면은 그대로
    s.advance(6000)
    await s.plugin.renderPage()
    expect(s.plugin.snapshot().routeNotice).toBeNull()
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')).toHaveLength(2)
    expect(s.plugin.snapshot().moveMode).toBe('route')
  })

  it('v0.5.4 재탐색 실패(네트워크) — 경로가 있으면 유지 + `재탐색 실패 · 경로 유지`', async () => {
    let fail = false
    const s = await setup({
      routeImpl: async (req) => {
        if (fail) throw new RoutingError('network_error', 'drop')
        return syntheticRoute(req)
      },
    })
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(s.plugin.snapshot().moveMode).toBe('route')
    fail = true
    // 31초 뒤 + 35m 이동해 재탐색(캐시 밖)
    const p = offset(BASE.lat, BASE.lon, 40, 0)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: s.nowMs() })
    await sleep(12)
    s.advance(31_000)
    expect(await pickMenu(s.plugin, 2)).toBe('ignored')
    expect(s.calls).toHaveLength(2)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.plugin.snapshot().routeNotice).toBe('network_error')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')[2]).toBe('재탐색 실패 · 경로 유지')
    expect(s.plugin.snapshot().routeNextManeuver).not.toBeNull() // 기존 경로 지시 유지
  })

  it('실패 → 즉시 직선 폴백 — `연결 실패 · 직선 방향` + 6초 `직선 방향으로 전환` 뒤 `직선 방향` 배지', async () => {
    const s = await setup({
      routeImpl: async () => {
        throw new RoutingError('network_error', 'offline-ish')
      },
    })
    await toMove(s.plugin)
    // 이동 시작 거리 >15m 이므로 진행 막대가 있는 v0.3.0 직선 화면
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('route_failed')
    expect(s.calls).toHaveLength(1) // 재시도 없음
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('연결 실패·직선\n직선 방향으로 전환')
    const info = textOf(spec, 'bodyInfo').split('\n')
    expect(info[0]).toBe('운영시간상 열림') // 직선 모드 하단 정보 그대로
    expect(info.at(-1)).toBe('약도 · 안내 아님 · ▲ 나 · [WC] 화장실 · 2.5D')
    expect(textOf(spec, 'hintMove')).toBe('탭: 재시도 · 더블탭: 뒤로')
    expect(s.plugin.snapshot().dialMode).toBe('arrow')
    expectValidPage(s.plugin)

    // 6초 뒤 다시 그리면 `직선 방향` 배지로
    s.advance(6500)
    const p = offset(BASE.lat, BASE.lon, 10, 0)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 0, timestamp: s.nowMs() })
    await sleep(15)
    spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('연결 실패·직선\n직선 방향')
    expect(s.calls).toHaveLength(1)
  })

  it('실패 종류별 폴백 문구 — 타임아웃·키오류·호출제한·일일상한·응답이상', async () => {
    const cases: Array<[any, string]> = [
      [new RoutingError('timeout', 'slow'), '경로 요청 실패\n직선 방향으로 전환'],
      [new RoutingError('unauthorized', 'bad', 401), '키 확인 필요\n직선 방향으로 전환'],
      [new RoutingError('forbidden', 'no', 403), '경로 이용 불가\n직선 방향으로 전환'],
      [new RoutingError('rate_limited', '429', 429), '호출 제한·직선\n직선 방향으로 전환'],
      [new RoutingError('bad_response', 'bad'), '경로 확인 불가\n직선 방향으로 전환'],
    ]
    for (const [err, expected] of cases) {
      const s = await setup({ routeImpl: async () => { throw err } })
      await toMove(s.plugin)
      await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
      expect(textOf(s.plugin.buildSpec(), 'dirState'), (err as RoutingError).kind).toBe(expected)
    }
  })

  it('v0.5.4 진행 중에 키를 삭제하면 다음 탭은 호출 없이 거절 — 기존 경로 유지 + `폰에서 키 설정 · 경로 유지`', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(s.calls).toHaveLength(1)
    await s.store.deleteKey('ors')
    s.advance(31_000)
    await sleep(5)
    const res = await pickMenu(s.plugin, 2)
    expect(res).toBe('ignored')
    expect(s.calls).toHaveLength(1)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeNotice).toBe('no_key')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')[2]).toBe('폰에서 키 설정 · 경로 유지')
  })

  it('v0.5.1 제스처 계약 — 길 따라에서 탭=재탐색, 더블탭=상세→목록, 루트 더블탭=종료 확인', async () => {
    const s = await setup()
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(s.plugin.snapshot().moveMode).toBe('route')

    // 길 따라 이동 중 더블탭 → 상세로(종료 아님) · v0.7.1 F-01 — 보기만 되돌리고 활성 경로는 유지된다
    await sleep(5)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeActive).toBe(true)
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.fb.calls.shutdown).toEqual([])

    // 상세 더블탭 → 목록(이동 세션 종료 — 경로 상태 비움)
    await sleep(5)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeStatus).toBe('idle')

    // 목록(루트) 더블탭 → 종료 확인(exitMode 1)
    await sleep(5)
    expect(await s.plugin.handleEvent({ listEvent: { eventType: DOUBLE } })).toBe('exited')
    expect(s.fb.calls.shutdown).toEqual([1])
  })

  it('오류·진단 문자열에 API 키가 남지 않는다 — REDACTED', async () => {
    const key = 'eySUPERSECRETKEY99887766'
    const s = await setup({
      key,
      routeImpl: async () => {
        throw new Error(`Authorization: ${key} appKey=${key} ?key=${key}`)
      },
    })
    await toMove(s.plugin)
    await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    const diag = s.plugin.getDiagnostics()
    const joined = diag.errors.join('\n')
    expect(joined).not.toContain(key)
    expect(joined).toContain(REDACTED)
  })

  it('영어·일본어 도보 경로 문구 — Find route / Turn right + In 50m / ルート案内 / 右折 + 50m先', async () => {
    const en = await setup({ lang: 'en' })
    await toMove(en.plugin)
    await en.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    let spec = en.plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('Turn right')
    expect(textOf(spec, 'dirDist')).toBe('In 50m')
    expect(textOf(spec, 'dirState')).toBe('Find route\nTracking route')
    expect(textOf(spec, 'bodyInfo').split('\n')[1]).toBe('ORS · OSM walk route · ▲ You · [WC] Toilet · Bold=Route · 2.5D')
    expect(textOf(spec, 'hintMove')).toBe('Tap: direction · Double-tap: back')
    expectValidPage(en.plugin)

    const ja = await setup({ lang: 'ja' })
    await toMove(ja.plugin)
    await ja.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    spec = ja.plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('右折')
    expect(textOf(spec, 'dirDist')).toBe('50m先')
    expect(textOf(spec, 'dirState')).toBe('ルート検索\nルート追跡')
    expect(textOf(spec, 'bodyInfo').split('\n')[1]).toBe('ORS · OSM 徒歩ルート · ▲ 現在地 · [WC] トイレ · 太線=経路·2.5D')
    expect(textOf(spec, 'hintMove')).toBe('タップ: 方向表示 · ダブルタップ: 戻る')
    expectValidPage(ja.plugin)
  })

  it('TMAP 을 고르면 TMAP 보행자 어댑터로 요청하고 출처도 `TMAP 보행자`', async () => {
    const s = await setup({ provider: 'tmap', key: 'tmap-key-55667788' })
    await toMove(s.plugin)
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0].provider).toBe('tmap')
    expect(s.calls[0].key).toBe('tmap-key-55667788')
    const info = textOf(s.plugin.buildSpec(), 'bodyInfo').split('\n')
    expect(info[1]).toBe('TMAP 보행자 · ▲ 나 · [WC] 화장실 · 굵은 선=경로 · 2.5D')
  })

  it('해외 위치 + TMAP 선택 → 호출 0회, `TMAP 한국 전용`·`직선 방향` + `ORS 선택 또는 직선 방향` 안내', async () => {
    const paris = fac({ id: 'osm:w9', lat: 48.8566, lon: 2.3527, name: 'Paris toilet', timezone: 'Europe/Paris', opening_hours: null })
    const s = await setup({
      provider: 'tmap', key: 'tmap-key-55667788',
      initialLocation: withAcc({ latitude: 48.8566, longitude: 2.3522, heading: 0, timestamp: NOW0 }),
      facilities: [paris], region: 'fr', roads: null,
    })
    await toMove(s.plugin)
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('route_failed')
    expect(s.calls).toHaveLength(0) // TMAP 은 한국 전용 — 해외에서는 호출하지 않는다
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    expect(s.plugin.snapshot().routeStatus).toBe('fallback')
    expect(s.plugin.snapshot().routeFallbackKind).toBe('tmap_abroad')
    let spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('TMAP 한국 전용\n직선 방향으로 전환')
    expect(textOf(spec, 'hintMove')).toBe('ORS 또는 직선 안내 · 더블탭: 뒤로')
    expect(textOf(spec, 'bodyInfo')).toContain('도로 약도 없음 · 직선 안내')
    expect(s.plugin.snapshot().sketchMode).toBe('dots')
    expectValidPage(s.plugin)
    // 6초 뒤에도 한국 전용 안내 유지, 둘째 줄은 `직선 방향` 배지
    s.advance(7000)
    await s.plugin.renderPage()
    spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('TMAP 한국 전용\n직선 방향')
  })

  it('해외 위치 + ORS 키 → 길 따라 실제 도보 경로가 그대로 작동한다', async () => {
    const paris = fac({ id: 'osm:w9', lat: 48.8566, lon: 2.3527, name: 'Paris toilet', timezone: 'Europe/Paris', opening_hours: null })
    const s = await setup({
      provider: 'ors', key: 'eyPARISKEY1234567890',
      initialLocation: withAcc({ latitude: 48.8566, longitude: 2.3522, heading: 0, timestamp: NOW0 }),
      facilities: [paris], region: 'fr', roads: null,
    })
    await toMove(s.plugin)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('도로 약도 없음 · 직선 안내')
    const res = await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    expect(res).toBe('routed')
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0].provider).toBe('ors')
    expect(s.calls[0].req.origin[0]).toBeCloseTo(2.3522, 3)
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirState')).toBe('경로 탐색\n경로 추적')
    expect(textOf(spec, 'bodyInfo').split('\n')[1]).toBe('ORS · OSM 도보경로 · ▲ 나 · [WC] 화장실 · 굵은 선=경로 · 2.5D')
  })

  it('첫 요청이 실패해 폴백된 뒤에도 다시 탭해 재시도할 수 있다(쿨다운 뒤)', async () => {
    let fail = true
    const s = await setup({
      routeImpl: async (req) => {
        if (fail) throw new RoutingError('timeout', 'slow')
        return syntheticRoute(req)
      },
    })
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('route_failed')
    expect(s.plugin.snapshot().routeStatus).toBe('fallback')
    fail = false
    // 30초 안에는 쿨다운으로 호출 없음 — 직선 폴백 화면 유지
    await sleep(5)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('ignored')
    expect(s.calls).toHaveLength(1)
    s.advance(31_000)
    await sleep(5)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.calls).toHaveLength(2)
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(s.plugin.snapshot().routeFallbackKind).toBeNull()
  })
})
