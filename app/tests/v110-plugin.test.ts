/**
 * v1.1.0 Beta — 포켓 내비게이션 + 달리기 적응형 안내 엔진 plugin 통합 테스트.
 *
 *  ① TTC(ttcManeuverV1) — 엔진 단계(곧/준비/즉시) · 회전 ID 단계 고정 · '여기서' 는 거리·신뢰도 게이트
 *  ② 속도 프로필(speedProfileV1) — 플러그인 자동 전환(WALK→RUN) · TTC 인자 전달 · RUN 화면 문구
 *  ③ BLE 우선순위(blePriorityV1) — 회전 임박 시 약도 전송 억제 · 임계 상태 우선 창
 *  ④ pocketHiddenPolicyV1 — BACKGROUND_RISK(`화면이 꺼져 안내 지연`) · RECOVERING(`위치 다시 맞추는 중`) · 새 fix 해제
 *  ⑤ 포켓 자동 진입 콜백(onNavigationActivity) — 이동 시작/뒤로/종료
 *  ⑥ 회귀 — v1.1.0 플래그 전부 OFF 면 v1.0.0 동작(고정 30m · 프로필/ttc 없음 · 약도 억제 없음)
 *  ⑦ 예측 위치(P1, 기본 OFF)는 도착·이탈·회전 완료 판정에 절대 쓰이지 않는다
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_FEATURE_FLAGS, MANEUVER_IMMINENT_M } from '../src/config.ts'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike, type PageSpec } from '../src/glasses/plugin.ts'
import { NavigationEngine } from '../src/core/navigation/engine.ts'
import { RouteTracker } from '../src/core/routing/tracker.ts'
import { predictDisplayPosition } from '../src/core/navigation/speed-profile.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine } from '../src/core/roads.ts'
import type { Coord } from '../src/core/routing/types.ts'
import type { Estimate as LocEstimate } from '../src/core/location/estimator.ts'
import type { ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'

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
function offset(lat: number, lon: number, eastM: number, northM: number): [number, number] {
  return [lat + northM * LAT_PER_M, lon + eastM * LON_PER_M]
}

function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}

const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.003]] }]
const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], getAppLocation: [] as any[] }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: any) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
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

// --------------------------------------------------------------------------- 엔진 TTC 테스트용
function routeFor(totalM = 78): RouteResult {
  return {
    provider: 'ors', distance: totalM, duration: 62,
    polyline: [[BASE.lon, BASE.lat] as Coord, [BASE.lon + 50 * LON_PER_M, BASE.lat] as Coord, [BASE.lon + totalM * LON_PER_M, BASE.lat] as Coord],
    steps: [
      { distance: 50, duration: 40, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
      { distance: 28, duration: 22, maneuverType: 'right', instruction: INSTR, geometryIndex: 1 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 2 },
    ],
    fetchedAt: 1, origin: [BASE.lon, BASE.lat] as Coord, destination: { lat: BASE.lat, lon: BASE.lon + totalM * LON_PER_M } as unknown as Coord,
    attribution: 'ORS · OSM 도보경로',
  }
}

const GOOD_EST = { lat: 0, lon: 0, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }

function trackerAt(alongM: number, nowMs: number, tracker: RouteTracker): ReturnType<RouteTracker['update']> {
  const [lat, lon] = offset(BASE.lat, BASE.lon, alongM, 0)
  return tracker.update({ lat, lon, accuracy: 8 }, nowMs)
}

// =========================================================================== ① 엔진 TTC
describe('v1.1.0 ① ttcManeuverV1 — TTC 회전 단계 · 회전 ID 단계 고정 · 여기서 게이트', () => {
  it('WALK(1.3 m/s): 20m(TTC 15.4s)=평소 → 14m(10.8s)=곧 → 5.4m(4.15s)=준비 → 4.7m 2 fix=여기서', () => {
    const tracker = RouteTracker.fromRoute(routeFor())
    const eng = new NavigationEngine({ ttcManeuver: true })
    eng.resetTrip('route')
    const drive = (alongM: number, nowMs: number) => {
      const st = trackerAt(alongM, nowMs, tracker)
      const [lat, lon] = offset(BASE.lat, BASE.lon, alongM, 0)
      return { st, snap: eng.updateRoute({ est: { ...GOOD_EST, lat, lon }, state: st, directDistanceM: 40, headingDeg: 90, nowMs, routeRevision: 1, provider: 'ors', speedMps: 1.3, speedReliable: true, speedProfile: 'WALK' }) }
    }
    const a = drive(30, 1000)
    expect(a.st.distanceToNextStepM).toBeCloseTo(20, 0)
    expect(a.snap.ttcSec).toBeCloseTo(20 / 1.3, 1)
    expect(a.snap.ttcStage).toBe('straight')
    expect(a.snap.maneuverPhase).toBe('approach') // 30m 이내지만 TTC 15.4초 > 12초 → 아직 곧 아님

    const b = drive(36, 6100)
    expect(b.st.distanceToNextStepM).toBeCloseTo(14, 0)
    expect(b.snap.ttcStage).toBe('soon')
    expect(b.snap.maneuverPhase).toBe('imminent')

    const c = drive(44.6, 12600)
    expect(c.st.distanceToNextStepM).toBeCloseTo(5.4, 0)
    expect(c.snap.ttcStage).toBe('prepare')
    expect(c.snap.maneuverPhase).toBe('imminent') // 5.4m > 5m → 아직 여기서 아님

    const d1 = drive(45.3, 13100) // 4.7m · 첫 fix → 일관성 대기
    expect(d1.snap.maneuverPhase).toBe('imminent')
    const d2 = drive(45.4, 13200) // 4.6m · 두 번째 fix → 여기서
    expect(d2.snap.maneuverPhase).toBe('here')
  })

  it('RUN(3.5 m/s): 52m(TTC 14.9s)=곧 — 같은 거리도 WALK(40s)=평소 · FAST(2.1)=13.9s(≤14)=곧', () => {
    const mk = (profile: 'WALK' | 'FAST' | 'RUN', speed: number, distM: number) => {
      const tracker = RouteTracker.fromRoute(routeFor())
      const eng = new NavigationEngine({ ttcManeuver: true })
      eng.resetTrip('route')
      const along = 50 - distM
      const st = trackerAt(along, 1000, tracker)
      const [lat, lon] = offset(BASE.lat, BASE.lon, along, 0)
      return eng.updateRoute({ est: { ...GOOD_EST, lat, lon }, state: st, directDistanceM: 40, headingDeg: 90, nowMs: 1000, routeRevision: 1, provider: 'ors', speedMps: speed, speedReliable: true, speedProfile: profile })
    }
    expect(mk('RUN', 3.5, 52).ttcStage).toBe('soon')
    expect(mk('RUN', 3.5, 52).maneuverPhase).toBe('imminent')
    expect(mk('WALK', 1.3, 52).ttcStage).toBe('straight') // 40초
    expect(mk('FAST', 2.1, 52).ttcStage).toBe('straight') // 24.8초
    expect(mk('FAST', 2.1, 29).ttcStage).toBe('soon') // 13.8초 ≤ 14
  })

  it('회전 ID 단계 고정(latch) — 같은 회전에서 TTC 가 경계를 오가도 왕복하지 않는다(×1.15 넘으면 후퇴 인정)', () => {
    const tracker = RouteTracker.fromRoute(routeFor())
    const eng = new NavigationEngine({ ttcManeuver: true })
    eng.resetTrip('route')
    const st = trackerAt(44.6, 1000, tracker) // 5.4m
    const [lat, lon] = offset(BASE.lat, BASE.lon, 44.6, 0)
    const base = { est: { ...GOOD_EST, lat, lon } as LocEstimate, state: st, directDistanceM: 40, headingDeg: 90, routeRevision: 1, provider: 'ors', speedMps: 1.3, speedReliable: true, speedProfile: 'WALK' as const }
    const a = eng.updateRoute({ ...base, nowMs: 1000 })
    expect(a.ttcStage).toBe('prepare')
    // TTC 5.0s(soon 범위) — prepare 임계 5×1.15=5.75 이하라 유지
    const b = eng.updateRoute({ ...base, state: { ...st, distanceToNextStepM: 6.5 }, nowMs: 2000 })
    expect(b.ttcStage).toBe('prepare')
    // TTC 7.0s > 5.75 → 실제 후퇴로 보고 soon
    const c = eng.updateRoute({ ...base, state: { ...st, distanceToNextStepM: 9.1 }, nowMs: 3000 })
    expect(c.ttcStage).toBe('soon')
    // 다른 회전 ID(nextStepIndex 변경) → 초기화
    const d = eng.updateRoute({ ...base, state: { ...st, nextStepIndex: (st.nextStepIndex ?? 0) + 1, nextManeuver: 'left' }, nowMs: 4000 })
    expect(d.ttcStage).toBe('prepare') // 새 회전 ID → latch 초기화 후 원시 단계 재평가(5.4m/1.3=4.15s≤5s)
  })

  it('`여기서 ○○` 는 TTC now 단계가 아니라 거리(≤5m)·정확도(≤25m)·연속 2 fix 게이트로만 열린다', () => {
    const tracker = RouteTracker.fromRoute(routeFor())
    const eng = new NavigationEngine({ ttcManeuver: true })
    eng.resetTrip('route')
    const st = trackerAt(46, 1000, tracker) // 4m
    const [lat, lon] = offset(BASE.lat, BASE.lon, 46, 0)
    const run = (est: LocEstimate, nowMs: number) =>
      eng.updateRoute({ est, state: st, directDistanceM: 32, headingDeg: 90, nowMs, routeRevision: 1, provider: 'ors', speedMps: 3.2, speedReliable: true, speedProfile: 'RUN' })
    const first = run({ ...GOOD_EST, lat, lon }, 1000)
    expect(first.ttcStage).toBe('now') // 4m / 3.2 = 1.25초 ≤ 3초
    expect(first.maneuverPhase).not.toBe('here') // 첫 fix — 일관성 대기
    const second = run({ ...GOOD_EST, lat, lon }, 2000)
    expect(second.maneuverPhase).toBe('here')
    // 정확도 불량(poor) → here 아님 + TTC 불확실
    eng.resetTrip('route')
    const poor = run({ ...GOOD_EST, lat, lon, accuracy: 40, quality: 'poor', approx: true }, 3000)
    expect(poor.maneuverPhase).not.toBe('here')
    expect(poor.ttcStage).toBe('uncertain')
    expect(poor.ttcSec).toBeNull()
  })

  it('정지·속도 없음 → TTC 없음(ttcStage null) · 거리 기반 폴백(30m 곧) · ttcManeuver OFF → v1.0.0 고정 30m', () => {
    const tracker = RouteTracker.fromRoute(routeFor())
    const st = trackerAt(30, 1000, tracker) // 20m
    const [lat, lon] = offset(BASE.lat, BASE.lon, 30, 0)
    const eng = new NavigationEngine({ ttcManeuver: true })
    eng.resetTrip('route')
    const stopped = eng.updateRoute({ est: { ...GOOD_EST, lat, lon, motion: 'stationary' }, state: st, directDistanceM: 40, headingDeg: 90, nowMs: 1000, routeRevision: 1, provider: 'ors', speedMps: 0.1, speedReliable: true, speedProfile: 'WALK' })
    expect(stopped.ttcStage).toBeNull()
    expect(stopped.ttcSec).toBeNull()
    expect(stopped.maneuverPhase).toBe('imminent') // 20m ≤ 30m 거리 기반 폴백
    const legacy = new NavigationEngine({})
    legacy.resetTrip('route')
    const old = legacy.updateRoute({ est: { ...GOOD_EST, lat, lon }, state: st, directDistanceM: 40, headingDeg: 90, nowMs: 1000, routeRevision: 1, provider: 'ors' })
    expect(old.ttcStage).toBeNull()
    expect(old.speedProfile).toBeNull()
    expect(old.maneuverPhase).toBe('imminent')
    expect(MANEUVER_IMMINENT_M).toBe(30)
  })
})

// =========================================================================== plugin setup
interface SetupOpts {
  flags?: Record<string, boolean>
  withRoute?: boolean
  onNavigationActivity?: (active: boolean) => void
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = [fac('osm:n1', east(78).latitude, east(78).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const routeCalls: RouteRequest[] = []
  const route = routeFor()
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (req: RouteRequest) => { routeCalls.push(req); return Promise.resolve({ ...route, provider: id }) },
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko', now, unlockDelayMs: 1, flags: { inputReliabilityV3: false, ...(opts.flags ?? {}) },
    routingSettings: store, routingManager: manager,
    ...(opts.onNavigationActivity ? { onNavigationActivity: opts.onNavigationActivity } : {}),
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
    async toMove(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(6)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(15)
    },
    async routeIt() {
      expect(await plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
      await sleep(10)
    },
  }
}

// =========================================================================== ② 속도 프로필 · RUN 화면
describe('v1.1.0 ② speedProfileV1 plugin — 자동 전환 · RUN 화면(큰 화살표+남은 초+거리)', () => {
  it('빠르게 이동(6 m/s) → 프로필 RUN · 회전 10m 앞(TTC 1.7초) → RUN 문구 `남은 2초` + `우회전` + 다이얼 거리', async () => {
    const s = await setup({ withRoute: true })
    await s.toMove()
    await s.routeIt()
    expect(s.plugin.snapshot().moveMode).toBe('route')
    // 1초마다 6m — RUN(≥2.5 m/s · 1.0초)
    for (const along of [26, 32, 38, 40]) {
      s.advance(1000)
      const p = east(along)
      s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
      await sleep(20)
    }
    const snap = s.plugin.snapshot()
    expect(snap.speedProfile).toBe('RUN')
    expect(snap.routeDistanceToNextM).toBeLessThanOrEqual(12)
    expect(snap.routeDistanceToNextM).toBeGreaterThanOrEqual(8)
    expect(snap.ttcStage).toBe('now') // 약 10m / 6 m/s ≈ 1.7초 ≤ 3초
    expect(snap.ttcSec).toBeLessThanOrEqual(3)
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('우회전')
    expect(textOf(spec, 'dirDist')).toMatch(/^남은 \d+초$/)
    expect((s.p.dialModel as any).mode).toBe('arrow') // 큰 화살표
    expect((s.p.dialModel as any).arrowDeg).toBe(90)
    expect((s.p.dialModel as any).distanceText).toMatch(/^\d+m$/) // 거리
    expect((s.p.dialModel as any).distanceText).not.toBe('')
  })

  it('speedProfileV1=false → 프로필 전환 없음(WALK) · RUN 문구 없음(남은 초 안 나옴)', async () => {
    const s = await setup({ withRoute: true, flags: { speedProfileV1: false, ttcManeuverV1: false, runUiV1: false } })
    await s.toMove()
    await s.routeIt()
    for (const along of [26, 32, 38, 40]) {
      s.advance(1000)
      const p = east(along)
      s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
      await sleep(20)
    }
    const snap = s.plugin.snapshot()
    expect(snap.speedProfile).toBeNull()
    expect(snap.ttcStage).toBeNull()
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirDist')).not.toMatch(/남은 \d+초/)
  })
})

// =========================================================================== ③ BLE 우선순위
describe('v1.1.0 ③ blePriorityV1 — 회전 임박 시 약도 억제 · 임계 상태 우선 창', () => {
  it('TTC ≤ 3초가 되면 scheduler 가 약도를 억제하고 pickNextImage 가 약도(20,736B)를 보내지 않는다', async () => {
    const s = await setup({ withRoute: true })
    await s.toMove()
    await s.routeIt()
    for (const along of [32, 38, 44]) {
      s.advance(1000)
      const p = east(along)
      s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
      await sleep(20)
    }
    const snap = s.plugin.snapshot()
    expect(snap.ttcSec).not.toBeNull()
    expect(snap.ttcSec!).toBeLessThanOrEqual(3)
    expect(s.p.scheduler.sketchSuppressed(s.nowMs())).toBe(true)
    expect(snap.sketchSuppressed).toBe(true)
    // 약도 작업이 대기 중이어도 지금은 고르지 않는다(글자·화살표가 먼저)
    s.p.pendingImages.set(CID.sketch, {
      id: CID.sketch, name: 'sketch', key: 'k-suppress', raw: () => [0, 0], epoch: s.p.pageEpoch, journeyId: s.p.tripEpoch,
    })
    s.p.pendingImages.delete(CID.dial)
    const pick = s.p.pickNextImage()
    expect(pick.task?.id).not.toBe(CID.sketch)
    expect(pick.waitMs).toBeGreaterThan(0)
  })

  it('blePriorityV1=false → 회전 임박이어도 억제하지 않는다(v1.0.0 순서)', async () => {
    const s = await setup({ withRoute: true, flags: { blePriorityV1: false } })
    await s.toMove()
    await s.routeIt()
    for (const along of [32, 38, 44]) {
      s.advance(1000)
      const p = east(along)
      s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
      await sleep(20)
    }
    expect(s.p.scheduler.sketchSuppressed(s.nowMs())).toBe(false)
    expect(s.plugin.snapshot().sketchSuppressed).toBe(false)
  })

  it('BACKGROUND_RISK·RECOVERING 임계 상태 동안 약도 억제(P0 우선 창)', async () => {
    const s = await setup()
    await s.toMove()
    s.plugin.noteBackgroundRisk()
    await sleep(10)
    expect(s.p.scheduler.sketchSuppressed(s.nowMs())).toBe(true)
    expect(s.plugin.snapshot().criticalStatus).toBe('BACKGROUND_RISK')
    expect(s.plugin.noteRecovering()).toBe(true)
    await sleep(10)
    expect(s.plugin.snapshot().criticalStatus).toBe('RECOVERING')
    expect(s.p.scheduler.sketchSuppressed(s.nowMs())).toBe(true)
  })
})

// =========================================================================== ④ hidden 정책 (plugin 상태 줄)
describe('v1.1.0 ④ pocketHiddenPolicyV1 — 화면이 꺼져 안내 지연 · 위치 다시 맞추는 중 · 새 fix 해제', () => {
  it('noteBackgroundRisk → 안경 상태 줄 `화면이 꺼져 안내 지연` · noteRecovering → `위치 다시 맞추는 중` · 새 fix → 해제', async () => {
    const s = await setup()
    await s.toMove()
    s.plugin.noteBackgroundRisk()
    await sleep(10)
    expect(s.plugin.snapshot().hiddenRisk).toBe(true)
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('화면이 꺼져 안내 지연')
    expect(textOf(s.plugin.buildSpec(), 'dirState').replace(/\n/g, '')).toContain('화면이 꺼져')

    expect(s.plugin.noteRecovering()).toBe(true)
    await sleep(10)
    expect(s.plugin.snapshot().resyncing).toBe(true)
    expect(s.plugin.snapshot().hiddenRisk).toBe(false)
    expect(s.plugin.snapshot().criticalStatus).toBe('RECOVERING')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('위치 다시 맞추는 중')

    // 새 유효 fix 도착 → RECOVERING 해제 (같은 자리 정지여도 추정기 첫 fix 는 accepted)
    s.advance(300)
    const p = east(4)
    s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().resyncing).toBe(false)
    expect(s.plugin.snapshot().criticalStatus).toBeNull()
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('위치 다시 맞추는 중')
  })

  it('안내 비활성(목록 화면)이면 noteRecovering 은 false · noteBackgroundRisk 는 무시', async () => {
    const s = await setup()
    expect(s.plugin.snapshot().view).toBe('list')
    s.plugin.noteBackgroundRisk()
    expect(s.plugin.snapshot().hiddenRisk).toBe(false)
    expect(s.plugin.noteRecovering()).toBe(false)
    expect(s.plugin.snapshot().resyncing).toBe(false)
    // noteHidden(비활성) → source resumePending 없음
    s.plugin.noteHidden()
    expect(s.p.source.isResuming()).toBe(false)
  })

  it('활성 안내 중 noteHidden → source resumePending · noteRecovering → source.noteVisible(재구독 요청) · 새 fix 로 resumePending 해제', async () => {
    const s = await setup()
    await s.toMove()
    let subs = 0
    const orig = s.fb.bridge.startAppLocationUpdates
    s.fb.bridge.startAppLocationUpdates = async (o?: unknown) => { subs++; return orig ? orig.call(s.fb.bridge, o) : true }
    s.plugin.noteHidden()
    expect(s.p.source.isResuming()).toBe(true)
    expect(s.p.source.stats().resumePending).toBe(true)
    s.plugin.noteRecovering()
    await sleep(5)
    expect(subs).toBeGreaterThanOrEqual(1) // noteVisible → subscribe
    expect(s.p.source.stats().resumePending).toBe(true)
    s.advance(300)
    const p = east(5)
    s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.p.source.stats().resumePending).toBe(false)
    expect(s.p.source.isResuming()).toBe(false)
  })
})

// =========================================================================== ⑤ 포켓 자동 진입 콜백
describe('v1.1.0 ⑤ onNavigationActivity — 포켓 모드 자동 진입/종료 신호', () => {
  it('목록 → 이동 시작(true) → 뒤로(false) → 다시 이동(true) → 목록 복귀/종료(false)', async () => {
    const events: boolean[] = []
    const s = await setup({ onNavigationActivity: (a) => events.push(a) })
    expect(events).toEqual([])
    await s.toMove()
    expect(events).toEqual([true])
    expect(s.plugin.snapshot().navigationActive).toBe(true)
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } }) // 이동 → 상세
    await sleep(10)
    expect(events).toEqual([true, false])
    await s.plugin.handleEvent({ sysEvent: { eventType: CLICK } }) // 상세 → 이동
    await sleep(15)
    expect(events).toEqual([true, false, true])
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } }) // 상세
    await sleep(10)
    await s.plugin.handleEvent({ sysEvent: { eventType: DOUBLE } }) // 목록(endTrip)
    await sleep(10)
    expect(s.plugin.snapshot().view).toBe('list')
    expect(events).toEqual([true, false, true, false])
    expect(s.plugin.snapshot().navigationActive).toBe(false)
  })
})

// =========================================================================== ⑥ 회귀 — v1.1.0 플래그 OFF
describe('v1.1.0 ⑥ 회귀 — v1.1.0 플래그 전부 OFF 면 v1.0.0 동작', () => {
  const OFF = {
    pocketModeV1: false, wakeLockV1: false, pocketHiddenPolicyV1: false, locationFreshnessV1: false,
    speedProfileV1: false, ttcManeuverV1: false, blePriorityV1: false, runUiV1: false,
  }

  it('플래그 OFF — 프로필/ttc 없음 · 30m 고정 `곧` · RUN 문구 없음 · 약도 억제 없음', async () => {
    const s = await setup({ withRoute: true, flags: OFF })
    await s.toMove()
    await s.routeIt()
    // 20m 지점(다음 회전 30m 앞) — 다이얼 cadence(1.5초)가 지난 시각
    s.advance(2000)
    const p20 = east(20)
    s.loc({ latitude: p20.latitude, longitude: p20.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    const snap = s.plugin.snapshot()
    expect(snap.routeDistanceToNextM).toBeCloseTo(30, 0)
    expect(snap.speedProfile).toBeNull()
    expect(snap.ttcStage).toBeNull()
    expect(snap.maneuverPhase).toBe('imminent') // v1.0.0 30m 고정
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirDist')).toBe('곧')
    expect(s.p.scheduler.sketchSuppressed(s.nowMs())).toBe(false)
    // 6m/s 로 더 가도 프로필 없음
    s.advance(1000)
    const p26 = east(26)
    s.loc({ latitude: p26.latitude, longitude: p26.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().speedProfile).toBeNull()
    expect(textOf(s.plugin.buildSpec(), 'dirDist')).not.toMatch(/남은 \d+초/)
  })

  it('플래그 기본값(ON)과 OFF 는 서로 다른 계약을 가진다 — 기본 ON 에서는 같은 20m·1.3m/s 에서 TTC 23초(평소)', async () => {
    const s = await setup({ withRoute: true })
    await s.toMove()
    await s.routeIt()
    s.advance(1000)
    const p20 = east(20)
    s.loc({ latitude: p20.latitude, longitude: p20.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    s.advance(1000)
    const p21 = east(21.3)
    s.loc({ latitude: p21.latitude, longitude: p21.longitude, heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    const snap = s.plugin.snapshot()
    expect(snap.speedProfile).toBe('WALK')
    expect(snap.ttcStage).toBe('straight') // 29m / 1.3 ≈ 22초 > 12초
    expect(snap.maneuverPhase).toBe('approach')
  })
})

// =========================================================================== ⑦ 예측 위치 — 판정에 절대 안 쓴다
describe('v1.1.0 ⑦ 위치 예측(P1 · 기본 OFF)은 도착·이탈·회전 완료 판정에 쓰이지 않는다', () => {
  it('positionPredictionV1 을 켜도 같은 fix 에서 도착·이탈·회전 거리 판정이 OFF 와 완전히 같다', async () => {
    expect(DEFAULT_FEATURE_FLAGS.positionPredictionV1).toBe(false)
    const run = async (flags?: Record<string, boolean>) => {
      const s = await setup({ withRoute: true, flags })
      await s.toMove()
      await s.routeIt()
      for (const along of [10, 20, 32, 46, 60, 72]) {
        s.advance(1000)
        const p = east(along)
        s.loc({ latitude: p.latitude, longitude: p.longitude, heading: 90, timestamp: s.nowMs() })
        await sleep(15)
      }
      const snap = s.plugin.snapshot()
      return { snap, p: s.p }
    }
    const off = await run()
    const on = await run({ positionPredictionV1: true })
    for (const k of ['routeOffRoute', 'routeArrived', 'routeDistanceToNextM', 'routeRemainingM', 'navArrival', 'displayedRemainingM', 'displayedNextTurnM'] as const) {
      expect(on.snap[k], k).toEqual(off.snap[k])
    }
    // 추정 위치 자체도 같다(예측 좌표를 섞지 않는다)
    expect((on.p.location as any).latitude).toBeCloseTo((off.p.location as any).latitude, 10)
    expect((on.p.location as any).longitude).toBeCloseTo((off.p.location as any).longitude, 10)
  })

  it('predictDisplayPosition 은 표시 전용 순수 함수 — 적용 조건(신선·신뢰·회전/이탈/근접 아님)을 지킨다', () => {
    const base = { lat: 35.1, lon: 129.0, headingDeg: 90, speedMps: 4, locationFresh: true, headingReliable: true, speedReliable: true }
    expect(predictDisplayPosition(base, 'RUN').leadM).toBeLessThanOrEqual(4)
    expect(predictDisplayPosition({ ...base, offRoute: true }, 'RUN').applied).toBe(false)
    expect(predictDisplayPosition({ ...base, nearManeuver: true }, 'RUN').applied).toBe(false)
  })
})
