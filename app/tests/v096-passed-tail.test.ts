/**
 * v0.9.6 Beta — 지나온 길(passed) 꼬리 25m 테스트.
 *  - 지나온 길 100m → 최근 25m 만 남는지 (미터 기준 · 줌/축척·heading-up/north-up 무관)
 *  - 지나온 길 10m(25m 미만) → 10m 전부 유지
 *  - 지나온 길 0m(출발 직후) → 크래시 없이 빈 배열/그릴 선 없음
 *  - route.ahead 무회귀 (passed 길이와 무관하게 같은 앞 경로 · 밝기 15/3px + 검정 헤일로 + 쉐브론)
 *  - 기존 passed 선 스타일(밝기 7 · 2px) 유지 · 직선 모드 점선 · 도착 상태 무회귀
 */
import { describe, expect, it } from 'vitest'
import { SKETCH_PASSED_TAIL_M } from '../src/config.ts'
import { EARTH_R_M, haversineM } from '../src/core/geo.ts'
import { buildRouteSketchModel, buildSketchModel, trimPassedTail } from '../src/core/roads.ts'
import type { RouteTracker, TrackerState } from '../src/core/routing/tracker.ts'
import { renderSketchGray4 } from '../src/glasses/sketch.ts'

const BASE = { lat: 35.1152, lon: 129.0422 }
const W = 288
const H = 144
const M_PER_DEG_LAT = (EARTH_R_M * Math.PI) / 180
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((BASE.lat * Math.PI) / 180)

/** BASE 기준 동쪽 eastM · 북쪽 northM 미터 지점 (haversine 과 같은 구면 반지름) */
function ll(eastM: number, northM: number): { lat: number; lon: number } {
  return { lat: BASE.lat + northM / M_PER_DEG_LAT, lon: BASE.lon + eastM / M_PER_DEG_LON }
}
function pxAt(px: Uint8Array, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= W || y >= H) return -1
  return px[Math.round(y) * W + Math.round(x)]
}
function pathLenM(pts: Array<{ lat: number; lon: number }>): number {
  let s = 0
  for (let i = 0; i < pts.length - 1; i++) s += haversineM(pts[i].lat, pts[i].lon, pts[i + 1].lat, pts[i + 1].lon)
  return s
}
function pxLen(pts: Array<[number, number]>): number {
  let s = 0
  for (let i = 0; i < pts.length - 1; i++) s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
  return s
}
function makeState(over: Partial<TrackerState> & { segIndex: number; snapped: { lat: number; lon: number } }): TrackerState {
  return {
    hasFix: true, alongM: 0, remainingM: 0, totalM: 0, crossTrackM: 0, offRoute: false, offRouteForMs: 0,
    arrived: false, near: false, t: 0, nextStepIndex: 0, nextStep: null, nextManeuver: 'depart',
    distanceToNextStepM: 40, etaSec: 0, ...over,
  } as unknown as TrackerState
}
function makeTracker(points: Array<{ lat: number; lon: number }>): RouteTracker {
  return { points } as unknown as RouteTracker
}

/** 동쪽 0→100m, 그 뒤 북쪽 20·40m 로 꺾이는 경로 (P0..P4 = 0·25·50·75·100m 동쪽 · P5·P6 = 북쪽 20·40m) */
function routePolyline(): Array<{ lat: number; lon: number }> {
  return [ll(0, 0), ll(25, 0), ll(50, 0), ll(75, 0), ll(100, 0), ll(100, 20), ll(100, 40)]
}

describe('v0.9.6 상수 — SKETCH_PASSED_TAIL_M', () => {
  it('지나온 길 꼬리 길이는 25m', () => {
    expect(SKETCH_PASSED_TAIL_M).toBe(25)
  })
})

describe('v0.9.6 trimPassedTail — 실제 지리 거리(미터) 기준으로 뒤에서 자르기', () => {
  it('지나온 길 100m → 최근 25m 만 남는다', () => {
    const pts = routePolyline().slice(0, 5) // 0·25·50·75·100m
    const full = [...pts, pts[4]] // 현재 위치(진행 지점) = 100m 지점(중복점)
    const tail = trimPassedTail(full)
    expect(tail).toHaveLength(2)
    expect(tail[0].lon).toBeCloseTo(ll(75, 0).lon, 7)
    expect(tail[1].lon).toBeCloseTo(ll(100, 0).lon, 7)
    expect(pathLenM(tail)).toBeCloseTo(25, 1)
  })

  it('지나온 길 10m(25m 미만) → 시작점까지 10m 전부 유지된다', () => {
    const pts = [ll(0, 0), ll(4, 0), ll(8, 0), ll(10, 0)]
    const passedFull = [...pts.slice(0, 3), pts[3]] // 0·4·8m + 현재 위치 10m
    const tail = trimPassedTail(passedFull)
    expect(tail[0].lon).toBeCloseTo(ll(0, 0).lon, 7) // 시작점 유지
    expect(tail[tail.length - 1].lon).toBeCloseTo(ll(10, 0).lon, 7)
    expect(pathLenM(tail)).toBeCloseTo(10, 1)
  })

  it('지나온 길 0m(출발 직후 — 시작점과 현재 위치가 같음) → 빈 배열', () => {
    const start = ll(0, 0)
    expect(trimPassedTail([start, start])).toEqual([])
    expect(trimPassedTail([start])).toEqual([])
    expect(trimPassedTail([])).toEqual([])
  })

  it('구간 중간에서 잘릴 때는 선분을 보간해 정확히 25m 가 되게 한다', () => {
    // 0·25·50·75m 동쪽 + 현재 위치는 85m (75→100m 선분 위) → 꼬리는 60m→85m = 25m
    const pts = [ll(0, 0), ll(25, 0), ll(50, 0), ll(75, 0), ll(100, 0)]
    const snapped = ll(85, 0)
    const tail = trimPassedTail([...pts.slice(0, 4), snapped])
    expect(tail).toHaveLength(3)
    expect((tail[0].lon - BASE.lon) * M_PER_DEG_LON).toBeCloseTo(60, 1)
    expect((tail[1].lon - BASE.lon) * M_PER_DEG_LON).toBeCloseTo(75, 1)
    expect((tail[2].lon - BASE.lon) * M_PER_DEG_LON).toBeCloseTo(85, 1)
    expect(pathLenM(tail)).toBeCloseTo(25, 2)
  })

  it('maxM 인자가 0 이하이거나 잘못된 좌표면 빈 배열/중단(크래시 없음)', () => {
    const pts = routePolyline().slice(0, 5)
    expect(trimPassedTail(pts, 0)).toEqual([])
    expect(trimPassedTail(pts, -5)).toEqual([])
    expect(trimPassedTail([{ lat: NaN, lon: 0 }, ll(10, 0)])).toEqual([])
  })
})

describe('v0.9.6 buildRouteSketchModel — model.route.passed 25m 꼬리', () => {
  it('100m 지나온 경로 → 화면에는 최근 25m(75m→100m)만 · 나머지는 그리지 않는다', () => {
    const pts = routePolyline()
    const snapped = pts[4] // 100m 지점
    const model = buildRouteSketchModel({
      center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
      tracker: makeTracker(pts), state: makeState({ segIndex: 4, snapped }),
    })
    expect(model.route).toBeDefined()
    expect(model.route!.passed).toHaveLength(2)
    // spanM 300 → mPerPx = 300/288 = 1.0417px/m → 25m = 24px. 현재 위치(중심 144,72)에서 서쪽 24px = 120
    expect(model.route!.passed[1][0]).toBeCloseTo(144, 0)
    expect(model.route!.passed[0][0]).toBeCloseTo(120, 0)
    expect(pxLen(model.route!.passed)).toBeCloseTo(24, 0)
  })

  it('미터 기준 — spanM(축척)이 150 vs 600 이어도 지리적 꼬리 길이는 25m · 픽셀 길이만 달라진다', () => {
    const pts = routePolyline()
    const snapped = pts[4]
    const mk = (spanM: number) =>
      buildRouteSketchModel({
        center: snapped, target: null, lines: [], width: W, height: H, spanM, headingDeg: null,
        tracker: makeTracker(pts), state: makeState({ segIndex: 4, snapped }),
      })
    const near = mk(150)
    const far = mk(600)
    expect(pxLen(near.route!.passed)).toBeCloseTo(25 / (150 / W), 0) // 48px
    expect(pxLen(far.route!.passed)).toBeCloseTo(25 / (600 / W), 0) // 12px
    expect(pxLen(near.route!.passed)).toBeGreaterThan(pxLen(far.route!.passed))
    // 두 모델 모두 화면 좌표 끝점 간 거리를 spanM/width 로 되돌리면 25m
    expect(pxLen(near.route!.passed) * (150 / W)).toBeCloseTo(25, 0)
    expect(pxLen(far.route!.passed) * (600 / W)).toBeCloseTo(25, 0)
  })

  it('heading-up(90°)과 north-up 모두 꼬리 길이는 같은 24px(25m) · north-up 은 headingDeg null', () => {
    const pts = routePolyline()
    const snapped = pts[4]
    const mk = (headingDeg: number | null) =>
      buildRouteSketchModel({
        center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg,
        tracker: makeTracker(pts), state: makeState({ segIndex: 4, snapped }),
      })
    const up = mk(90)
    const north = mk(null)
    expect(up.headingDeg).toBe(90)
    expect(north.headingDeg).toBeNull()
    expect(up.route!.passed).toHaveLength(2)
    expect(north.route!.passed).toHaveLength(2)
    expect(pxLen(up.route!.passed)).toBeCloseTo(24, 0)
    expect(pxLen(north.route!.passed)).toBeCloseTo(24, 0)
    // heading-up 90° — 동쪽(진행 방향)이 화면 위: 꼬리(75m→100m)는 중심에서 아래쪽으로 24px
    expect(up.route!.passed[0][0]).toBeCloseTo(144, 0)
    expect(up.route!.passed[0][1]).toBeGreaterThan(up.route!.passed[1][1])
  })

  it('10m(25m 미만) 지나온 경로 → 전부 유지(시작점 포함)', () => {
    const pts = [ll(0, 0), ll(5, 0), ll(10, 0), ll(10, 20), ll(10, 40)]
    const snapped = ll(10, 0)
    const model = buildRouteSketchModel({
      center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
      tracker: makeTracker(pts), state: makeState({ segIndex: 2, snapped }),
    })
    // pts.slice(0, 3) = 0·5·10m + snapped(10m 중복) → 중복 제외 3점, 시작점 0m 유지
    expect(model.route!.passed.length).toBe(3)
    expect(model.route!.passed[0][0]).toBeCloseTo(144 - 10 / (300 / W), 0)
    expect(model.route!.passed[model.route!.passed.length - 1][0]).toBeCloseTo(144, 0)
  })

  it('0m(출발 직후) → passed 빈 배열 · 렌더 크래시 없음 · 밝기 7 픽셀 0', () => {
    const pts = [ll(0, 0), ll(0, 20), ll(0, 40)]
    const snapped = pts[0]
    const model = buildRouteSketchModel({
      center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
      tracker: makeTracker(pts), state: makeState({ segIndex: 0, snapped }),
    })
    expect(model.route!.passed).toEqual([])
    // 앞으로 갈 경로는 그대로 그려진다
    expect(model.route!.ahead.length).toBe(3)
    const px = renderSketchGray4(model)
    expect(px.length).toBe(W * H)
    let seven = 0
    for (let i = 0; i < px.length; i++) if (px[i] === 7) seven++
    expect(seven).toBe(0)
  })
})

describe('v0.9.6 route.ahead 무회귀 — 앞으로 갈 경로는 절대 변하지 않는다', () => {
  const changedPassedModel = (behindFrom90: boolean) => {
    const full = routePolyline() // 0·25·50·75·100m 동쪽 + 북쪽 20·40m
    const pts = behindFrom90 ? [ll(90, 0), ll(100, 0), ll(100, 20), ll(100, 40)] : full
    const segIndex = behindFrom90 ? 1 : 4
    const snapped = ll(100, 0)
    return buildRouteSketchModel({
      center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
      tracker: makeTracker(pts), state: makeState({ segIndex, snapped }),
    })
  }

  it('passed 가 100m(→25m 꼬리)와 10m(→전부)일 때 route.ahead 가 완전히 같다', () => {
    const a = changedPassedModel(false)
    const b = changedPassedModel(true)
    expect(a.route!.passed).toHaveLength(2) // 75→100m
    expect(b.route!.passed).toHaveLength(2) // 90→100m (10m 전부)
    expect(a.route!.ahead).toEqual(b.route!.ahead)
    expect(a.self).toEqual(b.self)
    // ahead = 현재 위치(144,72) → 북쪽 20m(52.8) → 40m(33.6)
    expect(a.route!.ahead).toHaveLength(3)
    expect(a.route!.ahead[0][0]).toBeCloseTo(144, 0)
    expect(a.route!.ahead[0][1]).toBeCloseTo(72, 0)
    expect(a.route!.ahead[1][1]).toBeCloseTo(72 - 20 / (300 / W), 0)
    expect(a.route!.ahead[2][1]).toBeCloseTo(72 - 40 / (300 / W), 0)
  })

  it('렌더 — ahead 밝기 15 · 두께 3px + 양옆 1px 검정 헤일로 유지', () => {
    const m = changedPassedModel(false)
    const img = renderSketchGray4(m)
    // x=144 세로 ahead, y=40 (쉐브론 밖) 가로 단면
    expect(pxAt(img, 142, 40)).toBe(0) // 헤일로(왼쪽)
    expect(pxAt(img, 143, 40)).toBe(15)
    expect(pxAt(img, 144, 40)).toBe(15)
    expect(pxAt(img, 145, 40)).toBe(15)
    expect(pxAt(img, 146, 40)).toBe(0) // 헤일로(오른쪽)
    // 쉐브론 절단 — ahead 시작(72)에서 18px 위(y=54) 꼭지(3px 더 위 y=51)가 검정
    expect(pxAt(img, 144, 51)).toBe(0)
  })
})

describe('v0.9.6 passed 선 스타일 유지(밝기 7 · 2px) + 직선 모드 · 도착 상태 무회귀', () => {
  it('passed 꼬리는 밝기 7 · 2px, 25m 보다 먼 지나온 길에는 선이 없다', () => {
    const pts = routePolyline()
    const snapped = pts[4]
    const model = buildRouteSketchModel({
      center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
      tracker: makeTracker(pts), state: makeState({ segIndex: 4, snapped }),
    })
    const img = renderSketchGray4(model)
    // 꼬리(120..144, y=72) 가로 단면 · 중간 x=130 (내 위치 ◎ 반지름 밖)
    expect(pxAt(img, 130, 72)).toBe(7)
    expect(pxAt(img, 130, 73)).toBe(7)
    expect(pxAt(img, 130, 71)).toBe(0)
    expect(pxAt(img, 130, 74)).toBe(0)
    // 25m 밖 — 40m 지점(서쪽 38px = x≈106)은 지나온 길을 그리지 않는다
    expect(pxAt(img, 106, 72)).toBe(0)
    expect(pxAt(img, 106, 73)).toBe(0)
  })

  it('직선 모드 — route 없음 · 점선 참고선(밝기 8) 그대로', () => {
    const target = ll(30, 0)
    const straight = buildSketchModel({ center: BASE, target, lines: [], spanM: 300, headingDeg: null })
    expect(straight.route).toBeUndefined()
    const img = renderSketchGray4(straight)
    // 중심(144,72) → 목표(≈173,72) 점선
    let dots = 0
    for (let x = 150; x <= 165; x++) if (pxAt(img, x, 72) === 8 || pxAt(img, x, 73) === 8) dots++
    expect(dots).toBeGreaterThan(0)
  })

  it('도착 상태(arrived)에서도 꼬리 25m · ahead 그대로 · 렌더 정상', () => {
    const pts = routePolyline()
    const snapped = pts[4]
    const mk = (arrived: boolean) =>
      buildRouteSketchModel({
        center: snapped, target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
        tracker: makeTracker(pts), state: makeState({ segIndex: 4, snapped, arrived, near: arrived }),
      })
    const normal = mk(false)
    const arrived = mk(true)
    expect(arrived.route!.passed).toEqual(normal.route!.passed)
    expect(arrived.route!.ahead).toEqual(normal.route!.ahead)
    expect(renderSketchGray4(arrived).length).toBe(W * H)
  })
})
