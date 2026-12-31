/**
 * v0.7.0 — ③ 불변 NavigationSnapshot · 표시 히스테리시스 · 도착 상태 머신 회귀 테스트
 *  - 줄어드는 방향 즉시 / 늘어나는 방향(후퇴) 연속 확인 후 반영(강제 단조 감소 금지)
 *  - 정지 중 표시 고정, 표시 최소 간격(다이얼 cadence) 공유, 다음 회전 거리 10m 단위·최소 10m
 *  - 도착 상태 머신: 직선·경로 공통 — 진입 ≤20m(정확도 양호 + 2 fix) / 해제 >32m
 *  - 스냅샷은 Object.freeze 로 불변, stale → locating(위치 보정 중)
 *  - `~` 접두 규칙: 직선·경로 두 모드 모두 approx 일 때 일관 적용
 */
import { describe, expect, it } from 'vitest'
import {
  DisplayHysteresis,
  NavigationEngine,
  type NavigationSnapshot,
} from '../src/core/navigation/engine.ts'
import { ArrivalStateMachine } from '../src/core/navigation/arrival.ts'
import type { Estimate } from '../src/core/location/estimator.ts'
import type { TrackerState } from '../src/core/routing/tracker.ts'
import { buildRouteMoveTexts } from '../src/glasses/route-view.ts'
import { buildMoveHeader } from '../src/glasses/view.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'

function est(over: Partial<Estimate> = {}): Estimate {
  return {
    lat: 35.1152, lon: 129.0422, accuracy: 5, quality: 'good', motion: 'moving',
    seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.72, movedM: 3, ...over,
  }
}

function trackerState(over: Partial<TrackerState> = {}): TrackerState {
  return {
    hasFix: true, alongM: 22, remainingM: 78, totalM: 100, crossTrackM: 0, offRoute: false, offRouteForMs: 0,
    arrived: false, near: false, segIndex: 0, t: 0, snapped: { lat: 35.1152, lon: 129.0422 },
    nextStepIndex: 1, nextStep: null, nextManeuver: 'right', distanceToNextStepM: 50, etaSec: 60,
    arrivalPhase: 'approach', geometryTotalM: 100, ...over,
  }
}

describe('v0.7.0 DisplayHysteresis — 표시 히스테리시스', () => {
  it('줄어드는 방향은 즉시, 늘어나는 방향(후퇴)은 연속 확인 후 반영한다(강제 단조 감소 금지)', () => {
    const h = new DisplayHysteresis()
    expect(h.update(78, 'good', 'moving', 1000).shownM).toBe(78)
    // 줄어드는 방향 — 76 즉시
    expect(h.update(75.6, 'good', 'moving', 2000).shownM).toBe(76)
    // 3m 후퇴 — 데드존(step/2 + 0.25step = 1.5m) 밖, 첫 fix 는 보류
    const up1 = h.update(79, 'good', 'moving', 3000)
    expect(up1.shownM).toBe(76)
    expect(up1.pending).toBe(true)
    // 두 번째 연속 확인 → 후퇴 반영(강제로 줄이지 않는다)
    const up2 = h.update(79, 'good', 'moving', 4000)
    expect(up2.shownM).toBe(80)
    expect(up2.changed).toBe(true)
  })

  it('줄어드는 방향은 즉시, 같은 방향의 미세 지터(같은 후보)와 작은 후퇴(데드존 안)는 유지한다', () => {
    const h = new DisplayHysteresis()
    h.update(78, 'good', 'moving', 1000)
    // 78 → 75.6: 후보 76 — 줄어드는 방향 즉시 반영(연속 확인 없음)
    expect(h.update(75.6, 'good', 'moving', 2000).shownM).toBe(76)
    // 76 → 76.9: 후보 76 그대로 — 작은 지터 유지
    expect(h.update(76.9, 'good', 'moving', 3000).shownM).toBe(76)
    // 76 → 77.3: 후보 78 이지만 후퇴 + 데드존 안(|77.3−76| = 1.3 < 1.5) → 유지
    expect(h.update(77.3, 'good', 'moving', 4000).shownM).toBe(76)
    // 76 → 78.2: 후퇴 1회차 보류 → 두 번째 연속 확인에서 78
    expect(h.update(78.2, 'good', 'moving', 5000).shownM).toBe(76)
    expect(h.update(78.2, 'good', 'moving', 6000).shownM).toBe(78)
  })

  it('정지 중에는 늘어나는 방향을 고정한다', () => {
    const h = new DisplayHysteresis()
    h.update(70, 'good', 'moving', 1000)
    for (let i = 0; i < 4; i++) {
      expect(h.update(80, 'good', 'stationary', 2000 + i * 1000).shownM).toBe(70)
    }
    // 다시 이동하면 연속 확인 뒤 반영
    h.update(80, 'good', 'moving', 7000)
    expect(h.update(80, 'good', 'moving', 8000).shownM).toBe(80)
  })

  it('정확도 구간별 표시 단계 — good 2m(100m 미만)/5m(이상) · fair 5m · low 10m · poor 10m(고정 해제) · hold 이전 값 유지', () => {
    const h = new DisplayHysteresis()
    expect(h.update(78.2, 'good', 'moving', 1000).stepM).toBe(2)
    expect(h.update(78.2, 'good', 'moving', 1000).shownM).toBe(78)
    expect(new DisplayHysteresis().update(123, 'good', 'moving', 1000).stepM).toBe(5)
    expect(new DisplayHysteresis().update(78.2, 'fair', 'moving', 1000).shownM).toBe(80)
    expect(new DisplayHysteresis().update(78.2, 'low', 'moving', 1000).shownM).toBe(80)
    // v0.7.1 F-03 — poor(>25m) 는 10m 보수 단계로 계속 갱신(고정 해제), hold(>50m) 는 이전 값 유지
    const p = new DisplayHysteresis()
    p.update(78, 'good', 'moving', 1000)
    expect(p.update(40, 'poor', 'moving', 2000).shownM).toBe(40)
    expect(p.update(40, 'hold', 'moving', 3000).shownM).toBe(40)
  })

  it('표시 최소 간격(다이얼 cadence) 안의 변경은 보류하고 간격이 지나면 반영한다 — 글자·다이얼 같은 값 공유', () => {
    const h = new DisplayHysteresis()
    expect(h.update(78, 'good', 'moving', 0).shownM).toBe(78)
    // 0.5초 뒤 76 — 간격 1.5초 전이라 보류
    const mid = h.update(75.6, 'good', 'moving', 500, { minIntervalMs: 1500 })
    expect(mid.shownM).toBe(78)
    expect(mid.pending).toBe(true)
    // 1.5초 뒤 반영
    expect(h.update(75.6, 'good', 'moving', 1500, { minIntervalMs: 1500 }).shownM).toBe(76)
  })

  it('다음 회전 거리 표시는 10m 단위·최소 10m(고정 단계)', () => {
    const q = (m: number) => new DisplayHysteresis().update(m, 'good', 'moving', 0, { forceStepM: 10, minM: 10 }).shownM
    expect(q(4)).toBe(10)
    expect(q(23)).toBe(20)
    expect(q(50)).toBe(50)
    // 10m 아래로 줄어도 최소 10m, 늘어나는 방향은 연속 확인 후
    const h = new DisplayHysteresis()
    expect(h.update(30, 'good', 'moving', 0, { forceStepM: 10, minM: 10 }).shownM).toBe(30)
    expect(h.update(48, 'good', 'moving', 1000, { forceStepM: 10, minM: 10 }).shownM).toBe(30)
    expect(h.update(4, 'good', 'moving', 2000, { forceStepM: 10, minM: 10 }).shownM).toBe(10)
  })
})

describe('v0.7.0 ArrivalStateMachine — 도착 상태 머신', () => {
  it('≤20m + 정확도 양호 + 연속 2 fix 일치 → arrived, >32m 로 벗어나야 해제(경계 왕복 방지)', () => {
    const a = new ArrivalStateMachine()
    expect(a.update({ directM: 30, accuracyM: 5, nowMs: 1 })).toBe('near')
    expect(a.update({ directM: 18, accuracyM: 5, nowMs: 2 })).toBe('near') // 1 fix — 아직 진입 전
    expect(a.update({ directM: 30, accuracyM: 5, nowMs: 3 })).toBe('near') // 되돌아가면 카운트 초기화
    expect(a.update({ directM: 18, accuracyM: 5, nowMs: 4 })).toBe('near')
    expect(a.update({ directM: 18, accuracyM: 5, nowMs: 5 })).toBe('arrived')
    // 20~32m 경계 — arrived 유지(히스테리시스)
    expect(a.update({ directM: 25, accuracyM: 5, nowMs: 6 })).toBe('arrived')
    expect(a.update({ directM: 31, accuracyM: 5, nowMs: 7 })).toBe('arrived')
    // >32m → 해제
    expect(a.update({ directM: 33, accuracyM: 5, nowMs: 8 })).toBe('approach')
  })

  it('정확도 나쁨(>25m)은 ≤20m 라도 arrived 로 확정하지 않는다', () => {
    const a = new ArrivalStateMachine()
    for (let i = 0; i < 4; i++) {
      expect(a.update({ directM: 10, accuracyM: 40, nowMs: i })).toBe('near')
    }
  })

  it('경로 모드: 경로 남은 거리가 32m 를 넘으면 직선거리가 20m 여도 도착이 아니다', () => {
    const a = new ArrivalStateMachine()
    for (let i = 0; i < 3; i++) {
      expect(a.update({ directM: 18, accuracyM: 5, routeRemainingM: 45, nowMs: i })).toBe('approach')
    }
    expect(a.update({ directM: 18, accuracyM: 5, routeRemainingM: 10, nowMs: 3 })).toBe('near')
    expect(a.update({ directM: 18, accuracyM: 5, routeRemainingM: 10, nowMs: 4 })).toBe('arrived')
  })
})

describe('v0.7.0 NavigationEngine — 불변 스냅샷 · 표시값 공유 · stale', () => {
  it('직선 스냅샷 — 동결된 불변 객체, 표시 거리·단계·도착 상태가 한 곳에서 나온다', () => {
    const eng = new NavigationEngine()
    eng.resetTrip('straight')
    const snap = eng.updateStraight({ est: est(), directDistanceM: 78, headingDeg: 90, nowMs: 1000 })
    expect(Object.isFrozen(snap)).toBe(true)
    expect(snap.mode).toBe('straight')
    expect(snap.displayedDistanceM).toBe(78)
    expect(snap.arrival).toBe('approach')
    expect(snap.approx).toBe(false)
    expect(snap.category).toBe('straight')
    // 줄어드는 방향 즉시
    const s2 = eng.updateStraight({ est: est(), directDistanceM: 75.6, headingDeg: 90, nowMs: 2000 })
    expect(s2.displayedDistanceM).toBe(76)
    expect(s2.revision).toBeGreaterThan(snap.revision)
  })

  it('경로 스냅샷 — 남은 거리(2/5/10m)와 다음 회전 거리(단계형 v1.0.0: 50m→50m·0m→1m)를 분리하고, 도착은 트래커 상태 머신을 따른다', () => {
    const eng = new NavigationEngine()
    eng.resetTrip('route')
    const snap = eng.updateRoute({ est: est(), state: trackerState(), directDistanceM: 60, headingDeg: 0, nowMs: 1000, routeRevision: 3 })
    expect(snap.displayedRemainingM).toBe(78)
    expect(snap.displayedNextTurnM).toBe(50)
    expect(snap.displayedDistanceM).toBe(78)
    expect(snap.routeRevision).toBe(3)
    expect(snap.arrival).toBe('approach')
    const arrived = eng.updateRoute({
      est: est(), state: trackerState({ arrived: true, arrivalPhase: 'arrived', remainingM: 4, distanceToNextStepM: 0, nextManeuver: 'arrive' }),
      directDistanceM: 4, headingDeg: 0, nowMs: 2000, routeRevision: 3,
    })
    expect(arrived.arrival).toBe('arrived')
    // v1.0.0(#8) — <10m 단계는 1m: 0m → 최소 1m
    expect(arrived.displayedNextTurnM).toBe(1)
  })

  it('표시 최소 간격(다이얼 cadence)을 엔진에 주면 표시값이 그 간격보다 빨리 바뀌지 않는다', () => {
    const eng = new NavigationEngine({ minDisplayIntervalMs: 1500 })
    eng.resetTrip('straight')
    eng.updateStraight({ est: est(), directDistanceM: 78, headingDeg: 0, nowMs: 0 })
    const mid = eng.updateStraight({ est: est(), directDistanceM: 75.6, headingDeg: 0, nowMs: 500 })
    expect(mid.displayedDistanceM).toBe(78)
    const after = eng.updateStraight({ est: est(), directDistanceM: 75.6, headingDeg: 0, nowMs: 1500 })
    expect(after.displayedDistanceM).toBe(76)
  })

  it('approx(정확도 게이트) — weakGps 표시, 오래된 fix 는 stale(위치 보정 중)로 바꾼다', () => {
    const eng = new NavigationEngine({ staleMs: 10_000 })
    eng.resetTrip('straight')
    const weak = eng.updateStraight({ est: est({ quality: 'poor', approx: true, accuracy: 30 }), directDistanceM: 80, headingDeg: 0, nowMs: 1000 })
    expect(weak.weakGps).toBe(true)
    expect(weak.approx).toBe(true)
    const stale = eng.markStale(12_000)
    expect(stale?.quality).toBe('stale')
    expect(stale?.locating).toBe(true)
    expect(stale?.displayedDistanceM).toBe(80) // 이전 거리 유지
    expect(eng.isStaleAt(20_000)).toBe(false) // 이미 locating
  })

  it('`~` 접두 규칙 — 직선·경로 두 모드 모두 approx 일 때 일관 적용', () => {
    // 경로 모드: dial 숫자·남은 거리·dirDist(숫자 구문) 모두 ~
    const rt = buildRouteMoveTexts({
      lang: 'ko', state: trackerState({ nextManeuver: 'right', distanceToNextStepM: 50, remainingM: 78 }),
      headingFresh: true, provider: 'ors', status: 'active',
      display: { remainingM: 78, nextTurnM: 50, approx: true },
    })
    expect(rt.dial.distanceText).toBe('~50m')
    expect(rt.bodyInfo.split('\n')[0]).toBe('남은 ~78m · 약 1분')
    // 직선 모드: 다이얼·거리 글자가 같은 approx 표시를 쓴다
    const fac: DisplayFacility = {
      id: 'osm:n1', name: 'W', access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
      wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'], source_updated_at: null,
      location_confidence: 0.9, layer: 'odbl', lat: 35.1152, lon: 129.0433,
    } as DisplayFacility
    const entry = { facility: fac, distanceM: 78, bearingDeg: 90 }
    const h = buildMoveHeader(entry, {
      lang: 'ko', headingFresh: true, headingDeg: 0, accuracyM: 30, displayedDistanceM: 78, approx: true,
    })
    expect(h.distanceText).toBe('~78m')
    // 경로·직선 모두 약도 고지·제스처 문구는 그대로
    expect(buildRouteMoveTexts({ lang: 'ko', state: trackerState(), headingFresh: true, provider: 'ors', status: 'active' }).dial.distanceText).toBe('50m')
  })

  it('상태 덮어쓰기 — 위치 보정 중·위치 약함·잠시 멈춤 문구가 경로 상태 줄에 반영된다(5개 국어)', () => {
    const rt = buildRouteMoveTexts({
      lang: 'ko', state: trackerState(), headingFresh: true, provider: 'ors', status: 'active',
      display: { statusOverride: '잠시 멈춤' },
    })
    expect(rt.dirState).toBe('경로 탐색\n잠시 멈춤')
    const paused: NavigationSnapshot = new NavigationEngine().updateStraight({ est: est({ motion: 'stationary' }), directDistanceM: 50, headingDeg: null, nowMs: 1 })
    expect(paused.paused).toBe(true)
  })
})
