/**
 * 도보 경로 로컬 추적기(v0.4.0) — 1초 위치 갱신은 **로컬 계산에만** 쓴다(API 호출 0회).
 *
 * - 현재 위치를 경로 폴리라인에 최근접 투영 → 지나온/남은 경로 분리, 다음 회전 지점과 거리.
 * - **도착 판정은 경로 남은 거리 기준**(직선 20m 라도 경로 탐색 80m 일 수 있다). 입구 도착은 단정하지 않는다.
 * - 이탈 감지: 경로에서 30m 이상 벗어난 상태가 10초 지속될 때만 `offRoute`.
 */
import { arrivalState, haversineM } from '../geo.ts'
import { ROUTE_DEVIATION_HOLD_MS, ROUTE_DEVIATION_M } from '../../config.ts'
import type { Coord, ManeuverType, RouteResult, RouteStep } from './types.ts'

export interface TrackPoint {
  lat: number
  lon: number
}

export interface Projection {
  segIndex: number
  /** 세그먼트 내 위치 0..1 */
  t: number
  /** 경로 시작부터 투영 지점까지 거리(m) */
  alongM: number
  /** 경로까지 수직 거리(m) */
  crossTrackM: number
  snapped: TrackPoint
}

export function coordsToTrackPoints(polyline: Coord[]): TrackPoint[] {
  return polyline.map((c) => ({ lat: c[1], lon: c[0] }))
}

export function cumulativeDistances(points: TrackPoint[]): number[] {
  const cum: number[] = [0]
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + haversineM(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon))
  }
  return cum
}

/** 현재 위치 → 폴리라인 최근접 투영(평면 근사, m 단위) */
export function projectOnPolyline(points: TrackPoint[], cum: number[], p: TrackPoint): Projection {
  if (points.length === 0) {
    return { segIndex: 0, t: 0, alongM: 0, crossTrackM: 0, snapped: { ...p } }
  }
  if (points.length === 1) {
    const d = haversineM(p.lat, p.lon, points[0].lat, points[0].lon)
    return { segIndex: 0, t: 0, alongM: 0, crossTrackM: d, snapped: { ...points[0] } }
  }
  const ky = 110540
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111320
  let best: Projection | null = null
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const ax = (a.lon - p.lon) * kx
    const ay = (a.lat - p.lat) * ky
    const bx = (b.lon - p.lon) * kx
    const by = (b.lat - p.lat) * ky
    const vx = bx - ax
    const vy = by - ay
    const len2 = vx * vx + vy * vy
    let t = len2 > 0 ? -(ax * vx + ay * vy) / len2 : 0
    if (t < 0) t = 0
    if (t > 1) t = 1
    const sx = ax + vx * t
    const sy = ay + vy * t
    const cross = Math.hypot(sx, sy)
    const segLen = Math.sqrt(len2)
    const along = cum[i] + segLen * t
    if (!best || cross < best.crossTrackM) {
      best = {
        segIndex: i,
        t,
        alongM: along,
        crossTrackM: cross,
        snapped: { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t },
      }
    }
  }
  return best!
}

export interface TrackerState {
  hasFix: boolean
  /** 경로 시작부터 지나온 거리(m) */
  alongM: number
  remainingM: number
  totalM: number
  crossTrackM: number
  offRoute: boolean
  offRouteForMs: number
  arrived: boolean
  near: boolean
  segIndex: number
  t: number
  snapped: TrackPoint
  nextStepIndex: number
  nextStep: RouteStep | null
  nextManeuver: ManeuverType
  /** 다음 회전 지점까지 남은 거리(m) */
  distanceToNextStepM: number
  /** 남은 예상 시간(초) */
  etaSec: number
}

export interface TrackerOpts {
  deviationM?: number
  deviationHoldMs?: number
}

const STEP_PASS_M = 1.0

export class RouteTracker {
  readonly points: TrackPoint[]
  readonly cum: number[]
  readonly totalM: number
  readonly durationSec: number
  readonly steps: RouteStep[]
  readonly stepAnchorsM: number[]
  private deviationM: number
  private deviationHoldMs: number
  private offSince: number | null = null

  constructor(points: TrackPoint[], cum: number[], totalM: number, durationSec: number, steps: RouteStep[], opts: TrackerOpts = {}) {
    this.points = points
    this.cum = cum
    this.totalM = totalM > 0 ? totalM : cum[cum.length - 1] ?? 0
    this.durationSec = durationSec
    this.steps = steps
    this.deviationM = opts.deviationM ?? ROUTE_DEVIATION_M
    this.deviationHoldMs = opts.deviationHoldMs ?? ROUTE_DEVIATION_HOLD_MS
    this.stepAnchorsM = computeStepAnchors(steps, points, cum, this.totalM)
  }

  static fromRoute(route: RouteResult, opts: TrackerOpts = {}): RouteTracker {
    const points = coordsToTrackPoints(route.polyline)
    const cum = cumulativeDistances(points)
    const total = route.distance > 0 ? Math.max(route.distance, cum[cum.length - 1]) : cum[cum.length - 1]
    return new RouteTracker(points, cum, total, route.duration, route.steps, opts)
  }

  resetDeviation(): void {
    this.offSince = null
  }

  /**
   * 위치 1회 갱신 → 추적 상태. `nowMs` 는 이탈 지속 시간 판정에만 쓴다(API 호출 없음).
   */
  update(loc: TrackPoint & { accuracy?: number }, nowMs: number): TrackerState {
    const proj = projectOnPolyline(this.points, this.cum, loc)
    const totalM = this.totalM
    const alongM = Math.max(0, Math.min(proj.alongM, totalM > 0 ? totalM : proj.alongM))
    const remainingM = Math.max(0, totalM - alongM)
    const acc = typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy > 0 ? loc.accuracy : 0
    const arrival = arrivalState(remainingM, acc)
    const arrived = arrival === 'arrived'
    const near = arrival === 'near' || arrived

    // 이탈 감지 — 30m 밖 10초 지속
    if (proj.crossTrackM > this.deviationM) {
      if (this.offSince == null) this.offSince = nowMs
    } else {
      this.offSince = null
    }
    const offRouteForMs = this.offSince == null ? 0 : Math.max(0, nowMs - this.offSince)
    const offRoute = this.offSince != null && offRouteForMs >= this.deviationHoldMs

    // 다음 회전 지점 — 지금 지나온 앵커(alongM)보다 앞에 있는 첫 비출발 지침
    let nextStepIndex = -1
    let nextStep: RouteStep | null = null
    let nextManeuver: ManeuverType = 'straight'
    let distanceToNextStepM = remainingM
    if (arrived) {
      const arriveIdx = this.steps.findIndex((s) => s.maneuverType === 'arrive')
      nextStepIndex = arriveIdx
      nextStep = arriveIdx >= 0 ? this.steps[arriveIdx] : null
      nextManeuver = 'arrive'
      distanceToNextStepM = 0
    } else {
      let found = -1
      for (let i = 0; i < this.steps.length; i++) {
        const st = this.steps[i]
        if (st.maneuverType === 'depart') continue
        if (st.maneuverType === 'arrive' && remainingM > 30) continue
        const anchor = this.stepAnchorsM[i] ?? 0
        if (anchor > alongM + STEP_PASS_M) {
          found = i
          break
        }
      }
      if (found >= 0) {
        nextStepIndex = found
        nextStep = this.steps[found]
        nextManeuver = nextStep.maneuverType
        distanceToNextStepM = Math.max(0, (this.stepAnchorsM[found] ?? alongM) - alongM)
      } else if (near) {
        const arriveIdx = this.steps.findIndex((s) => s.maneuverType === 'arrive')
        nextStepIndex = arriveIdx
        nextStep = arriveIdx >= 0 ? this.steps[arriveIdx] : null
        nextManeuver = 'arrive'
        distanceToNextStepM = remainingM
      } else {
        nextManeuver = 'straight'
        distanceToNextStepM = remainingM
      }
    }

    const etaSec = totalM > 0 ? this.durationSec * (remainingM / totalM) : 0
    return {
      hasFix: true,
      alongM,
      remainingM,
      totalM,
      crossTrackM: proj.crossTrackM,
      offRoute,
      offRouteForMs,
      arrived,
      near,
      segIndex: proj.segIndex,
      t: proj.t,
      snapped: proj.snapped,
      nextStepIndex,
      nextStep,
      nextManeuver,
      distanceToNextStepM,
      etaSec,
    }
  }
}

/** 각 지침이 경로 시작부터 몇 m 지점에서 시작하는지 — geometryIndex 우선, 없으면 location 투영, 없으면 거리 누적 */
export function computeStepAnchors(steps: RouteStep[], points: TrackPoint[], cum: number[], totalM: number): number[] {
  const anchors: number[] = []
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]
    let anchor: number | null = null
    if (typeof st.geometryIndex === 'number' && Number.isInteger(st.geometryIndex) && st.geometryIndex >= 0 && st.geometryIndex < cum.length) {
      anchor = cum[st.geometryIndex]
    } else if (st.location) {
      anchor = projectOnPolyline(points, cum, { lat: st.location[1], lon: st.location[0] }).alongM
    }
    if (anchor == null) {
      const prev = i > 0 ? anchors[i - 1] : 0
      const prevStep = i > 0 ? steps[i - 1] : null
      anchor = prev + (prevStep && prevStep.distance > 0 ? prevStep.distance : 0)
    }
    if (st.maneuverType === 'depart') anchor = 0
    if (st.maneuverType === 'arrive') anchor = totalM
    if (i > 0 && anchor < anchors[i - 1]) anchor = anchors[i - 1]
    anchors.push(anchor)
  }
  return anchors
}
