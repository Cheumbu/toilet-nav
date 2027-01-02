/**
 * v1.3.0 Beta — P0 5종 구조 개선(4인 회의 2027-01-02 결론) 단위 테스트.
 *
 *  P0-1 자동 재탐색 게이트 v2(AutoRerouteGuard v2 · RoutingManager 정책)
 *  P0-2 tracker v2(20m·5초 · 40m 2fix · 15m 조기 · 창 확장 · 전역 재평가 · 20초 투영 동결) + estimator soft-hold
 *  P0-3 로컬 간이 우회 방향(computeLocalDetourHint)
 *  P0-4 자동 줌 안정화(routeSketchAnchorSpanV2 · StableZoomController · 수동 전체 경로 보기)
 *  P0-5 continuousSketchV2(RenderScheduler OFF_ROUTE 억제 제외 · 2초 하트비트 · blankFrame 미전송)
 */
import { describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  DEFAULT_FEATURE_FLAGS,
  EST_EMA_ALPHA_SOFT_HOLD,
  EST_EMA_ALPHA_SOFT_POOR,
  ROUTE_V2_ACC_FACTOR,
  ROUTE_V2_BACKOFF_MS,
  ROUTE_V2_COOLDOWN_MS,
  ROUTE_V2_DAILY_AUTO_CAP,
  ROUTE_V2_DAILY_CAP,
  ROUTE_V2_DAILY_RESERVE,
  ROUTE_V2_DEVIATION_HOLD_MS,
  ROUTE_V2_DEVIATION_M,
  ROUTE_V2_OBVIOUS_FIXES,
  ROUTE_V2_OBVIOUS_M,
  ROUTE_V2_OFFROUTE_FREEZE_MS,
  ROUTE_V2_RECEDING_M,
  ROUTE_V2_SPAN_MAX_M,
  ROUTE_V2_SPAN_CHANGE_RATIO,
  ROUTE_V2_SPAN_MIN_DWELL_MS,
  ROUTE_V2_MODE_SWITCH_DEBOUNCE_MS,
  SKETCH_HEARTBEAT_MS,
} from '../src/config.ts'
import { AutoRerouteGuard, nextQuotaResetMs, type AutoRerouteGuardInput } from '../src/core/routing/auto-reroute.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RouteTracker } from '../src/core/routing/tracker.ts'
import { LocationEstimator } from '../src/core/location/estimator.ts'
import { computeLocalDetourHint } from '../src/core/routing/rejoin.ts'
import { routeOverviewSpanM, routeSketchAnchorSpan, routeSketchAnchorSpanRawV2, routeSketchAnchorSpanV2 } from '../src/core/roads.ts'
import { StableZoomController, straightZoomTarget } from '../src/core/navigation/stable-zoom.ts'
import { RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { isBlankPixels, pixelsValid, renderFlowDepthFrame, renderMinimalFrame } from '../src/glasses/flow-depth.ts'
import type { SketchModel } from '../src/core/roads.ts'
import type { RouteResult } from '../src/core/routing/types.ts'

// =========================================================================== 상수·플래그
describe('v1.3.0 상수·롤백 플래그', () => {
  it('버전 1.3.0 · P0 5종 롤백 플래그 기본 ON', () => {
    expect(APP_VERSION).toBe('1.4.0')
    expect(DEFAULT_FEATURE_FLAGS.rerouteV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.positionTrackingV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.estimatorSoftHold).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.stableZoomV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.continuousSketchV2).toBe(true)
  })

  it('회의 확정 수치', () => {
    expect(ROUTE_V2_DEVIATION_M).toBe(20)
    expect(ROUTE_V2_DEVIATION_HOLD_MS).toBe(5000)
    expect(ROUTE_V2_ACC_FACTOR).toBe(1.5)
    expect(ROUTE_V2_OBVIOUS_M).toBe(40)
    expect(ROUTE_V2_OBVIOUS_FIXES).toBe(2)
    expect(ROUTE_V2_RECEDING_M).toBe(15)
    expect(ROUTE_V2_COOLDOWN_MS).toBe(10_000)
    expect([...ROUTE_V2_BACKOFF_MS]).toEqual([10_000, 20_000, 40_000, 60_000])
    expect(ROUTE_V2_DAILY_AUTO_CAP).toBe(200)
    expect(ROUTE_V2_DAILY_RESERVE).toBe(50)
    expect(ROUTE_V2_DAILY_CAP).toBe(800)
    expect(ROUTE_V2_SPAN_MAX_M).toBe(400)
    expect(ROUTE_V2_SPAN_CHANGE_RATIO).toBe(0.2)
    expect(ROUTE_V2_SPAN_MIN_DWELL_MS).toBe(5000)
    expect(ROUTE_V2_MODE_SWITCH_DEBOUNCE_MS).toBe(3000)
    // v1.3.2(heartbeatDecoupled) — 하트비트 2,000ms → 4,000ms(롤백 값은 LEGACY 2,000ms)
    expect(SKETCH_HEARTBEAT_MS).toBe(4000)
    expect(ROUTE_V2_OFFROUTE_FREEZE_MS).toBe(20_000)
    expect(EST_EMA_ALPHA_SOFT_POOR).toBe(0.35)
    expect(EST_EMA_ALPHA_SOFT_HOLD).toBe(0.15)
  })
})

// =========================================================================== P0-1 AutoRerouteGuard v2
describe('v1.3.0 P0-1 AutoRerouteGuard v2 — 20m·5초 · 40m 2fix · 쿨다운·백오프·예산·디듀프·429', () => {
  const base: AutoRerouteGuardInput = {
    nowMs: 0, tripEpoch: 1, enabled: true, routeActive: true, arrived: false,
    offRoute: true, offRouteDistanceM: 25, trustedFix: true, paused: false, locating: false, accuracyM: 8,
  }
  const mk = (opts: Record<string, unknown> = {}) => new AutoRerouteGuard({ v2: true, ...opts })

  it('20m 미만은 idle · 20m 이상 5초 연속이어야 eligible', () => {
    const g = mk()
    expect(g.evaluate({ ...base, offRouteDistanceM: 19.9, nowMs: 0 })).toBe('idle')
    expect(g.evaluate({ ...base, nowMs: 1000 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 5999 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 6000 })).toBe('eligible')
    // 정지·위치 보정·비신뢰 fix → 타이머 재시작
    expect(g.evaluate({ ...base, nowMs: 7000, paused: true })).toBe('idle')
    expect(g.evaluate({ ...base, nowMs: 8000 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 12_999 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 13_000 })).toBe('eligible')
  })

  it('명백한 이탈(offRoute 40m 이상 · tracker 가 신뢰 fix 2회로 확정)은 5초를 기다리지 않고 즉시 eligible', () => {
    const g = mk()
    expect(g.evaluate({ ...base, offRouteDistanceM: 40, nowMs: 1000 })).toBe('eligible')
    expect(g.evaluate({ ...base, offRouteDistanceM: 39.9, nowMs: 1000 })).toBe('hold')
  })

  it('저신뢰 fix(acc 20m) → 거리 게이트 max(20, 1.5×20)=30m', () => {
    const g = mk()
    expect(g.evaluate({ ...base, accuracyM: 20, offRouteDistanceM: 29, nowMs: 0 })).toBe('idle')
    expect(g.evaluate({ ...base, accuracyM: 20, offRouteDistanceM: 30, nowMs: 0 })).toBe('hold')
    expect(g.evaluate({ ...base, accuracyM: 20, offRouteDistanceM: 30, nowMs: 5000 })).toBe('eligible')
  })

  it('headingHold 는 분리 — v2 는 방향 HOLD 중에도 위치 기반 자동 재탐색을 막지 않는다(v1 은 heading_hold)', () => {
    const v2 = mk()
    expect(v2.evaluate({ ...base, headingHold: true, nowMs: 0 })).toBe('hold')
    expect(v2.evaluate({ ...base, headingHold: true, nowMs: 5000 })).toBe('eligible')
    const v1 = new AutoRerouteGuard()
    expect(v1.evaluate({ ...base, offRouteDistanceM: 40, headingHold: true, nowMs: 0 })).toBe('heading_hold')
  })

  it('동시 1건(in_flight) 유지', () => {
    const g = mk()
    expect(g.evaluate({ ...base, inFlight: true, nowMs: 0 })).toBe('in_flight')
    expect(g.evaluate({ ...base, inFlight: true, nowMs: 5000 })).toBe('in_flight')
    expect(g.evaluate({ ...base, nowMs: 5000 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 10_000 })).toBe('eligible')
  })

  it('성공 후 쿨다운 10초 · 연속 실패 백오프 10→20→40→60초 · 성공 시 초기화', () => {
    const g = mk({ shortWindowMax: 99, longWindowMax: 99 })
    expect(g.evaluate({ ...base, nowMs: 0 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 5000 })).toBe('eligible')
    g.noteAttempt(5000)
    g.noteOutcome(true, null, 5000)
    expect(g.cooldownMsNow()).toBe(10_000)
    expect(g.evaluate({ ...base, nowMs: 6000 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 14_999 })).toBe('cooldown') // 10초 전
    expect(g.evaluate({ ...base, nowMs: 15_000 })).toBe('eligible')
    // 연속 실패: 1회 → 10초, 2회 → 20초, 3회 → 40초, 4회 → 60초
    const failAt = (t: number, kind: string, expectCooldown: number, expectEligibleAt: number) => {
      g.noteAttempt(t)
      g.noteOutcome(false, kind, t)
      expect(g.cooldownMsNow()).toBe(expectCooldown)
      expect(g.evaluate({ ...base, nowMs: t + 1 })).toBe('hold')
      if (expectEligibleAt > t + 5001) expect(g.evaluate({ ...base, nowMs: t + expectCooldown - 1 })).toBe('cooldown')
      expect(g.evaluate({ ...base, nowMs: t + expectCooldown })).toBe('eligible')
      return t + expectCooldown
    }
    let t = failAt(15_000, 'network_error', 10_000, 25_000)
    t = failAt(t, 'network_error', 20_000, 45_000)
    t = failAt(t, 'timeout', 40_000, 85_000)
    t = failAt(t, 'network_error', 60_000, 145_000)
    // 성공 → 10초로 복귀
    g.noteOutcome(true, null, t)
    expect(g.cooldownMsNow()).toBe(10_000)
    expect(g.failureCount).toBe(0)
  })

  it('이동당 3회 영구 강등 폐지 — 60초 3회 · 10분 6회 슬라이딩 예산', () => {
    const g = mk()
    let t = 0
    const attemptAt = (at: number) => {
      g.noteAttempt(at, { lat: 35.1, lon: 129.0, headingDeg: 0, destinationId: 'd1' })
      g.noteOutcome(true, null, at)
    }
    // 3회까지는 60초 창 안에서 허용(쿨다운 10초 간격)
    for (let i = 0; i < 3; i++) {
      expect(g.evaluate({ ...base, lat: 35.2 + i * 0.01, lon: 129.0, nowMs: t })).toBe('hold')
      expect(g.evaluate({ ...base, lat: 35.2 + i * 0.01, lon: 129.0, nowMs: t + 5000 })).toBe('eligible')
      attemptAt(t + 5000)
      t += 10_000
    }
    // 4번째 시도(30초) — 최근 60초 3회 소진 → budget (영구 강등 아님)
    expect(g.evaluate({ ...base, lat: 35.3, lon: 129.0, nowMs: t })).toBe('budget')
    expect(g.limitReached).toBe(false)
    // 65초가 지나 첫 시도(5초)가 60초 창을 벗어나면 다시 허용
    expect(g.evaluate({ ...base, lat: 35.3, lon: 129.0, nowMs: 65_001 })).toBe('hold')
    expect(g.evaluate({ ...base, lat: 35.3, lon: 129.0, nowMs: 70_001 })).toBe('eligible')
    // 장기 창(10분 6회): 60초 간격으로 6회를 채운 뒤 7회째는 budget
    const g2 = mk({ shortWindowMax: 99 })
    let u = 0
    for (let i = 0; i < 6; i++) {
      g2.noteAttempt(u, { lat: 35.1 + i * 0.05, lon: 129.0, headingDeg: 0, destinationId: 'd1' })
      u += 61_000
    }
    expect(g2.recentCount(u, 600_000)).toBe(6)
    expect(g2.evaluate({ ...base, lat: 35.5, lon: 129.2, nowMs: u })).toBe('budget')
    // 10분이 지나 가장 오래된 시도가 빠지면 다시 허용
    expect(g2.evaluate({ ...base, lat: 35.5, lon: 129.2, nowMs: 610_000 })).toBe('hold')
    expect(g2.evaluate({ ...base, lat: 35.5, lon: 129.2, nowMs: 615_000 })).toBe('eligible')
  })

  it('디듀프 — 같은 목적지 · 15m 반경 · 같은 방위(±45°)만 중복, 방위가 다르거나 15m 밖이면 허용', () => {
    const g = mk({ shortWindowMax: 99, longWindowMax: 99 })
    g.noteAttempt(1000, { lat: 35.1152, lon: 129.0422, headingDeg: 0, destinationId: 'd1' })
    g.noteOutcome(true, null, 1000)
    const evalAt = (over: Partial<AutoRerouteGuardInput>) =>
      g.evaluate({ ...base, lat: 35.1152, lon: 129.0422, headingDeg: 0, destinationId: 'd1', nowMs: 20_000, ...over })
    expect(evalAt({})).toBe('duplicate')
    // 10m 북쪽 + 방위 30° → 같은 요청
    expect(evalAt({ lat: 35.1152 + 10 / 110540, headingDeg: 30 })).toBe('duplicate')
    // 방위 90° 차이 → 다른 요청
    expect(evalAt({ headingDeg: 90 })).toBe('hold')
    // 20m 밖 → 다른 요청
    expect(evalAt({ lat: 35.1152 + 20 / 110540 })).toBe('hold')
    // 다른 목적지 → 다른 요청
    expect(evalAt({ destinationId: 'd2' })).toBe('hold')
    // 120초 창 경과 → 중복 아님
    const g2 = mk({ shortWindowMax: 99, longWindowMax: 99 })
    g2.noteAttempt(1000, { lat: 35.1152, lon: 129.0422, headingDeg: 0, destinationId: 'd1' })
    g2.noteOutcome(true, null, 1000)
    expect(g2.evaluate({ ...base, lat: 35.1152, lon: 129.0422, headingDeg: 0, destinationId: 'd1', nowMs: 119_000 })).toBe('duplicate')
    expect(g2.evaluate({ ...base, lat: 35.1152, lon: 129.0422, headingDeg: 0, destinationId: 'd1', nowMs: 130_000 })).toBe('hold')
  })

  it('일일 상한 — 자동 200건(명시 예약 50건, 하드캡 800) · 200건이면 daily_limit', () => {
    const g = mk()
    expect(g.evaluate({ ...base, nowMs: 0, dailyCount: 199, dailyCap: 800 })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: 5000, dailyCount: 199, dailyCap: 800 })).toBe('eligible')
    expect(g.evaluate({ ...base, nowMs: 0, dailyCount: 200, dailyCap: 800 })).toBe('daily_limit')
    expect(g.evaluate({ ...base, nowMs: 0, dailyCount: 250, dailyCap: 800 })).toBe('daily_limit')
    // 하드캡이 더 작으면 하드캡 - 예약 50 이 자동 상한
    expect(g.evaluate({ ...base, nowMs: 0, dailyCount: 150, dailyCap: 200 })).toBe('daily_limit')
  })

  it('429(rate_limited) → 쿼터 초기화 시점(다음 00:00 KST)까지 quota · 이후 자동 재개', () => {
    const now = new Date('2027-01-02T16:30:00+09:00').getTime()
    const resetAt = new Date('2027-01-03T00:00:00+09:00').getTime()
    expect(nextQuotaResetMs(now)).toBe(resetAt)
    const g = mk()
    expect(g.evaluate({ ...base, nowMs: now })).toBe('hold')
    g.noteAttempt(now)
    g.noteOutcome(false, 'rate_limited', now)
    expect(g.quotaResetAt).toBe(resetAt)
    expect(g.evaluate({ ...base, nowMs: now + 10_000 })).toBe('quota')
    expect(g.evaluate({ ...base, nowMs: resetAt - 1 })).toBe('quota')
    // 초기화 시점 경과 → 다시 hold(5초) → eligible
    expect(g.evaluate({ ...base, nowMs: resetAt })).toBe('hold')
    expect(g.evaluate({ ...base, nowMs: resetAt + 5000 })).toBe('eligible')
  })

  it('v1(기본 생성자)은 v1.2.0 규칙 그대로 — 35m·10초 · 30초 · 3회 상한', () => {
    const g = new AutoRerouteGuard()
    expect(g.isV2).toBe(false)
    expect(g.distanceGateM(8)).toBe(35)
    expect(g.evaluate({ ...base, offRouteDistanceM: 36, nowMs: 0 })).toBe('hold')
    expect(g.evaluate({ ...base, offRouteDistanceM: 36, nowMs: 9999 })).toBe('hold')
    expect(g.evaluate({ ...base, offRouteDistanceM: 36, nowMs: 10_000 })).toBe('eligible')
    expect(g.limitReached).toBe(false)
    g.noteAttempt(10_000); g.noteAttempt(40_000); g.noteAttempt(70_000)
    expect(g.limitReached).toBe(true)
    expect(g.evaluate({ ...base, offRouteDistanceM: 36, nowMs: 100_000 })).toBe('limit')
  })

  it('RoutingManager.applyRerouteV2Policy — 자동 상한 폐지 · 최소 간격 10초 · 일일 하드캡 800', async () => {
    let nowMs = new Date('2027-01-02T12:00:00+09:00').getTime()
    const now = () => new Date(nowMs)
    const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
    await store.load()
    await store.setProvider('ors')
    await store.setKey('ors', 'eyTESTKEY1234567890')
    await store.setConsent()
    const route: RouteResult = {
      provider: 'ors', distance: 100, duration: 80,
      polyline: [[129.04, 35.11], [129.05, 35.11]],
      steps: [
        { distance: 100, duration: 80, maneuverType: 'depart', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' } },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' } },
      ],
      fetchedAt: nowMs, origin: [129.04, 35.11], destination: [129.05, 35.11], attribution: 'x',
    }
    let calls = 0
    const manager = new RoutingManager({
      settings: store, now,
      providers: {
        ors: { id: 'ors', attribution: 'x', fetchRoute: async () => { calls++; return { ...route, provider: 'ors' as const } } },
        tmap: { id: 'tmap', attribution: 'x', fetchRoute: async () => ({ ...route, provider: 'tmap' as const }) },
      },
    })
    manager.applyRerouteV2Policy()
    expect(manager.getDailyUsage().cap).toBe(800)
    // 4회 자동 재요청 — 이동당 3회 상한이면 4번째가 manual_limit 이지만 v2 정책은 허용한다
    for (let i = 0; i < 4; i++) {
      const out = await manager.requestRoute({
        origin: [129.04 + i * 0.01, 35.11 + i * 0.01],
        destination: [129.06, 35.12],
        destinationId: 'fac1',
      }, { reason: 'auto' })
      expect(out.ok, `auto ${i}`).toBe(true)
      nowMs += 10_000 // 성공 후 쿨다운 10초면 충분
    }
    expect(calls).toBe(4)
    expect(manager.autoReroutesUsed()).toBe(4)
    // 10초 간격이면 관리자 쿨다운이 남아 있지 않다
    expect(manager.cooldownRemainingMs(nowMs)).toBe(0)
  })
})

// =========================================================================== P0-2 RouteTracker v2
describe('v1.3.0 P0-2 RouteTracker v2 — 20m·5초 · 40m 2fix 즉시 · 15m 조기 · 창 확장·전역 재평가·20초 동결', () => {
  const O = (e: number, n: number): { lat: number; lon: number } => ({ lat: n / 110540, lon: e / 111320 })
  const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }
  const lineRoute = (len = 200): RouteResult => ({
    provider: 'ors', distance: len, duration: Math.round(len / 1.3),
    polyline: [[0, 0], [len / 111320, 0]],
    steps: [
      { distance: len, duration: 100, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 1 },
    ],
    fetchedAt: 1, origin: [0, 0], destination: [len / 111320, 0], attribution: 'x',
  })
  const at = (east: number, north: number, accuracy: number | undefined = 8) => ({ ...O(east, north), accuracy })

  it('20m·5초 연속이면 이탈 확정(v1 기본은 30m·10초)', () => {
    const tr = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    tr.update(at(20, 0), 0)
    tr.update(at(20, 25), 1000)
    expect(tr.update(at(20, 25), 5000).offRoute).toBe(false)
    const st = tr.update(at(20, 25), 6000)
    expect(st.offRoute).toBe(true)
    expect(st.offRouteDistanceM).toBeCloseTo(25, 0)
    const legacy = RouteTracker.fromRoute(lineRoute())
    legacy.update(at(20, 0), 0)
    legacy.update(at(20, 25), 1000)
    expect(legacy.update(at(20, 25), 6000).offRoute).toBe(false)
  })

  it('40m 이상 · 신뢰 fix 2회면 5초를 기다리지 않고 즉시 확정', () => {
    const tr = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    tr.update(at(20, 0), 0)
    expect(tr.update(at(20, 45), 1000).offRoute).toBe(false) // 1회째
    const st = tr.update(at(20, 45), 2000) // 2회째 — 즉시
    expect(st.offRoute).toBe(true)
  })

  it('저신뢰 fix(acc 30m)는 max(20, 1.5×30)=45m 기준 · 실내(>50m)는 타이머 유지 안 함', () => {
    const tr = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    tr.update(at(20, 0), 0)
    expect(tr.update(at(20, 40, 30), 1000).offRoute).toBe(false)
    for (let t = 2000; t <= 6000; t += 1000) expect(tr.update(at(20, 40, 30), t).offRoute).toBe(false)
    tr.update(at(20, 50, 30), 7000)
    expect(tr.update(at(20, 50, 30), 12_000).offRoute).toBe(true)
    const indoor = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    indoor.update(at(20, 0), 0)
    for (let t = 1000; t <= 10_000; t += 1000) expect(indoor.update(at(20, 60, 80), t).offRoute).toBe(false)
  })

  it('멀어지는 이동 — 15m 이상 5초 연속이면 조기 판정(16→21m, 5초)', () => {
    const tr = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    tr.update(at(20, 0), 0)
    expect(tr.update(at(20, 16), 1000).offRoute).toBe(false)
    expect(tr.update(at(20, 17.5), 2000).offRoute).toBe(false)
    expect(tr.update(at(20, 19), 4000).offRoute).toBe(false)
    expect(tr.update(at(20, 21), 6000).offRoute).toBe(true)
    // 멀어지지 않으면(같은 거리 유지) 20m 미만은 이탈이 아니다
    const flat = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    flat.update(at(20, 0), 0)
    for (let t = 1000; t <= 9000; t += 1000) expect(flat.update(at(20, 16), t).offRoute).toBe(false)
  })

  it('이탈 의심 즉시 창 확장(±100m) — U자 경로의 가까운 뒤쪽 구간으로 투영이 따라간다', () => {
    // (0,0) → (50,0) → (50,150) → (0,150) : (20,60) 은 1구간 60m, 2구간 30m
    const poly: [number, number][] = [
      [0, 0], [50 / 111320, 0], [50 / 111320, 150 / 110540], [0, 150 / 110540],
    ]
    const route: RouteResult = {
      provider: 'ors', distance: 250, duration: 200, polyline: poly,
      steps: [
        { distance: 50, duration: 40, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
        { distance: 150, duration: 120, maneuverType: 'left', instruction: INSTR, geometryIndex: 1 },
        { distance: 50, duration: 40, maneuverType: 'left', instruction: INSTR, geometryIndex: 2 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 3 },
      ],
      fetchedAt: 1, origin: [0, 0], destination: [0, 150 / 110540], attribution: 'x',
    }
    const tr = RouteTracker.fromRoute(route, { positionTrackingV2: true })
    tr.update(at(5, 0), 0)
    tr.update(at(20, 0), 1000)
    // 경로 북쪽 60m 로 이탈 — 첫 fix 에서 의심 타이머가 서고, 다음 fix 부터 ±100m 확장 창을 쓴다
    const first = tr.update(at(20, 60), 2000)
    expect(first.offRoute).toBe(false)
    expect(first.alongM).toBeLessThan(40)
    const st = tr.update(at(20, 60), 3000)
    expect(st.offRoute).toBe(false)
    expect(st.alongM).toBeGreaterThan(90) // 2구간(along ≈ 110)으로 투영이 따라간다
    // v1 기본은 좁은 순방향 창에 묶여 1구간(along ≈ 20)에 남는다
    const legacy = RouteTracker.fromRoute(route)
    legacy.update(at(5, 0), 0)
    legacy.update(at(20, 0), 1000)
    legacy.update(at(20, 60), 2000)
    expect(legacy.update(at(20, 60), 3000).alongM).toBeLessThan(40)
  })

  it('이탈 확정 뒤 전역 최근접 재평가 · 20초가 지나면 투영 동결(실측 좌표만 자유 추적)', () => {
    // (0,0) → (200,0) → (200,300) → (0,300) : (30,270) 은 3구간(along ≈ 670)이 30m 로 가장 가깝다
    const poly: [number, number][] = [
      [0, 0], [200 / 111320, 0], [200 / 111320, 300 / 110540], [0, 300 / 110540],
    ]
    const route: RouteResult = {
      provider: 'ors', distance: 700, duration: 560, polyline: poly,
      steps: [
        { distance: 200, duration: 160, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
        { distance: 300, duration: 240, maneuverType: 'left', instruction: INSTR, geometryIndex: 1 },
        { distance: 200, duration: 160, maneuverType: 'left', instruction: INSTR, geometryIndex: 2 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 3 },
      ],
      fetchedAt: 1, origin: [0, 0], destination: [0, 300 / 110540], attribution: 'x',
    }
    const tr = RouteTracker.fromRoute(route, { positionTrackingV2: true })
    tr.update(at(10, 0), 0)
    tr.update(at(30, 0), 1000)
    // (30, 270) — 창(±100m) 밖의 3구간이 30m 로 가까움 → 의심 타이머 시작
    let t = 2000
    expect(tr.update(at(30, 270), t).offRoute).toBe(false)
    for (t = 3000; t <= 7000; t += 1000) {
      const st = tr.update(at(30, 270), t)
      if (t >= 7000) expect(st.offRoute).toBe(true)
    }
    // 확정 다음 fix — 전역 최근접(3구간 along ≈ 670) 으로 따라간다
    const offSince = 2000
    let st = tr.update(at(30, 270), 8000)
    expect(st.offRoute).toBe(true)
    expect(st.alongM).toBeGreaterThan(600)
    expect(st.alongM).toBeLessThan(700)
    expect(st.projectionFrozen).toBe(false)
    // 20초 경과 전 — along 이 실측 위치와 함께 움직인다(x 30→20 이면 3구간 along +10)
    st = tr.update(at(20, 270), offSince + 10_000)
    const beforeFreeze = st.alongM
    expect(beforeFreeze).toBeGreaterThan(670)
    expect(st.projectionFrozen).toBe(false)
    // 20초 경과 — 투영 동결(alongM 유지 · crossTrack 은 실제 최근접 거리)
    const frozenAt = offSince + ROUTE_V2_OFFROUTE_FREEZE_MS
    st = tr.update(at(20, 270), frozenAt)
    expect(st.offRoute).toBe(true)
    expect(st.projectionFrozen).toBe(true)
    expect(st.alongM).toBeCloseTo(beforeFreeze, 5)
    st = tr.update(at(20, 250), frozenAt + 1000) // 3구간에서 50m 로 멀어짐
    expect(st.projectionFrozen).toBe(true)
    expect(st.alongM).toBeCloseTo(beforeFreeze, 5)
    expect(st.crossTrackM).toBeCloseTo(50, 5)
  })

  it('복귀 히스테리시스는 v2 에서도 그대로 — 20m 이하 연속 2 fix 에서 해제', () => {
    const tr = RouteTracker.fromRoute(lineRoute(), { positionTrackingV2: true })
    tr.update(at(20, 0), 0)
    tr.update(at(20, 45), 1000)
    expect(tr.update(at(20, 45), 2000).offRoute).toBe(true) // 40m 2fix 즉시
    expect(tr.update(at(20, 10), 3000).offRoute).toBe(true) // 1 fix
    expect(tr.update(at(20, 10), 4000).offRoute).toBe(false) // 2 fix
  })
})

// =========================================================================== P0-2 estimator soft-hold
describe('v1.3.0 P0-2 LocationEstimator soft-hold — poor 2연속 감쇠 EMA · >50m 일관성 시 제한 반영', () => {
  const fix = (lat: number, lon: number, accuracy: number | null, extra: Record<string, unknown> = {}) => ({
    latitude: lat, longitude: lon, accuracy, ...extra,
  })
  const M_LAT = 1 / 110540
  const M_LON = 1 / 111320

  it('softHold=false(기본) 는 v1.2 그대로 — poor 2연속은 보류, 3연속에서 재초기화', () => {
    const est = new LocationEstimator()
    est.ingest(fix(0, 0, 8), 0)
    const a = est.ingest(fix(30 * M_LAT, 0, 35), 1000)
    expect(a?.accepted).toBe(false)
    const b = est.ingest(fix(30 * M_LAT, 0, 35), 2000)
    expect(b?.accepted).toBe(false)
    expect(b?.softHold).toBeUndefined()
    const c = est.ingest(fix(30 * M_LAT, 0, 35), 3000)
    expect(c?.accepted).toBe(true)
    expect(c?.reinitializedFromPoor).toBe(true)
  })

  it('softHold=true — poor 2연속이면 감쇠 EMA(α 0.35)로 제한 반영(quality poor · approx · softHold)', () => {
    const est = new LocationEstimator({ softHold: true })
    est.ingest(fix(0, 0, 8), 0)
    const a = est.ingest(fix(30 * M_LAT, 0, 35), 1000)
    expect(a?.accepted).toBe(false)
    const b = est.ingest(fix(30 * M_LAT, 0, 35), 2000)
    expect(b?.accepted).toBe(true)
    expect(b?.quality).toBe('poor')
    expect(b?.approx).toBe(true)
    expect(b?.softHold).toBe(true)
    expect(b?.alpha).toBe(EST_EMA_ALPHA_SOFT_POOR)
    // 30m × 0.35 = 10.5m 만큼만 이동(위치 고착 완화)
    expect(b!.lat / M_LAT).toBeCloseTo(10.5, 1)
  })

  it('softHold=true — poor 후보가 흩어지면(일관성 없음) 보류 유지', () => {
    const est = new LocationEstimator({ softHold: true })
    est.ingest(fix(0, 0, 8), 0)
    est.ingest(fix(30 * M_LAT, 0, 35), 1000)
    const b = est.ingest(fix(-30 * M_LAT, 0, 35), 2000) // 60m 차이 — 일관성 없음
    expect(b?.accepted).toBe(false)
  })

  it('softHold=true — >50m hold 도 2연속 일관·속도 확인 시 α 0.15 제한 반영(v1 은 완전 고정)', () => {
    const good = new LocationEstimator()
    good.ingest(fix(0, 0, 8), 0)
    const g1 = good.ingest(fix(10 * M_LAT, 0, 60), 1000)
    const g2 = good.ingest(fix(20 * M_LAT, 0, 60), 2000)
    expect(g1?.accepted).toBe(false)
    expect(g2?.accepted).toBe(false)
    expect(g2!.lat).toBe(0)

    const est = new LocationEstimator({ softHold: true })
    est.ingest(fix(0, 0, 8), 0)
    const a = est.ingest(fix(10 * M_LAT, 0, 60), 1000)
    expect(a?.accepted).toBe(false) // 1회째는 보류(2연속 확인)
    const b = est.ingest(fix(20 * M_LAT, 0, 60), 2000)
    expect(b?.accepted).toBe(true)
    expect(b?.quality).toBe('hold')
    expect(b?.approx).toBe(true)
    expect(b?.softHold).toBe(true)
    expect(b?.alpha).toBe(EST_EMA_ALPHA_SOFT_HOLD)
    expect(b!.lat / M_LAT).toBeCloseTo(20 * 0.15, 1)
  })

  it('softHold=true — 홀드 중 비현실적 점프(>12 m/s) · 헤딩 급변은 반영하지 않는다', () => {
    const jump = new LocationEstimator({ softHold: true })
    jump.ingest(fix(0, 0, 8), 0)
    jump.ingest(fix(10 * M_LAT, 0, 60), 1000)
    const j = jump.ingest(fix(300 * M_LAT, 0, 60), 2000) // 290m/1s = 290 m/s
    expect(j?.accepted).toBe(false)
    expect(j!.lat).toBe(0)

    const turn = new LocationEstimator({ softHold: true })
    turn.ingest(fix(0, 0, 8), 0)
    turn.ingest(fix(10 * M_LAT, 0, 60, { heading: 0 }), 1000)
    const t = turn.ingest(fix(20 * M_LAT, 0, 60, { heading: 180 }), 2000)
    expect(t?.accepted).toBe(false)
    expect(t!.lat).toBe(0)
  })
})

// =========================================================================== P0-3 로컬 간이 우회 방향
describe('v1.3.0 P0-3 computeLocalDetourHint — 캐시 도로선 방향 기반 로컬 우회(API 0회)', () => {
  const routePts = [{ lat: 0, lon: 0 }, { lat: 0, lon: 100 / 111320 }] // 동쪽 100m 경로
  const current = { lat: 30 / 110540, lon: 50 / 111320 } // 경로 북쪽 30m
  const INSTR = undefined

  it('가까운 도로선이 복귀점 쪽으로 이어지면 source=road · 그 도로 방향 화살표를 돌려준다', () => {
    // 남북 경로(경도 90m) · 현재 (동 50m, 북 30m) → 복귀점은 (동 90m, 북 30m) = 남동쪽 40m
    const route = [{ lat: 0, lon: 90 / 111320 }, { lat: 100 / 110540, lon: 90 / 111320 }]
    const cur = { lat: 30 / 110540, lon: 50 / 111320 }
    // 현재 위치 5m 남쪽을 지나는 동-서 도로(동쪽 끝이 복귀점 방향)
    const road = [{ points: [[25 / 110540, 40 / 111320], [25 / 110540, 60 / 111320]] as Array<[number, number]> }]
    const hint = computeLocalDetourHint(cur, route, null, road, { headingDeg: 90 })
    expect(hint).not.toBeNull()
    expect(hint!.source).toBe('road')
    expect(hint!.distanceM).toBeCloseTo(40, 0)
    // 동쪽으로 가는 도로 방향 → 진행 방향(90=동) 기준 0° → ↑
    expect(hint!.relDeg).toBeLessThan(1)
    expect(hint!.arrow).toBe('↑')
  })

  it('도로선이 멀거나(>15m) 복귀점과 반대 방향이면 straight(직선 복귀 방향) 로 폴백', () => {
    const route = [{ lat: 0, lon: 90 / 111320 }, { lat: 100 / 110540, lon: 90 / 111320 }]
    const cur = { lat: 30 / 110540, lon: 50 / 111320 }
    const far = [{ points: [[50 / 110540, 40 / 111320], [50 / 110540, 60 / 111320]] as Array<[number, number]> }]
    expect(computeLocalDetourHint(cur, route, null, far, { headingDeg: 90 })!.source).toBe('straight')
    // 현재 위치를 지나지만 복귀점(남동쪽)과 반대인 북쪽 도로
    const away = [{ points: [[28 / 110540, 50 / 111320], [60 / 110540, 50 / 111320]] as Array<[number, number]> }]
    expect(computeLocalDetourHint(cur, route, null, away, { headingDeg: 0 })!.source).toBe('straight')
    expect(computeLocalDetourHint(cur, route, null, null)!.source).toBe('straight')
    expect(INSTR).toBeUndefined()
  })
})

// =========================================================================== P0-4 자동 줌 안정화
describe('v1.3.0 P0-4 stableZoomV2 — 400m 상한 · top=12 고정 · ±20% · 5초 유지 · 1단계 · 정지 유지 · 모드 디바운스', () => {
  it('routeSketchAnchorSpanV2 — 상단 top 12px 고정 산식 · 50m 올림 · 150..400m', () => {
    // r=0.7: available = 100.8-12 = 88.8 → 288*d/88.8
    expect(routeSketchAnchorSpanRawV2(100, 0.7)).toBeCloseTo(324.32, 1)
    expect(routeSketchAnchorSpanV2(100, 0.7)).toBe(350)
    expect(routeSketchAnchorSpanV2(60, 0.7)).toBe(200)
    expect(routeSketchAnchorSpanV2(0, 0.7)).toBe(150)
    // 자동 상한 400m — 예전 600m 까지 넓히던 먼 회전도 400m 에서 멈춘다
    expect(routeSketchAnchorSpanV2(185, 0.7)).toBe(400)
    expect(routeSketchAnchorSpanV2(400, 0.7)).toBe(400)
    expect(routeSketchAnchorSpanV2(125, 0.5)).toBe(400)
    // 예전 공식(배너 top=33)은 같은 거리에서 더 넓었다 — v1.2 와 달라진 점
    expect(routeSketchAnchorSpan(100, 0.7, true)).toBe(450)
    expect(routeSketchAnchorSpanV2(100, 0.7)).toBeLessThan(400 + 1)
    // 수동 전체 경로 보기만 600m+
    expect(routeOverviewSpanM(300)).toBe(600)
    expect(routeOverviewSpanM(1250)).toBe(1250)
  })

  it('첫 갱신은 산식 그대로 · ±20% 히스테리시스 · 5초 유지 · 한 번에 1단계', () => {
    const z = new StableZoomController()
    let r = z.update({ nowMs: 0, modal: 'route', distanceM: 100, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(350)
    expect(r.changed).toBe(true)
    // 110m → 연속 목표 356.7 (+1.9%) — ±20% 안 → 유지
    r = z.update({ nowMs: 4000, modal: 'route', distanceM: 110, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(350)
    expect(r.held).toBe(true)
    // 150m → 연속 목표 486 → 목표 400 · 5초 유지 전(4000) → 유지
    r = z.update({ nowMs: 4000, modal: 'route', distanceM: 150, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(350)
    expect(r.held).toBe(true)
    expect(r.targetSpanM).toBe(400)
    // 5초 경과(5000) → 한 단계(350→400)
    r = z.update({ nowMs: 5000, modal: 'route', distanceM: 150, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(400)
    expect(r.changed).toBe(true)
    // 400m 상한이라 더 먼 회전(1000m)에도 넓어지지 않는다
    r = z.update({ nowMs: 20_000, modal: 'route', distanceM: 1000, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(400)
    expect(r.targetSpanM).toBe(400)
  })

  it('150m 에서 400m 까지 50m 단계 · 5초마다 한 단계씩만 좁아진다', () => {
    const z = new StableZoomController()
    let r = z.update({ nowMs: 0, modal: 'route', distanceM: 20, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(150)
    // 먼 회전(300m) → 목표 400, 5초 뒤 한 단계만(150→200)
    r = z.update({ nowMs: 6000, modal: 'route', distanceM: 300, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(200)
    r = z.update({ nowMs: 10_000, modal: 'route', distanceM: 300, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(200) // 5초 미경과
    r = z.update({ nowMs: 11_000, modal: 'route', distanceM: 300, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(250)
    r = z.update({ nowMs: 16_000, modal: 'route', distanceM: 300, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(300)
    r = z.update({ nowMs: 21_000, modal: 'route', distanceM: 300, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(350)
    r = z.update({ nowMs: 26_000, modal: 'route', distanceM: 300, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(400)
  })

  it('정지 중에는 span 유지(앵커만 이동)', () => {
    const z = new StableZoomController()
    z.update({ nowMs: 0, modal: 'route', distanceM: 100, anchorYRatio: 0.7 }) // 350
    let r = z.update({ nowMs: 10_000, modal: 'route', distanceM: 150, anchorYRatio: 0.7, stopped: true })
    expect(r.spanM).toBe(350)
    expect(r.held).toBe(true)
    r = z.update({ nowMs: 30_000, modal: 'route', distanceM: 150, anchorYRatio: 0.5, stopped: true })
    expect(r.spanM).toBe(350) // 15초 정지 뒤 앵커 비율이 바뀌어도 span 유지
  })

  it('모드 전환 — 3초 디바운스 동안 직전 span 승계 후 점진 조정', () => {
    const z = new StableZoomController()
    // 직선(거리 300m → 1000m)으로 시작
    let r = z.update({ nowMs: 0, modal: 'straight', distanceM: 300 })
    expect(r.spanM).toBe(1000)
    // 경로 모드 전환(다음 회전 100m → 목표 350)
    r = z.update({ nowMs: 1000, modal: 'route', distanceM: 100, anchorYRatio: 0.7 })
    expect(r.inherited).toBe(true)
    expect(r.spanM).toBe(1000)
    r = z.update({ nowMs: 3500, modal: 'route', distanceM: 100, anchorYRatio: 0.7 })
    expect(r.inherited).toBe(true)
    expect(r.spanM).toBe(1000)
    // 3초 경과(4000) — 디바운스는 끝났지만 직전 단계 변경(0) 뒤 5초 유지가 남아 유지
    r = z.update({ nowMs: 4000, modal: 'route', distanceM: 100, anchorYRatio: 0.7 })
    expect(r.inherited).toBe(false)
    expect(r.spanM).toBe(1000)
    // 5초 경과(5000) → 한 단계(경로 자동 상한 400)
    r = z.update({ nowMs: 5000, modal: 'route', distanceM: 100, anchorYRatio: 0.7 })
    expect(r.spanM).toBe(400)
    // 직선으로 되돌아가면 — 3초 승계 뒤 한 단계씩
    r = z.update({ nowMs: 6000, modal: 'straight', distanceM: 300 })
    expect(r.inherited).toBe(true)
    expect(r.spanM).toBe(400)
    // 3초 경과(9000) — 직전 단계 변경(5000) 뒤 5초 유지가 아직 남아(4000) 유지
    r = z.update({ nowMs: 9000, modal: 'straight', distanceM: 300 })
    expect(r.inherited).toBe(false)
    expect(r.spanM).toBe(400)
    r = z.update({ nowMs: 10_000, modal: 'straight', distanceM: 300 })
    expect(r.spanM).toBe(500) // 직선 단계 300/500/750/1000 — 5초 뒤 한 단계
    expect(straightZoomTarget(300, null)).toBe(1000)
  })

  it('수동 전체 경로 보기만 600m+ — 즉시 적용 · 해제하면 자동 상한으로 복귀', () => {
    const z = new StableZoomController()
    z.update({ nowMs: 0, modal: 'route', distanceM: 100, anchorYRatio: 0.7 })
    let r = z.update({ nowMs: 1000, modal: 'route', distanceM: 100, anchorYRatio: 0.7, manualOverview: true, routeTotalM: 1200 })
    expect(r.spanM).toBe(1200)
    expect(r.changed).toBe(true)
    r = z.update({ nowMs: 10_000, modal: 'route', distanceM: 100, anchorYRatio: 0.7, manualOverview: false, routeTotalM: 1200 })
    expect(r.spanM).toBe(400) // 자동 상한(≤400)으로 복귀
    // 자동 산식만으로는 600m 를 넘지 않는다
    const z2 = new StableZoomController()
    expect(z2.update({ nowMs: 0, modal: 'route', distanceM: 5000, anchorYRatio: 0.7 }).spanM).toBe(400)
  })
})

// =========================================================================== P0-5 continuous sketch
describe('v1.3.0 P0-5 continuousSketchV2 — OFF_ROUTE 억제 제외 · 2초 하트비트 · 빈 프레임 방지', () => {
  it('continuousSketch=true — OFF_ROUTE 는 약도를 억제하지 않고 BACKGROUND_RISK·RECOVERING·회전 임박만 억제', () => {
    const rs = new RenderScheduler({}, { continuousSketch: true })
    const t0 = 100_000
    rs.setCriticalStatus('OFF_ROUTE', t0)
    expect(rs.criticalStatusActive(t0)).toBe(true)
    expect(rs.sketchSuppressed(t0)).toBe(false)
    expect(rs.sketchSuppressWaitMs(t0)).toBe(0)
    rs.setCriticalStatus('BACKGROUND_RISK', t0)
    expect(rs.sketchSuppressed(t0)).toBe(true)
    expect(rs.sketchSuppressWaitMs(t0)).toBe(5000)
    rs.setCriticalStatus('RECOVERING', t0)
    expect(rs.sketchSuppressed(t0)).toBe(true)
    rs.setCriticalStatus(null, t0)
    expect(rs.sketchSuppressed(t0)).toBe(false)
    rs.noteTurnImminent(2.5, t0)
    expect(rs.sketchSuppressed(t0)).toBe(true)
  })

  it('continuousSketch=false(롤백) — 예전처럼 OFF_ROUTE 가 약도를 5초 억제한다', () => {
    const rs = new RenderScheduler()
    const t0 = 100_000
    rs.setCriticalStatus('OFF_ROUTE', t0)
    expect(rs.sketchSuppressed(t0)).toBe(true)
    expect(rs.sketchSuppressed(t0 + 4999)).toBe(true)
    expect(rs.sketchSuppressed(t0 + 5000)).toBe(false)
  })

  it('하트비트 — 마지막 약도 전송 뒤 2초가 지나면 억제 상태에서도 전송 기회', () => {
    const rs = new RenderScheduler({}, { continuousSketch: true })
    const t0 = 100_000
    rs.markSketchSent(t0)
    expect(rs.sketchHeartbeatDue(t0 + 1999)).toBe(false)
    expect(rs.sketchHeartbeatDue(t0 + 2000)).toBe(true)
    rs.noteTurnImminent(2.5, t0)
    expect(rs.sketchSuppressed(t0 + 2000)).toBe(true)
    expect(rs.sketchHeartbeatDue(t0 + 2000)).toBe(true)
  })

  it('빈 프레임(전부 0) 방지 — 원출력이 예외로 실패해도 최소 약도(점 약도 + 나침반)를 돌려준다', () => {
    const throwing = { mode: 'dots', width: 288, height: 144, spanM: 300, mPerPx: 300 / 288, lines: [], target: null, self: null, headingDeg: null, northDeg: 0 } as SketchModel
    Object.defineProperty(throwing, 'lines', { get() { throw new Error('boom') }, enumerable: true, configurable: true })
    const f = renderFlowDepthFrame(throwing, 'WALK', {})
    expect(f.fallback).toBe(true)
    expect(f.blank).toBeUndefined()
    expect(f.packed.length).toBe(20_736)
    expect(pixelsValid(f.px)).toBe(true)
    expect(isBlankPixels(f.px)).toBe(false) // 전부 0 인 검은 프레임이 아니다
    expect(f.reason).toBe('boom')
    // 원출력(플래그 OFF) 경로도 예외를 밖으로 던지지 않는다
    const f2 = renderFlowDepthFrame(throwing, 'RUN', { flowDepthAdaptive: false })
    expect(f2.kind).toBe('ORIGINAL')
    expect(isBlankPixels(f2.px)).toBe(false)
    // 최소 약도 자체도 절대 빈 프레임이 아니다
    const min = renderMinimalFrame(288, 144, 'x')
    expect(min.blank).toBeUndefined()
    expect(min.packed.length).toBe(20_736)
    expect(isBlankPixels(min.px)).toBe(false)
  })
})
