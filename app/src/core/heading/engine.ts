/**
 * HeadingEngine — v0.8.1 내비급 방향·헤딩 엔진(순수 TS · SDK 무관).
 *
 *  원시 fix 1건 → `HeadingUpdate` 불변 스냅샷.
 *  ① 최단각 보간 필터(τ 적응 · α≤0.55) — 180° 유턴 고착 0
 *  ② Turn-detector 2-fix 스냅(≥45° · 확산 ≤20° · 5초 내 · 신뢰 fix) — 90°/180° 회전을 2 fix 에 확정
 *  ③ heading 신선도 vs 위치 신선도 분리 — 정지 확정 중 같은 옛 course 반복은 무효(무기한 stale 방지)
 *  ④ 상태 머신 TRACKING / HOLD / NORTH / RECOVERING — HOLD clamp(2.2·medianΔt,4,7)초 ·
 *     NORTH 최소 유지 1.5초 · 정지 확정 15초 후 NORTH · RECOVERING 일관 2회(≤30°)에 TRACKING
 *  ⑤ 보수적 변위 벡터 fallback(기본 OFF · ≥12m 누적 변위 + acc/speed 게이트)
 *
 *  최초 신뢰 heading 은 v0.8.0 처럼 바로 TRACKING 으로 쓴다(앱 시작 직후 방향 지연 없음).
 *  NORTH 로 한 번 해제된 뒤의 재획득은 RECOVERING(방향 확인 중) → 2 fix 일치 → TRACKING.
 */
import { EST_REINIT_GAP_MS, EST_STATIONARY_MS, HEADING_ACC_TRUST_M } from '../../config.ts'
import { headingIsFresh, haversineM } from '../geo.ts'
import { adaptiveAlpha, clampDtSec } from './adaptive-filter.ts'
import { circularLerp, normalizeDeg, shortestAngle } from './circular-math.ts'
import { headingConfidence, isReliableHeading } from './confidence.ts'
import { DisplacementHeading } from './displacement.ts'
import { HeadingModeTracker, holdTimeoutMs, medianOf } from './state-machine.ts'
import { TurnDetector } from './turn-detector.ts'
import {
  COMPASS_ALPHA_MAX,
  COMPASS_ALPHA_MIN,
  COMPASS_TAU_SHARP_S,
  COMPASS_TAU_STRAIGHT_S,
  COMPASS_TAU_TURN_S,
  COMPASS_VALID_MS,
  HEADING_AMBIGUOUS_REVERSAL_DEG,
  HEADING_NORTH_MIN_HOLD_MS,
  HEADING_RECOVER_DELTA_MAX_DEG,
  HEADING_RELIABLE_CONFIDENCE,
  HEADING_STALE_COURSE_EPS_DEG,
  HEADING_STATIONARY_RELEASE_MS,
  HEADING_TURN_THRESHOLD_DEG,
} from '../../config.ts'
import type { CompassObservation, HeadingFix, HeadingMode, HeadingSource, HeadingUpdate } from './types.ts'

/** v0.9.0 — 나침반 관측용 필터 계수(α = clamp(1 − exp(−Δt/τ), 0.1, 0.6)) — 정지 중 회전을 2초 안에 따라간다 */
function compassAlpha(dtMs: number, errorDeg: number): number {
  if (!(dtMs > 0)) return 0
  const tau = errorDeg >= HEADING_TURN_THRESHOLD_DEG ? COMPASS_TAU_SHARP_S : errorDeg >= 15 ? COMPASS_TAU_TURN_S : COMPASS_TAU_STRAIGHT_S
  const a = 1 - Math.exp(-dtMs / 1000 / tau)
  return Math.max(COMPASS_ALPHA_MIN, Math.min(COMPASS_ALPHA_MAX, a))
}

export interface HeadingEngineOptions {
  /** 보수적 변위 벡터 fallback(기본 OFF) */
  displacementEnabled?: boolean
  /** 정지 확정 판정에 쓰는 무이동 시간(기본 EST_STATIONARY_MS=6s) */
  stationaryMs?: number
  /** 장시간 공백 재초기화 기준(기본 EST_REINIT_GAP_MS=20s) */
  reinitGapMs?: number
}

export class HeadingEngine {
  private tracker = new HeadingModeTracker()
  private heading: number | null = null
  private conf = 0
  private initialized = false
  private lastTrustedHeadingAt: number | null = null
  private lastTrustedConf = 0
  private lastHeadingObservedAt: number | null = null
  private lastLocationAt: number | null = null
  private lastMotionEvidenceAt: number | null = null
  private stationarySince: number | null = null
  private lastRawHeading: number | null = null
  private lastRawLat: number | null = null
  private lastRawLon: number | null = null
  private dtHistory: number[] = []
  private turn = new TurnDetector()
  private displacement = new DisplacementHeading()
  private recoverSeed: number | null = null
  private source: HeadingSource | null = null
  private lastStepAt: number | null = null
  private fixSeq = 0
  private revision = 0
  /** v0.9.0 — 나침반 관측 주입 개정(위치 fixSeq 와 분리). 나침반 관측 1건마다 +1 */
  private headingRevision = 0
  /** v0.9.0 — 나침반 관측 유효 기간 끝(ms). 이 시각 전에는 정지 15초 NORTH 해제를 유예한다 */
  private compassValidUntil = -Infinity
  /** v0.9.0 — 마지막 나침반 관측의 source(gnss→compass 전환 감지용) */
  private lastCompassSource: HeadingSource | null = null
  private readonly displacementEnabled: boolean
  private readonly stationaryMs: number
  private readonly reinitGapMs: number
  private lastUpdate: HeadingUpdate | null = null

  constructor(opts: HeadingEngineOptions = {}) {
    this.displacementEnabled = opts.displacementEnabled === true
    this.stationaryMs = opts.stationaryMs ?? EST_STATIONARY_MS
    this.reinitGapMs = opts.reinitGapMs ?? EST_REINIT_GAP_MS
  }

  reset(): void {
    this.tracker.reset()
    this.heading = null
    this.conf = 0
    this.initialized = false
    this.lastTrustedHeadingAt = null
    this.lastTrustedConf = 0
    this.lastHeadingObservedAt = null
    this.lastLocationAt = null
    this.lastMotionEvidenceAt = null
    this.stationarySince = null
    this.lastRawHeading = null
    this.lastRawLat = null
    this.lastRawLon = null
    this.dtHistory = []
    this.turn.reset()
    this.displacement.reset()
    this.recoverSeed = null
    this.source = null
    this.lastStepAt = null
    this.fixSeq = 0
    this.revision = 0
    this.headingRevision = 0
    this.compassValidUntil = -Infinity
    this.lastCompassSource = null
    this.lastUpdate = null
  }

  /** v0.9.0 — 나침반 관측 주입 개정(locationSeq 대신 별도 headingRevision) */
  get compassHeadingRevision(): number {
    return this.headingRevision
  }

  /** v0.9.0 — 이 시각에 나침반 관측이 유효한가(유효 동안 정지 15초 NORTH 해제를 유예) */
  compassActiveAt(nowMs: number): boolean {
    return nowMs < this.compassValidUntil
  }

  get mode(): HeadingMode {
    return this.tracker.mode
  }

  /** 표시 가능한 방향 — TRACKING/HOLD 만 값이 있고 NORTH/RECOVERING 은 null(north-up) */
  get headingDeg(): number | null {
    const m = this.tracker.mode
    return m === 'tracking' || m === 'hold' ? this.heading : null
  }

  get confidence(): number {
    const m = this.tracker.mode
    if (m === 'north' || m === 'recovering') return 0
    if (m === 'hold') return this.holdDecayedConfidence()
    return this.conf
  }

  get lastTrustedAt(): number | null {
    return this.lastTrustedHeadingAt
  }

  get stationaryStart(): number | null {
    return this.stationarySince
  }

  get snapshot(): HeadingUpdate | null {
    return this.lastUpdate
  }

  private medianDt(): number | null {
    return medianOf(this.dtHistory)
  }

  private holdTimeout(): number {
    return holdTimeoutMs(this.medianDt())
  }

  /** HOLD 유지 마감 시각 — 마지막 신뢰 heading + HOLD 최대 유지(정지 중이면 정지 확정 +15초까지 연장) */
  private holdDeadline(): number {
    const base = (this.lastTrustedHeadingAt ?? this.lastHeadingObservedAt ?? this.lastLocationAt ?? 0) + this.holdTimeout()
    const stationary = this.stationarySince != null ? this.stationarySince + HEADING_STATIONARY_RELEASE_MS : -Infinity
    return Math.max(base, stationary)
  }

  private holdDecayedConfidence(): number {
    if (this.lastTrustedHeadingAt == null) return 0
    const span = Math.max(1, this.holdTimeout())
    const elapsed = Math.max(0, (this.lastUpdateNow ?? this.lastTrustedHeadingAt) - this.lastTrustedHeadingAt)
    return Math.max(0, this.lastTrustedConf * (1 - elapsed / span))
  }

  private lastUpdateNow = 0

  private enterNorth(nowMs: number): boolean {
    const changed = this.tracker.set('north', nowMs)
    this.heading = null
    this.recoverSeed = null
    this.turn.reset()
    this.conf = 0
    return changed
  }

  private snapshotOf(
    prevMode: HeadingMode,
    nowMs: number,
    extra: { snapped?: boolean; snapKind?: 'turn' | 'reversal' | null } = {},
  ): HeadingUpdate {
    const modeChanged = prevMode !== this.tracker.mode
    this.revision++
    const out: HeadingUpdate = Object.freeze({
      headingDeg: this.headingDeg,
      mode: this.tracker.mode,
      confidence: Math.round(this.confidence * 1000) / 1000,
      snapped: extra.snapped === true,
      snapKind: extra.snapKind ?? null,
      modeChanged,
      source: this.headingDeg != null ? this.source : null,
      lastTrustedHeadingAt: this.lastTrustedHeadingAt,
      lastHeadingObservedAt: this.lastHeadingObservedAt,
      lastLocationAt: this.lastLocationAt,
      lastMotionEvidenceAt: this.lastMotionEvidenceAt,
      stationarySince: this.stationarySince,
      headingModeSince: Number.isFinite(this.tracker.since) ? this.tracker.since : (this.lastLocationAt ?? 0),
      fixSeq: this.fixSeq,
      revision: this.revision,
      headingRevision: this.headingRevision,
    })
    this.lastUpdate = out
    return out
  }

  /** fix 1건 처리 → 불변 스냅샷 */
  update(fix: HeadingFix, nowMs: number): HeadingUpdate {
    this.fixSeq++
    this.lastUpdateNow = nowMs
    const prevMode = this.tracker.mode
    const prevShown = this.headingDeg != null

    // ── ① fix 간격 이력 · 위치 신선도 (긴 공백 >5초는 간격 표본에서 뺀다 — clamps 가 흔들리지 않게)
    if (this.lastLocationAt != null) {
      const dt = nowMs - this.lastLocationAt
      if (dt > 0 && dt <= 5000) {
        this.dtHistory.push(dt)
        if (this.dtHistory.length > 5) this.dtHistory.shift()
      }
    }
    this.lastLocationAt = nowMs

    // ── ② 이동 근거(motion) · 정지 확정
    const hasPos = typeof fix.lat === 'number' && typeof fix.lon === 'number' && Number.isFinite(fix.lat) && Number.isFinite(fix.lon)
    const moved =
      hasPos && this.lastRawLat != null && this.lastRawLon != null
        ? haversineM(this.lastRawLat, this.lastRawLon, fix.lat as number, fix.lon as number)
        : null
    const speed = typeof fix.speed === 'number' && Number.isFinite(fix.speed) ? (fix.speed as number) : null
    const speedEvidence = speed != null && speed >= 0.5
    const movedEvidence = moved != null && moved >= 1.5
    if (speedEvidence || movedEvidence) this.lastMotionEvidenceAt = nowMs
    const motion = fix.motion ?? 'unknown'
    const noMotionMs = this.lastMotionEvidenceAt != null ? nowMs - this.lastMotionEvidenceAt : 0
    const stationaryConfirmed =
      motion === 'stationary' || (motion === 'unknown' && this.lastMotionEvidenceAt != null && noMotionMs >= this.stationaryMs)
    if (stationaryConfirmed) {
      if (this.stationarySince == null) this.stationarySince = nowMs
    } else if (motion === 'moving' || movedEvidence || speedEvidence) {
      this.stationarySince = null
    }

    // ── ③ heading 관측 — 신선도(위치 timestamp 기준) · 정지 중 반복 course 무효
    const rawValid =
      typeof fix.heading === 'number' && Number.isFinite(fix.heading) && fix.heading >= 0 && fix.heading <= 360
    const raw = rawValid ? normalizeDeg(fix.heading as number) : null
    const fresh = raw != null && headingIsFresh({ heading: raw, timestamp: fix.timestamp ?? null }, nowMs)
    const sameCourse =
      raw != null && this.lastRawHeading != null && Math.abs(shortestAngle(raw - this.lastRawHeading)) <= HEADING_STALE_COURSE_EPS_DEG
    const staleCourse = raw != null && sameCourse && stationaryConfirmed
    if (raw != null) this.lastRawHeading = raw
    if (hasPos) {
      this.lastRawLat = fix.lat as number
      this.lastRawLon = fix.lon as number
    }
    const observed = raw != null && fresh
    if (observed && !staleCourse) this.lastHeadingObservedAt = nowMs

    let candidate: number | null = observed && !staleCourse ? raw : null
    let candidateConf = candidate != null
      ? headingConfidence({ accuracy: fix.accuracy, quality: fix.quality, motion, speed })
      : 0
    let candidateSource: HeadingSource = 'gnss'

    // ── ④ 보수적 변위 보조(기본 OFF) — GNSS heading 결측 + NORTH/HOLD 일 때만
    if (this.displacementEnabled && hasPos) {
      const disp = this.displacement.update({ lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, speed }, nowMs, this.heading)
      if (candidate == null && disp != null && this.tracker.mode !== 'tracking') {
        candidate = disp
        candidateConf = 0.7
        candidateSource = 'displacement'
      }
    }

    // ── ⑤ 정지 확정 15초 → 방향 해제(NORTH) — v0.9.0: 나침반 관측이 유효한 동안만 유예
    if (
      !this.compassActiveAt(nowMs) &&
      (this.tracker.mode === 'tracking' || this.tracker.mode === 'hold') &&
      this.stationarySince != null &&
      nowMs - this.stationarySince >= HEADING_STATIONARY_RELEASE_MS
    ) {
      this.enterNorth(nowMs)
    }

    let snapped = false
    let snapKind: 'turn' | 'reversal' | null = null

    // ── ⑥ 상태별 처리
    if (candidate == null) {
      // v0.9.0 — 나침반 융합이 방향을 맡는 동안에는 GNSS 관측 결측이 정상(가중치 0) → HOLD/NORTH 로 내리지 않는다
      if (!this.compassActiveAt(nowMs)) this.handleMissing(nowMs)
    } else if (this.tracker.mode === 'north') {
      this.handleNorth(candidate, candidateConf, nowMs, candidateSource)
    } else if (this.tracker.mode === 'recovering') {
      this.handleRecovering(candidate, candidateConf, nowMs, candidateSource)
    } else {
      const res = this.handleTracking(candidate, candidateConf, nowMs, candidateSource)
      snapped = res.snapped
      snapKind = res.snapKind
    }

    // 최초 NORTH(아직 방향 없음) → TRACKING 전환은 "기준 전환" 이벤트
    const shownChanged = prevShown !== (this.headingDeg != null)
    void shownChanged
    return this.snapshotOf(prevMode, nowMs, { snapped, snapKind })
  }

  /** 시간만 흐른 경우의 상태 만료 적용 — 새 fix 없이도 HOLD/NORTH · 정지 15초 해제를 반영한다 */
  tick(nowMs: number): HeadingUpdate | null {
    const prevMode = this.tracker.mode
    const prevShown = this.headingDeg != null
    this.lastUpdateNow = nowMs
    let changed = false
    const mode = this.tracker.mode
    const compassHeld = this.compassActiveAt(nowMs)
    if (mode === 'tracking' || mode === 'hold') {
      if (!compassHeld && this.stationarySince != null && nowMs - this.stationarySince >= HEADING_STATIONARY_RELEASE_MS) {
        changed = this.enterNorth(nowMs) || changed
      } else if (!compassHeld && this.lastLocationAt != null && nowMs - this.lastLocationAt >= this.holdTimeout()) {
        if (mode === 'tracking') {
          this.tracker.set('hold', nowMs)
          changed = true
        }
      }
      if (!compassHeld && this.tracker.mode === 'hold' && nowMs >= this.holdDeadline()) {
        changed = this.enterNorth(nowMs) || changed
      }
    }
    const shownChanged = prevShown !== (this.headingDeg != null)
    if (!changed && !shownChanged && prevMode === this.tracker.mode) return null
    return this.snapshotOf(prevMode, nowMs)
  }

  /**
   * v0.9.0 — 나침반 융합 관측 1건 주입(위치 fix 와 무관 · fixSeq/lastLocationAt 불변 · headingRevision++).
   *  - 원시 fix.heading 은 건드리지 않는다. 정지·저속에서 융합 계층이 정규화·게이트한 방향만 들어온다.
   *  - 정지 15초 NORTH 해제는 이 관측이 유효한 동안 유예된다(관측마다 유효 기간 연장).
   *  - 정지 중 회전: 나침반 전용 짧은 τ 필터 + 기존 turn-detector(2-관측 일치 ≥45° → 스냅)로 2초 안에 따라간다.
   */
  updateCompass(obs: CompassObservation, nowMs: number): HeadingUpdate {
    this.lastUpdateNow = nowMs
    const prevMode = this.tracker.mode
    this.headingRevision++
    const candidate = normalizeDeg(obs.headingDeg)
    const conf = Math.max(0, Math.min(1, Number.isFinite(obs.confidence) ? obs.confidence : 0))
    const source: HeadingSource = obs.source === 'fused' ? 'fused' : 'compass'
    if (!Number.isFinite(obs.headingDeg) || conf < 0.5) {
      // 신뢰할 수 없는 관측 — 유효 기간을 연장하지 않는다
      return this.snapshotOf(prevMode, nowMs)
    }
    this.compassValidUntil = nowMs + COMPASS_VALID_MS
    if (this.lastCompassSource !== source) {
      this.turn.reset()
      this.lastCompassSource = source
    }

    // NORTH(초기·해제 뒤) / RECOVERING — NORTH 최소 유지 1.5초만 지나면 나침반 관측으로 즉시 TRACKING
    if (this.tracker.mode === 'north' || this.tracker.mode === 'recovering') {
      if (this.tracker.mode === 'north' && !this.tracker.northMinHoldElapsed(nowMs) && this.initialized) {
        return this.snapshotOf(prevMode, nowMs)
      }
      this.heading = candidate
      this.conf = conf
      this.lastTrustedConf = conf
      this.lastTrustedHeadingAt = nowMs
      this.lastStepAt = nowMs
      this.initialized = true
      this.source = source
      this.turn.reset()
      this.tracker.set('tracking', nowMs)
      return this.snapshotOf(prevMode, nowMs)
    }

    // TRACKING / HOLD
    if (this.heading == null) {
      this.heading = candidate
      this.conf = conf
      this.lastTrustedConf = conf
      this.lastTrustedHeadingAt = nowMs
      this.lastStepAt = nowMs
      this.initialized = true
      this.source = source
      this.turn.reset()
      this.tracker.set('tracking', nowMs)
      return this.snapshotOf(prevMode, nowMs)
    }

    const reliable = conf >= HEADING_RELIABLE_CONFIDENCE
    // 대기 중인 급회전 후보와 일치하는 관측 → 즉시 스냅(α=1)
    if (reliable && this.turn.pending && this.turn.matches(candidate, nowMs)) {
      const res = this.turn.observe(candidate, nowMs)
      if (res.snapDeg != null) {
        this.heading = res.snapDeg
        this.conf = conf
        this.lastTrustedConf = conf
        this.lastTrustedHeadingAt = nowMs
        this.lastStepAt = nowMs
        this.source = source
        this.tracker.set('tracking', nowMs)
        return this.snapshotOf(prevMode, nowMs, { snapped: true, snapKind: res.reversal ? 'reversal' : 'turn' })
      }
    }

    const dtMs = Math.max(0, nowMs - (this.lastStepAt ?? nowMs))
    const delta = shortestAngle(candidate - this.heading)
    const error = Math.abs(delta)

    if (error >= HEADING_TURN_THRESHOLD_DEG) {
      if (!reliable) {
        this.turn.reset()
        return this.snapshotOf(prevMode, nowMs)
      }
      const reversal = error >= HEADING_AMBIGUOUS_REVERSAL_DEG
      this.turn.observe(candidate, nowMs, { reversal })
      this.lastTrustedHeadingAt = nowMs
      this.lastTrustedConf = conf
      if (reversal) {
        // 180° 모호 — 첫 관측에서 임의의 중간 방향을 만들지 않는다(다음 일치 관측에서 스냅)
        this.conf = conf
        return this.snapshotOf(prevMode, nowMs)
      }
      const alpha = compassAlpha(dtMs, error)
      this.heading = circularLerp(this.heading, alpha, delta)
      this.conf = conf
      this.lastStepAt = nowMs
      this.source = source
      this.tracker.set('tracking', nowMs)
      return this.snapshotOf(prevMode, nowMs)
    }

    // 45° 미만 — turn 후보 폐기 · 나침반 전용 τ 필터
    this.turn.reset()
    const alpha = compassAlpha(dtMs, error)
    this.heading = circularLerp(this.heading, alpha, delta)
    this.conf = conf
    this.lastTrustedConf = conf
    this.lastTrustedHeadingAt = nowMs
    this.lastStepAt = nowMs
    this.source = source
    this.tracker.set('tracking', nowMs)
    return this.snapshotOf(prevMode, nowMs)
  }

  /**
   * v0.9.0 — 나침반 관측 무효화(화면 꺼짐·주머니·간섭 쿨다운·토글 OFF·센서 중단).
   * 유예하던 정지 15초 NORTH 해제·HOLD 만료를 즉시 기존 GNSS 상태로 적용한다.
   */
  endCompass(nowMs: number): HeadingUpdate | null {
    this.compassValidUntil = -Infinity
    this.lastUpdateNow = nowMs
    const prevMode = this.tracker.mode
    const prevShown = this.headingDeg != null
    let changed = false
    const mode = this.tracker.mode
    if (mode === 'tracking' || mode === 'hold') {
      if (this.stationarySince != null && nowMs - this.stationarySince >= HEADING_STATIONARY_RELEASE_MS) {
        changed = this.enterNorth(nowMs) || changed
      } else if (this.tracker.mode === 'hold' && nowMs >= this.holdDeadline()) {
        changed = this.enterNorth(nowMs) || changed
      }
    }
    // 나침반에서 파생된 방향 기준은 무효화 순간 GNSS 기준으로 되돌린다(유효 기간이 지나면 compassBasisActive 도 false)
    if (this.source === 'compass' || this.source === 'fused') {
      this.source = 'gnss'
      if (this.headingDeg != null) changed = true
    }
    const shownChanged = prevShown !== (this.headingDeg != null)
    if (!changed && !shownChanged && prevMode === this.tracker.mode) return null
    return this.snapshotOf(prevMode, nowMs)
  }

  private handleMissing(nowMs: number): void {
    const mode = this.tracker.mode
    if (mode === 'recovering') {
      // 재결측 → NORTH
      this.enterNorth(nowMs)
      return
    }
    if (mode === 'tracking' || mode === 'hold') {
      if (nowMs >= this.holdDeadline()) {
        this.enterNorth(nowMs)
        return
      }
      if (mode !== 'hold') {
        this.tracker.set('hold', nowMs)
      }
    }
  }

  private handleNorth(candidate: number, conf: number, nowMs: number, source: HeadingSource): void {
    // NORTH 최소 유지 1.5초 — ◎↔▲ 깜빡임 방지 (초기 NORTH 는 since=-Infinity 라 막지 않는다)
    if (nowMs - this.tracker.since < HEADING_NORTH_MIN_HOLD_MS) return
    if (conf < 0.5) return
    if (!this.initialized) {
      // 최초 획득 — 첫 신뢰 heading 을 바로 사용(v0.8.0 동작 유지)
      this.heading = candidate
      this.conf = conf
      this.lastTrustedConf = conf
      this.lastTrustedHeadingAt = nowMs
      this.lastStepAt = nowMs
      this.initialized = true
      this.turn.reset()
      this.source = source
      this.tracker.set('tracking', nowMs)
      return
    }
    // 재획득 — RECOVERING(방향 확인 중) → 다음 일관 fix 에서 TRACKING
    this.tracker.set('recovering', nowMs)
    this.recoverSeed = candidate
    this.heading = null
    this.conf = 0
  }

  private handleRecovering(candidate: number, conf: number, nowMs: number, source: HeadingSource): void {
    if (conf < 0.5 || this.recoverSeed == null) {
      this.enterNorth(nowMs)
      return
    }
    if (Math.abs(shortestAngle(candidate - this.recoverSeed)) <= HEADING_RECOVER_DELTA_MAX_DEG) {
      // 일관 2회 → TRACKING
      this.recoverSeed = null
      this.heading = candidate
      this.conf = conf
      this.lastTrustedConf = conf
      this.lastTrustedHeadingAt = nowMs
      this.lastStepAt = nowMs
      this.initialized = true
      this.source = source
      this.turn.reset()
      this.tracker.set('tracking', nowMs)
      return
    }
    // 불일치 → NORTH (다음 신뢰 관측부터 다시 2-fix)
    this.enterNorth(nowMs)
  }

  private handleTracking(
    candidate: number,
    conf: number,
    nowMs: number,
    source: HeadingSource,
  ): { snapped: boolean; snapKind: 'turn' | 'reversal' | null } {
    const none = { snapped: false, snapKind: null as 'turn' | 'reversal' | null }
    if (this.heading == null) {
      this.heading = candidate
      this.conf = conf
      this.lastTrustedConf = conf
      this.lastTrustedHeadingAt = nowMs
      this.lastStepAt = nowMs
      this.initialized = true
      this.source = source
      this.tracker.set('tracking', nowMs)
      return none
    }
    if (this.tracker.mode === 'hold' && conf < 0.5) return none

    // 장시간 공백(≥20s) 뒤 첫 관측 — 재초기화 seed(α=1). 위치 추정기의 EST_REINIT_GAP_MS 와 같은 정책
    if (this.lastTrustedHeadingAt != null && nowMs - this.lastTrustedHeadingAt >= this.reinitGapMs && conf >= 0.5) {
      const delta = shortestAngle(candidate - this.heading)
      this.heading = candidate
      this.conf = conf
      this.lastTrustedConf = conf
      this.lastTrustedHeadingAt = nowMs
      this.lastStepAt = nowMs
      this.source = source
      this.turn.reset()
      this.tracker.set('tracking', nowMs)
      return Math.abs(delta) >= HEADING_TURN_THRESHOLD_DEG ? { snapped: true, snapKind: 'turn' } : none
    }

    const reliable = conf >= HEADING_RELIABLE_CONFIDENCE && isReliableHeading(conf, null) === true

    // 대기 중인 급회전 후보와 일치하는 신뢰 관측 → 즉시 스냅(α=1)
    if (reliable && this.turn.pending && this.turn.matches(candidate, nowMs)) {
      const res = this.turn.observe(candidate, nowMs)
      if (res.snapDeg != null) {
        this.heading = res.snapDeg
        this.conf = conf
        this.lastTrustedConf = conf
        this.lastTrustedHeadingAt = nowMs
        this.lastStepAt = nowMs
        this.source = source
        this.tracker.set('tracking', nowMs)
        return { snapped: true, snapKind: res.reversal ? 'reversal' : 'turn' }
      }
    }

    const dtSec = clampDtSec((nowMs - (this.lastStepAt ?? nowMs - 1000)) / 1000)
    const delta = shortestAngle(candidate - this.heading)
    const error = Math.abs(delta)

    if (error >= HEADING_TURN_THRESHOLD_DEG) {
      if (!reliable) {
        // 신뢰도 <0.65 의 ≥45° 급점프는 이상치 — 버리고 기존 방향 유지
        this.turn.reset()
        return none
      }
      const reversal = error >= HEADING_AMBIGUOUS_REVERSAL_DEG
      this.turn.observe(candidate, nowMs, { reversal })
      this.lastTrustedHeadingAt = nowMs
      this.lastTrustedConf = conf
      if (reversal) {
        // 180° 모호 — 첫 관측에서 임의의 중간 방향을 만들지 않는다(기존 방향 유지, 다음 일치 관측에서 스냅)
        this.conf = conf
        return none
      }
      // 급회전 후보 첫 관측 — 빠른 필터(τ 0.7 · α≤0.55)
      const { alpha } = adaptiveAlpha(dtSec, error, 1)
      this.heading = circularLerp(this.heading, alpha, delta)
      this.conf = conf
      this.lastStepAt = nowMs
      this.source = source
      this.tracker.set('tracking', nowMs)
      return none
    }

    // 45° 미만 — turn 후보 폐기 · τ 적응 필터(α≤0.55)
    this.turn.reset()
    const factor = reliable ? 1 : 0.5
    const { alpha } = adaptiveAlpha(dtSec, error, factor)
    this.heading = circularLerp(this.heading, alpha, delta)
    this.conf = reliable ? conf : conf * 0.7
    if (conf >= 0.5) {
      this.lastTrustedHeadingAt = nowMs
      this.lastTrustedConf = conf
    }
    this.lastStepAt = nowMs
    this.source = source
    this.tracker.set('tracking', nowMs)
    return none
  }
}

export { HEADING_ACC_TRUST_M }
