/**
 * v1.2.0 — G2 FlowDepth Adaptive (F2, k=0.40) 상태 머신 · 약도 밀도 계산 (순수 모듈).
 *
 *  - 상태: OVERVIEW(정지 둘러보기) · WALK(일반 보행) · PRECISION(정확한 평면 E) · RUN(달리기) · FALLBACK(원출력).
 *  - 렌더링: OVERVIEW·WALK → F2(k=0.40 완만한 원근 + 수직 [WC] 핀 + 블록 ≤3) · PRECISION → E(평면 E-70 + 수직 핀 + 테이퍼 리본)
 *    · RUN → 평면 E-70(기존 렌더러 원출력 · 큰 방향 화살표는 v1.1.0 runUiV1 다이얼) · FALLBACK → v1.1.3 renderSketchGray4 원출력.
 *  - 전환 애니메이션 금지 · 추가 BLE 프레임 0 — 다음 예약 약도 프레임이 새 모드를 그린다.
 *  - 히스테리시스:
 *      OVERVIEW 진입 ≤0.35 m/s 5초 · 해제 >0.65 m/s 2초
 *      PRECISION 진입 다음 회전 ≤30m / 복잡한 골목(밀도 ≥8/100m) / 빠른 걸음 ≥1.9 m/s (진입 즉시)
 *      PRECISION 해제 다음 회전 >40m · 골목 밀도 ≤6/100m · <1.6 m/s 5초 (모두 충족 + 최소 체류)
 *      RUN 진입 ≥2.5 m/s 2초 · 해제 <2.1 m/s 5초
 *      최소 체류 3초 — 단, RUN·PRECISION 진입은 즉시(다른 상태보다 우선).
 *  - 속도 표본이 없거나 저신뢰(null)면 속도 타이머를 동결한다(거짓 전환 금지 · 회전 거리 조건은 계속 평가).
 *  - v1.2.0 롤백: `flowDepthAdaptive=false` → 항상 FALLBACK. `automaticModeSwitch=false` → 항상 WALK(F2).
 */
import {
  FLOW_DEPTH_ALLEY_DENSITY_ENTER,
  FLOW_DEPTH_ALLEY_DENSITY_EXIT,
  FLOW_DEPTH_FAST_ENTER_MPS,
  FLOW_DEPTH_FAST_RELEASE_HOLD_MS,
  FLOW_DEPTH_FAST_RELEASE_MPS,
  FLOW_DEPTH_MIN_DWELL_MS,
  FLOW_DEPTH_PRECISION_TURN_M,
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
}

export interface FlowDepthInput {
  nowMs: number
  /** 유효 이동 속도(m/s) — null 이면 속도 표본 없음/저신뢰(속도 타이머 동결) */
  speedMps: number | null
  /** 다음 회전까지 거리(m). 직선 안내·회전 없음이면 null */
  distanceToNextTurnM?: number | null
  /** 도로·골목 밀도(100m 당 개수) — alleyDensityPer100m() */
  alleyDensity?: number | null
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

  constructor(opts: FlowDepthMachineOpts = {}) {
    const on = opts.enabled !== false
    this.enabled = on
    this._mode = on ? opts.initialMode ?? 'WALK' : 'FALLBACK'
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
    this.resetTimers()
  }

  private resetTimers(): void {
    this.stopSince = null
    this.moveSince = null
    this.fastSince = null
    this.fastBelowSince = null
    this.runSince = null
    this.runBelowSince = null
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

    const dwellOk = now - this.lastChangeAt >= FLOW_DEPTH_MIN_DWELL_MS
    const turn =
      typeof inp.distanceToNextTurnM === 'number' && Number.isFinite(inp.distanceToNextTurnM)
        ? inp.distanceToNextTurnM
        : null
    const density =
      typeof inp.alleyDensity === 'number' && Number.isFinite(inp.alleyDensity) ? inp.alleyDensity : 0
    const turnNear = turn != null && turn <= FLOW_DEPTH_PRECISION_TURN_M
    const turnFar = turn == null || turn > FLOW_DEPTH_PRECISION_TURN_RELEASE_M
    const alleyComplex = density >= FLOW_DEPTH_ALLEY_DENSITY_ENTER
    const alleyCalm = density <= FLOW_DEPTH_ALLEY_DENSITY_EXIT
    const fastNow = speed != null && this.fastSince != null
    const fastReleased =
      speed == null ||
      (this.fastBelowSince != null && now - this.fastBelowSince >= FLOW_DEPTH_FAST_RELEASE_HOLD_MS)
    // 속도 표본이 없는(null) 동안에는 속도 기반 타이머를 진행시키지 않는다(동결) — 거짓 전환 금지
    const stopNow = speed != null && this.stopSince != null && now - this.stopSince >= FLOW_DEPTH_STOP_HOLD_MS
    const moveNow = speed != null && this.moveSince != null && now - this.moveSince >= FLOW_DEPTH_STOP_RELEASE_HOLD_MS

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
      const released = dwellOk && turnFar && alleyCalm && fastReleased
      if (!released) return this._mode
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
