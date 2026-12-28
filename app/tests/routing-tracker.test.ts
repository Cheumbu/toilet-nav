import { describe, expect, it } from 'vitest'
import { haversineM } from '../src/core/geo.ts'
import {
  RouteTracker,
  computeStepAnchors,
  coordsToTrackPoints,
  cumulativeDistances,
  projectOnPolyline,
} from '../src/core/routing/tracker.ts'
import type { Coord, ManeuverType, RouteResult, RouteStep } from '../src/core/routing/types.ts'

const BASE = { lat: 35.1152, lon: 129.0422 }

/** BASE 기준 동쪽 eastM · 북쪽 northM 지점 → [lon, lat] */
function ll(eastM: number, northM: number): Coord {
  const lat = BASE.lat + northM / 110540
  const lon = BASE.lon + eastM / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
  return [lon, lat]
}

function step(distance: number, maneuverType: ManeuverType, geometryIndex?: number, location?: Coord): RouteStep {
  return {
    distance,
    duration: distance,
    maneuverType,
    instruction: { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' },
    ...(geometryIndex != null ? { geometryIndex } : {}),
    ...(location ? { location } : {}),
  }
}

/** O → 동 50m → 북 40m → 동 30m (총 120m) */
function mainRoute(): RouteResult {
  const O = ll(0, 0)
  const P1 = ll(50, 0)
  const P2 = ll(50, 40)
  const P3 = ll(80, 40)
  return {
    provider: 'ors',
    distance: 120,
    duration: 90,
    polyline: [O, P1, P2, P3],
    steps: [step(50, 'depart', 0), step(40, 'left', 1), step(30, 'right', 2), step(0, 'arrive', 3)],
    fetchedAt: 1,
    origin: O,
    destination: P3,
    attribution: 'ORS · OSM 도보경로',
  }
}

const M = { lat: (e: number, n: number) => ll(e, n)[1], lon: (e: number, n: number) => ll(e, n)[0] }

describe('도보 경로 로컬 추적기 (v0.4.0)', () => {
  it('projectOnPolyline — 최근접 투영(along·crossTrack·snapped), 양 끝은 잘린다', () => {
    const pts = coordsToTrackPoints([ll(0, 0), ll(100, 0)])
    const cum = cumulativeDistances(pts)
    expect(cum[1]).toBeCloseTo(100, 0)
    const mid = projectOnPolyline(pts, cum, { lat: M.lat(30, 5), lon: M.lon(30, 5) })
    expect(mid.alongM).toBeCloseTo(30, 0)
    expect(mid.crossTrackM).toBeCloseTo(5, 0)
    expect(haversineM(mid.snapped.lat, mid.snapped.lon, M.lat(30, 0), M.lon(30, 0))).toBeLessThan(0.5)
    const behind = projectOnPolyline(pts, cum, { lat: M.lat(-10, 0), lon: M.lon(-10, 0) })
    expect(behind.alongM).toBe(0)
    expect(behind.crossTrackM).toBeCloseTo(10, 0)
    const beyond = projectOnPolyline(pts, cum, { lat: M.lat(120, 0), lon: M.lon(120, 0) })
    expect(beyond.alongM).toBeCloseTo(100, 0)
  })

  it('computeStepAnchors — geometryIndex·location·누적 거리 순으로 앵커를 잡고 단조 증가', () => {
    const route = mainRoute()
    const pts = coordsToTrackPoints(route.polyline)
    const cum = cumulativeDistances(pts)
    const anchors = computeStepAnchors(route.steps, pts, cum, 120)
    expect(anchors[0]).toBe(0)
    expect(anchors[1]).toBeCloseTo(50, 0)
    expect(anchors[2]).toBeCloseTo(90, 0)
    expect(anchors[3]).toBe(120)
    // geometryIndex 없이 location 만 있어도 투영으로 앵커를 잡는다
    const byLoc = [step(50, 'depart'), step(40, 'left', undefined, ll(50, 0)), step(30, 'right', undefined, ll(50, 40)), step(0, 'arrive')]
    const a2 = computeStepAnchors(byLoc, pts, cum, 120)
    expect(a2[1]).toBeCloseTo(50, 0)
    expect(a2[2]).toBeCloseTo(90, 0)
    expect(a2[3]).toBe(120)
  })

  it('출발 지점 — 다음 회전(좌회전) 50m 앞, 남은 120m, 도착 아님', () => {
    const tracker = RouteTracker.fromRoute(mainRoute())
    const st = tracker.update({ lat: BASE.lat, lon: BASE.lon, accuracy: 10 }, 1000)
    expect(st.hasFix).toBe(true)
    expect(st.remainingM).toBeCloseTo(120, 0)
    expect(st.alongM).toBeCloseTo(0, 0)
    expect(st.nextStepIndex).toBe(1)
    expect(st.nextManeuver).toBe('left')
    expect(st.distanceToNextStepM).toBeCloseTo(50, 0)
    expect(st.arrived).toBe(false)
    expect(st.near).toBe(false)
    expect(st.etaSec).toBeCloseTo(90, 0)
    expect(st.offRoute).toBe(false)
  })

  it('회전 지점을 지나면 다음 회전으로 넘어가고 남은 거리·예상 시간이 줄어든다', () => {
    const tracker = RouteTracker.fromRoute(mainRoute())
    // P1(50m)을 살짝 지난 지점: 동 50m + 북 10m → along 60m
    const st = tracker.update({ lat: M.lat(50, 10), lon: M.lon(50, 10), accuracy: 10 }, 2000)
    expect(st.alongM).toBeCloseTo(60, 0)
    expect(st.remainingM).toBeCloseTo(60, 0)
    expect(st.nextStepIndex).toBe(2)
    expect(st.nextManeuver).toBe('right')
    expect(st.distanceToNextStepM).toBeCloseTo(30, 0)
    expect(st.etaSec).toBeCloseTo(45, 0)
  })

  it('도착 판정은 경로 남은 거리 기준 — 직선 20m 라도 길 따라 60m 면 도착 아님', () => {
    // ㅁ자형 되돌아오는 길: A(0,0) → B(동35,0) → C(35,북10) → D(15,북10) → E(15,0)
    const A = ll(0, 0)
    const B = ll(35, 0)
    const C = ll(15 + 20, 10) // 동 35, 북 10
    const D = ll(15, 10)
    const E = ll(15, 0)
    const route: RouteResult = {
      provider: 'ors',
      distance: 75,
      duration: 60,
      polyline: [A, B, C, D, E],
      steps: [step(35, 'depart', 0), step(10, 'right', 1), step(20, 'left', 2), step(10, 'left', 3), step(0, 'arrive', 4)],
      fetchedAt: 1,
      origin: A,
      destination: E,
      attribution: 'ORS · OSM 도보경로',
    }
    const tracker = RouteTracker.fromRoute(route)
    const atB = tracker.update({ lat: M.lat(35, 0), lon: M.lon(35, 0), accuracy: 5 }, 1000)
    // E 까지 직선거리는 20m(도착 임계값)이지만 경로 남은 거리는 40m → 아직 도착이 아니다
    expect(haversineM(M.lat(35, 0), M.lon(35, 0), E[1], E[0])).toBeLessThanOrEqual(21)
    expect(atB.remainingM).toBeCloseTo(40, 0)
    expect(atB.arrived).toBe(false)
    // v0.7.0 — 회전 통과 후보(+4m) 안(모서리 정확히 위)에서는 아직 그 회전 지침(right)을 유지한다
    expect(atB.nextManeuver).toBe('right')
    expect(atB.distanceToNextStepM).toBeCloseTo(0, 0)
    // B 에서 북 5m(along 40) — 통과 후보(+4m)를 넘었지만 확정 2 fix 전이라 아직 right
    const justPast = tracker.update({ lat: M.lat(35, 5), lon: M.lon(35, 5), accuracy: 5 }, 1500)
    expect(justPast.nextManeuver).toBe('right')
    // 같은 지점을 한 번 더 확인 → 통과 확정 → 다음 회전 left(45m 지점, 5m 앞)
    const confirmed = tracker.update({ lat: M.lat(35, 5), lon: M.lon(35, 5), accuracy: 5 }, 2000)
    expect(confirmed.nextManeuver).toBe('left')
    expect(confirmed.distanceToNextStepM).toBeCloseTo(5, 0)

    // v0.7.0 — 도착 상태 머신: 직선거리 ≤20m + 경로 남은 거리 ≤32m + 2 fix 일치 → arrived
    const atD1 = tracker.update({ lat: M.lat(15, 10), lon: M.lon(15, 10), accuracy: 5 }, 2500)
    expect(atD1.arrived).toBe(false)
    const atD = tracker.update({ lat: M.lat(15, 10), lon: M.lon(15, 10), accuracy: 5 }, 3000)
    expect(atD.remainingM).toBeCloseTo(10, 0)
    expect(atD.arrived).toBe(true)
    expect(atD.near).toBe(true)
    expect(atD.nextManeuver).toBe('arrive')
    expect(atD.distanceToNextStepM).toBe(0)
  })

  it('곧 도착(20~30m) — 경로 남은 25m 면 near, 도착 아님, 다음 지침은 arrive', () => {
    const route = mainRoute()
    const tracker = RouteTracker.fromRoute(route)
    // 경로상 95m 지점: 동 50, 북 40, 동 25m → P2(90m) 에서 동 5m? P2=동50 북40; 95m = 동55 북40
    const st = tracker.update({ lat: M.lat(55, 40), lon: M.lon(55, 40), accuracy: 5 }, 1000)
    expect(st.remainingM).toBeCloseTo(25, 0)
    expect(st.near).toBe(true)
    expect(st.arrived).toBe(false)
    expect(st.nextManeuver).toBe('arrive')
    expect(st.distanceToNextStepM).toBeCloseTo(25, 0)
  })

  it('이탈 감지 — 경로에서 30m 밖이 10초 지속될 때만 offRoute, 20m 이하 연속 2 fix 에 해제(v0.8.0 히스테리시스)', () => {
    const tracker = RouteTracker.fromRoute(mainRoute())
    const off = { lat: M.lat(10, 40), lon: M.lon(10, 40), accuracy: 10 } // 북쪽 40m 이탈
    const a = tracker.update(off, 1000)
    expect(a.crossTrackM).toBeGreaterThan(30)
    expect(a.offRoute).toBe(false)
    expect(a.offRouteForMs).toBe(0)
    const b = tracker.update(off, 10_500)
    expect(b.offRoute).toBe(false) // 9.5초
    expect(b.offRouteForMs).toBe(9500)
    const c = tracker.update(off, 11_000)
    expect(c.offRoute).toBe(true) // 10초 지속
    expect(c.offRouteDistanceM).toBeCloseTo(40, 0) // 실제 경로 최단점까지 거리
    expect(c.nearestPoint).not.toBeNull()
    // 복귀(해제) — 20m 이하가 연속 2 fix 는 되어야 풀린다(first fix 은 아직 true)
    const back1 = tracker.update({ lat: BASE.lat, lon: BASE.lon, accuracy: 10 }, 12_000)
    expect(back1.offRoute).toBe(true)
    expect(back1.crossTrackM).toBeLessThan(1)
    const back2 = tracker.update({ lat: BASE.lat, lon: BASE.lon, accuracy: 10 }, 13_000)
    expect(back2.offRoute).toBe(false)
    expect(back2.offRouteForMs).toBe(0)
    expect(back2.offRouteDistanceM).toBe(0)
    expect(back2.nearestPoint).toBeNull()
  })

  it('경로에서 30m 안이면 계속 이동해도 이탈이 아니다', () => {
    const tracker = RouteTracker.fromRoute(mainRoute())
    const nearOff = { lat: M.lat(10, 25), lon: M.lon(10, 25), accuracy: 10 } // 25m 이탈
    for (let t = 0; t <= 20_000; t += 2000) {
      expect(tracker.update(nearOff, t).offRoute).toBe(false)
    }
  })

  it('도착 문구는 입구 도착을 단정하지 않는 상태 모델만 돌려준다(arrived 는 경로 기준)', () => {
    const tracker = RouteTracker.fromRoute(mainRoute())
    // v0.7.0 — 도착 상태 머신은 연속 2 fix 일치(정확도 양호)에서만 arrived 로 확정한다
    const first = tracker.update({ lat: M.lat(80, 40), lon: M.lon(80, 40), accuracy: 8 }, 1000)
    expect(first.arrived).toBe(false)
    const atEnd = tracker.update({ lat: M.lat(80, 40), lon: M.lon(80, 40), accuracy: 8 }, 2000)
    expect(atEnd.arrived).toBe(true)
    expect(atEnd.remainingM).toBeCloseTo(0, 0)
    expect(atEnd.nextManeuver).toBe('arrive')
    // poor accuracy(>25m) — ≤20m 라도 arrived 대신 near (연속 2 fix 여도 확정하지 않는다)
    const tracker2 = RouteTracker.fromRoute(mainRoute())
    tracker2.update({ lat: M.lat(80, 40), lon: M.lon(80, 40), accuracy: 80 }, 1000)
    const poor = tracker2.update({ lat: M.lat(80, 40), lon: M.lon(80, 40), accuracy: 80 }, 2000)
    expect(poor.arrived).toBe(false)
    expect(poor.near).toBe(true)
  })
})
