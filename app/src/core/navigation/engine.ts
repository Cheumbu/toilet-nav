/**
 * 내비게이션 엔진 (NavigationEngine) — v0.7.0 내비게이션 엔진 5단 분리 ③
 *
 *  - straight·route 공통 **불변 `NavigationSnapshot`** 을 만든다. `rawFix → acceptedFix(Estimate) → snapshot → desired → applied`.
 *  - 표시 히스테리시스: 줄어드는 방향은 즉시, 늘어나는 방향(후퇴)은 연속 확인 후 반영(강제 단조 감소 금지).
 *  - 표시값은 한 곳(이 스냅샷)에서만 만들고, 글자·다이얼·진행 막대가 모두 같은 값을 공유한다.
 *  - 직선 모드 도착은 내장 ArrivalStateMachine, 경로 모드 도착은 RouteTracker 상태 머신 결과를 쓴다.
 */
import {
  ARRIVE_ACC_MAX_M,
  NAV_DISPLAY_FAR_THRESHOLD_M,
  NAV_DISPLAY_HYSTERESIS_FRAC,
  NAV_DISPLAY_STEP_FAR_M,
  NAV_DISPLAY_STEP_NEAR_M,
  NAV_GROW_CONFIRM_FIXES,
  NAV_NEXT_TURN_MIN_M,
  NAV_NEXT_TURN_STEP_M,
  EST_STALE_MS,
} from '../../config.ts'
import type { FixQuality, Estimate, MotionState } from '../location/estimator.ts'
import type { TrackerState } from '../routing/tracker.ts'
import { ArrivalStateMachine, type ArrivalPhase } from './arrival.ts'

export interface NavigationSnapshot {
  readonly revision: number
  readonly tripEpoch: number
  readonly fixSeq: number
  readonly mode: 'straight' | 'route'
  readonly quality: FixQuality | 'stale'
  readonly motion: MotionState
  /** 목적지까지 직선거리(추정 위치 기준, m) */
  readonly directDistanceM: number
  /** 경로 모드 남은 거리(m) — 직선 모드 null */
  readonly remainingM: number | null
  /** 경로 모드 다음 회전까지 거리(m) — 직선 모드 null */
  readonly nextTurnM: number | null
  readonly etaSec: number | null
  readonly headingDeg: number | null
  readonly maneuver: string | null
  readonly nextStepIndex: number | null
  readonly arrival: ArrivalPhase
  readonly offRoute: boolean
  readonly routeRevision: number
  /** 표시 거리 — 직선: 목적지까지, 경로: 남은 거리 */
  readonly displayedDistanceM: number
  readonly displayedRemainingM: number | null
  /** 표시 다음 회전 거리 — 10m 단위 · 최소 10m (다이얼 숫자와 글자가 같은 값) */
  readonly displayedNextTurnM: number | null
  readonly distanceStepM: number
  readonly approx: boolean
  readonly paused: boolean
  readonly weakGps: boolean
  readonly locating: boolean
  readonly updatedAtMs: number
  readonly category: SnapshotCategory
}

/** 이 스냅샷에서 파생된 화면 키 비교용 종류 */
export type SnapshotCategory = 'straight' | 'route' | 'other'

export interface HysteresisOpts {
  /** 표시값 최소 변경 간격(ms) — 0 이면 제한 없음 */
  minIntervalMs?: number
  /** 고정 표시 단계(m) — 없으면 품질 구간에서 고른다 */
  forceStepM?: number
  /** 최소 표시값(m) */
  minM?: number
}

export interface HysteresisResult {
  shownM: number
  stepM: number
  changed: boolean
  pending: boolean
}

/** 표시 거리 양자화 + 히스테리시스 */
export class DisplayHysteresis {
  private shown: number | null = null
  private lastChangeAt = -Infinity
  private growRun = 0

  reset(): void {
    this.shown = null
    this.lastChangeAt = -Infinity
    this.growRun = 0
  }

  get value(): number | null {
    return this.shown
  }

  update(estimatedM: number, quality: FixQuality | 'stale', motion: MotionState, nowMs: number, opts: HysteresisOpts = {}): HysteresisResult {
    if (!Number.isFinite(estimatedM)) {
      return { shownM: this.shown ?? 0, stepM: 0, changed: false, pending: false }
    }
    const est = Math.max(0, estimatedM)
    let step: number
    if (opts.forceStepM != null) step = opts.forceStepM
    else if (quality === 'stale') step = 0
    else if (quality === 'good') step = est < NAV_DISPLAY_FAR_THRESHOLD_M ? NAV_DISPLAY_STEP_NEAR_M : NAV_DISPLAY_STEP_FAR_M
    else if (quality === 'fair') step = 5
    else if (quality === 'low') step = 10
    else if (quality === 'unknown') step = est < NAV_DISPLAY_FAR_THRESHOLD_M ? NAV_DISPLAY_STEP_NEAR_M : NAV_DISPLAY_STEP_FAR_M
    else step = 0 // poor / hold — 이전 값 유지
    if (step <= 0) {
      if (this.shown == null) {
        this.shown = Math.max(opts.minM ?? 0, Math.round(est))
        this.lastChangeAt = nowMs
        return { shownM: this.shown, stepM: 0, changed: true, pending: false }
      }
      return { shownM: this.shown, stepM: 0, changed: false, pending: false }
    }
    let candidate = Math.round(est / step) * step
    if (opts.minM != null) candidate = Math.max(opts.minM, candidate)
    if (this.shown == null) {
      this.shown = candidate
      this.lastChangeAt = nowMs
      return { shownM: candidate, stepM: step, changed: true, pending: false }
    }
    const prev = this.shown
    if (candidate === prev) {
      this.growRun = 0
      return { shownM: prev, stepM: step, changed: false, pending: false }
    }
    const interval = opts.minIntervalMs ?? 0
    if (candidate < prev) {
      // 줄어드는 방향 — 즉시 반영(연속 확인 없음). 다만 표시 최소 간격(다이얼 cadence) 전이면 보류
      if (nowMs - this.lastChangeAt < interval) {
        return { shownM: prev, stepM: step, changed: false, pending: true }
      }
      this.shown = candidate
      this.lastChangeAt = nowMs
      this.growRun = 0
      return { shownM: candidate, stepM: step, changed: true, pending: false }
    }
    // 늘어나는 방향(후퇴) — 데드존(step/2 + 0.25·step) 밖이면서 연속 확인 후 반영, 정지 중에는 고정
    const margin = step / 2 + step * NAV_DISPLAY_HYSTERESIS_FRAC
    if (Math.abs(est - prev) < margin) {
      this.growRun = 0
      return { shownM: prev, stepM: step, changed: false, pending: false }
    }
    if (motion === 'stationary') {
      this.growRun = 0
      return { shownM: prev, stepM: step, changed: false, pending: false }
    }
    this.growRun++
    if (this.growRun < NAV_GROW_CONFIRM_FIXES) {
      return { shownM: prev, stepM: step, changed: false, pending: true }
    }
    if (nowMs - this.lastChangeAt < interval) {
      return { shownM: prev, stepM: step, changed: false, pending: true }
    }
    this.shown = candidate
    this.lastChangeAt = nowMs
    this.growRun = 0
    return { shownM: candidate, stepM: step, changed: true, pending: false }
  }
}

export interface StraightSnapshotArgs {
  est: Estimate
  directDistanceM: number
  headingDeg: number | null
  nowMs: number
}

export interface RouteSnapshotArgs {
  est: Estimate
  state: TrackerState
  directDistanceM: number
  headingDeg: number | null
  nowMs: number
  routeRevision: number
  provider?: string | null
}

export interface NavigationEngineOpts {
  staleMs?: number
  minDisplayIntervalMs?: number
  confirmsArrival?: boolean
}

export class NavigationEngine {
  private rev = 0
  private tripEpoch = 0
  private fixSeq = 0
  private remainingDisp = new DisplayHysteresis()
  private nextTurnDisp = new DisplayHysteresis()
  private arrival = new ArrivalStateMachine()
  private staleMs: number
  private minDisplayIntervalMs: number
  private last: NavigationSnapshot | null = null

  constructor(opts: NavigationEngineOpts = {}) {
    this.staleMs = opts.staleMs ?? EST_STALE_MS
    this.minDisplayIntervalMs = opts.minDisplayIntervalMs ?? 0
  }

  /** 표시값 최소 변경 간격(ms) — 다이얼(Medium) 간격과 같게 두면 글자·다이얼 숫자가 어긋나지 않는다 */
  setMinDisplayIntervalMs(ms: number): void {
    this.minDisplayIntervalMs = Math.max(0, ms)
  }

  get snapshot(): NavigationSnapshot | null {
    return this.last
  }

  resetTrip(mode: 'straight' | 'route'): void {
    this.tripEpoch++
    this.fixSeq = 0
    this.rev = 0
    this.remainingDisp.reset()
    this.nextTurnDisp.reset()
    this.arrival.reset()
    this.last = null
    void mode
  }

  updateStraight(args: StraightSnapshotArgs): NavigationSnapshot {
    const { est, nowMs } = args
    this.fixSeq++
    const disp = this.remainingDisp.update(args.directDistanceM, est.quality, est.motion, nowMs, {
      minIntervalMs: this.minDisplayIntervalMs,
    })
    const phase = this.arrival.update({
      directM: disp.shownM,
      accuracyM: est.accuracy,
      routeRemainingM: null,
      nowMs,
    })
    const snap: NavigationSnapshot = {
      revision: ++this.rev,
      tripEpoch: this.tripEpoch,
      fixSeq: this.fixSeq,
      mode: 'straight',
      quality: est.quality,
      motion: est.motion,
      directDistanceM: args.directDistanceM,
      remainingM: null,
      nextTurnM: null,
      etaSec: null,
      headingDeg: args.headingDeg,
      maneuver: null,
      nextStepIndex: null,
      arrival: phase,
      offRoute: false,
      routeRevision: 0,
      displayedDistanceM: disp.shownM,
      displayedRemainingM: null,
      displayedNextTurnM: null,
      distanceStepM: disp.stepM,
      approx: est.approx,
      paused: est.motion === 'stationary',
      weakGps: est.approx,
      locating: false,
      updatedAtMs: nowMs,
      category: 'straight',
    }
    Object.freeze(snap)
    this.last = snap
    return snap
  }

  updateRoute(args: RouteSnapshotArgs): NavigationSnapshot {
    const { est, state, nowMs } = args
    this.fixSeq++
    const rem = this.remainingDisp.update(state.remainingM, est.quality, est.motion, nowMs, {
      minIntervalMs: this.minDisplayIntervalMs,
    })
    const turn = this.nextTurnDisp.update(state.distanceToNextStepM, est.quality, est.motion, nowMs, {
      minIntervalMs: this.minDisplayIntervalMs,
      forceStepM: NAV_NEXT_TURN_STEP_M,
      minM: NAV_NEXT_TURN_MIN_M,
    })
    const phase: ArrivalPhase = state.arrivalPhase ?? (state.arrived ? 'arrived' : state.near ? 'near' : 'approach')
    const snap: NavigationSnapshot = {
      revision: ++this.rev,
      tripEpoch: this.tripEpoch,
      fixSeq: this.fixSeq,
      mode: 'route',
      quality: est.quality,
      motion: est.motion,
      directDistanceM: args.directDistanceM,
      remainingM: state.remainingM,
      nextTurnM: state.distanceToNextStepM,
      etaSec: state.etaSec,
      headingDeg: args.headingDeg,
      maneuver: state.nextManeuver,
      nextStepIndex: state.nextStepIndex,
      arrival: phase,
      offRoute: state.offRoute,
      routeRevision: args.routeRevision,
      displayedDistanceM: rem.shownM,
      displayedRemainingM: rem.shownM,
      displayedNextTurnM: turn.shownM,
      distanceStepM: rem.stepM,
      approx: est.approx,
      paused: est.motion === 'stationary',
      weakGps: est.approx,
      locating: false,
      updatedAtMs: nowMs,
      category: 'route',
    }
    Object.freeze(snap)
    this.last = snap
    return snap
  }

  /** 오랫동안 유효 fix 가 없을 때 — 이전 표시값을 유지하고 `위치 보정 중`(locating) 표시 */
  markStale(nowMs: number): NavigationSnapshot | null {
    const prev = this.last
    if (!prev) return null
    if (prev.locating) return prev
    const snap: NavigationSnapshot = {
      ...prev,
      revision: ++this.rev,
      quality: 'stale',
      locating: true,
      updatedAtMs: nowMs,
    }
    Object.freeze(snap)
    this.last = snap
    return snap
  }

  isStaleAt(nowMs: number): boolean {
    const prev = this.last
    if (!prev) return false
    return nowMs - prev.updatedAtMs >= this.staleMs && !prev.locating
  }
}

export { ARRIVE_ACC_MAX_M }
