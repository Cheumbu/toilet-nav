/**
 * v1.0.0 Beta — 통합 실시간 내비 패치 plugin 통합 테스트.
 *
 *  ① 롤백 플래그 — adaptiveSketch · unifiedScheduler · fastLocationFallback · autoHeadingFusion ·
 *     autoRerouteDefault · localRejoinHint 를 끄면 v0.9.6 동작으로 돌아간다
 *  ② urgentSketch — 큰 회전(≥45°) → 긴급 약도(1,500ms 하한 · 긴급 예산 소모 · 전환 예산 0)
 *  ③ unifiedScheduler — latest-wins(대기열 최신 1개) · 이전 여정(journeyId) 작업 폐기
 *  ④ compassPrompt — 첫 이동 시작 1회 opt-in 카드(지원 기기만) · 탭=켜기 · 더블탭=건너뛰기 · 재표시 없음
 *  ⑤ quickDestinationSwitch — 메뉴 → 확인(탭=전환 · 더블탭=취소) → 직선 안내 즉시 · API 0회 · 자동 전환 없음
 *  ⑥ arrivalV2 — 30m 근처 메뉴 `도착 확인` → 사용자 확인으로 도착
 */
import { describe, expect, it } from 'vitest'
import {
  COMPASS_PROMPT_STORAGE_KEY,
  DEFAULT_FEATURE_FLAGS,
  RENDER_SKETCH_MIN_MS,
  RENDER_SKETCH_MOVE_M,
  SKETCH_IMAGE_BYTES,
} from '../src/config.ts'
import { ToiletGlassesPlugin, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { CID } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'

const NOW0 = new Date('2026-12-31T12:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const DOUBLE = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
const LAT_PER_M = 1 / 110540

function east(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + m * LON_PER_M }
}
function north(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat + m * LAT_PER_M, longitude: BASE.lon }
}

function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}

const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.003]] }]

function fakeBridge() {
  const calls = {
    create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as any[],
    getAppLocation: [] as any[],
  }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: any) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation(o?: unknown) { calls.getAppLocation.push(o ?? {}); return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, storage, loc: (l: any) => locCb?.(l) }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
const menuOf = (spec: PageSpec): string[] => (spec.menu ?? []).map((m) => `${m.id}:${m.name}`)
const sketchPushes = (calls: { image: any[] }) => calls.image.filter((x) => x.containerID === CID.sketch)

interface SetupOpts {
  facilities?: DisplayFacility[]
  flags?: Record<string, boolean>
  compassSupport?: () => boolean
  onCompassConsent?: () => void
  initialLocation?: any
  withRoute?: boolean
  routeDistanceM?: number
  storageInitial?: Record<string, string>
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = opts.facilities ?? [fac('osm:n1', east(78).latitude, east(78).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const routeCalls: RouteRequest[] = []
  const route: RouteResult = {
    provider: 'ors', distance: opts.routeDistanceM ?? 78, duration: 62,
    polyline: [[BASE.lon, BASE.lat] as Coord, [BASE.lon + 50 * LON_PER_M, BASE.lat] as Coord, [BASE.lon + 78 * LON_PER_M, BASE.lat] as Coord],
    steps: [
      { distance: 50, duration: 40, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }, geometryIndex: 0 },
      { distance: 28, duration: 22, maneuverType: 'right', instruction: { ko: '우회전', en: 'Right', ja: '右折', 'zh-Hans': '右转', 'zh-Hant': '右轉' }, geometryIndex: 1 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': '到达', 'zh-Hant': '到達' }, geometryIndex: 2 },
    ],
    fetchedAt: 1, origin: [BASE.lon, BASE.lat], destination: east(78) as unknown as Coord, attribution: 'ORS · OSM 도보경로',
  }
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (req: RouteRequest) => { routeCalls.push(req); return Promise.resolve({ ...route, provider: id }) },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  for (const [k, v] of Object.entries(opts.storageInitial ?? {})) fb.storage.set(k, v)
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: opts.initialLocation ?? { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko', now, unlockDelayMs: 1, flags: { inputReliabilityV3: false, ...(opts.flags ?? {}) },
    routingSettings: store, routingManager: manager,
    ...(opts.compassSupport ? { compassSupport: opts.compassSupport } : {}),
    ...(opts.onCompassConsent ? { onCompassConsent: opts.onCompassConsent } : {}),
  })
  await plugin.start()
  await sleep(5)
  const p: any = plugin as any
  const withLoc = (l: any) => ({ accuracy: 8, ...l })
  return {
    fb, plugin, p, store, routeCalls,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
    loc(l: any) { fb.loc(withLoc(l)) },
    async toDetail(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(6)
    },
    async toMove(index = 0) {
      await this.toDetail(index)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(15)
    },
  }
}

// =========================================================================== ① 롤백 플래그
describe('v1.0.0 ① 롤백 플래그 — 끄면 v0.9.6 동작으로 돌아간다', () => {
  it('기본값 — 약도 3,000ms · 공통 예산 ON · 빠른 폴링(1,500ms) · 변위 헤딩 ON · 자동 재탐색 기본 ON', async () => {
    const s = await setup()
    expect(s.p.scheduler.intervals.sketchMs).toBe(RENDER_SKETCH_MIN_MS)
    expect(s.p.scheduler.intervals.sketchMoveM).toBe(RENDER_SKETCH_MOVE_M) // v1.3.2 — 기본 5m
    expect(s.p.scheduler.intervals.sketchMaxWaitMs).toBe(6000)
    expect(s.p.scheduler.sharedImageOk(10 * 1024 * 1024, s.nowMs())).toBe(false)
    expect(s.p.moveLocationPollMs).toBe(1500)
    expect(s.p.source.pushDegradedGapMs).toBe(2000)
    expect(s.p.heading.displacementEnabled).toBe(true)
    expect(s.plugin.snapshot().autoRerouteSetting).toBe(true)
    expect(s.plugin.snapshot().autoRerouteExplicit).toBe(false)
    expect(s.plugin.snapshot().voiceHapticEnabled).toBe(false)
    expect(DEFAULT_FEATURE_FLAGS.voiceHaptic).toBe(false)
  })

  it('adaptiveSketch=false → 약도 5,000ms · 10m · 15,000ms', async () => {
    const s = await setup({ flags: { adaptiveSketch: false } })
    expect(s.p.scheduler.intervals.sketchMs).toBe(5000)
    expect(s.p.scheduler.intervals.sketchMoveM).toBe(10)
    expect(s.p.scheduler.intervals.sketchMaxWaitMs).toBe(15_000)
  })

  it('unifiedScheduler=false → 공통 이미지 예산을 판정하지 않는다', async () => {
    const s = await setup({ flags: { unifiedScheduler: false } })
    expect(s.p.scheduler.sharedImageOk(10 * 1024 * 1024, s.nowMs())).toBe(true)
  })

  it('fastLocationFallback=false → 폴링 2,000ms · 공백 3,000ms', async () => {
    const s = await setup({ flags: { fastLocationFallback: false } })
    expect(s.p.moveLocationPollMs).toBe(2000)
    expect(s.p.source.pushDegradedGapMs).toBe(3000)
  })

  it('autoHeadingFusion=false → 변위 벡터 헤딩 OFF(v0.8.1 기본값)', async () => {
    const s = await setup({ flags: { autoHeadingFusion: false } })
    expect(s.p.heading.displacementEnabled).toBe(false)
  })

  it('autoRerouteDefault=false → 미저장이면 자동 재탐색 OFF · 명시 1 이면 ON(v0.9.6)', async () => {
    const off = await setup({ flags: { autoRerouteDefault: false } })
    expect(off.store.autoReroute).toBe(true) // 저장소 자체는 기본 ON 이지만…
    expect(off.plugin.snapshot().autoRerouteSetting).toBe(true)
    expect(off.plugin.snapshot().autoRerouteActive).toBe(false) // 명시 '1' 이 아니므로 플러그인은 OFF 로 판정
    await off.store.setAutoReroute(true)
    expect(off.plugin.snapshot().autoRerouteActive).toBe(true)
  })
})

// =========================================================================== ② urgentSketch
describe('v1.0.0 ② urgentSketch — 큰 회전(≥45°) → 긴급 약도(1,500ms 하한 · 긴급 예산)', () => {
  it('직선 이동 중 90° 회전 → 긴급 약도 1장 · 전환 예산 미소모 · 전송 후 플래그 해제', async () => {
    const s = await setup()
    // plugins 기본 renderTiers: fast 600 · dial 1500 · sketch 3000
    await s.toMove()
    await sleep(20)
    const before = sketchPushes(s.fb.calls).length
    expect(s.plugin.snapshot().sketchUrgentPending).toBe(false)

    // heading 90 → 180 (Δ90° ≥ 45°) — 헤딩 엔진 turn-detector 는 2 fix 일치에서 스냅한다
    s.advance(100)
    s.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 180, timestamp: s.nowMs() })
    await sleep(20)
    s.advance(500)
    s.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 180, timestamp: s.nowMs() })
    await sleep(30)
    expect(s.plugin.snapshot().sketchUrgentPending).toBe(true)
    const pending = s.p.pendingImages.get(CID.sketch)
    expect(pending).toBeTruthy()
    expect(pending.urgentSketchKind).toBe('urgent')

    // 하한 1,500ms 전(1,400ms)에는 보내지 않는다
    s.advance(800)
    s.p.kickDrain()
    await sleep(25)
    expect(sketchPushes(s.fb.calls).length).toBe(before)

    // 1,500ms 경과(1,600ms) → 긴급 슬롯으로 전송(예약 3,000ms 전) · 긴급 예산 20,736B 소모 · 전환 예산 0
    s.advance(200)
    s.p.kickDrain()
    await sleep(30)
    expect(sketchPushes(s.fb.calls).length).toBe(before + 1)
    expect(s.plugin.snapshot().sketchUrgentPending).toBe(false)
    expect(s.p.scheduler.sketchUrgentBytesLastMinute(s.nowMs())).toBe(SKETCH_IMAGE_BYTES)
    expect(s.p.scheduler.sketchSwitchBytesLastMinute(s.nowMs())).toBe(0)
  })

  it('urgentSketch=false → 큰 회전에도 긴급 약도를 표시하지 않는다', async () => {
    const s = await setup({ flags: { urgentSketch: false } })
    await s.toMove()
    await sleep(20)
    s.advance(100)
    s.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 180, timestamp: s.nowMs() })
    await sleep(30)
    expect(s.plugin.snapshot().sketchUrgentPending).toBe(false)
    const pending = s.p.pendingImages.get(CID.sketch)
    expect(pending?.urgentSketchKind ?? undefined).toBeUndefined()
  })
})

// =========================================================================== ③ unifiedScheduler — latest-wins · 이전 여정 폐기
describe('v1.0.0 ③ unifiedScheduler — latest-wins · 이전 여정(journeyId) 작업 폐기', () => {
  it('같은 컨테이너에 새 작업이 오면 대기열은 최신 1개만 남는다(latest-wins)', async () => {
    const s = await setup()
    await s.toMove()
    await sleep(20)
    const p = s.p
    const mk = (key: string) => ({ id: CID.dial, name: 'dial', key, raw: () => [0], epoch: p.pageEpoch, journeyId: p.tripEpoch })
    p.pendingImages.set(CID.dial, mk('old-key'))
    p.pendingImages.set(CID.dial, mk('new-key'))
    expect(p.pendingImages.size).toBe(1)
    expect(p.pendingImages.get(CID.dial).key).toBe('new-key')
  })

  it('이전 여정(journeyId ≠ tripEpoch)의 약도 작업은 전송되지 않고 버려진다', async () => {
    const s = await setup()
    await s.toMove()
    await sleep(20)
    const p = s.p
    const before = s.fb.calls.image.length
    p.pendingImages.set(CID.sketch, {
      id: CID.sketch, name: 'sketch', key: 'stale-journey-key', raw: () => [0, 0],
      epoch: p.pageEpoch, journeyId: p.tripEpoch - 1,
    })
    p.pendingImages.set(CID.dial, {
      id: CID.dial, name: 'dial', key: 'stale-journey-dial', raw: () => [0, 0],
      epoch: p.pageEpoch, journeyId: p.tripEpoch - 1,
    })
    s.advance(10_000)
    p.kickDrain()
    await sleep(30)
    expect(s.fb.calls.image.length).toBe(before)
    expect(p.pendingImages.has(CID.sketch)).toBe(false)
    expect(p.pendingImages.has(CID.dial)).toBe(false)
  })
})

// =========================================================================== ④ compassPrompt
describe('v1.0.0 ④ compassPrompt — 첫 이동 시작 1회 opt-in 카드(지원 기기만)', () => {
  it('지원 기기 — 상세에서 이동 탭 → 안내 카드 · 탭=켜기(동의) → 이동 화면 · 다시 묻지 않는다', async () => {
    let consented = 0
    const s = await setup({ compassSupport: () => true, onCompassConsent: () => { consented++ } })
    await s.toDetail()
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(20)
    const snap = s.plugin.snapshot()
    expect(snap.view).toBe('message') // 이동 화면 대신 안내 카드
    const spec = s.plugin.buildSpec()
    expect(snap.messageLines[0]).toContain('나침반 방향을 켤까요?')
    expect(textOf(spec, 'msgCard')).toContain('탭하면 나침반 방향을 켜요')
    expect(textOf(spec, 'msgHint')).toContain('탭: 켜기 · 더블탭: 건너뛰기')
    expect(snap.compassEnabled).toBe(false) // 자동으로 켜지 않는다
    expect(snap.compassPromptShown).toBe(true)
    expect(s.fb.storage.get(COMPASS_PROMPT_STORAGE_KEY)).toBe('1')

    // 탭 = 동의 → 나침반 ON + 이동 화면
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(25)
    expect(consented).toBe(1)
    const after = s.plugin.snapshot()
    expect(after.view).toBe('move')
    expect(after.compassEnabled).toBe(true)
    expect(after.compassPromptPending).toBe(false)

    // 상세로 돌아갔다가 다시 이동 → 카드 없이 바로 이동 화면
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(15)
    expect(s.plugin.snapshot().view).toBe('detail')
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('move')
  })

  it('더블탭 = 건너뛰기 — 나침반은 OFF 유지 · 다시 묻지 않고 이동 화면으로', async () => {
    let consented = 0
    const s = await setup({ compassSupport: () => true, onCompassConsent: () => { consented++ } })
    await s.toDetail()
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('message')
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(25)
    const snap = s.plugin.snapshot()
    expect(snap.view).toBe('move')
    expect(snap.compassEnabled).toBe(false)
    expect(snap.compassPromptShown).toBe(true)
    expect(consented).toBe(0)
    // 두 번째 이동 시작 — 다시 묻지 않는다
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })
    await sleep(15)
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('move')
  })

  it('미지원 기기(iOS·데스크톱) — 카드 없이 바로 이동 화면', async () => {
    const s = await setup({ compassSupport: () => false })
    await s.toMove()
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().compassPromptPending).toBe(false)
    expect(s.fb.storage.get(COMPASS_PROMPT_STORAGE_KEY)).toBeUndefined()
  })

  it('이미 보여 준 기록이 저장돼 있으면(새 세션) 다시 묻지 않는다', async () => {
    const s = await setup({ compassSupport: () => true, storageInitial: { [COMPASS_PROMPT_STORAGE_KEY]: '1' } })
    expect(s.plugin.snapshot().compassPromptShown).toBe(true)
    await s.toMove()
    expect(s.plugin.snapshot().view).toBe('move')
  })

  it('이미 나침반을 켠 사용자에게는 카드를 보여 주지 않는다', async () => {
    const s = await setup({ compassSupport: () => true })
    s.plugin.setCompassEnabled(true)
    await s.toMove()
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().compassPromptPending).toBe(false)
  })

  it('compassPrompt=false(롤백) → 카드 없음', async () => {
    const s = await setup({ compassSupport: () => true, flags: { compassPrompt: false } })
    await s.toMove()
    expect(s.plugin.snapshot().view).toBe('move')
  })
})

// =========================================================================== ⑤ quickDestinationSwitch
describe('v1.0.0 ⑤ quickDestinationSwitch — 더 가까운 화장실로 확인 후 전환(API 0회)', () => {
  function twoFacilities(): DisplayFacility[] {
    return [
      fac('osm:near', east(40).latitude, east(40).longitude, '가까운 화장실'),
      fac('osm:far', east(100).latitude, east(100).longitude, '먼 화장실'),
    ]
  }

  it('더 먼 화장실로 이동 중 — 메뉴에 `더 가까운 화장실` · 선택 → 확인 대기 · 탭 → 전환 + 직선 안내 · API 0회', async () => {
    const s = await setup({ facilities: twoFacilities() })
    await s.toMove(1) // 목록 2번째 = 먼 화장실(100m)
    expect(s.plugin.snapshot().selected).toBe('osm:far')
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().quickSwitchCandidates.map((c) => c.id)).toEqual(['osm:near'])

    const spec = s.plugin.buildSpec()
    expect(menuOf(spec).some((m) => m.endsWith(':더 가까운 화장실'))).toBe(true)
    // 확인 전에는 목적지가 바뀌지 않는다(자동 전환 없음)
    expect(s.plugin.snapshot().selected).toBe('osm:far')
    const menuId = spec.menu!.find((m) => m.name === '더 가까운 화장실')!.id
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: menuId } })).toBe('updated')
    await sleep(15)
    const pending = s.plugin.snapshot().switchConfirm!
    expect(pending.facilityId).toBe('osm:near')
    // 힌트에 확인 문구 — 탭: 전환 · 더블탭: 취소
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toContain('가까운 화장실')
    expect(textOf(s.plugin.buildSpec(), 'hintMove')).toContain('더블탭: 취소')
    expect(s.plugin.snapshot().selected).toBe('osm:far') // 아직 전환 전
    const routeCallsBefore = s.routeCalls.length

    // 탭 = 전환 확정
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } })).toBe('switched')
    await sleep(25)
    const snap = s.plugin.snapshot()
    expect(snap.selected).toBe('osm:near')
    expect(snap.switchConfirm).toBeNull()
    expect(snap.moveMode).toBe('straight') // 즉시 직선 안내
    expect(snap.routeActive).toBe(false)
    expect(s.routeCalls.length).toBe(routeCallsBefore) // 도보 경로 API 0회
    expect(snap.displayedDistanceM).toBeCloseTo(40, 0)
  })

  it('더블탭 = 확인 취소 — 목적지는 그대로 · 화면도 이동 화면 유지', async () => {
    const s = await setup({ facilities: twoFacilities() })
    await s.toMove(1)
    const menuId = s.plugin.buildSpec().menu!.find((m) => m.name === '더 가까운 화장실')!.id
    await s.plugin.handleEvent({ menuItemClickEvent: { itemID: menuId } })
    await sleep(15)
    expect(s.plugin.snapshot().switchConfirm).not.toBeNull()
    expect(await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } })).toBe('ignored')
    await sleep(15)
    expect(s.plugin.snapshot().switchConfirm).toBeNull()
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().selected).toBe('osm:far')
  })

  it('위치가 갱신돼도 자동으로 전환되지 않는다 · quickDestinationSwitch=false 면 메뉴 항목도 없다', async () => {
    const s = await setup({ facilities: twoFacilities() })
    await s.toMove(1)
    s.advance(1000)
    s.loc({ latitude: east(95).latitude, longitude: east(95).longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().selected).toBe('osm:far')
    expect(s.plugin.snapshot().switchConfirm).toBeNull()

    const off = await setup({ facilities: twoFacilities(), flags: { quickDestinationSwitch: false } })
    await off.toMove(1)
    expect(off.plugin.snapshot().quickSwitchCandidates).toEqual([])
    expect(menuOf(off.plugin.buildSpec()).some((m) => m.endsWith(':더 가까운 화장실'))).toBe(false)
  })
})

// =========================================================================== ⑥ arrivalV2
describe('v1.0.0 ⑥ arrivalV2 — 30m 근처 `도착 확인` 메뉴 → 사용자 확인 도착', () => {
  it('25m 앞(정확도 8m) — navArrival near · 메뉴에 도착 확인 · 선택 → arrived', async () => {
    const target = north(25)
    const s = await setup({ facilities: [fac('osm:n25', target.latitude, target.longitude, '골목 화장실')] })
    await s.toMove()
    await sleep(20)
    expect(s.plugin.snapshot().view).toBe('move')
    expect(s.plugin.snapshot().navArrival).toBe('near')
    const spec = s.plugin.buildSpec()
    expect(menuOf(spec).some((m) => m.endsWith(':도착 확인'))).toBe(true)
    const menuId = spec.menu!.find((m) => m.name === '도착 확인')!.id
    expect(await s.plugin.handleEvent({ menuItemClickEvent: { itemID: menuId } })).toBe('updated')
    await sleep(20)
    expect(s.plugin.snapshot().navArrival).toBe('arrived')
  })

  it('정확도 불량(40m) — 10m 앞이어도 자동 도착 없음 · `목적지 근처 · 위치 확인 중`', async () => {
    const target = north(10)
    const s = await setup({
      facilities: [fac('osm:n10', target.latitude, target.longitude, '골목 화장실')],
      initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 0, accuracy: 40, timestamp: NOW0 },
    })
    await s.toMove()
    await sleep(20)
    // 같은 자리에서 여러 fix — 정확도 불량이라 arrived 로 넘어가지 않는다
    for (let i = 0; i < 4; i++) {
      s.advance(1000)
      s.loc({ latitude: BASE.lat, longitude: BASE.lon, heading: 0, accuracy: 40, timestamp: s.nowMs() })
      await sleep(15)
    }
    const snap = s.plugin.snapshot()
    expect(snap.navArrival).toBe('checking')
    // 화면 상태 줄에 확인 중 문구가 실린다(weakGps 상태 덮어쓰기보다 우선)
    expect(textOf(s.plugin.buildSpec(), 'dirState')).toContain('목적지 근처')
  })
})
