/**
 * 도보 경로 로컬 추적기(v0.4.0 → v0.7.0) — 1초 위치 갱신은 **로컬 계산에만** 쓴다(API 호출 0회).
 *
 * v0.7.0 개편(내비게이션 엔진 5단 분리 ⑥):
 *  - **순방향 탐색 창**: 직전 통과 지점 기준 뒤 max(15, 2a) · 앞 max(25, 3Δt + 2a) 안에서만 투영한다.
 *    창 안에 후보가 없으면 제한적 전역 폴백(장시간 공백·실제 이탈).
 *  - **후퇴 허용**: 1~3m 보류 / 3~8m 후속 fix 확인(3 fix) / 큰 후퇴(>8m)는 2 fix 확인. 강제 단조 감소 없음.
 *  - **회전 통과 안정화**: 통과 후보 +4m · 경계 구간은 2 fix 확정, +10m 이상 넘으면 즉시 통과.
 *  - **도착 상태 머신**: 진입 ≤20m + 정확도 양호 + (경로 모드) 경로 남은 거리 확인 + 2 fix 일치 / 해제 >32m.
 *  - **이탈 상태 머신(v0.8.0)**: 반자동 배너 진입 = 신뢰 fix(accuracy ≤ 15m) 에서 경로 밖 30m 이상 · 10초 연속,
 *    해제 = 경로 20m 이하 · 연속 2 fix(히스테리시스). 정지·실내 고정(>50m)·위치 보정 중에는 타이머를 새로 올리지 않는다.
 *    이탈 중에는 실제 경로 최단점까지 거리(`offRouteDistanceM`)와 그 좌표(`nearestPoint`)를 함께 돌려준다(로컬 복귀 점선용).
 *  - **거리 좌표계 통일**: 폴리라인 누적거리(geometry)로 alongM 을 다루고,
 *    provider 가 준 전체 거리(route.distance)와 다르면 비율 보정 —
 *    `remainingM = providerTotal × clamp(1 − alongM / geometryTotal, 0, 1)`. 종점에서 남은 거리가 0 이 된다.
 */
import { haversineM } from '../geo.ts'
import {
  ARRIVE_EXIT_M,
  EST_ACC_HOLD_M,
  ROUTE_DEVIATION_HOLD_MS,
  ROUTE_DEVIATION_M,
  ROUTE_OFFROUTE_ACC_MAX_M,
  ROUTE_OFFROUTE_RELEASE_FIXES,
  ROUTE_OFFROUTE_RELEASE_M,
  ROUTE_SUSPECT_HOLD_MS,
  ROUTE_V2_ACC_FACTOR,
  ROUTE_V2_DEVIATION_HOLD_MS,
  ROUTE_V2_DEVIATION_M,
  ROUTE_V2_OBVIOUS_FIXES,
  ROUTE_V2_OBVIOUS_M,
  ROUTE_V2_OFFROUTE_FREEZE_MS,
  ROUTE_V2_RECEDING_M,
  ROUTE_V2_WINDOW_EXPAND_M,
  TRACK_BACK_CONFIRM_FIXES,
  TRACK_BACK_CONFIRM_M,
  TRACK_BACK_HOLD_M,
  TRACK_TURN_PASS_CANDIDATE_M,
  TRACK_TURN_PASS_CLEAR_M,
  TRACK_TURN_PASS_CONFIRM_FIXES,
  TRACK_WINDOW_BACK_MIN_M,
  TRACK_WINDOW_FWD_MIN_M,
  TRACK_WINDOW_FWD_PER_SEC_M,
} from '../../config.ts'
import { ArrivalStateMachine, type ArrivalPhase } from '../navigation/arrival.ts'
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

function projectRange(points: TrackPoint[], cum: number[], p: TrackPoint, lo: number, hi: number, windowed = false): Projection | null {
  const ky = 110540
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111320
  let best: Projection | null = null
  for (let i = 0; i < points.length - 1; i++) {
    const segStart = cum[i]
    const segEnd = cum[i + 1]
    if (segEnd < lo || segStart > hi) continue
    const a = points[i]
    const b = points[i + 1]
    const ax = (a.lon - p.lon) * kx
    const ay = (a.lat - p.lat) * ky
    const bx = (b.lon - p.lon) * kx
    const by = (b.lat - p.lat) * ky
    const vx = bx - ax
    const vy = by - ay
    const len2 = vx * vx + vy * vy
    const tn = len2 > 0 ? -(ax * vx + ay * vy) / len2 : 0
    // 창 탐색에서는 세그먼트 끝으로 잘린(투영이 세그먼트 밖) 후보를 쓰지 않는다 —
    // 다음 세그먼트로 이어지는 실제 투영을 창 밖에서 잘라 가짜 후보로 만들지 않기 위해서다.
    if (windowed && (tn < 0 || tn > 1)) continue
    let t = tn
    if (t < 0) t = 0
    if (t > 1) t = 1
    const segLen = Math.sqrt(len2)
    const along = segStart + segLen * t
    // 창 밖의 투영은 후보로 쓰지 않는다(창 경계로 잘라 가짜 후보를 만들지 않는다)
    if (along < lo || along > hi) continue
    const sx = (a.lon + (b.lon - a.lon) * t - p.lon) * kx
    const sy = (a.lat + (b.lat - a.lat) * t - p.lat) * ky
    const cross = Math.hypot(sx, sy)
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
  return best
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
  return projectRange(points, cum, p, -Infinity, Infinity, false)!
}

/** 순방향 탐색 창 [lo, hi] 안에서의 최근접 투영 — 후보가 없으면 null */
export function projectOnPolylineWindow(
  points: TrackPoint[],
  cum: number[],
  p: TrackPoint,
  lo: number,
  hi: number,
): Projection | null {
  if (points.length < 2) return projectOnPolyline(points, cum, p)
  return projectRange(points, cum, p, Math.max(0, lo), hi, true)
}

export interface TrackerState {
  hasFix: boolean
  /** 경로 시작부터 지나온 거리(m) (폴리라인 좌표계) */
  alongM: number
  remainingM: number
  totalM: number
  crossTrackM: number
  offRoute: boolean
  offRouteForMs: number
  /** v0.7.1 F-12 — 이탈 확정(30m·10s) 전 최소 방어: 신뢰 fix(≤15m) 로 30m 밖 이탈이 4초 지속되면 true(`경로 확인`) */
  offRouteSuspect?: boolean
  /** v0.8.0 — 이탈 중 실제 경로 최단점까지 거리(m) · 가장 가까운 경로점 좌표(복귀 점선 끝). 이탈이 아니면 0·null */
  offRouteDistanceM?: number
  nearestPoint?: TrackPoint | null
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
  /** v0.7.0 — 도착 상태 머신 단계·폴리라인 기하 총거리 */
  arrivalPhase?: ArrivalPhase
  geometryTotalM?: number
  /** v1.3.0(positionTrackingV2) — 이탈 20초 경과로 경로 투영을 동결하고 실측 좌표만 따랐는가 */
  projectionFrozen?: boolean
}

export interface TrackerOpts {
  deviationM?: number
  deviationHoldMs?: number
  /** v0.8.0 — 복귀(해제) 히스테리시스 거리(m)와 연속 fix 수 */
  releaseM?: number
  releaseFixes?: number
  /** v1.0.0(#12) — arrivalV2. false 면 v0.7.1 도착 상태 머신 */
  arrivalV2?: boolean
  /** v1.3.0(positionTrackingV2) — 이탈 감지 v2(20m·5초 · 40m 2fix 즉시 · 15m 조기 · 창 ±100m 확장 · 전역 재평가 · 20초 뒤 투영 동결) */
  positionTrackingV2?: boolean
}

/** v0.8.0 — 정지·위치 보정 중에는 이탈 타이머를 새로 올리지 않는다(실내 튐 방지). 실내 고정(accuracy > 50m)은 추정값으로 판단 */
export interface TrackerUpdateContext {
  /** 이동 추정이 stationary(정지) */
  paused?: boolean
  /** 위치 수신이 멈춰 locating(위치 보정 중) */
  locating?: boolean
}

export class RouteTracker {
  readonly points: TrackPoint[]
  readonly cum: number[]
  /** provider 전체 거리(m) — ETA·남은 거리 비율 보정의 기준 */
  readonly totalM: number
  /** 폴리라인 누적 거리(m) — alongM 좌표계 */
  readonly geometryTotalM: number
  readonly durationSec: number
  readonly steps: RouteStep[]
  readonly stepAnchorsM: number[]
  readonly destination: TrackPoint
  private deviationM: number
  private deviationHoldMs: number
  private releaseM: number
  private releaseFixes: number
  private v2: boolean
  private offStartDist = 0
  private offObviousRun = 0
  private offSince: number | null = null
  /** v0.8.0 — 반자동 배너 상태(30m·10s 신뢰 fix 진입 → 20m 이하 연속 2 fix 해제) */
  private offRouteActive = false
  private releaseRun = 0
  private offDistanceM = 0
  private offNearest: TrackPoint | null = null
  private arrival: ArrivalStateMachine
  private prevAlongM: number | null = null
  private lastUpdateAt: number | null = null
  private prevNextIdx: number | null = null
  private backRun: { count: number } | null = null
  private pendingPass: { index: number; count: number } | null = null
  /** v1.0.0(#12) — 사용자 확인(`도착 확인`) — 다음 update 까지도 도착을 유지한다 */
  private userConfirmedArrival = false

  constructor(points: TrackPoint[], cum: number[], totalM: number, durationSec: number, steps: RouteStep[], opts: TrackerOpts = {}) {
    this.points = points
    this.cum = cum
    const geometryTotal = cum.length > 0 ? cum[cum.length - 1] : 0
    this.geometryTotalM = geometryTotal > 0 ? geometryTotal : totalM
    this.totalM = totalM > 0 ? totalM : this.geometryTotalM
    this.durationSec = durationSec
    this.steps = steps
    this.deviationM = opts.deviationM ?? ROUTE_DEVIATION_M
    this.deviationHoldMs = opts.deviationHoldMs ?? ROUTE_DEVIATION_HOLD_MS
    this.releaseM = opts.releaseM ?? ROUTE_OFFROUTE_RELEASE_M
    this.releaseFixes = Math.max(1, opts.releaseFixes ?? ROUTE_OFFROUTE_RELEASE_FIXES)
    this.v2 = opts.positionTrackingV2 === true
    this.arrival = new ArrivalStateMachine({ v2: opts.arrivalV2 !== false })
    this.stepAnchorsM = computeStepAnchors(steps, points, cum, this.geometryTotalM > 0 ? this.geometryTotalM : this.totalM)
    const last = points.length > 0 ? points[points.length - 1] : { lat: 0, lon: 0 }
    const arriveStep = steps.find((s) => s.maneuverType === 'arrive' && s.location)
    this.destination = arriveStep?.location ? { lat: arriveStep.location[1], lon: arriveStep.location[0] } : last
  }

  static fromRoute(route: RouteResult, opts: TrackerOpts = {}): RouteTracker {
    const points = coordsToTrackPoints(route.polyline)
    const cum = cumulativeDistances(points)
    const geometryTotal = cum[cum.length - 1] ?? 0
    const total = route.distance > 0 ? route.distance : geometryTotal
    return new RouteTracker(points, cum, total, route.duration, route.steps, opts)
  }

  resetDeviation(): void {
    this.offSince = null
    this.offRouteActive = false
    this.releaseRun = 0
    this.offDistanceM = 0
    this.offNearest = null
    this.offStartDist = 0
    this.offObviousRun = 0
  }

  /** v1.0.0(#12) — 사용자 확인(`도착 확인`) — 정확도와 무관하게 도착으로 확정 */
  confirmArrival(): ArrivalPhase {
    this.userConfirmedArrival = true
    return this.arrival.confirm()
  }

  /** provider 전체 거리 기준 남은 거리 — 폴리라인 alongM 을 비율 보정한다(종점에서 0) */
  remainingFor(alongM: number): number {
    if (this.geometryTotalM <= 0) return 0
    const frac = Math.max(0, Math.min(1, 1 - alongM / this.geometryTotalM))
    return this.totalM * frac
  }

  /** 검증된 위치 1회 갱신 → 추적 상태. fix 당 정확히 1회만 부른다(API 호출 없음) */
  update(loc: TrackPoint & { accuracy?: number }, nowMs: number, ctx: TrackerUpdateContext = {}): TrackerState {
    const acc = typeof loc.accuracy === 'number' && Number.isFinite(loc.accuracy) && loc.accuracy > 0 ? loc.accuracy : null
    const prevAlong = this.prevAlongM
    const dtSec = this.lastUpdateAt != null ? Math.max(0, nowMs - this.lastUpdateAt) / 1000 : 0

    // 1) 투영 — v2(positionTrackingV2)는 이탈 의심 시 창 확장 · 이탈 확정 시 전역 최근접 · 20초 뒤 동결
    let proj: Projection
    let projectionFrozen = false
    if (prevAlong == null) {
      proj = projectOnPolyline(this.points, this.cum, loc)
    } else if (this.v2 && this.offRouteActive && this.offSince != null && nowMs - this.offSince >= ROUTE_V2_OFFROUTE_FREEZE_MS) {
      // 20초 이상 이탈 — 경로 투영을 멈추고 실측 좌표 자유 추적(alongM 유지 · snapped·거리는 최근접점)
      const nearest = projectOnPolyline(this.points, this.cum, loc)
      proj = { segIndex: nearest.segIndex, t: nearest.t, alongM: prevAlong, crossTrackM: nearest.crossTrackM, snapped: nearest.snapped }
      projectionFrozen = true
    } else if (this.v2 && this.offRouteActive) {
      // 이탈 확정 — 전역 최근접 재평가 허용(창 밖으로 크게 벗어난 실제 위치를 따라간다)
      proj = projectOnPolyline(this.points, this.cum, loc)
    } else if (this.v2 && this.offSince != null) {
      // 이탈 의심 — 순방향 창을 즉시 전후 ±100m 로 넓혀 본다(작은 창 때문에 위치가 멎지 않게)
      const wide = projectOnPolylineWindow(this.points, this.cum, loc, prevAlong - ROUTE_V2_WINDOW_EXPAND_M, prevAlong + ROUTE_V2_WINDOW_EXPAND_M)
      proj = wide ?? projectOnPolyline(this.points, this.cum, loc)
    } else {
      const back = Math.max(TRACK_WINDOW_BACK_MIN_M, 2 * (acc ?? 0))
      const fwd = Math.max(TRACK_WINDOW_FWD_MIN_M, TRACK_WINDOW_FWD_PER_SEC_M * dtSec + 2 * (acc ?? 0))
      const win = projectOnPolylineWindow(this.points, this.cum, loc, prevAlong - back, prevAlong + fwd)
      if (!win) {
        // 창 안에 후보 없음 → 제한적 전역 폴백(장시간 공백·실제 이탈)
        proj = projectOnPolyline(this.points, this.cum, loc)
      } else if (win.crossTrackM > this.deviationM) {
        // v1(롤백) — 창 후보가 이탈 범위 밖으로 크게 벗어남: 이탈이 오래 지속(10초)됐거나 장시간 공백일 때만
        // 전역 최근접(경로 복귀)을 허용한다. 짧은 순간에는 평행 구간의 먼 부분으로 점프하지 않는다.
        const offLong = this.offSince != null && nowMs - this.offSince >= this.deviationHoldMs
        const gapLong = this.lastUpdateAt != null && nowMs - this.lastUpdateAt > 15_000
        if (offLong || gapLong) {
          const g = projectOnPolyline(this.points, this.cum, loc)
          proj = g.crossTrackM < win.crossTrackM - 1 ? g : win
        } else {
          proj = win
        }
      } else {
        proj = win
      }
    }
    const rawAlong = Math.max(0, Math.min(proj.alongM, this.geometryTotalM))

    // 2) 후퇴 보류/확인 — 강제 단조 감소 금지(실제 후퇴는 확인 후 반영). v2 이탈 확정 중에는 전역 재평가를 바로 반영한다
    let alongM = rawAlong
    const gapMs = this.lastUpdateAt != null ? nowMs - this.lastUpdateAt : 0
    if (prevAlong != null && !(this.v2 && this.offRouteActive)) {
      const back = prevAlong - rawAlong
      if (back > 0 && gapMs < 15_000) {
        if (back <= TRACK_BACK_HOLD_M) {
          // 1~3m 후퇴 보류(지터)
          alongM = prevAlong
          this.backRun = null
        } else {
          // 3~8m 는 후속 3 fix 확인, 큰 후퇴(>8m)는 2 fix 확인 뒤 반영
          const need = back > TRACK_BACK_CONFIRM_M ? 2 : TRACK_BACK_CONFIRM_FIXES
          this.backRun = { count: (this.backRun?.count ?? 0) + 1 }
          if (this.backRun.count < need) alongM = prevAlong
          else this.backRun = null
        }
      } else {
        this.backRun = null
      }
    }

    const remainingM = this.remainingFor(alongM)
    const etaSec = this.totalM > 0 ? this.durationSec * (remainingM / this.totalM) : 0

    // 3) 도착 상태 머신 — 직선거리 + 정확도 + 경로 남은 거리 + 연속 fix / 해제 >32m (v1.0.0 arrivalV2)
    const directM = haversineM(loc.lat, loc.lon, this.destination.lat, this.destination.lon)
    let arrivalPhase = this.arrival.update({
      directM,
      accuracyM: acc,
      routeRemainingM: remainingM,
      nowMs,
    })
    if (this.userConfirmedArrival && arrivalPhase !== 'arrived' && directM <= ARRIVE_EXIT_M) {
      arrivalPhase = this.arrival.confirm()
    } else if (this.userConfirmedArrival && directM > ARRIVE_EXIT_M) {
      this.userConfirmedArrival = false
    }
    const arrived = arrivalPhase === 'arrived'
    const near = arrivalPhase !== 'approach' || remainingM <= 30

    // 4) 경로 이탈 상태 머신 — v1(v0.8.0: 30m·10초 · 신뢰 fix ≤15m) / v2(positionTrackingV2: 20m·5초 · 40m 2fix 즉시 · 15m 조기 · acc 보정)
    //   · 해제는 두 판 모두 경로 20m 이하 · 연속 2 fix (히스테리시스)
    //   · 정지(paused) · 실내 고정(accuracy > 50m) · 위치 보정 중(locating) 에는 타이머를 새로 올리지 않는다
    //   · 거리·복귀점은 창 투영이 아니라 경로 전체의 실제 최단점(global projection)으로 구한다
    const accTrusted = acc != null && acc <= ROUTE_OFFROUTE_ACC_MAX_M
    const accUsable = acc != null && acc <= EST_ACC_HOLD_M
    const indoorHold = acc != null && acc > EST_ACC_HOLD_M
    const suppressed = ctx.paused === true || ctx.locating === true || indoorHold
    const nearest = this.points.length > 0 ? projectOnPolyline(this.points, this.cum, loc) : proj
    const offDistNow = nearest.crossTrackM
    if (this.offRouteActive) {
      if (accTrusted && offDistNow <= this.releaseM) {
        this.releaseRun++
        if (this.releaseRun >= this.releaseFixes) {
          this.offRouteActive = false
          this.offSince = null
          this.releaseRun = 0
          this.offDistanceM = 0
          this.offNearest = null
          this.offStartDist = 0
          this.offObviousRun = 0
        }
      } else if (offDistNow > this.releaseM) {
        this.releaseRun = 0
      }
      if (this.offRouteActive) {
        this.offDistanceM = offDistNow
        this.offNearest = { lat: nearest.snapped.lat, lon: nearest.snapped.lon }
      }
    }
    if (!this.offRouteActive) {
      if (this.v2) {
        // v2 — acc ≤ 15m: 20m 기준(멀어지는 이동은 15m 이상 5초 연속 조기) · 15<acc≤50: max(20m, 1.5×acc) · 40m 2fix 즉시
        if (accUsable && !suppressed) {
          const trustedGate = accTrusted
            ? ROUTE_V2_DEVIATION_M
            : Math.max(ROUTE_V2_DEVIATION_M, ROUTE_V2_ACC_FACTOR * (acc as number))
          let started = false
          if (this.offSince == null) {
            // 20m 초과 또는, 신뢰 fix 의 15m 이상(많아지는 이동이면 5초로 조기 확정) — 잠정 타이머 시작
            if (offDistNow > trustedGate || (accTrusted && offDistNow >= ROUTE_V2_RECEDING_M)) {
              this.offSince = nowMs
              this.offStartDist = offDistNow
              this.offObviousRun = 0
              started = true
            }
          }
          if (this.offSince != null) {
            const receding = offDistNow > this.offStartDist + 1
            const gate = accTrusted
              ? receding
                ? ROUTE_V2_RECEDING_M
                : ROUTE_V2_DEVIATION_M
              : trustedGate
            if (started || offDistNow > gate) {
              // 명백한 이탈 — 40m 이상 · 신뢰 fix 2회면 5초를 기다리지 않고 즉시 확정
              if (accTrusted && offDistNow >= ROUTE_V2_OBVIOUS_M) this.offObviousRun++
              else this.offObviousRun = 0
              const obvious = this.offObviousRun >= ROUTE_V2_OBVIOUS_FIXES && offDistNow >= ROUTE_V2_OBVIOUS_M
              if (obvious || nowMs - this.offSince >= ROUTE_V2_DEVIATION_HOLD_MS) {
                this.offRouteActive = true
                this.releaseRun = 0
                this.offDistanceM = offDistNow
                this.offNearest = { lat: nearest.snapped.lat, lon: nearest.snapped.lon }
              }
            } else {
              this.offSince = null
              this.offStartDist = 0
              this.offObviousRun = 0
            }
          }
        } else {
          this.offSince = null
          this.offStartDist = 0
          this.offObviousRun = 0
        }
      } else if (accTrusted && !suppressed && offDistNow > this.deviationM) {
        if (this.offSince == null) this.offSince = nowMs
        if (nowMs - this.offSince >= this.deviationHoldMs) {
          this.offRouteActive = true
          this.releaseRun = 0
          this.offDistanceM = offDistNow
          this.offNearest = { lat: nearest.snapped.lat, lon: nearest.snapped.lon }
        }
      } else {
        this.offSince = null
      }
      if (!this.offRouteActive) {
        this.offDistanceM = 0
        this.offNearest = null
      }
    }
    const offRoute = this.offRouteActive
    const offRouteForMs = this.offSince == null ? 0 : Math.max(0, nowMs - this.offSince)
    // v0.7.1 F-12 — 이탈 확정 전 의심(최소 방어) · 자동 재탐색 없음(v0.8.0 자동은 옵트인 + 안전장치)
    const suspectM = this.v2 ? ROUTE_V2_DEVIATION_M : this.deviationM
    const offRouteSuspect =
      !offRoute &&
      this.offSince != null &&
      offDistNow > suspectM &&
      accTrusted &&
      offRouteForMs >= ROUTE_SUSPECT_HOLD_MS

    // 5) 다음 회전 지점 — 통과 후보 +4m, 경계 구간은 2 fix 확인(+10m 이상이면 즉시 통과)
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
      let natural = -1
      for (let i = 0; i < this.steps.length; i++) {
        const st = this.steps[i]
        if (st.maneuverType === 'depart') continue
        if (st.maneuverType === 'arrive' && remainingM > 30) continue
        const anchor = this.stepAnchorsM[i] ?? 0
        if (alongM <= anchor + TRACK_TURN_PASS_CANDIDATE_M) {
          natural = i
          break
        }
      }
      let found = natural
      const prevIdx = this.prevNextIdx
      if (prevIdx != null && prevIdx >= 0 && natural > prevIdx) {
        const prevAnchor = this.stepAnchorsM[prevIdx] ?? 0
        const over = alongM - prevAnchor
        if (over < TRACK_TURN_PASS_CLEAR_M) {
          if (this.pendingPass && this.pendingPass.index === prevIdx) this.pendingPass.count++
          else this.pendingPass = { index: prevIdx, count: 1 }
          if (this.pendingPass.count < TRACK_TURN_PASS_CONFIRM_FIXES) found = prevIdx
          else this.pendingPass = null
        } else {
          this.pendingPass = null
        }
      } else {
        this.pendingPass = null
      }
      if (found >= 0) {
        nextStepIndex = found
        nextStep = this.steps[found]
        nextManeuver = nextStep.maneuverType
        distanceToNextStepM = Math.max(0, (this.stepAnchorsM[found] ?? alongM) - alongM)
        if (this.steps[found].maneuverType === 'arrive') distanceToNextStepM = remainingM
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
      this.prevNextIdx = natural >= 0 ? found : prevIdx
    }

    this.prevAlongM = alongM
    this.lastUpdateAt = nowMs

    return {
      hasFix: true,
      alongM,
      remainingM,
      totalM: this.totalM,
      crossTrackM: proj.crossTrackM,
      offRoute,
      offRouteForMs,
      offRouteSuspect,
      offRouteDistanceM: this.offRouteActive ? this.offDistanceM : 0,
      nearestPoint: this.offRouteActive && this.offNearest ? { ...this.offNearest } : null,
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
      arrivalPhase,
      geometryTotalM: this.geometryTotalM,
      ...(this.v2 ? { projectionFrozen } : {}),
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

export { ARRIVE_EXIT_M }
