/**
 * v1.2.0 → v1.4.0 — G2 FlowDepth Adaptive 상태 머신 · 약도 밀도 계산 (순수 모듈).
 *
 *  - 상태: OVERVIEW(정지 둘러보기) · WALK(일반 보행) · PRECISION(정확한 평면 E) · RUN(달리기) · FALLBACK(원출력).
 *  - 렌더링: OVERVIEW·WALK → F2(원근 + 수직 [WC] 핀 + 블록 ≤3) · PRECISION → E(평면 E-70 + 수직 핀 + 테이퍼 리본)
 *    · RUN → 평면 E-70(기존 렌더러 원출력 · 큰 방향 화살표는 v1.1.0 runUiV1 다이얼) · FALLBACK → v1.1.3 renderSketchGray4 원출력.
 *  - 전환 애니메이션 금지 · 추가 BLE 프레임 0 — 다음 예약 약도 프레임이 새 모드를 그린다.
 *  - 히스테리시스(v1.4.0 FlowDepth Adaptive 2.0 · flowDepthPrecisionEntryV2):
 *      OVERVIEW 진입 ≤0.35 m/s 5초 · 해제 >0.65 m/s 2초
 *      PRECISION 진입 다음 회전 ≤20m 또는 신뢰 가능한 TTC ≤8초 / 복잡한 골목(밀도 ≥12/100m 가 3초 지속) / 빠른 걸음 ≥1.9 m/s 가 2초 지속
 *      PRECISION 해제 다음 회전 >30m(또는 없음) · 골목 밀도 ≤9/100m · <1.6 m/s 5초 (모두 충족 + 최소 체류)
 *      RUN 진입 ≥2.5 m/s 2초 · 해제 <2.1 m/s 5초 (유지)
 *      최소 체류 — v1.3.2(flowDepthHysteresis) 8초 비대칭 · 이탈 배너 해제 뒤 정상 상태 5초 유예 유지. 롤백은 3초(v1.2.0).
 *  - 롤백: `flowDepthV2=false`(마스터) 또는 `flowDepthPrecisionEntryV2=false` → v1.3.3 기준(회전 ≤30m/>40m · 골목 ≥8/≤6 즉시 · 빠른 걸음 ≥1.9 즉시).
 *  - 속도 표본이 없거나 저신뢰(null)면 속도 타이머를 동결한다(거짓 전환 금지 · 회전 거리 조건은 계속 평가).
 *  - v1.2.0 롤백: `flowDepthAdaptive=false` → 항상 FALLBACK. `automaticModeSwitch=false` → 항상 WALK(F2).
 */
import {
  FLOW_DEPTH_ALLEY_DENSITY_ENTER,
  FLOW_DEPTH_ALLEY_DENSITY_EXIT,
  FLOW_DEPTH_ALLEY_ENTER_HOLD_MS,
  FLOW_DEPTH_BANNER_RELEASE_GRACE_MS,
  FLOW_DEPTH_FAST_ENTER_HOLD_MS,
  FLOW_DEPTH_FAST_ENTER_MPS,
  FLOW_DEPTH_FAST_RELEASE_HOLD_MS,
  FLOW_DEPTH_FAST_RELEASE_MPS,
  FLOW_DEPTH_MIN_DWELL_MS,
  FLOW_DEPTH_PRECISION_TTC_SEC,
  FLOW_DEPTH_PRECISION_TURN_M,
  LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER,
  LEGACY_FLOW_DEPTH_ALLEY_DENSITY_EXIT,
  LEGACY_FLOW_DEPTH_MIN_DWELL_MS,
  LEGACY_FLOW_DEPTH_PRECISION_TURN_M,
  LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M,
  FLOW_DEPTH_PRECISION_TURN_RELEASE_M,
  FLOW_DEPTH_RUN_ENTER_HOLD_MS,
  FLOW_DEPTH_RUN_ENTER_MPS,
  FLOW_DEPTH_RUN_RELEASE_HOLD_MS,
  FLOW_DEPTH_RUN_RELEASE_MPS,
  FLOW_DEPTH_STOP_HOLD_MS,
  FLOW_DEPTH_STOP_MPS,
  FLOW_DEPTH_STOP_RELEASE_HOLD_MS,
  FLOW_DEPTH_STOP_RELEASE_MPS,
} from '../../config.ts'
import type { SketchModel } from '../roads.ts'

export type FlowDepthMode = 'OVERVIEW' | 'WALK' | 'PRECISION' | 'RUN' | 'FALLBACK'
export type FlowDepthRendererKind = 'ORIGINAL' | 'E' | 'F2'

export interface FlowDepthFlagSubset {
  flowDepthAdaptive?: boolean
  perspectiveProjection?: boolean
  verticalWCBeacon?: boolean
  selectiveExtrusion?: boolean
  automaticModeSwitch?: boolean
  /** v1.4.0 최상위 마스터 — false 면 아래 항목 전부 v1.3.3 값/동작으로 롤백 */
  flowDepthV2?: boolean
  /** v1.4.0 후보 A 투영(k=0.50·ty=8) — false 면 v1.3.3(k=0.40·ty=12) */
  flowDepthTiltV2?: boolean
  /** v1.4.0 블록 상단 압축 하한 V≥0.80 — false 면 v1.3.3 V≥0.85 */
  flowDepthBlockV2?: boolean
  /** v1.4.0 PRECISION 진입 완화(20m/TTC 8s · 골목 12+3초 · 빠른 걸음 2초) — false 면 v1.3.3(30m/8/즉시) */
  flowDepthPrecisionEntryV2?: boolean
  /** v1.4.0 첫 화면 INITIALIZING 준비 상태 — false 면 v1.3.3 첫 프레임 dots */
  flowDepthInitialReadyV2?: boolean
  /** v1.4.0 짧은 모드 배지 + 폰 토글 명칭 — false 면 v1.3.3 배지 없음 */
  flowDepthModeBadgeV2?: boolean
}

/** v1.4.0 — 마스터 스위치(기본 ON: 플래그 미지정은 DEFAULT_FEATURE_FLAGS 와 같은 기본값으로 본다) */
export function flowDepthV2Enabled(flags: FlowDepthFlagSubset = {}): boolean {
  return flags.flowDepthV2 !== false
}
/** v1.4.0 후보 A 투영(k=0.50·ty=8) 활성 */
export function flowDepthTiltV2Enabled(flags: FlowDepthFlagSubset = {}): boolean {
  return flowDepthV2Enabled(flags) && flags.flowDepthTiltV2 !== false
}
/** v1.4.0 블록 상단 압축 하한 V≥0.80 활성 */
export function flowDepthBlockV2Enabled(flags: FlowDepthFlagSubset = {}): boolean {
  return flowDepthV2Enabled(flags) && flags.flowDepthBlockV2 !== false
}
/** v1.4.0 PRECISION 진입 완화 활성 */
export function flowDepthPrecisionEntryV2Enabled(flags: FlowDepthFlagSubset = {}): boolean {
  return flowDepthV2Enabled(flags) && flags.flowDepthPrecisionEntryV2 !== false
}
/** v1.4.0 첫 화면 준비 상태(INITIALIZING) 활성 */
export function flowDepthInitialReadyV2Enabled(flags: FlowDepthFlagSubset = {}): boolean {
  return flowDepthV2Enabled(flags) && flags.flowDepthInitialReadyV2 !== false
}
/** v1.4.0 짧은 모드 배지 활성 */
export function flowDepthModeBadgeV2Enabled(flags: FlowDepthFlagSubset = {}): boolean {
  return flowDepthV2Enabled(flags) && flags.flowDepthModeBadgeV2 !== false
}

export interface FlowDepthInput {
  nowMs: number
  /** 유효 이동 속도(m/s) — null 이면 속도 표본 없음/저신뢰(속도 타이머 동결) */
  speedMps: number | null
  /** 다음 회전까지 거리(m). 직선 안내·회전 없음이면 null */
  distanceToNextTurnM?: number | null
  /** 도로·골목 밀도(100m 당 개수) — alleyDensityPer100m() */
  alleyDensity?: number | null
  /** v1.3.2(flowDepthHysteresis) — 경로 이탈 배너가 떠 있는가(배너 중 E 강제 · 해제 뒤 정상 상태 5초 유예) */
  banner?: boolean
  /** v1.4.0 — 다음 회전까지 신뢰 가능한 TTC(초). speedMps 가 null 이면 무시한다 */
  ttcSec?: number | null
}

type ModelDensity = Pick<SketchModel, 'mode' | 'spanM' | 'lines'> & {
  detail?: { minor?: ReadonlyArray<unknown> } | null
}

/**
 * 복잡한 골목 판정용 도로·골목 밀도 — 화면 폭(spanM) 100m 당 도로선 + 골목 선 개수.
 *  · 예: 야간 복잡 골목 씬(150m · 간선 4 + 골목 11) = 10.0 → PRECISION(≥8) · 도보 씬(250m · 8+6) = 5.6 → WALK.
 *  · 점 약도(dots)는 0 — 도로 데이터가 없으니 골목 판정 없음.
 */
export function alleyDensityPer100m(model: ModelDensity | null | undefined): number {
  if (!model || model.mode !== 'roads') return 0
  const span = typeof model.spanM === 'number' && Number.isFinite(model.spanM) && model.spanM > 0 ? model.spanM : 0
  if (!(span > 0)) return 0
  const roads = Array.isArray(model.lines) ? model.lines.length : 0
  const minor = Array.isArray(model.detail?.minor) ? model.detail!.minor!.length : 0
  return ((roads + minor) * 100) / span
}

/** 상태 → 렌더러 종류(최상위·하위 플래그 반영). 플래그 OFF 면 v1.1.3 원출력(ORIGINAL) */
export function flowDepthRendererKind(mode: FlowDepthMode, flags: FlowDepthFlagSubset = {}): FlowDepthRendererKind {
  if (flags.flowDepthAdaptive === false) return 'ORIGINAL'
  if (mode === 'FALLBACK' || mode === 'RUN') return 'ORIGINAL'
  if (mode === 'PRECISION') return 'E'
  if (flags.perspectiveProjection === false) return 'E'
  return 'F2'
}

/** 자동 전환 롤백(automaticModeSwitch=false)을 반영한 실제 렌더 모드 */
export function resolveFlowDepthMode(mode: FlowDepthMode, flags: FlowDepthFlagSubset = {}): FlowDepthMode {
  if (flags.flowDepthAdaptive === false) return 'FALLBACK'
  if (flags.automaticModeSwitch === false) return mode === 'FALLBACK' ? 'FALLBACK' : 'WALK'
  return mode
}

function advance(since: number | null, cond: boolean, now: number): number | null {
  if (!cond) return null
  return since == null ? now : since
}

export interface FlowDepthMachineOpts {
  enabled?: boolean
  initialMode?: Exclude<FlowDepthMode, 'FALLBACK'>
  /** v1.3.2(flowDepthHysteresis · sketchStabilityV2) — 비대칭 최소 체류 8초 + 이탈 배너 해제 5초 유예. false(기본) → v1.3.1(3초 · 유예 없음) */
  hysteresisV2?: boolean
  /** 최소 체류(ms) — 미지정 시 hysteresisV2 ? FLOW_DEPTH_MIN_DWELL_MS(8,000) : LEGACY(3,000) */
  minDwellMs?: number
  /** 이탈 배너 해제 뒤 정상 상태 연속 유예(ms) — 기본 FLOW_DEPTH_BANNER_RELEASE_GRACE_MS(5,000) */
  bannerGraceMs?: number
  /** v1.4.0 — PRECISION 진입 완화(회전 20m/TTC 8s · 골목 12+3초 지속 · 빠른 걸음 2초 지속). 기본 false(직접 생성은 v1.3.3 기준 유지 — 플러그인은 flowDepthPrecisionEntryV2 를 넘긴다) */
  flowDepthV2?: boolean
}

export class FlowDepthModeMachine {
  private enabled: boolean
  private _mode: FlowDepthMode
  private lastChangeAt = Number.NEGATIVE_INFINITY
  private stopSince: number | null = null
  private moveSince: number | null = null
  private fastSince: number | null = null
  private fastBelowSince: number | null = null
  private runSince: number | null = null
  private runBelowSince: number | null = null
  /** v1.4.0 — 골목 밀도 ≥12 가 3초 지속되는지 재는 타이머 */
  private alleySince: number | null = null
  private readonly v2: boolean
  /** v1.3.2(flowDepthHysteresis) */
  private readonly hysteresisV2: boolean
  private readonly minDwellMs: number
  private readonly bannerGraceMs: number
  private bannerActive = false
  private bannerClearedAt: number | null = null
  private normalSince: number | null = null

  constructor(opts: FlowDepthMachineOpts = {}) {
    const on = opts.enabled !== false
    this.enabled = on
    this._mode = on ? opts.initialMode ?? 'WALK' : 'FALLBACK'
    this.hysteresisV2 = opts.hysteresisV2 === true
    this.v2 = opts.flowDepthV2 === true
    this.minDwellMs =
      typeof opts.minDwellMs === 'number' && Number.isFinite(opts.minDwellMs) && opts.minDwellMs >= 0
        ? opts.minDwellMs
        : this.hysteresisV2
          ? FLOW_DEPTH_MIN_DWELL_MS
          : LEGACY_FLOW_DEPTH_MIN_DWELL_MS
    this.bannerGraceMs =
      typeof opts.bannerGraceMs === 'number' && Number.isFinite(opts.bannerGraceMs) && opts.bannerGraceMs >= 0
        ? opts.bannerGraceMs
        : FLOW_DEPTH_BANNER_RELEASE_GRACE_MS
  }

  get mode(): FlowDepthMode {
    return this.enabled ? this._mode : 'FALLBACK'
  }

  get isEnabled(): boolean {
    return this.enabled
  }

  /** 최상위 플래그·폰 토글 반영 — OFF 면 즉시 FALLBACK */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return
    this.enabled = on
    if (!on) {
      this._mode = 'FALLBACK'
      this.resetTimers()
    } else {
      this._mode = 'WALK'
      this.lastChangeAt = Number.NEGATIVE_INFINITY
      this.resetTimers()
    }
  }

  reset(): void {
    this._mode = this.enabled ? 'WALK' : 'FALLBACK'
    this.lastChangeAt = Number.NEGATIVE_INFINITY
    this.bannerActive = false
    this.bannerClearedAt = null
    this.normalSince = null
    this.resetTimers()
  }

  private resetTimers(): void {
    this.stopSince = null
    this.moveSince = null
    this.fastSince = null
    this.fastBelowSince = null
    this.runSince = null
    this.runBelowSince = null
    this.alleySince = null
  }

  private setMode(next: FlowDepthMode, now: number): FlowDepthMode {
    if (next === this._mode) return this._mode
    this._mode = next
    this.lastChangeAt = now
    // 반대 방향 타이머 정리 — 경계에서의 왕복(깜박임) 방지
    if (next === 'PRECISION') {
      this.fastBelowSince = null
      this.stopSince = null
      this.moveSince = null
    } else if (next === 'RUN') {
      this.runBelowSince = null
      this.fastBelowSince = null
    } else if (next === 'WALK') {
      this.stopSince = null
      this.moveSince = null
    } else if (next === 'OVERVIEW') {
      this.moveSince = null
    }
    return this._mode
  }

  update(inp: FlowDepthInput): FlowDepthMode {
    if (!this.enabled) {
      this._mode = 'FALLBACK'
      return 'FALLBACK'
    }
    const now = typeof inp.nowMs === 'number' && Number.isFinite(inp.nowMs) ? inp.nowMs : 0
    const speed =
      typeof inp.speedMps === 'number' && Number.isFinite(inp.speedMps) ? inp.speedMps : null

    if (speed != null) {
      this.stopSince = advance(this.stopSince, speed <= FLOW_DEPTH_STOP_MPS, now)
      this.moveSince = advance(this.moveSince, speed >= FLOW_DEPTH_STOP_RELEASE_MPS, now)
      this.fastSince = advance(this.fastSince, speed >= FLOW_DEPTH_FAST_ENTER_MPS, now)
      this.fastBelowSince = advance(this.fastBelowSince, speed < FLOW_DEPTH_FAST_RELEASE_MPS, now)
      this.runSince = advance(this.runSince, speed >= FLOW_DEPTH_RUN_ENTER_MPS, now)
      this.runBelowSince = advance(this.runBelowSince, speed < FLOW_DEPTH_RUN_RELEASE_MPS, now)
    }

    const dwellOk = now - this.lastChangeAt >= this.minDwellMs
    const turn =
      typeof inp.distanceToNextTurnM === 'number' && Number.isFinite(inp.distanceToNextTurnM)
        ? inp.distanceToNextTurnM
        : null
    const density =
      typeof inp.alleyDensity === 'number' && Number.isFinite(inp.alleyDensity) ? inp.alleyDensity : 0
    // v1.4.0(flowDepthPrecisionEntryV2) — 진입 기준 완화 · 롤백(v2=false)은 v1.3.3 값 그대로
    const turnEnterM = this.v2 ? FLOW_DEPTH_PRECISION_TURN_M : LEGACY_FLOW_DEPTH_PRECISION_TURN_M
    const turnReleaseM = this.v2 ? FLOW_DEPTH_PRECISION_TURN_RELEASE_M : LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M
    const alleyEnter = this.v2 ? FLOW_DEPTH_ALLEY_DENSITY_ENTER : LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER
    const alleyExit = this.v2 ? FLOW_DEPTH_ALLEY_DENSITY_EXIT : LEGACY_FLOW_DEPTH_ALLEY_DENSITY_EXIT
    // v1.4.0 — 신뢰 가능한 TTC ≤8초 병행(속도 표본이 있을 때만) · 골목 밀도 12 가 3초 지속돼야 진입
    const ttc =
      typeof inp.ttcSec === 'number' && Number.isFinite(inp.ttcSec) && inp.ttcSec > 0 ? inp.ttcSec : null
    const ttcNear = this.v2 && speed != null && ttc != null && ttc <= FLOW_DEPTH_PRECISION_TTC_SEC
    const alleyAbove = density >= alleyEnter
    this.alleySince = this.v2 ? advance(this.alleySince, alleyAbove, now) : null
    const turnNear = (turn != null && turn <= turnEnterM) || ttcNear
    const turnFar = (turn == null || turn > turnReleaseM) && !ttcNear
    const alleyComplex = this.v2
      ? alleyAbove && this.alleySince != null && now - this.alleySince >= FLOW_DEPTH_ALLEY_ENTER_HOLD_MS
      : alleyAbove
    const alleyCalm = density <= alleyExit
    const fastNow = this.v2
      ? speed != null && this.fastSince != null && now - this.fastSince >= FLOW_DEPTH_FAST_ENTER_HOLD_MS
      : speed != null && this.fastSince != null
    const fastReleased =
      speed == null ||
      (this.fastBelowSince != null && now - this.fastBelowSince >= FLOW_DEPTH_FAST_RELEASE_HOLD_MS)
    // 속도 표본이 없는(null) 동안에는 속도 기반 타이머를 진행시키지 않는다(동결) — 거짓 전환 금지
    const stopNow = speed != null && this.stopSince != null && now - this.stopSince >= FLOW_DEPTH_STOP_HOLD_MS
    const moveNow = speed != null && this.moveSince != null && now - this.moveSince >= FLOW_DEPTH_STOP_RELEASE_HOLD_MS

    // v1.3.2(flowDepthHysteresis) — 이탈 배너 중에는 E(PRECISION) 강제 · 해제 뒤에는 정상 상태 연속 5초 뒤에만 F2 복귀
    if (this.hysteresisV2) {
      if (inp.banner === true) {
        this.bannerActive = true
        this.bannerClearedAt = null
        this.normalSince = null
        return this.setMode('PRECISION', now)
      }
      if (this.bannerActive) {
        this.bannerActive = false
        this.bannerClearedAt = now
        this.normalSince = null
      }
    }

    // RUN — 최우선. 해제 조건(<2.1 m/s 5초)을 충족했을 때만 내려온다.
    if (this._mode === 'RUN') {
      const runHeld =
        speed == null || !(this.runBelowSince != null && now - this.runBelowSince >= FLOW_DEPTH_RUN_RELEASE_HOLD_MS)
      if (runHeld) return this._mode
      const next: FlowDepthMode = turnNear || alleyComplex || fastNow ? 'PRECISION' : stopNow ? 'OVERVIEW' : 'WALK'
      return this.setMode(next, now)
    }
    // RUN 진입 — ≥2.5 m/s 2초, 진입은 즉시(최소 체류 무시)
    if (speed != null && this.runSince != null && now - this.runSince >= FLOW_DEPTH_RUN_ENTER_HOLD_MS) {
      return this.setMode('RUN', now)
    }

    if (this._mode === 'PRECISION') {
      const normalCond = turnFar && alleyCalm && fastReleased
      let bannerGraceOk = true
      if (this.hysteresisV2 && this.bannerClearedAt != null) {
        this.normalSince = advance(this.normalSince, normalCond, now)
        bannerGraceOk =
          now - this.bannerClearedAt >= this.bannerGraceMs &&
          this.normalSince != null &&
          now - this.normalSince >= this.bannerGraceMs
      }
      const released = dwellOk && normalCond && bannerGraceOk
      if (!released) return this._mode
      if (this.hysteresisV2) {
        this.bannerClearedAt = null
        this.normalSince = null
      }
      return this.setMode(stopNow ? 'OVERVIEW' : 'WALK', now)
    }

    // WALK / OVERVIEW — PRECISION 진입은 즉시
    if (turnNear || alleyComplex || fastNow) {
      return this.setMode('PRECISION', now)
    }
    if (this._mode === 'OVERVIEW') {
      if (moveNow && dwellOk) return this.setMode('WALK', now)
      return this._mode
    }
    if (stopNow && dwellOk) return this.setMode('OVERVIEW', now)
    return this._mode
  }
}
