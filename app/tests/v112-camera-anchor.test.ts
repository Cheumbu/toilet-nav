/**
 * v1.1.2 Beta — E-70 Camera Anchor Hybrid 테스트.
 *
 *  ① buildRouteSketchModel — self-앵커 투영(명시적 nextStep):
 *     · anchorYRatio 0.5 → self 정확히 (144, 72) · 0.7 → (144, 100.8), heading 0/90/180/270 무관(회전축 = self, 호 이동 없음)
 *     · 다음 회전까지 픽셀 거리는 heading 과 무관하게 일정 · 기본(생략)은 0.5
 *     · 최소 축척 공식 288·d/(144·r−12): d ≤ 185m(배너 141m) 에서 다음 회전이 상단 안전대 안 · 150..600m 클램프 · 50m 올림
 *     · d > 185m 는 강제 경계 클램프 없이 실제 투영(화면 밖) — 기존 방향·거리 글자에 맡긴다
 *     · legacyMidpointCenter(롤백) 는 v1.1.1 중간 중심 · 기존 routeSketchSpanForDistance(2.2d) 보존
 *  ② RouteCameraAnchor 상태 머신:
 *     · 첫 프레임 0.5 · 신뢰 이동 ≥2초 + 변위 ≥3m + 속도 ≥0.6 m/s 세 조건을 모두 만족해야 전방 목표
 *     · 한 조건 단독(시간만·변위만·속도만·heading 만)으로는 전환 없음 · 저신뢰 구간은 타이머 동결
 *     · 전송마다 한 단계씩 0.5→0.6→0.7(2단계) · 전송되지 않은(억제·보류) 프레임은 단계를 넘기지 않음
 *     · 짧은 정지(≤0.3 m/s ~2초·신호등)는 0.7 유지 · 장시간 정지 ≥15초·도착은 0.5 복귀(전송마다 한 단계씩)
 *     · 재출발은 신뢰 이동 조건을 처음부터 다시 · 재탐색·다음 회전 진행은 상태를 건드리지 않는다
 *  ③ Plugin 통합:
 *     · 경로 첫 프레임은 가운데(0.5, self=(144,72)) · 신뢰 이동 뒤 실제 전송 기회에서만 0.6 → 0.7 단계 진행
 *     · 전송 실패(보류) 프레임은 단계를 넘기지 않는다 · 다음 회전 진행·재탐색에도 앵커(0.7) 유지
 *     · 롤백 플래그 routeCameraAnchorV1=false → v1.1.1 중간 중심·단계 없음
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FEATURE_FLAGS as FLAGS,
  ROUTE_CAMERA_ANCHOR_CENTER_RATIO,
  ROUTE_CAMERA_ANCHOR_FORWARD_RATIO,
  ROUTE_CAMERA_ANCHOR_LONG_STOP_MS,
  ROUTE_CAMERA_ANCHOR_MOVE_MIN_M,
  ROUTE_CAMERA_ANCHOR_MOVE_MIN_MS,
  ROUTE_CAMERA_ANCHOR_MOVE_MIN_MPS,
  ROUTE_CAMERA_ANCHOR_SHORT_STOP_MS,
  ROUTE_CAMERA_ANCHOR_STOP_MPS,
  ROUTE_CAMERA_ANCHOR_STAGE_MAX,
  ROUTE_CAMERA_ANCHOR_STEP_RATIO,
  ROUTE_SKETCH_ANCHOR_BANNER_TOP_PX,
  ROUTE_SKETCH_ANCHOR_TOP_PX,
} from '../src/config.ts'
import { EARTH_R_M, haversineM } from '../src/core/geo.ts'
import {
  buildRouteSketchModel,
  routeSketchAnchorSpan,
  routeSketchSpanForDistance,
  type RoadLine,
} from '../src/core/roads.ts'
import {
  RouteCameraAnchor,
  routeCameraAnchorRatioForStage,
} from '../src/core/navigation/route-camera-anchor.ts'
import type { RouteTracker, TrackerState } from '../src/core/routing/tracker.ts'
import type { RouteStep } from '../src/core/routing/types.ts'
import { RenderScheduler, type SketchAnchor } from '../src/glasses/render-scheduler.ts'

const W = 288
const H = 144
const BASE = { lat: 35.1152, lon: 129.0422 }
const M_PER_DEG_LAT = (EARTH_R_M * Math.PI) / 180
const M_PER_DEG_LON = M_PER_DEG_LAT * Math.cos((BASE.lat * Math.PI) / 180)

/** BASE 기준 동쪽 eastM · 북쪽 northM 미터 지점 */
function ll(eastM: number, northM: number): { lat: number; lon: number } {
  return { lat: BASE.lat + northM / M_PER_DEG_LAT, lon: BASE.lon + eastM / M_PER_DEG_LON }
}

const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }

function stepAt(lat: number, lon: number, maneuverType: RouteStep['maneuverType'] = 'right', geometryIndex = 1): RouteStep {
  return { distance: 40, duration: 30, maneuverType, instruction: INSTR, geometryIndex, location: [lon, lat] }
}

function makeState(over: Partial<TrackerState> & { segIndex: number; snapped: { lat: number; lon: number } }): TrackerState {
  return {
    hasFix: true, alongM: 0, remainingM: 60, totalM: 60, crossTrackM: 0, offRoute: false, offRouteForMs: 0,
    arrived: false, near: false, t: 0, nextStepIndex: 1, nextStep: null, nextManeuver: 'right',
    distanceToNextStepM: 40, etaSec: 0, ...over,
  } as unknown as TrackerState
}
function makeTracker(points: Array<{ lat: number; lon: number }>): RouteTracker {
  return { points } as unknown as RouteTracker
}

/** 동쪽 40m → 북쪽 30m 로 꺾이는 경로 — nextStep 은 동쪽 40m 지점의 'right' */
function bentRoute(): { points: Array<{ lat: number; lon: number }>; nextStep: RouteStep } {
  return {
    points: [ll(0, 0), ll(20, 0), ll(40, 0), ll(40, 30)],
    nextStep: stepAt(ll(40, 0).lat, ll(40, 0).lon),
  }
}

// =========================================================================== ① buildRouteSketchModel — self 앵커 투영
describe('v1.1.2 ① buildRouteSketchModel — 명시적 nextStep 에서 self-앵커 투영', () => {
  const { points, nextStep } = bentRoute()
  const mk = (anchorYRatio: number | undefined, headingDeg: number | null, spanM = 200) =>
    buildRouteSketchModel({
      center: ll(0, 0), target: null, lines: [], width: W, height: H, spanM, headingDeg,
      tracker: makeTracker(points),
      state: makeState({ segIndex: 0, snapped: ll(0, 0), nextStep, nextStepIndex: 1, distanceToNextStepM: 40 }),
      ...(anchorYRatio !== undefined ? { anchorYRatio } : {}),
    })

  it('anchorYRatio=0.5 — heading 0/90/180/270 모두 self 가 정확히 (144, 72)', () => {
    for (const headingDeg of [0, 90, 180, 270]) {
      const m = mk(0.5, headingDeg)
      expect(m.self, `heading ${headingDeg}`).not.toBeNull()
      expect(m.self![0]).toBeCloseTo(144, 5)
      expect(m.self![1]).toBeCloseTo(72, 5)
    }
  })

  it('anchorYRatio=0.7 — heading 0/90/180/270 모두 self 가 정확히 (144, 100.8)', () => {
    for (const headingDeg of [0, 90, 180, 270]) {
      const m = mk(0.7, headingDeg)
      expect(m.self![0]).toBeCloseTo(144, 5)
      expect(m.self![1]).toBeCloseTo(100.8, 5)
    }
  })

  it('anchorYRatio 생략 → 0.5(가운데) 로 기존 호출·중앙 고정 유지', () => {
    const m = mk(undefined, 90)
    expect(m.self![0]).toBeCloseTo(144, 5)
    expect(m.self![1]).toBeCloseTo(72, 5)
  })

  it('회전해도 self 는 고정이고 다음 회전까지의 픽셀 벡터만 heading 만큼 돈다(호 이동 없음)', () => {
    const spanM = 200 // 288/200 = 1.44 px/m → 40m = 57.6px
    const expected = 40 * (W / spanM)
    for (const headingDeg of [0, 90, 180, 270]) {
      const m = mk(0.7, headingDeg, spanM)
      const self = m.self!
      const turn = m.route!.nextTurn!
      const d = Math.hypot(turn[0] - self[0], turn[1] - self[1])
      expect(d, `heading ${headingDeg}`).toBeCloseTo(expected, 0)
    }
    // heading 0(북쪽 고정) — 동쪽 40m 회전은 self 오른쪽
    const north = mk(0.7, 0, spanM)
    expect(north.route!.nextTurn![0]).toBeCloseTo(144 + expected, 0)
    expect(north.route!.nextTurn![1]).toBeCloseTo(100.8, 1)
    // heading 90(동쪽이 위) — 같은 회전이 self 바로 위
    const east = mk(0.7, 90, spanM)
    expect(east.route!.nextTurn![0]).toBeCloseTo(144, 1)
    expect(east.route!.nextTurn![1]).toBeCloseTo(100.8 - expected, 0)
  })

  it('legacyMidpointCenter(롤백) 는 v1.1.1 의 중간 중심 — self 가 (144,72) 가 아니다', () => {
    const m = buildRouteSketchModel({
      center: ll(0, 0), target: null, lines: [], width: W, height: H, spanM: 300, headingDeg: null,
      tracker: makeTracker(points),
      state: makeState({ segIndex: 0, snapped: ll(0, 0), nextStep, nextStepIndex: 1, distanceToNextStepM: 40 }),
      legacyMidpointCenter: true,
    })
    // viewCenter = 40m 의 중간(20m 동쪽) → self 는 중심에서 서쪽 20m = 20·288/300 = 19.2px → (144−19.2, 72)
    expect(m.self![0]).toBeCloseTo(144 - 19.2, 3)
    expect(m.self![1]).toBeCloseTo(72, 3)
  })
})

describe('v1.1.2 ① 최소 축척 공식 routeSketchAnchorSpan — 다음 회전을 상단 안전대 안에', () => {
  it('공식 288·d/(144·r−12) — 0.7: 3.24d · 0.5: 4.8d · 50m 올림', () => {
    expect(routeSketchAnchorSpan(100, 0.7)).toBe(350) // 324.3 → 350
    expect(routeSketchAnchorSpan(60, 0.7)).toBe(200) // 194.6 → 200
    expect(routeSketchAnchorSpan(100, 0.5)).toBe(500) // 480 → 500
    expect(routeSketchAnchorSpan(50, 0.7)).toBe(200) // 162.2 → 200
    for (const d of [10, 33, 47, 88, 123]) {
      const s = routeSketchAnchorSpan(d, 0.7)
      expect(s % 50).toBe(0)
    }
  })

  it('150..600m 클램프 · 600m 상한 유지(0.7 에서 185m, 배너에서 141m)', () => {
    expect(routeSketchAnchorSpan(0, 0.7)).toBe(150)
    expect(routeSketchAnchorSpan(10, 0.7)).toBe(150)
    expect(routeSketchAnchorSpan(185, 0.7)).toBe(600)
    expect(routeSketchAnchorSpan(186, 0.7)).toBe(600)
    expect(routeSketchAnchorSpan(400, 0.7)).toBe(600)
    expect(routeSketchAnchorSpan(125, 0.5)).toBe(600)
    expect(routeSketchAnchorSpan(150, 0.5)).toBe(600)
    // 상단 이탈 배너(top 33px): 141m 까지 600m 안에서 보장
    expect(routeSketchAnchorSpan(141, 0.7, true)).toBe(600)
    expect(routeSketchAnchorSpan(142, 0.7, true)).toBe(600)
    expect(routeSketchAnchorSpan(100, 0.7, true)).toBe(450) // 424.8 → 450
  })

  it('d ≤ 185m(0.7) 마다 다음 회전이 상단 안전대(y ≥ 12) 안에 남는다', () => {
    for (const d of [10, 30, 50, 80, 100, 130, 160, 185]) {
      const span = routeSketchAnchorSpan(d, 0.7)
      const turn = ll(0, d) // 북쪽 d m(정면)
      const m = buildRouteSketchModel({
        center: ll(0, 0), target: null, lines: [], width: W, height: H, spanM: span, headingDeg: 0,
        tracker: makeTracker([ll(0, 0), ll(0, d)]),
        state: makeState({ segIndex: 0, snapped: ll(0, 0), nextStep: stepAt(turn.lat, turn.lon), nextStepIndex: 1, distanceToNextStepM: d }),
        anchorYRatio: 0.7,
      })
      const y = m.route!.nextTurn![1]
      expect(y, `d=${d} span=${span}`).toBeGreaterThanOrEqual(ROUTE_SKETCH_ANCHOR_TOP_PX - 0.2)
      expect(y).toBeLessThanOrEqual(100.8 + 0.2)
    }
  })

  it('배너가 있으면 top 33px 기준 — d ≤ 141m 에서 다음 회전이 배너 아래(≥33)에 남는다', () => {
    for (const d of [30, 80, 120, 141]) {
      const span = routeSketchAnchorSpan(d, 0.7, true)
      const turn = ll(0, d)
      const m = buildRouteSketchModel({
        center: ll(0, 0), target: null, lines: [], width: W, height: H, spanM: span, headingDeg: 0,
        tracker: makeTracker([ll(0, 0), ll(0, d)]),
        state: makeState({ segIndex: 0, snapped: ll(0, 0), nextStep: stepAt(turn.lat, turn.lon), nextStepIndex: 1, distanceToNextStepM: d }),
        anchorYRatio: 0.7,
      })
      expect(m.route!.nextTurn![1], `d=${d}`).toBeGreaterThanOrEqual(ROUTE_SKETCH_ANCHOR_BANNER_TOP_PX - 0.2)
    }
  })

  it('d > 185m — 600m 상한에 걸리면 회전을 경계로 강제 클램프하지 않고 실제 투영(화면 밖)을 그대로 둔다', () => {
    const d = 400
    const span = routeSketchAnchorSpan(d, 0.7)
    expect(span).toBe(600)
    const turn = ll(0, d)
    const m = buildRouteSketchModel({
      center: ll(0, 0), target: null, lines: [], width: W, height: H, spanM: span, headingDeg: 0,
      tracker: makeTracker([ll(0, 0), ll(0, d)]),
      state: makeState({ segIndex: 0, snapped: ll(0, 0), nextStep: stepAt(turn.lat, turn.lon), nextStepIndex: 1, distanceToNextStepM: d }),
      anchorYRatio: 0.7,
    })
    const y = m.route!.nextTurn![1]
    // 100.8 − 192 = −91.2 (화면 위로 나감 — 경계로 클램프하지 않은 실제 투영)
    expect(Math.abs(y - (100.8 - d * (W / span)))).toBeLessThan(2)
    expect(y).toBeLessThan(0)
    expect(m.self![1]).toBeCloseTo(100.8, 5) // self 는 그대로 (144, 100.8)
  })

  it('기존 routeSketchSpanForDistance(롤백 2.2d) 는 그대로 보존된다', () => {
    expect(routeSketchSpanForDistance(100)).toBe(200)
    expect(routeSketchSpanForDistance(30)).toBe(150)
    expect(routeSketchSpanForDistance(400)).toBe(600)
  })
})

// =========================================================================== ② RouteCameraAnchor 상태 머신
const START = { lat: 35.1152, lon: 129.0422 }
function at(eastM: number): { lat: number; lon: number } {
  return { lat: START.lat, lon: START.lon + eastM / M_PER_DEG_LON }
}

describe('v1.1.2 ② RouteCameraAnchor — 상수와 첫 프레임', () => {
  it('상수: 0.5 / 0.7 / 0.1 단계 / 2단계 / 2초 / 3m / 0.6 m/s / 0.3 m/s 정지 / 15초 장기 정지', () => {
    expect(ROUTE_CAMERA_ANCHOR_CENTER_RATIO).toBe(0.5)
    expect(ROUTE_CAMERA_ANCHOR_FORWARD_RATIO).toBe(0.7)
    expect(ROUTE_CAMERA_ANCHOR_STEP_RATIO).toBe(0.1)
    expect(ROUTE_CAMERA_ANCHOR_STAGE_MAX).toBe(2)
    expect(ROUTE_CAMERA_ANCHOR_MOVE_MIN_MS).toBe(2000)
    expect(ROUTE_CAMERA_ANCHOR_MOVE_MIN_M).toBe(3)
    expect(ROUTE_CAMERA_ANCHOR_MOVE_MIN_MPS).toBe(0.6)
    expect(ROUTE_CAMERA_ANCHOR_STOP_MPS).toBe(0.3)
    expect(ROUTE_CAMERA_ANCHOR_SHORT_STOP_MS).toBe(2000)
    expect(ROUTE_CAMERA_ANCHOR_LONG_STOP_MS).toBe(15000)
    expect(routeCameraAnchorRatioForStage(0)).toBe(0.5)
    expect(routeCameraAnchorRatioForStage(1)).toBe(0.6)
    expect(routeCameraAnchorRatioForStage(2)).toBe(0.7)
    expect(routeCameraAnchorRatioForStage(9)).toBe(0.7) // 클램프
  })

  it('첫 프레임은 항상 가운데 — reset 직후 stage 0 · ratio 0.5 · 목표 0.5', () => {
    const a = new RouteCameraAnchor()
    expect(a.stage).toBe(0)
    expect(a.ratio).toBe(0.5)
    expect(a.targetRatio).toBe(0.5)
    expect(a.isForward).toBe(false)
    expect(a.stepsRemaining).toBe(0)
  })

  it('롤백 플래그 routeCameraAnchorV1 기본값은 true', () => {
    expect(FLAGS.routeCameraAnchorV1).toBe(true)
  })
})

describe('v1.1.2 ② RouteCameraAnchor — 신뢰 이동 2초 + 변위 3m + 속도 0.6 m/s → 전방 → 0.6 → 0.7', () => {
  it('세 조건이 모두 찬 뒤 목표가 전방(0.7)이 되고, 전송마다 한 단계씩 0.6 → 0.7 로 오른다', () => {
    const a = new RouteCameraAnchor()
    // 1.3 m/s 로 1초마다 1.3m — 신뢰 fix
    const feed = (i: number) => a.update({ nowMs: i * 1000, ...at(i * 1.3), speedMps: 1.3, reliable: true })
    expect(feed(0)).toBe(false)
    expect(a.isForward).toBe(false)
    expect(feed(1)).toBe(false) // 1초
    expect(a.isForward).toBe(false)
    expect(feed(2)).toBe(false) // 2초, 변위 2.6m < 3m — 아직
    expect(a.isForward).toBe(false)
    expect(feed(3)).toBe(true) // 3초, 변위 3.9m ≥ 3m — 전방 목표
    expect(a.isForward).toBe(true)
    expect(a.targetRatio).toBe(0.7)
    // 아직 전송 전이므로 화면 단계는 가운데 그대로
    expect(a.stage).toBe(0)
    expect(a.ratio).toBe(0.5)
    // 전송 1 → 0.6 (한 단계만)
    expect(a.onSketchTransmitted()).toBe(true)
    expect(a.stage).toBe(1)
    expect(a.ratio).toBe(0.6)
    expect(a.onSketchTransmitted()).toBe(true)
    expect(a.stage).toBe(2)
    expect(a.ratio).toBe(0.7)
    // 목표 도달 뒤에는 더 진행하지 않는다
    expect(a.onSketchTransmitted()).toBe(false)
    expect(a.stage).toBe(2)
  })

  it('전송이 없으면(억제·보류된 프레임) 여러 fix 가 지나도 단계를 넘기지 않는다', () => {
    const a = new RouteCameraAnchor()
    for (let i = 0; i <= 5; i++) a.update({ nowMs: i * 1000, ...at(i * 1.3), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(true)
    expect(a.stage).toBe(0) // 전송 0회 → 0.5
    expect(a.onSketchTransmitted()).toBe(true)
    expect(a.stage).toBe(1) // 한 번에 두 단계를 건너뛰지 않는다
    expect(a.onSketchTransmitted()).toBe(true)
    expect(a.stage).toBe(2)
    expect(a.onSketchTransmitted()).toBe(false)
  })

  it('각 조건 단독으로는 전환하지 않는다 — 시간만 · 변위만 · 속도 미달 · 속도 없음', () => {
    // ① 시간만: 속도 0.1 로 20초 — 변위 2m
    const slow = new RouteCameraAnchor()
    for (let i = 0; i <= 20; i++) slow.update({ nowMs: i * 1000, ...at(i * 0.1), speedMps: 0.1, reliable: true })
    expect(slow.isForward).toBe(false)

    // ② 변위만: 0.5초에 10m 순간이동(속도 20 m/s) — 이동 시간 2초 미만
    const jump = new RouteCameraAnchor()
    jump.update({ nowMs: 0, ...at(0), speedMps: 1.3, reliable: true })
    jump.update({ nowMs: 500, ...at(10), speedMps: 1.3, reliable: true })
    expect(jump.isForward).toBe(false)

    // ③ 속도 미달: 0.5 m/s 로 10초(변위 5m) — 0.6 m/s 미만
    const under = new RouteCameraAnchor()
    for (let i = 0; i <= 10; i++) under.update({ nowMs: i * 1000, ...at(i * 0.5), speedMps: 0.5, reliable: true })
    expect(under.isForward).toBe(false)

    // ④ 속도 없음(null): 시간과 변위가 있어도 속도가 없으면 전환 없음
    const noSpeed = new RouteCameraAnchor()
    for (let i = 0; i <= 10; i++) noSpeed.update({ nowMs: i * 1000, ...at(i * 1.3), speedMps: null, reliable: true })
    expect(noSpeed.isForward).toBe(false)

    // ⑤ 정지 상태로 시간만 흘러도 전환 없음
    const still = new RouteCameraAnchor()
    for (let i = 0; i <= 30; i++) still.update({ nowMs: i * 1000, ...at(0), speedMps: 0.1, reliable: true })
    expect(still.isForward).toBe(false)
  })

  it('저신뢰(GPS unreliable) 구간은 타이머를 동결한다 — 진행도 초기화도 없음, 저신뢰 단독은 절대 전환 안 함', () => {
    const a = new RouteCameraAnchor()
    a.update({ nowMs: 0, ...at(0), speedMps: 1.3, reliable: true })
    a.update({ nowMs: 1000, ...at(1.3), speedMps: 1.3, reliable: true }) // 이동 누적 1초
    expect(a.movingMs).toBe(1000)
    // 10초간 저신뢰 — 아무리 오래 지나도 전환 없음 · 누적 불변
    for (let t = 2; t <= 11; t++) {
      expect(a.update({ nowMs: t * 1000, ...at(t * 5), speedMps: 3.0, reliable: false })).toBe(false)
    }
    expect(a.isForward).toBe(false)
    expect(a.movingMs).toBe(1000)
    // 신뢰 fix 재개 — 동결된 1초에서 이어서 누적(첫 샘플은 dt 0)
    a.update({ nowMs: 12_000, ...at(12), speedMps: 1.3, reliable: true })
    expect(a.movingMs).toBe(1000)
    expect(a.isForward).toBe(false)
    a.update({ nowMs: 13_000, ...at(13.3), speedMps: 1.3, reliable: true }) // +1초 → 2초, 변위 ≥3m
    expect(a.isForward).toBe(true)
  })

  it('이동이 끊기면(속도 <0.6) 이동 에피소드를 처음부터 다시 센다', () => {
    const a = new RouteCameraAnchor()
    a.update({ nowMs: 0, ...at(0), speedMps: 1.3, reliable: true })
    a.update({ nowMs: 1000, ...at(1.3), speedMps: 1.3, reliable: true })
    a.update({ nowMs: 2000, ...at(2.6), speedMps: 0.4, reliable: true }) // 속도 미달 — 에피소드 리셋
    expect(a.movingMs).toBe(0)
    a.update({ nowMs: 3000, ...at(3.0), speedMps: 1.3, reliable: true }) // 새 에피소드 시작
    a.update({ nowMs: 4000, ...at(4.0), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(false)
    a.update({ nowMs: 5000, ...at(5.0), speedMps: 1.3, reliable: true }) // 2초 경과 · 변위 2.0m < 3m
    expect(a.isForward).toBe(false)
    a.update({ nowMs: 6000, ...at(6.3), speedMps: 1.3, reliable: true }) // 변위 3.3m ≥ 3
    expect(a.isForward).toBe(true)
  })
})

describe('v1.1.2 ② RouteCameraAnchor — 짧은 정지는 유지 · 15초 이상 정지·도착은 가운데 복귀', () => {
  function toForward(): RouteCameraAnchor {
    const a = new RouteCameraAnchor()
    for (let i = 0; i <= 3; i++) a.update({ nowMs: i * 1000, ...at(i * 1.3), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(true)
    a.onSketchTransmitted()
    a.onSketchTransmitted()
    expect(a.stage).toBe(2)
    return a
  }

  it('짧은 정지(≤0.3 m/s · ~2초, 신호등) → 0.7 유지 · 10초 정지까지도 중앙 복귀 금지', () => {
    const a = toForward()
    for (let t = 4; t <= 13; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 10초 정지
    expect(a.isForward).toBe(true)
    expect(a.targetRatio).toBe(0.7)
    expect(a.stage).toBe(2)
    expect(a.stoppedMs).toBeGreaterThanOrEqual(ROUTE_CAMERA_ANCHOR_SHORT_STOP_MS)
    expect(a.stoppedMs).toBeLessThan(ROUTE_CAMERA_ANCHOR_LONG_STOP_MS)
    expect(a.onSketchTransmitted()).toBe(false) // 전송해도 내려가지 않는다
    expect(a.stage).toBe(2)
  })

  it('v1.1.3(F-05) — 정지 중 속도 노이즈(0.31 m/s) 한 번 · speed=null 로는 정지 타이머가 리셋되지 않는다', () => {
    const a = toForward()
    for (let t = 4; t <= 13; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 10초 정지
    expect(a.stoppedMs).toBeGreaterThanOrEqual(10_000)
    // 속도 노이즈 한 번(0.31 m/s · 변위 0.3m) — 리셋되지 않고 앵커 유지
    a.update({ nowMs: 14_000, ...at(4.2), speedMps: 0.31, reliable: true })
    expect(a.stoppedMs).toBeGreaterThanOrEqual(10_000)
    expect(a.isForward).toBe(true)
    // speed=null 도 정지 누적을 리셋하지 않는다(동결)
    a.update({ nowMs: 15_000, ...at(4.2), speedMps: null, reliable: true })
    expect(a.stoppedMs).toBeGreaterThanOrEqual(10_000)
    expect(a.isForward).toBe(true)
    // 다시 정지가 이어지면 누적이 이어져 15초에서 가운데 복귀
    for (let t = 16; t <= 20; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true })
    expect(a.isForward).toBe(false)
  })

  it('v1.1.3(F-05) — 연속 이동 증거 2.5초 또는 정지 지점에서 4m 이상 멀어져야 정지 타이머가 0 이 된다', () => {
    const a = toForward()
    for (let t = 4; t <= 15; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 12초 정지
    expect(a.stoppedMs).toBeGreaterThanOrEqual(12_000)
    // 한 번의 빠른 fix(1.3 m/s · 0.3m 이동)만으로는 리셋되지 않는다
    a.update({ nowMs: 16_000, ...at(4.2), speedMps: 1.3, reliable: true })
    expect(a.stoppedMs).toBeGreaterThanOrEqual(12_000)
    expect(a.isForward).toBe(true)
    // 2초째(증거 2초 · 변위 1.6m) — 아직 창(2.5초) · 변위(4m) 미만
    a.update({ nowMs: 17_000, ...at(5.5), speedMps: 1.3, reliable: true })
    expect(a.stoppedMs).toBeGreaterThanOrEqual(12_000)
    // 3초째 → 연속 이동 증거 3초 ≥ 2.5초 → 정지 타이머 0 · 앵커 유지
    a.update({ nowMs: 18_000, ...at(6.8), speedMps: 1.3, reliable: true })
    expect(a.stoppedMs).toBe(0)
    expect(a.isForward).toBe(true)

    // 지터 변위 4m 이상 — 연속 증거가 짧아도 재출발로 보고 리셋
    const b = toForward()
    for (let t = 4; t <= 15; t++) b.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true })
    b.update({ nowMs: 16_000, ...at(10), speedMps: 1.3, reliable: true }) // 6.1m 이동
    expect(b.stoppedMs).toBe(0)
    expect(b.isForward).toBe(true)
  })

  it('장시간 정지 ≥15초 → 목표가 가운데로 돌아가고 전송마다 한 단계씩 내려온다 · 재출발은 신뢰 이동을 다시 만족해야', () => {
    const a = toForward()
    for (let t = 4; t <= 18; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 15초 정지
    expect(a.isForward).toBe(false)
    expect(a.targetRatio).toBe(0.5)
    expect(a.stage).toBe(2) // 전송 전 — 아직 0.7 그리기
    expect(a.onSketchTransmitted()).toBe(true)
    expect(a.stage).toBe(1)
    expect(a.ratio).toBe(0.6)
    expect(a.onSketchTransmitted()).toBe(true)
    expect(a.stage).toBe(0)
    expect(a.ratio).toBe(0.5)
    expect(a.onSketchTransmitted()).toBe(false)
    // 재출발 — 1초·1.3m 만으로는 다시 전방이 되지 않는다
    a.update({ nowMs: 19_000, ...at(5.2), speedMps: 1.3, reliable: true })
    a.update({ nowMs: 20_000, ...at(6.5), speedMps: 1.3, reliable: true })
    expect(a.isForward).toBe(false)
    a.update({ nowMs: 21_000, ...at(7.8), speedMps: 1.3, reliable: true }) // 2초 · 2.6m? (시작 5.2 → 7.8 = 2.6m)
    // 변위가 3m 미만이면 아직
    expect(a.isForward).toBe(false)
    a.update({ nowMs: 22_000, ...at(9.1), speedMps: 1.3, reliable: true }) // 3초 · 3.9m ≥ 3m
    expect(a.isForward).toBe(true)
  })

  it('도착(arrived) → 즉시 가운데 목표로 복귀(전송마다 한 단계씩 내려온다)', () => {
    const a = toForward()
    expect(a.update({ nowMs: 5000, ...at(5.2), speedMps: 1.3, reliable: true, arrived: true })).toBe(true)
    expect(a.isForward).toBe(false)
    expect(a.targetRatio).toBe(0.5)
    expect(a.stage).toBe(2)
    a.onSketchTransmitted()
    a.onSketchTransmitted()
    expect(a.stage).toBe(0)
  })

  it('저신뢰 구간에서는 정지 타이머도 동결된다 — 저신뢰가 길어도 15초 정지로 세지 않는다', () => {
    const a = toForward()
    for (let t = 4; t <= 8; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: true }) // 5초 정지
    expect(a.stoppedMs).toBe(5000)
    for (let t = 9; t <= 40; t++) a.update({ nowMs: t * 1000, ...at(3.9), speedMps: 0.1, reliable: false }) // 32초 저신뢰
    expect(a.stoppedMs).toBe(5000)
    expect(a.isForward).toBe(true) // 동결 — 중앙 복귀 없음
  })

  it('reset() 은 어떤 상태에서도 첫 프레임을 가운데(0.5)로 되돌린다', () => {
    const a = toForward()
    a.reset()
    expect(a.stage).toBe(0)
    expect(a.ratio).toBe(0.5)
    expect(a.targetRatio).toBe(0.5)
    expect(a.isForward).toBe(false)
    expect(a.stoppedMs).toBe(0)
  })
})

// =========================================================================== ② RenderScheduler — cameraStage 기준·키
describe('v1.1.2 ② RenderScheduler — cameraStage 기준 변경 · 약도 키', () => {
  const base: SketchAnchor = {
    lat: BASE.lat, lon: BASE.lon, headingDeg: 90, spanM: 300, modal: 'route', facilityId: 'osm:n1',
    routeRevision: 2, nextStepIndex: 1, offRoute: false, arrived: false, roadTag: 'R3',
  }

  it('cameraStage 가 바뀌면 재기준(needsReanchor) · 같으면 그대로', () => {
    const s = new RenderScheduler()
    expect(s.needsReanchor({ ...base, cameraStage: 0 }, { ...base, cameraStage: 0 })).toBe(false)
    expect(s.needsReanchor({ ...base, cameraStage: 0 }, { ...base, cameraStage: 1 })).toBe(true)
    expect(s.needsReanchor({ ...base, cameraStage: 1 }, { ...base, cameraStage: 2 })).toBe(true)
    expect(s.needsReanchor({ ...base, cameraStage: 2 }, { ...base, cameraStage: 1 })).toBe(true)
    // cameraStage 없는 기존 앵커(롤백)는 0 과 같다
    expect(s.needsReanchor(base, { ...base, cameraStage: 0 })).toBe(false)
    expect(s.needsReanchor(base, { ...base, cameraStage: 2 })).toBe(true)
  })

  it('약도 키 — stage 0 은 기존 키 형태 유지, 0.6/0.7 은 c1/c2 토큰이 붙는다(다음 전송 기회에 새 프레임)', () => {
    const s = new RenderScheduler()
    const k0 = s.buildSketchKey({ ...base, cameraStage: 0 })
    const k0b = s.buildSketchKey(base)
    expect(k0).toBe(k0b)
    expect(k0.split('|')).toHaveLength(10)
    const k1 = s.buildSketchKey({ ...base, cameraStage: 1 })
    const k2 = s.buildSketchKey({ ...base, cameraStage: 2 })
    expect(k1).not.toBe(k0)
    expect(k2).not.toBe(k1)
    expect(k1.split('|')).toContain('c1')
    expect(k2.split('|')).toContain('c2')
  })

  it('넓은 폭으로 받아 둔 도로선은 좁아진 화면에도 재사용한다(앵커 단계 축척 변화에 재요청 0) · 좁은 폭을 넓은 화면에 쓰지 않는다', () => {
    const s = new RenderScheduler()
    const tag = 'data-2026.12.27.4'
    const k = s.roadDataKey(BASE.lat, BASE.lon, 400, tag)
    const loaded = { lat: BASE.lat, lon: BASE.lon, spanM: 400, fetchSpanM: s.roadFetchSpan(400), key: k, linesTag: 'R3' }
    const near = { lat: BASE.lat, lon: BASE.lon + 5 / 91064 }
    expect(s.roadCovers(loaded, near.lat, near.lon, 400, tag)).toBe(true)
    expect(s.roadCovers(loaded, near.lat, near.lon, 300, tag)).toBe(true) // 좁아짐 → 재사용
    expect(s.roadCovers(loaded, near.lat, near.lon, 150, tag)).toBe(true)
    expect(s.roadCovers(loaded, BASE.lat, BASE.lon, 600, tag)).toBe(false) // 넓어짐 → 새 요청
  })
})
