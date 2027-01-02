/**
 * v0.5.4 P0·핵심 UX 회귀 테스트 — 단일 SDK 전송 큐 · pageEpoch · 최신 렌더 병합 · 목록 스냅샷 ·
 * 재탐색 거절≠실패 · 이동 세션 격리 · 종료/메뉴 보호 · roadCacheKey span · noNearby 자동 재검색 ·
 * 목록 행(거리·이름·상태) · 폰 지도 스타일 폴백.
 */
import { describe, expect, it } from 'vitest'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { formatDistance, haversineM } from '../src/core/geo.ts'
import type { RoadLine } from '../src/core/roads.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RoutingError, type Coord, type RouteRequest, type RouteResult, type RoutingProvider } from '../src/core/routing/types.ts'
import { CID, ToiletGlassesPlugin, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { listRow, LIST_Y, LIST_ROW_TEXT_PX } from '../src/glasses/view.ts'
import { textWidthPx } from '../src/glasses/metrics.ts'
import { sketchSpanForDistance } from '../src/core/roads.ts'
import { PhoneMapController } from '../src/companion/map.ts'

const NOW0 = new Date('2026-12-27T16:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 } // 부산역
const CLICK = 0
const DOUBLE = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)
/** 조건이 참이 될 때까지 폴링(느린 CI 대비 — 고정 sleep 뒤 단언 대신) */
async function waitFor(cond: () => boolean, timeoutMs = 4000, stepMs = 5): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (cond()) return true
    await sleep(stepMs)
  }
  return cond()
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (e: unknown) => void
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function fac(over: Partial<DisplayFacility> & { id: string; lat: number; lon: number }): DisplayFacility {
  return {
    name: '부산역 화장실', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes',
    changing_table: null, source_refs: [over.id], source_updated_at: null, location_confidence: 0.9,
    layer: 'odbl', ...over,
  } as DisplayFacility
}

function offset(lat: number, lon: number, eastM: number, northM: number): [number, number] {
  const la = lat + northM / 110540
  const lo = lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320)
  return [lo, la]
}

const F1 = fac({ id: 'osm:n1', lat: 35.1152, lon: 129.0433, name: '부산역 화장실' }) // 100m 동
const F3 = fac({ id: 'osm:n3', lat: 35.1152, lon: 129.0400, name: '서면 화장실', opening_hours: 'Mo-Fr 09:00-18:00', wheelchair: null }) // 200m 서
const ROADS: RoadLine[] = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.044]] }]

type Impl = {
  create?: () => Promise<number>
  rebuild?: () => Promise<boolean>
  upgrade?: () => Promise<boolean>
  image?: () => Promise<number>
  shutdown?: () => Promise<boolean>
}

function makeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as number[] }
  const log: string[] = []
  const impl: Impl = {}
  let active = 0
  let maxActive = 0
  let delayMs = 0
  const inFlight = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    active++
    maxActive = Math.max(maxActive, active)
    log.push(`+${label}`)
    try {
      if (delayMs > 0) await sleep(delayMs)
      return await fn()
    } finally {
      log.push(`-${label}`)
      active--
    }
  }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) {
      calls.create.push(c)
      return inFlight('create', async () => (impl.create ? impl.create() : 0))
    },
    async rebuildPageContainer(c: unknown) {
      calls.rebuild.push(c)
      return inFlight('rebuild', async () => (impl.rebuild ? impl.rebuild() : true))
    },
    async textContainerUpgrade(c: unknown) {
      calls.upgrade.push(c)
      return inFlight('upgrade', async () => (impl.upgrade ? impl.upgrade() : true))
    },
    async updateImageRawData(d: unknown) {
      calls.image.push(d)
      return inFlight('image', async () => (impl.image ? impl.image() : 0))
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
      return inFlight('shutdown', async () => (impl.shutdown ? impl.shutdown() : true))
    },
    async getAppLocation() {
      return null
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
  return {
    bridge,
    calls,
    impl,
    log,
    setDelay(ms: number) { delayMs = ms },
    stats: () => ({ active, maxActive }),
    emit: (ev: any) => listeners.forEach((l) => l(ev)),
    loc: (l: any) => locCb?.(withAcc(l)),
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''

type LoadFn = (lat: number, lon: number, radiusM: number) => Promise<{
  facilities: DisplayFacility[]
  region: string | null
  regions?: string[]
  layersLoaded?: string[]
  sourcesUsed?: string[]
  errors?: string[]
}>

interface SetupOpts {
  facilities?: DisplayFacility[]
  loadFacilities?: LoadFn
  loadRoadLines?: (lat: number, lon: number, opts?: { spanM?: number; signal?: AbortSignal }) => Promise<RoadLine[] | null>
  lang?: string
  routing?: { routeImpl?: (req: RouteRequest) => Promise<RouteResult> }
  unlockDelayMs?: number
  renderRetryDelayMs?: number
  noNearbyResearchM?: number
  noNearbyResearchMs?: number
  routeNoticeMs?: number
  routeTimeoutMs?: number
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const fb = makeBridge()
  let loadImpl: LoadFn = opts.loadFacilities ?? (async () => ({ facilities: opts.facilities ?? [F1, F3], region: 'kr', regions: ['kr'] }))
  const roadCalls: Array<{ spanM?: number; signal?: AbortSignal }> = []
  const loadRoadLines = opts.loadRoadLines ?? (async () => ROADS)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const routeCalls: RouteRequest[] = []
  const routeImpl = opts.routing?.routeImpl ?? (async (req: RouteRequest) => syntheticRoute(req))
  const provider: RoutingProvider = {
    id: 'ors', attribution: 'ORS · OSM 도보경로',
    fetchRoute: (req) => {
      routeCalls.push(req)
      return routeImpl(req)
    },
  }
  const manager = new RoutingManager({
    settings: store,
    providers: { ors: provider, tmap: { ...provider, id: 'tmap' } },
    now,
    timeoutMs: opts.routeTimeoutMs ?? 8000,
  })
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }),
    loadFacilities: (lat, lon, r) => loadImpl(lat, lon, r ?? 1500),
    loadRoadLines: (lat, lon, o) => {
      roadCalls.push(o ?? {})
      return loadRoadLines(lat, lon, o)
    },
    lang: opts.lang ?? 'ko',
    now,
    unlockDelayMs: opts.unlockDelayMs ?? 1,
    imageMinIntervalMs: 0,
    renderRetryDelayMs: opts.renderRetryDelayMs,
    noNearbyResearchM: opts.noNearbyResearchM,
    noNearbyResearchMs: opts.noNearbyResearchMs,
    routeNoticeMs: opts.routeNoticeMs,
    routingSettings: store,
    routingManager: manager,
    // v1.4.1 — 이 파일은 v1.4.0 잠금·종료 대화상자·탭 스냅샷 계약을 고정한다
    flags: { inputReliabilityV3: false, rebuildRecoveryV1: false, listStabilityV1: false, diagCountersV1: false },
  })
  return {
    fb, plugin, store, manager, routeCalls, roadCalls,
    setLoad(fn: LoadFn) { loadImpl = fn },
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
  }
}

/** 요청 출발지 기준 동 50m → 북 40m → 동 30m 가상 경로 */
function syntheticRoute(req: RouteRequest): RouteResult {
  const lat = req.origin[1]
  const lon = req.origin[0]
  const p0 = req.origin
  const p1 = offset(lat, lon, 50, 0)
  const p2 = offset(lat, lon, 50, 40)
  const p3 = offset(lat, lon, 80, 40)
  return {
    provider: 'ors', distance: 120, duration: 90,
    polyline: [p0, p1, p2, p3],
    steps: [
      { distance: 50, duration: 37, maneuverType: 'depart', instruction: { ko: '직진', en: 'Go', ja: '直進', 'zh-Hans': 'Go', 'zh-Hant': 'Go' }, geometryIndex: 0, location: p0 },
      { distance: 40, duration: 30, maneuverType: 'right', instruction: { ko: '40m 후 우회전', en: 'Turn right in 40m', ja: '40m先を右折', 'zh-Hans': 'Turn right in 40m', 'zh-Hant': 'Turn right in 40m' }, geometryIndex: 1, location: p1 },
      { distance: 30, duration: 23, maneuverType: 'left', instruction: { ko: '30m 후 좌회전', en: 'Turn left in 30m', ja: '30m先を左折', 'zh-Hans': 'Turn left in 30m', 'zh-Hant': 'Turn left in 30m' }, geometryIndex: 2, location: p2 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착 · 주변 확인', en: 'Arrived · look around', ja: '到着 · 周りを確認', 'zh-Hans': 'Arrived · look around', 'zh-Hant': 'Arrived · look around' }, geometryIndex: 3, location: p3 },
    ],
    fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: 'ORS · OSM 도보경로',
  }
}

async function toDetail(plugin: ToiletGlassesPlugin): Promise<void> {
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
  await sleep(4)
}
async function toMove(plugin: ToiletGlassesPlugin): Promise<void> {
  await toDetail(plugin)
  await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(4)
}

describe('v0.5.4 P0-1 — 단일 SDK 전송 실행기(직렬) · pageEpoch · 최신 렌더 병합', () => {
  it('모든 SDK 호출(create·rebuild·upgrade·image)은 한 번에 1건씩만 — 겹친 위치 갱신·탭에도 동시 전송 0', async () => {
    const s = await setup()
    // SDK 호출마다 3ms 지연 — 겹치면 maxActive > 1 로 드러난다
    s.fb.setDelay(3)
    // start 도중 여러 위치 갱신 + 탭·더블탭을 밀어 넣는다
    const startP = s.plugin.start()
    for (let i = 1; i <= 4; i++) {
      const p = offset(BASE.lat, BASE.lon, 25 * i, 0)
      s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: NOW0 })
    }
    await startP
    await sleep(5)
    // 상세 → 이동 + 로딩 점 순환 구간과 겹쳐도 직렬 유지
    await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(20)
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    // 느린 CI 에서도 충분하개: 모든 SDK 호출이 끝날 때까지 기다린다(고정 40ms 대기 금지)
    const deadline = Date.now() + 4000
    for (let quiet = 0; quiet < 2 && Date.now() < deadline; ) {
      await sleep(10)
      quiet = s.fb.stats().active === 0 ? quiet + 1 : 0
    }
    expect(s.fb.stats().maxActive).toBe(1)
    expect(s.fb.stats().active).toBe(0)
    // 로그는 항상 +X 다음 -X (중첩 없음)
    const stack: string[] = []
    for (const l of s.fb.log) {
      if (l.startsWith('+')) stack.push(l.slice(1))
      else expect(stack.pop()).toBe(l.slice(1))
    }
    expect(stack).toHaveLength(0)
    expect(s.fb.calls.create).toHaveLength(1) // 시작 화면은 정확히 1회
    expect(s.plugin.snapshot().view).toBe('move')
  })

  it('rebuild 진행 중 들어온 여러 render 요청은 최신 1회로 합쳐진다(추가 rebuild 없음)', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    const d = deferred<boolean>()
    s.fb.impl.rebuild = () => {
      s.fb.impl.rebuild = undefined
      return d.promise
    }
    const rebuildBefore = s.fb.calls.rebuild.length
    const openP = s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } }) // openDetail → rebuild 대기
    await sleep(3)
    expect(s.fb.calls.rebuild.length).toBe(rebuildBefore + 1)
    expect(s.plugin.snapshot().view).toBe('detail')
    // rebuild 가 대기 중일 때 render 요청 3개가 겹친다
    let resolved = 0
    const r2 = s.plugin['requestRender']().then((ok) => { resolved++; return ok })
    const r3 = s.plugin['requestRender']().then((ok) => { resolved++; return ok })
    expect(resolved).toBe(0)
    d.resolve(true)
    expect(await openP).toBe('opened')
    expect(await Promise.all([r2, r3])).toEqual([true, true])
    await sleep(5)
    // 이미 detail 레이아웃이 적용된 뒤라 추가 rebuild 없이 병합됐다
    expect(s.fb.calls.rebuild.length).toBe(rebuildBefore + 1)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect((s.plugin as any).lastSpec.kind).toBe('detail')
    expect(s.plugin['renderWaiters'].length).toBe(0)
  })

  it('pageEpoch — 업그레이드 도중 화면이 바뀌면 이전 화면 업그레이드를 멈추고 새 화면을 전체 재구축한다', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    await toMove(s.plugin) // 이동(직선)
    expect(s.plugin.snapshot().view).toBe('move')
    const rebuildBefore = s.fb.calls.rebuild.length
    // 25m 이동 → 이동 화면 render(업그레이드 경로) — 첫 upgrade 를 붙잡는다
    const d = deferred<boolean>()
    s.fb.impl.upgrade = () => {
      s.fb.impl.upgrade = undefined
      return d.promise
    }
    const p = offset(BASE.lat, BASE.lon, 25, 0)
    const upBefore = s.fb.calls.upgrade.length
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: NOW0 })
    expect(await waitFor(() => s.fb.calls.upgrade.length > upBefore)).toBe(true) // upgrade 대기 중
    const upgradesDuringBlock = s.fb.calls.upgrade.length
    // 그 사이 더블탭 → 상세로 뒤로(화면 세대 pageEpoch 증가)
    const backP = s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })
    expect(await waitFor(() => s.plugin.snapshot().view === 'detail')).toBe(true)
    d.resolve(false) // 늦게 끝난 업그레이드가 실패/중단돼도 새 화면은 살아 있어야 한다
    expect(await backP).toBe('back')
    expect(await waitFor(() => (s.plugin as any).lastSpec?.kind === 'detail')).toBe(true)
    await sleep(15)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect((s.plugin as any).lastSpec.kind).toBe('detail')
    // 상세 화면으로 전체 재구축이 일어났고, 그 뒤에 이동 화면 텍스트 업그레이드가 더는 나가지 않는다
    expect(s.fb.calls.rebuild.length).toBeGreaterThan(rebuildBefore)
    const lastRebuild = s.fb.calls.rebuild.at(-1)
    expect(lastRebuild.textObject.length).toBe(5) // 상세: 카드·본문·구분선·출처·힌트
    const upgradesAfterRebuild = s.fb.calls.upgrade.slice(upgradesDuringBlock)
    expect(upgradesAfterRebuild.length).toBe(0)
    expect(s.plugin.snapshot().lastRenderOk).toBe(true)
  })

  it('NEW-01 — 다른 화면 세대(pageEpoch)의 늦은 이미지 작업은 보내지 않는다(로딩 핀 아트)', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(10)
    expect(s.fb.calls.image.filter((x) => x.containerID === CID.loadingArt)).toHaveLength(1)
    // 로딩 화면(이전 세대)의 늦은 핀 아트 작업을 대기열에 끼워 넣는다
    const staleEpoch = (s.plugin as any).pageEpoch - 1
    ;(s.plugin as any).pendingImages.set(CID.loadingArt, {
      id: CID.loadingArt, name: 'loadingArt', key: 'loadingArt|96x110|stale', raw: () => [9, 9, 9], epoch: staleEpoch,
    })
    await s.plugin.renderPage()
    expect(await waitFor(() => (s.plugin as any).pendingImages.size === 0)).toBe(true)
    await sleep(10)
    expect((s.plugin as any).pendingImages.size).toBe(0)
    expect(s.fb.calls.image.filter((x) => x.containerID === CID.loadingArt)).toHaveLength(1) // 다시 보내지 않음
  })

  it('NEW-07 — rebuild 실패는 lastSpec=null 로 끊고 같은 화면을 자동 재적용한다', async () => {
    const s = await setup({ renderRetryDelayMs: 5 })
    await s.plugin.start()
    await sleep(5)
    let first = true
    s.fb.impl.rebuild = async () => {
      if (first) {
        first = false
        return false
      }
      return true
    }
    await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(s.plugin.snapshot().lastRenderOk).toBe(false)
    expect((s.plugin as any).lastSpec).toBeNull() // 성공으로 기록하지 않는다
    // 재시도 지연(5ms) 뒤 전체 재구축
    expect(await waitFor(() => (s.plugin as any).lastSpec?.kind === 'detail' && s.plugin.snapshot().lastRenderOk === true)).toBe(true)
    expect((s.plugin as any).lastSpec.kind).toBe('detail')
    expect(s.plugin.snapshot().lastRenderOk).toBe(true)
    expect(s.fb.calls.rebuild.length).toBeGreaterThanOrEqual(3) // list + 실패 + 재구축
  })

  it('NEW-07 — textContainerUpgrade false 반환은 lastSpec=null 후 전체 재구축으로 복구한다', async () => {
    const s = await setup({ renderRetryDelayMs: 5 })
    await s.plugin.start()
    await sleep(5)
    await toMove(s.plugin)
    const rebuildBefore = s.fb.calls.rebuild.length
    let failOnce = true
    s.fb.impl.upgrade = async () => {
      if (failOnce) {
        failOnce = false
        return false
      }
      return true
    }
    const p = offset(BASE.lat, BASE.lon, 25, 0)
    const rbBefore = s.fb.calls.rebuild.length
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: NOW0 })
    // 업그레이드 false → lastSpec=null → 재시도(5ms) 뒤 전체 재구축으로 복구
    expect(await waitFor(() => s.fb.calls.rebuild.length > rbBefore && (s.plugin as any).lastSpec?.kind === 'move' && s.plugin.snapshot().lastRenderOk === true)).toBe(true)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().lastRenderOk).toBe(true)
    expect((s.plugin as any).lastSpec.kind).toBe('move')
    expect(s.fb.calls.rebuild.length).toBeGreaterThan(rebuildBefore) // 업그레이드 실패 → 전체 재구축 복구
  })
})

describe('v0.5.4 BUG-10 — 목록 표시 행 ↔ 선택 시설 정합성(displayedEntries)', () => {
  it('재정렬 rebuild 가 진행 중일 때 탭한 인덱스는 화면에 그려진 이전 목록 기준으로 연다', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    let spec = s.plugin.buildSpec()
    expect(spec.list!.items[0]).toContain('부산역 화장실') // 100m 동 → 1위
    expect(s.plugin.snapshot().displayedEntries).toBe(2)
    // 서쪽으로 150m 이동하면 서면 화장실(200m 서 → 50m)·부산역 화장실(250m) 순서로 뒤집힌다 → rebuild 대기
    const d = deferred<boolean>()
    s.fb.impl.rebuild = () => {
      s.fb.impl.rebuild = undefined
      return d.promise
    }
    const p = offset(BASE.lat, BASE.lon, -150, 0)
    const rbBefore = s.fb.calls.rebuild.length
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 270, timestamp: NOW0 })
    expect(await waitFor(() => s.fb.calls.rebuild.length > rbBefore)).toBe(true)
    // 아직 기기에 이전 목록이 떠 있다 — 인덱스 0 은 화면의 1위(부산역 화장실)여야 한다
    expect(s.plugin.snapshot().view).toBe('list')
    const tapP = s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    await sleep(3)
    // 화면에 그려진 목록(부산역 화장실 1위)의 스냅샷으로 선택한다 — 아직 rebuild 는 진행 중
    expect(s.plugin.snapshot().selected).toBe('osm:n1')
    d.resolve(true)
    expect(await tapP).toBe('opened')
    expect(await waitFor(() => (s.plugin as any).lastSpec?.kind === 'detail')).toBe(true)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(textOf(s.plugin.buildSpec(), 'detailCard')).toContain('부산역 화장실')
    // 상세 → 목록으로 돌아가면 새 순서가 그려지고, 이제 인덱스 0 은 서면 화장실
    await sleep(10) // rebuild 잠금(1ms) 해제
    await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })
    spec = s.plugin.buildSpec()
    expect(spec.list!.items[0]).toContain('서면 화장실')
    await sleep(5)
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('opened')
    expect(s.plugin.snapshot().selected).toBe('osm:n3')
  })

  it('목록 화면이 아닐 때(또는 아직 목록을 그리지 않았을 때)의 목록 탭은 무시한다', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    await toDetail(s.plugin)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect(await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
  })
})

describe('v0.5.4 BUG-15·NEW-03 — 이동 세션 격리 (navEpoch + requestId)', () => {
  it('이동 화면을 떠났다가 같은 시설로 다시 들어오면 옛 요청 결과가 새 요청을 덮지 않는다', async () => {
    const d1 = deferred<RouteResult>()
    const d2 = deferred<RouteResult>()
    const results = [d1, d2]
    let n = 0
    const s = await setup({
      routing: { routeImpl: () => results[Math.min(n++, results.length - 1)].promise },
    })
    await s.plugin.start()
    await sleep(5)
    await toMove(s.plugin)
    // 첫 요청(대기)
    const t1 = s.plugin.handleEvent({ textEvent: { eventType: CLICK } })
    await sleep(3)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    // 더블탭으로 상세로 나갔다가(요청 취소) 다시 이동 화면으로 들어와 새 요청
    await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('detail')
    // 최소 간격(30초) 뒤 다시 이동 → 새 요청
    s.advance(31_000)
    s.fb.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: s.nowMs() })
    await sleep(3)
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // 다시 이동
    await sleep(5)
    const t2 = s.plugin.handleEvent({ textEvent: { eventType: CLICK } }) // 두 번째 요청
    expect(await waitFor(() => s.routeCalls.length === 2)).toBe(true)
    expect(s.routeCalls).toHaveLength(2)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    // 첫(옛) 요청이 뒤늦게 성공해도 무시돼야 한다
    d1.resolve(syntheticRoute(s.routeCalls[0]))
    await t1
    await sleep(10)
    expect(s.plugin.snapshot().routeStatus).toBe('requesting')
    expect(s.plugin.snapshot().moveMode).toBe('straight')
    // 새 요청이 성공하면 그때 반영된다
    d2.resolve(syntheticRoute(s.routeCalls[1]))
    expect(await t2).toBe('routed')
    expect(s.plugin.snapshot().routeStatus).toBe('active')
    expect(s.plugin.snapshot().moveMode).toBe('route')
  })

  it('manager — 취소 뒤 늦은 finally 가 새 요청의 inFlight 를 풀지 않는다', async () => {
    let nowMs = NOW0
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now: () => new Date(nowMs) })
    await store.load()
    await store.setProvider('ors')
    await store.setKey('ors', 'eyTESTKEY1234567890')
    await store.setConsent()
    const d1 = deferred<RouteResult>()
    const d2 = deferred<RouteResult>()
    let n = 0
    const ds = [d1, d2]
    const manager = new RoutingManager({
      settings: store,
      providers: {
        ors: { id: 'ors', attribution: 't', fetchRoute: (req) => ds[n++].promise },
        tmap: { id: 'tmap', attribution: 't', fetchRoute: (req) => ds[n++].promise },
      },
      now: () => new Date(nowMs),
      timeoutMs: 8000,
    })
    const input = { origin: [129.0422, 35.1152] as Coord, destination: [129.0433, 35.1152] as Coord, destinationId: 'osm:n1' }
    const p1 = manager.requestRoute(input, { reason: 'initial' })
    expect(manager.isBusy()).toBe(true)
    manager.cancelRoute()
    expect(manager.isBusy()).toBe(false)
    nowMs += 31_000 // 최소 간격 뒤 새 요청
    const p2 = manager.requestRoute(input, { reason: 'initial' })
    expect(manager.isBusy()).toBe(true)
    // 옛 요청이 늦게 끝난다
    d1.resolve(syntheticRoute({ ...input, origin: input.origin, destination: input.destination } as RouteRequest))
    const o1 = await p1
    expect(o1.ok).toBe(false)
    if (!o1.ok) expect(o1.kind).toBe('cancelled')
    expect(manager.isBusy()).toBe(true) // 새 요청은 아직 진행 중 — 늦은 finally 가 풀지 않는다
    // 새 요청이 busy 로 거절되지 않는다
    d2.resolve(syntheticRoute({ ...input, origin: input.origin, destination: input.destination } as RouteRequest))
    const o2 = await p2
    expect(o2.ok).toBe(true)
    expect(manager.isBusy()).toBe(false)
  })
})

describe('v0.5.4 NEW-04·05·06 — 종료 대화상자 · 렌더 중지/재개 · 메뉴 세대', () => {
  it('exitPending 동안 렌더·이미지 전송을 멈추고, 취소(아니오)되면 미뤄 둔 최신 렌더를 1번 보낸다', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    const d = deferred<boolean>()
    s.fb.impl.shutdown = () => {
      s.fb.impl.shutdown = undefined
      return d.promise
    }
    const exitP = s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } }) // 종료 확인 열림(대기)
    expect(await waitFor(() => s.fb.calls.shutdown.length === 1)).toBe(true)
    const before = { rebuild: s.fb.calls.rebuild.length, upgrade: s.fb.calls.upgrade.length, image: s.fb.calls.image.length }
    // 대화상자가 열려 있는 동안 위치가 25m 이동 → 렌더는 미뤄진다
    const p = offset(BASE.lat, BASE.lon, 25, 0)
    s.fb.loc({ latitude: p[1], longitude: p[0], heading: 90, timestamp: NOW0 })
    await sleep(15)
    expect(s.fb.calls.rebuild.length).toBe(before.rebuild)
    expect(s.fb.calls.upgrade.length).toBe(before.upgrade)
    expect(s.fb.calls.image.length).toBe(before.image)
    // 대화상자가 떠 있는 동안의 탭·더블탭은 무시(중복 종료 호출 없음)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })).toBe('ignored')
    expect(s.fb.calls.shutdown).toHaveLength(1)
    // "아니오" → 잠금 해제 + 미뤄 둔 렌더 1회
    d.resolve(false)
    expect(await exitP).toBe('ignored')
    const d1 = formatDistance(haversineM(p[1], p[0], F1.lat, F1.lon))
    expect(await waitFor(() => (s.plugin.buildSpec().list?.items[0] ?? '').includes(`${d1} · 부산역 화장실`))).toBe(true)
    await sleep(15) // rebuild 잠금(1ms) 해제
    expect(s.fb.calls.rebuild.length + s.fb.calls.upgrade.length).toBeGreaterThan(before.rebuild + before.upgrade)
    // 이후 종료 "예" → exited
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('exited')
  })

  it('NEW-06 — 화면 세대(pageEpoch)가 바뀐 뒤 도착한 이전 메뉴 선택은 무시한다', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    const listMenu = s.plugin.currentMenu()
    const refreshId = listMenu.find((m) => m.action === 'refresh')!.id
    // 상세로 넘어가는 rebuild 를 붙잡아 둔다 → lastSpec 은 아직 목록 세대
    const d = deferred<boolean>()
    s.fb.impl.rebuild = () => {
      s.fb.impl.rebuild = undefined
      return d.promise
    }
    const openP = s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
    expect(await waitFor(() => s.plugin.snapshot().view === 'detail')).toBe(true)
    // 이전 목록 메뉴에서 고른 itemID 가 뒤늦게 도착 → 현재(상세) 메뉴에 같은 id 가 있어도 실행 금지
    const res = await s.plugin.handleEvent({ menuItemClickEvent: { itemID: refreshId } })
    expect(res).toBe('ignored')
    expect(s.plugin.snapshot().view).toBe('detail')
    d.resolve(true)
    await openP
    await sleep(10) // rebuild 잠금 해제
    // 새 세대의 메뉴는 정상 동작한다(상세 → 목록으로)
    const detailMenu = s.plugin.currentMenu()
    const toList = detailMenu.find((m) => m.action === 'toList' || m.action === 'toDetail')!
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: toList.id } })).toBe('back')
    expect(s.plugin.snapshot().view).toBe('list')
  })

  it('NEW-06 — 같은 세대라도 표시한 메뉴 라벨과 현재 라벨이 다르면 무시한다', async () => {
    const s = await setup()
    await s.plugin.start()
    await sleep(5)
    const menu = s.plugin.currentMenu()
    const target = menu[0]
    ;(s.plugin as any).lastSpec.menu[0].name = '다른 라벨'
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: target.id } })).toBe('ignored')
  })
})

describe('v0.7.0 — 도로 데이터 roadDataKey(커버리지) 재사용 · 고정 축척 단계', () => {
  it('약도 도로선은 커버리지 기준으로 재사용한다 — heading 회전·커버리지 안 이동은 재요청 0회, 축척 단계는 300/500/750/1000m + 15% 히스테리시스', async () => {
    const s = await setup()
    const { RenderScheduler } = await import('../src/glasses/render-scheduler.ts')
    const sched = new RenderScheduler()
    // 고정 축척 단계 + 경계 15% 히스테리시스 (기존 50m 단위 연속 계산을 대체)
    expect(sched.stableSpanForDistance(100, null)).toBe(300)
    expect(sched.stableSpanForDistance(130, null)).toBe(500)
    expect(sched.stableSpanForDistance(200, null)).toBe(750)
    expect(sched.stableSpanForDistance(250, null)).toBe(1000)
    expect(sched.stableSpanForDistance(80, 300)).toBe(300) // raw 320 — 300 ± 15% 안 → 유지
    expect(sched.stableSpanForDistance(140, 300)).toBe(500) // 경계 밖 → 500
    // 도로 데이터 키에는 heading 이 들어가지 않는다(회전만으로 재요청 0회)
    expect(sched.roadDataKey(35.1152, 129.0422, 300, 't')).toBe(sched.roadDataKey(35.1152, 129.0422, 300, 't'))
    expect(sched.roadFetchSpan(300)).toBe(450)

    await s.plugin.start()
    await sleep(5)
    await s.plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: 0 } })
    await sleep(5)
    await s.plugin.handleEvent({ sysEvent: { eventType: 0 } })
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.roadCalls.length).toBe(1)
    expect(s.roadCalls[0].spanM).toBe(450) // 표시 폭 300m × 1.5 — 넉넉히 받아 재사용

    // heading 회전(0 → 30°, EMA 로 15° 이상) — 약도는 다시 그리지만 도로선 요청은 그대로 1회
    for (let i = 0; i < 3; i++) {
      s.fb.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 30, timestamp: s.nowMs() })
      await sleep(10)
    }
    expect(s.roadCalls.length).toBe(1)

    // 커버리지 안(반경 75m) 이동 — 같은 축척이면 새 요청 없음
    const p30 = offset(BASE.lat, BASE.lon, 30, 0)
    s.fb.loc({ latitude: p30[1], longitude: p30[0], heading: 0, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.roadCalls.length).toBe(1)

    // 커버리지 밖(150m) 이동 — 새 영역을 받는다
    const p150 = offset(BASE.lat, BASE.lon, 150, 0)
    s.fb.loc({ latitude: p150[1], longitude: p150[0], heading: 0, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.roadCalls.length).toBe(2)

    // 도로 데이터 키는 heading 변화로 바뀌지 않는다
    const k1 = sched.roadDataKey(35.1152, 129.0422, 300, 't')
    const s2 = new RenderScheduler()
    expect(s2.roadDataKey(35.1152, 129.0422, 300, 't')).toBe(k1)
  })

  it('pageEpoch — Abort 이후 늦게 끝난 도로선 응답은 현재 화면 약도를 덮지 않는다', async () => {
    const d1 = deferred<RoadLine[] | null>()
    let call = 0
    const s = await setup({
      loadRoadLines: () => {
        call++
        if (call === 1) return d1.promise
        return Promise.resolve(ROADS)
      },
    })
    await s.plugin.start()
    await sleep(5)
    await toDetail(s.plugin) // detail 은 도로선을 요청하지 않습니다? (detail 에서는 요청 안 함)
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // move → 도로선 요청 1(대기)
    expect(await waitFor(() => call === 1)).toBe(true)
    expect(call).toBe(1)
    // 상세로 돌아가 취소
    await sleep(10) // rebuild 잠금 해제
    await s.plugin.handleEvent({ textEvent: { eventType: DOUBLE } })
    expect(s.plugin.snapshot().view).toBe('detail')
    const sketchOk = (s.plugin as any).sketchKey
    // 옛 도로선 응답이 늦게 도착
    d1.resolve([{ classCode: 3, points: [[35.115, 129.042], [35.12, 129.05]] }])
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('detail')
    expect((s.plugin as any).sketchKey).toBe(sketchOk) // 약도 모델이 덮이지 않았다
  })
})

describe('v0.5.4 UX-07 — noNearby 자동 재검색(100m 이동 + 15s 간격)', () => {
  it('주변에 없음 → 이동 100m·15초를 모두 넘기면 자동으로 다시 검색한다', async () => {
    let haveFacilities = false
    let loads = 0
    const s = await setup({
      loadFacilities: async () => {
        loads++
        return { facilities: haveFacilities ? [F1] : [], region: 'kr', regions: ['kr'] }
      },
    })
    await s.plugin.start()
    await sleep(5)
    expect(s.plugin.snapshot().view).toBe('message')
    expect(s.plugin.snapshot().messageLines.join(' ')).toContain('화장실이 없습니다')
    expect(loads).toBe(1)
    // 15초 전에는 150m 를 벗어나도 재검색하지 않는다(확장 아님 — 도보 API 호출 없음)
    s.advance(5000)
    haveFacilities = true
    const far = offset(BASE.lat, BASE.lon, 150, 0)
    s.fb.loc({ latitude: far[1], longitude: far[0], heading: 90, timestamp: NOW0 })
    await sleep(20)
    expect(loads).toBe(1)
    // 15초를 넘기자 자동 재검색 → 목록
    s.advance(11_000)
    const far2 = offset(BASE.lat, BASE.lon, 160, 0)
    s.fb.loc({ latitude: far2[1], longitude: far2[0], heading: 90, timestamp: NOW0 })
    expect(await waitFor(() => loads === 2)).toBe(true)
    expect(await waitFor(() => s.plugin.snapshot().view === 'list')).toBe(true)
    expect(loads).toBe(2)
    expect(s.plugin.snapshot().view).toBe('list')
  })

  it('15초가 지났어도 100m 미만 이동이면 재검색하지 않는다', async () => {
    let loads = 0
    const s = await setup({
      loadFacilities: async () => {
        loads++
        return { facilities: [], region: 'kr', regions: ['kr'] }
      },
    })
    await s.plugin.start()
    await sleep(5)
    expect(loads).toBe(1)
    s.advance(20_000)
    const near = offset(BASE.lat, BASE.lon, 60, 0)
    s.fb.loc({ latitude: near[1], longitude: near[0], heading: 90, timestamp: NOW0 })
    await sleep(20)
    expect(loads).toBe(1)
  })
})

describe('v0.5.4 UX-05·06 — 목록 행 거리·이름·상태 + LIST_Y 48', () => {
  const opts: any = { lang: 'ko', now: new Date(NOW0), measured: true }

  it('긴 이름은 남은 폭에서 축약하고 행 전체는 560px·63바이트 안에 들어간다', () => {
    const long = fac({ id: 'osm:long', lat: 35.1152, lon: 129.0433, name: '아주아주아주아주아주아주아주아주 긴 이름의 화장실 시설' })
    const row = listRow({ facility: long, distanceM: 1234, bearingDeg: 90 }, opts)
    expect(row).toMatch(/^1\.2 km · .+ · 열림 · 무료$/)
    expect(row).toContain('…')
    expect(textWidthPx(row)).toBeLessThanOrEqual(LIST_ROW_TEXT_PX)
    expect(new TextEncoder().encode(row).length).toBeLessThanOrEqual(63)
  })

  it('거리 → 이름 → 상태 순서이고 이름 없는 시설도 이름 자리를 지킨다', () => {
    const unnamed = fac({ id: 'osm:x', lat: 35.1152, lon: 129.0433, name: '' })
    const row = listRow({ facility: unnamed, distanceM: 100, bearingDeg: 90 }, opts)
    expect(row).toBe('100m · 이름 없는 화장실 · 열림 · 무료')
    expect(LIST_Y).toBe(48)
  })
})

describe('v0.5.4 P0-12 — 폰 지도 스타일 폴백', () => {
  it('첫 번째 스타일이 실패하면 다음 스타일로 다시 시도한다', async () => {
    const tried: string[] = []
    class FakeMap {
      handlers: Record<string, Array<(...a: any[]) => void>> = {}
      constructor(o: any) {
        tried.push(o.style)
        setTimeout(() => {
          const cbs = this.handlers[o.style.includes('bad') ? 'error' : 'load'] ?? []
          for (const cb of cbs) cb(new Error('style error'))
        }, 0)
      }
      once(ev: string, cb: (...a: any[]) => void) {
        ;(this.handlers[ev] ||= []).push(cb)
      }
      addSource() {}
      addLayer() {}
      on() {}
      remove() {}
    }
    const ctrl = new PhoneMapController({
      loadMaplibre: async () => ({ Map: FakeMap }),
      supportsWebGL: () => true,
      styleUrls: ['https://bad.example/style.json', 'https://tiles.openfreemap.org/styles/liberty'],
      loadRoadLines: async () => ROADS,
      renderSketch: () => {},
      timeoutMs: 200,
    })
    const mode = await ctrl.start({ container: {} as any, center: BASE, facilities: [F1] })
    expect(tried).toEqual(['https://bad.example/style.json', 'https://tiles.openfreemap.org/styles/liberty'])
    expect(mode).toBe('maplibre')
  })
})
