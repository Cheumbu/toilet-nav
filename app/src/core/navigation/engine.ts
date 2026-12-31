/**
 * 내비게이션 엔진 (NavigationEngine) — v0.7.0 내비게이션 엔진 5단 분리 ③ → v0.7.1 안정화 패치
 *
 *  - straight·route 공통 **불변 `NavigationSnapshot`** 을 만든다. `rawFix → acceptedFix(Estimate) → snapshot → desired → applied`.
 *  - 표시 히스테리시스: 줄어드는 방향은 즉시, 늘어나는 방향(후퇴)은 연속 확인 후 반영(강제 단조 감소 금지).
 *    v0.7.1 F-11 — 정지 확정(stationary) 중에는 감소·증가를 **대칭으로 고정**하고, 이동 복귀 시 최신 거리로 재동기화한다.
 *  - 표시값은 한 곳(이 스냅샷)에서만 만들고, 글자·다이얼·진행 막대가 모두 같은 값을 공유한다.
 *  - v0.7.1 F-03 — 위치 수신 상태(locationHealth: live · delay(3~5s) · checking(5~10s) · locating(≥10s) · recovered(복귀 직후 3s))를
 *    스냅샷에 담는다. v0.7.1 F-02 — accuracy 미제공(unknown)은 낮은 신뢰도로 다룬다(approx·추가 도착 확인).
 *  - v0.7.1 F-03 — poor 3-fix 재초기화 뒤에는 1회 한정 표시 갱신 + poor 구간 표시 단계 10m(고정 해제), 정확도 회복 시 재동기화.
 *  - v0.7.1 F-10 — 행동 시점(`여기서 ○○`)은 표시용 반올림 숫자와 분리한 `maneuverPhase` 로 계산한다(신뢰도 양호·신선할 때만 `here`).
 *  - 직선 모드 도착은 내장 ArrivalStateMachine, 경로 모드 도착은 RouteTracker 상태 머신 결과를 쓴다.
 */
import {
  ARRIVE_ACC_MAX_M,
  LOC_RECOVER_SHOW_MS,
  MANEUVER_HERE_CONFIRM_FIXES,
  MANEUVER_HERE_M,
  MANEUVER_HERE_MAX_ACC_M,
  MANEUVER_IMMINENT_M,
  LEGACY_MANEUVER_HERE_MAX_ACC_M,
  LEGACY_MANEUVER_IMMINENT_M,
  NAV_DISPLAY_FAR_THRESHOLD_M,
  NAV_DISPLAY_HYSTERESIS_FRAC,
  NAV_DISPLAY_STEP_FAR_M,
  NAV_DISPLAY_STEP_NEAR_M,
  NAV_DISPLAY_STEP_POOR_M,
  NAV_GROW_CONFIRM_FIXES,
  NAV_NEXT_TURN_FAR_M,
  NAV_NEXT_TURN_MID_MIN_M,
  NAV_NEXT_TURN_MIN_M,
  NAV_NEXT_TURN_NEAR_MIN_M,
  NAV_NEXT_TURN_STEP_CLOSE_M,
  NAV_NEXT_TURN_STEP_FAR_M,
  NAV_NEXT_TURN_STEP_M,
  NAV_NEXT_TURN_STEP_MID_M,
  NAV_NEXT_TURN_STEP_NEAR_M,
  EST_STALE_MS,
  SPEED_STOP_MPS,
} from '../../config.ts'
import { evaluateTtc, speedProfileOf, TtcStageLatch, type SpeedProfileId, type TtcStage } from './speed-profile.ts'
import type { FixQuality, Estimate, MotionState } from '../location/estimator.ts'
import type { HeadingMode } from '../heading/types.ts'
import type { TrackerState, TrackPoint } from '../routing/tracker.ts'
import type { ManeuverType } from '../routing/types.ts'
import { ArrivalStateMachine, type ArrivalPhase } from './arrival.ts'

/** v0.7.1 F-03 — 위치 수신 상태(화면 상태 줄 안내) */
export type LocationHealth = 'live' | 'delay' | 'checking' | 'locating' | 'recovered'
/** v0.7.1 F-10 — 회전 행동 단계(표시 숫자와 분리) */
export type ManeuverPhase = 'approach' | 'imminent' | 'here'

const STRAIGHT_LIKE: ReadonlySet<ManeuverType> = new Set<ManeuverType>([
  'straight', 'depart', 'roundabout', 'stairs', 'crossing', 'arrive', 'unknown',
])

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
  /** v0.8.1 — 방향 엔진 상태(TRACKING/HOLD/NORTH/RECOVERING) · 신뢰도 0..1. 안 넘기면 null·0 */
  readonly headingMode: HeadingMode | null
  readonly headingConfidence: number
  readonly maneuver: string | null
  readonly nextStepIndex: number | null
  /** v0.7.1 F-10 — 행동 단계(`here`=여기서 ○○, `imminent`=곧, `approach`) — 직선 모드 null */
  readonly maneuverPhase: ManeuverPhase | null
  readonly arrival: ArrivalPhase
  readonly offRoute: boolean
  /** v0.7.1 F-12 — 이탈 확정 전 의심 상태(신뢰 fix 로 30m 밖 4초 지속) */
  readonly offRouteSuspect: boolean
  /** v0.8.0 — 이탈 중 실제 경로 최단점까지 거리(m) · 복귀점 좌표(이탈이 아니면 0 · null) */
  readonly offRouteDistanceM: number
  readonly nearestPoint: TrackPoint | null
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
  /** v0.7.1 F-03 — 위치 수신 상태(`locating` 이면 locating=true) */
  readonly locationHealth: LocationHealth
  /** v1.0.0(#9 freshnessUI) — 마지막 위치 fix 수신 시각(ms)과 마지막 BLE 전송 성공 시각(ms)을 분리 기록 */
  readonly lastFixAtMs: number
  readonly lastBleSendOkAtMs: number
  readonly updatedAtMs: number
  readonly category: SnapshotCategory
  /** v1.1.0(ttcManeuverV1) — 지금 적용 중인 속도 프로필(WALK/FAST/RUN) — 직선 모드·플래그 OFF 면 null */
  readonly speedProfile: SpeedProfileId | null
  /** v1.1.0 — 다음 회전까지 TTC(초). 속도 없음·정지·비회전이면 null */
  readonly ttcSec: number | null
  /** v1.1.0 — TTC 회전 단계(straight/soon/prepare/now/uncertain). 플래그 OFF 면 null */
  readonly ttcStage: TtcStage | null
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
  /** v0.7.1 — 재동기화 강제(정확도 회복·poor 재초기화 1회·이동 복귀) — 히스테리시스/간격을 건너뛰고 최신 추정값으로 맞춘다 */
  force?: boolean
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
  private prevMotion: MotionState | null = null

  reset(): void {
    this.shown = null
    this.lastChangeAt = -Infinity
    this.growRun = 0
    this.prevMotion = null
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
    else if (quality === 'poor') step = NAV_DISPLAY_STEP_POOR_M // v0.7.1 F-03 — poor 고정 해제(10m 보수 단계로 계속 갱신)
    else step = 0 // hold — 실내 고정(이전 값 유지)
    if (step <= 0) {
      if (this.shown == null) {
        this.shown = Math.max(opts.minM ?? 0, Math.round(est))
        this.lastChangeAt = nowMs
        this.prevMotion = motion
        return { shownM: this.shown, stepM: 0, changed: true, pending: false }
      }
      this.prevMotion = motion
      return { shownM: this.shown, stepM: 0, changed: false, pending: false }
    }
    let candidate = Math.round(est / step) * step
    if (opts.minM != null) candidate = Math.max(opts.minM, candidate)
    if (this.shown == null) {
      this.shown = candidate
      this.lastChangeAt = nowMs
      this.prevMotion = motion
      return { shownM: candidate, stepM: step, changed: true, pending: false }
    }
    const prev = this.shown
    const resumedFromStationary = this.prevMotion === 'stationary' && motion !== 'stationary'
    this.prevMotion = motion
    // v0.7.1 — 강제 재동기화(정확도 회복 · poor 재초기화 · 정지→이동 복귀): 최신 추정값으로 바로 맞춘다
    if (opts.force === true || resumedFromStationary) {
      this.growRun = 0
      if (candidate === prev) return { shownM: prev, stepM: step, changed: false, pending: false }
      this.shown = candidate
      this.lastChangeAt = nowMs
      return { shownM: candidate, stepM: step, changed: true, pending: false }
    }
    // v0.7.1 F-11 — 정지 확정 중에는 줄어듦·늘어남 모두 고정(대칭 제한). 이동 복귀 시 위에서 재동기화한다
    if (motion === 'stationary') {
      this.growRun = 0
      return { shownM: prev, stepM: step, changed: false, pending: candidate !== prev }
    }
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
    // 늘어나는 방향(후퇴) — 데드존(step/2 + 0.25·step) 밖이면서 연속 확인 후 반영
    const margin = step / 2 + step * NAV_DISPLAY_HYSTERESIS_FRAC
    if (Math.abs(est - prev) < margin) {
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
  /** v0.8.1 — 방향 엔진 상태·신뢰도(선택) */
  headingMode?: HeadingMode | null
  headingConfidence?: number | null
}

export interface RouteSnapshotArgs {
  est: Estimate
  state: TrackerState
  directDistanceM: number
  headingDeg: number | null
  nowMs: number
  routeRevision: number
  provider?: string | null
  /** v0.8.1 — 방향 엔진 상태·신뢰도(선택) */
  headingMode?: HeadingMode | null
  headingConfidence?: number | null
  /** v1.1.0 — 유효 이동 속도(m/s)와 신뢰 여부(위치 품질과 별도) */
  speedMps?: number | null
  speedReliable?: boolean
  /** v1.1.0 — 현재 속도 프로필(없으면 WALK) */
  speedProfile?: SpeedProfileId | null
}

export interface NavigationEngineOpts {
  staleMs?: number
  minDisplayIntervalMs?: number
  confirmsArrival?: boolean
  /** v1.0.0(#12) — arrivalV2 상태 머신 */
  arrivalV2?: boolean
  /** v1.0.0(#8) — 단계형 회전 카운트다운 · 곧 30m · 여기서 2 fix 일관성. false → v0.7.1 */
  adaptiveTurnDistance?: boolean
  /** v1.1.0(ttcManeuverV1) — TTC(시간 기준) 회전 단계 + 회전 ID 단계 고정. false → v1.0.0 고정 30m */
  ttcManeuver?: boolean
}

/**
 * v1.0.0(#8) — 단계형 다음 회전 거리 표시 단위(m): ≥100m 10m · 30~100m 5m · 10~30m 2m · <10m 1m.
 *  정확도 불량(poor·hold·unknown)은 보수적으로 10m/5m 반올림만 쓴다(정확도가 낮을 때 1~2m 가장을 하지 않는다).
 */
export function nextTurnStepM(distanceM: number, quality: FixQuality | 'stale'): number {
  const d = Number.isFinite(distanceM) ? Math.max(0, distanceM) : 0
  const poor = quality === 'poor' || quality === 'hold' || quality === 'unknown' || quality === 'stale'
  if (poor) return d >= NAV_NEXT_TURN_FAR_M ? NAV_NEXT_TURN_STEP_FAR_M : NAV_NEXT_TURN_STEP_MID_M
  if (d >= NAV_NEXT_TURN_FAR_M) return NAV_NEXT_TURN_STEP_FAR_M
  if (d >= NAV_NEXT_TURN_MID_MIN_M) return NAV_NEXT_TURN_STEP_MID_M
  if (d >= NAV_NEXT_TURN_NEAR_MIN_M) return NAV_NEXT_TURN_STEP_NEAR_M
  return NAV_NEXT_TURN_STEP_CLOSE_M
}

function computeManeuverPhase(
  state: TrackerState,
  quality: FixQuality,
  health: LocationHealth,
  opts: { adaptive: boolean; accuracyM: number | null; hereRun: number; ttcStage?: TtcStage | null },
): ManeuverPhase {
  if (state.arrived || state.offRoute) return 'approach'
  const maneuver = state.nextManeuver
  const turnLike = !STRAIGHT_LIKE.has(maneuver)
  const fresh = health !== 'locating' && health !== 'delay' && health !== 'checking'
  const trustedHere = fresh && (quality === 'good' || quality === 'fair')
  // v1.0.0(#8) — `여기서 ○○` = 5m 이내 + 정확도 ≤25m + 연속 2 fix 일관성(정확도 단순 완화만으로 열지 않는다)
  if (opts.adaptive) {
    const accOk = trustedHere && (opts.accuracyM == null || opts.accuracyM <= MANEUVER_HERE_MAX_ACC_M)
    // v1.1.0 — 실제 `여기서 ○○` 글자는 TTC 단계와 무관하게 경로 거리(≤5m)·정확도·2 fix 일관성 게이트를 그대로 통과해야 한다
    if (turnLike && state.distanceToNextStepM <= MANEUVER_HERE_M && accOk && opts.hereRun >= MANEUVER_HERE_CONFIRM_FIXES) return 'here'
    const trustedSoon = fresh && quality !== 'poor' && quality !== 'hold'
    if (!turnLike || !trustedSoon) return 'approach'
    const ttc = opts.ttcStage
    if (ttc === 'soon' || ttc === 'prepare' || ttc === 'now') return 'imminent'
    // v1.1.0 TTC 활성 — 단계가 straight 면 거리 30m 로 앞당기지 않는다(시간 기준 예고)
    if (ttc === 'straight') return 'approach'
    // 속도 없음·정지(ttcStage===null)·신호 불확실(uncertain) → v1.0.0 거리 기반 폴백(`곧` 30m)
    if (state.distanceToNextStepM <= MANEUVER_IMMINENT_M) return 'imminent'
    return 'approach'
  }
  const legacyHere = fresh && (quality === 'good' || quality === 'fair') && (opts.accuracyM == null || opts.accuracyM <= LEGACY_MANEUVER_HERE_MAX_ACC_M)
  if (turnLike && state.distanceToNextStepM <= MANEUVER_HERE_M && legacyHere) return 'here'
  const trustedSoon = fresh && quality !== 'poor' && quality !== 'hold'
  if (turnLike && state.distanceToNextStepM <= LEGACY_MANEUVER_IMMINENT_M && trustedSoon) return 'imminent'
  return 'approach'
}

export class NavigationEngine {
  private rev = 0
  private tripEpoch = 0
  private fixSeq = 0
  private remainingDisp = new DisplayHysteresis()
  private nextTurnDisp = new DisplayHysteresis()
  private arrival: ArrivalStateMachine
  private staleMs: number
  private minDisplayIntervalMs: number
  private last: NavigationSnapshot | null = null
  private lastFixAt = 0
  private lastBleSendOkAt = 0
  private health: LocationHealth = 'live'
  private recoveredUntilMs = 0
  private prevQuality: FixQuality | 'stale' | null = null
  private readonly arrivalV2: boolean
  private readonly adaptiveTurn: boolean
  private readonly ttcManeuver: boolean
  /** v1.1.0 — 회전 ID 단계 고정(latch): 같은 회전 안에서 곧/준비/즉시 단계가 왕복하지 않는다 */
  private ttcLatch = new TtcStageLatch()
  /** v1.0.0(#8) — `여기서 ○○` 일관성: 연속으로 5m 이내 + acc ≤25m 인 fix 수 */
  private hereRun = 0

  constructor(opts: NavigationEngineOpts = {}) {
    this.staleMs = opts.staleMs ?? EST_STALE_MS
    this.minDisplayIntervalMs = opts.minDisplayIntervalMs ?? 0
    this.arrivalV2 = opts.arrivalV2 !== false
    this.adaptiveTurn = opts.adaptiveTurnDistance !== false
    this.ttcManeuver = opts.ttcManeuver === true
    this.arrival = new ArrivalStateMachine({ v2: this.arrivalV2 })
  }

  /** v1.0.0(#9) — 마지막 BLE 전송 성공 시각 기록(마지막 fix 수신 시각과 분리) */
  noteBleSendOk(nowMs: number): void {
    this.lastBleSendOkAt = nowMs
    if (this.last) {
      const snap: NavigationSnapshot = Object.freeze({ ...this.last, lastBleSendOkAtMs: nowMs })
      this.last = snap
    }
  }

  /** v1.0.0(#12) — 사용자 확인(`도착 확인`) — 위치 정확도와 무관하게 도착으로 확정한다 */
  confirmArrival(nowMs: number): NavigationSnapshot | null {
    const prev = this.last
    if (!prev) return null
    if (prev.mode === 'straight') this.arrival.confirm()
    if (prev.arrival === 'arrived') return prev
    const snap: NavigationSnapshot = Object.freeze({ ...prev, revision: ++this.rev, arrival: 'arrived', updatedAtMs: nowMs })
    this.last = snap
    return snap
  }

  /** 표시값 최소 변경 간격(ms) — 다이얼(Medium) 간격과 같게 두면 글자·다이얼 숫자가 어긋나지 않는다 */
  setMinDisplayIntervalMs(ms: number): void {
    this.minDisplayIntervalMs = Math.max(0, ms)
  }

  get snapshot(): NavigationSnapshot | null {
    return this.last
  }

  get locationHealth(): LocationHealth {
    return this.health
  }

  get recoveredUntil(): number {
    return this.recoveredUntilMs
  }

  resetTrip(mode: 'straight' | 'route'): void {
    this.tripEpoch++
    this.fixSeq = 0
    this.rev = 0
    this.remainingDisp.reset()
    this.nextTurnDisp.reset()
    this.arrival.reset()
    this.last = null
    this.lastFixAt = 0
    this.hereRun = 0
    this.ttcLatch.reset()
    this.health = 'live'
    this.recoveredUntilMs = 0
    this.prevQuality = null
    void mode
  }

  /** 새 fix 가 스냅샷에 반영될 때의 위치 상태 전이 — 지연·보정 상태였다면 `recovered`(3초) 로 복귀 표시 */
  private nextHealthForFix(nowMs: number): LocationHealth {
    const prevHealth = this.health
    if (prevHealth === 'delay' || prevHealth === 'checking' || prevHealth === 'locating') {
      this.recoveredUntilMs = nowMs + LOC_RECOVER_SHOW_MS
      return 'recovered'
    }
    if (prevHealth === 'recovered' && nowMs >= this.recoveredUntilMs) return 'live'
    return prevHealth
  }

  private recoveryForce(est: Estimate): boolean {
    const q = est.quality
    const trusted = q === 'good' || q === 'fair' || q === 'low' || q === 'unknown'
    const wasLow = this.prevQuality === 'poor' || this.prevQuality === 'hold' || this.prevQuality === 'stale'
    return (wasLow && trusted) || est.reinitializedFromPoor === true
  }

  updateStraight(args: StraightSnapshotArgs): NavigationSnapshot {
    const { est, nowMs } = args
    this.fixSeq++
    this.lastFixAt = nowMs
    this.health = this.nextHealthForFix(nowMs)
    const force = this.recoveryForce(est)
    const disp = this.remainingDisp.update(args.directDistanceM, est.quality, est.motion, nowMs, {
      minIntervalMs: this.minDisplayIntervalMs,
      force,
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
      headingMode: args.headingMode ?? null,
      headingConfidence: typeof args.headingConfidence === 'number' && Number.isFinite(args.headingConfidence) ? args.headingConfidence : 0,
      maneuver: null,
      nextStepIndex: null,
      maneuverPhase: null,
      arrival: phase,
      offRoute: false,
      offRouteSuspect: false,
      offRouteDistanceM: 0,
      nearestPoint: null,
      routeRevision: 0,
      displayedDistanceM: disp.shownM,
      displayedRemainingM: null,
      displayedNextTurnM: null,
      distanceStepM: disp.stepM,
      approx: est.approx,
      paused: est.motion === 'stationary',
      weakGps: est.approx,
      locating: this.health === 'locating',
      locationHealth: this.health,
      lastFixAtMs: this.lastFixAt,
      lastBleSendOkAtMs: this.lastBleSendOkAt,
      updatedAtMs: nowMs,
      category: 'straight',
      speedProfile: null,
      ttcSec: null,
      ttcStage: null,
    }
    Object.freeze(snap)
    this.last = snap
    this.prevQuality = est.quality
    return snap
  }

  updateRoute(args: RouteSnapshotArgs): NavigationSnapshot {
    const { est, state, nowMs } = args
    this.fixSeq++
    this.lastFixAt = nowMs
    this.health = this.nextHealthForFix(nowMs)
    const force = this.recoveryForce(est)
    const rem = this.remainingDisp.update(state.remainingM, est.quality, est.motion, nowMs, {
      minIntervalMs: this.minDisplayIntervalMs,
      force,
    })
    // v1.0.0(#8) — 단계형 회전 카운트다운(≥100m 10m · 30~100m 5m · 10~30m 2m · <10m 1m · 불량 정확도는 보수적)
    const turnOpts = this.adaptiveTurn
      ? (() => {
          const stepM = nextTurnStepM(state.distanceToNextStepM, est.quality)
          return { forceStepM: stepM, minM: stepM }
        })()
      : { forceStepM: NAV_NEXT_TURN_STEP_M, minM: NAV_NEXT_TURN_MIN_M }
    const turn = this.nextTurnDisp.update(state.distanceToNextStepM, est.quality, est.motion, nowMs, {
      minIntervalMs: this.minDisplayIntervalMs,
      ...turnOpts,
      force,
    })
    const phase: ArrivalPhase = state.arrivalPhase ?? (state.arrived ? 'arrived' : state.near ? 'near' : 'approach')
    // v1.0.0(#8) — `여기서 ○○` 2 fix 일관성: 5m 이내 + 정확도 ≤25m 인 fix 가 연속으로 쌓인 횟수
    const accM = typeof est.accuracy === 'number' && Number.isFinite(est.accuracy) ? est.accuracy : null
    if (state.distanceToNextStepM <= MANEUVER_HERE_M && accM != null && accM <= MANEUVER_HERE_MAX_ACC_M && !state.arrived && !state.offRoute) {
      this.hereRun++
    } else {
      this.hereRun = 0
    }
    // v1.1.0(ttcManeuverV1) — TTC(시간 기준) 회전 단계 + 회전 ID 단계 고정. 위치 예측은 절대 쓰지 않는다(추정 위치·유효 속도만)
    let ttcSec: number | null = null
    let ttcStage: TtcStage | null = null
    if (this.ttcManeuver) {
      const profile = args.speedProfile ?? 'WALK'
      const p = speedProfileOf(profile)
      const turnLike = !STRAIGHT_LIKE.has(state.nextManeuver)
      const fresh = this.health !== 'locating' && this.health !== 'delay' && this.health !== 'checking'
      const reliableSignal = fresh && est.quality !== 'poor' && est.quality !== 'hold' && args.speedReliable === true
      const speed = typeof args.speedMps === 'number' && Number.isFinite(args.speedMps) ? args.speedMps : null
      if (!turnLike || state.arrived || state.offRoute) {
        ttcStage = 'straight'
        ttcSec = null
      } else if (!reliableSignal) {
        // 신호 불확실 — 거리 기반 폴백(곧 30m)을 그대로 쓰되, 단계 고정은 초기화한다
        ttcStage = 'uncertain'
        ttcSec = null
      } else if (speed == null || speed < SPEED_STOP_MPS) {
        // 정지·속도 없음 — 거리 기반 폴백(ttcStage null)
        ttcStage = null
        ttcSec = null
      } else {
        const ev = evaluateTtc(state.distanceToNextStepM, speed, p)
        ttcSec = ev.ttcSec
        const key = `${args.routeRevision}:${state.nextStepIndex ?? -1}:${state.nextManeuver}`
        ttcStage = this.ttcLatch.update({ key, raw: ev.stage, ttcSec: ev.ttcSec, profile: p })
      }
    }
    const maneuverPhase = computeManeuverPhase(state, est.quality, this.health, {
      adaptive: this.adaptiveTurn,
      accuracyM: accM,
      hereRun: this.hereRun,
      ttcStage,
    })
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
      headingMode: args.headingMode ?? null,
      headingConfidence: typeof args.headingConfidence === 'number' && Number.isFinite(args.headingConfidence) ? args.headingConfidence : 0,
      maneuver: state.nextManeuver,
      nextStepIndex: state.nextStepIndex,
      maneuverPhase,
      arrival: phase,
      offRoute: state.offRoute,
      offRouteSuspect: state.offRouteSuspect === true,
      offRouteDistanceM: state.offRoute && state.offRouteDistanceM != null && Number.isFinite(state.offRouteDistanceM) ? Math.max(0, state.offRouteDistanceM) : 0,
      nearestPoint: state.offRoute && state.nearestPoint ? { ...state.nearestPoint } : null,
      routeRevision: args.routeRevision,
      displayedDistanceM: rem.shownM,
      displayedRemainingM: rem.shownM,
      displayedNextTurnM: turn.shownM,
      distanceStepM: rem.stepM,
      approx: est.approx,
      paused: est.motion === 'stationary',
      weakGps: est.approx,
      locating: this.health === 'locating',
      locationHealth: this.health,
      lastFixAtMs: this.lastFixAt,
      lastBleSendOkAtMs: this.lastBleSendOkAt,
      updatedAtMs: nowMs,
      category: 'route',
      speedProfile: this.ttcManeuver ? (args.speedProfile ?? 'WALK') : null,
      ttcSec,
      ttcStage,
    }
    Object.freeze(snap)
    this.last = snap
    this.prevQuality = est.quality
    return snap
  }

  /**
   * v0.7.1 F-03 — 위치 수신 상태 전이(delay/checking/locating/live). 표시 거리·도착 상태는 그대로 두고
   * 상태 줄만 바꾼 새 불변 스냅샷을 발행한다. 바뀐 것이 없으면 null.
   */
  setLocationHealth(next: LocationHealth, nowMs: number): NavigationSnapshot | null {
    const prev = this.last
    if (!prev) return null
    if (this.health === next && prev.locationHealth === next) return null
    this.health = next
    if (next !== 'locating') this.recoveredUntilMs = 0
    const snap: NavigationSnapshot = {
      ...prev,
      revision: ++this.rev,
      quality: next === 'locating' ? 'stale' : prev.quality,
      locating: next === 'locating',
      locationHealth: next,
      updatedAtMs: nowMs,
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
    return this.setLocationHealth('locating', nowMs) ?? prev
  }

  isStaleAt(nowMs: number): boolean {
    const prev = this.last
    if (!prev) return false
    const base = this.lastFixAt > 0 ? this.lastFixAt : prev.updatedAtMs
    return nowMs - base >= this.staleMs && !prev.locating
  }
}

export { ARRIVE_ACC_MAX_M }
