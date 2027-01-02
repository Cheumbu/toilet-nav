/**
 * v1.2.0 Beta — G2 FlowDepth Adaptive (F2, k=0.40) 단위·렌더 테스트.
 *
 *  · 상태 머신(OVERVIEW/WALK/PRECISION/RUN/FALLBACK) 전이·히스테리시스·최소 체류·우선순위·속도 표본 부재 동결
 *  · 투영 파라미터 k=0.40 · s0=1.10 · ty=12 · yBot=132
 *  · 수직 [WC] 비콘 핀 클램프(topY ≥ 6 · 기둥 6~18px · 6px 미만이면 바닥 뱃지 폴백 · 접지점 = 실제 목표 좌표)
 *  · 모든 프레임 288×144 · 4-bit packed 정확히 20,736 B · 픽셀 0..15 정수
 *  · 플래그 OFF(flowDepthAdaptive=false) → v1.1.3 renderSketchGray4 원출력과 바이트 동일
 *  · RUN·FALLBACK → 평면 E-70 원출력과 바이트 동일
 *  · 선택 솔리드 블록 최대 3개 · 높이 3~4px · 보호 마스크(도로·골목·경로·핀·거리 틱) 가림 0px
 *  · NaN/비유한 · 크기 불일치 · 예외 → 자동 ORIGINAL 폴백(예외를 밖으로 던지지 않는다)
 *  · 폰 설정 토글 저장소(기본 ON · '0' = OFF) · 5개 국어 문구 · source 배선 확인
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  APP_VERSION,
  DEFAULT_FEATURE_FLAGS,
  FLOW_DEPTH_ALLEY_DENSITY_ENTER,
  FLOW_DEPTH_ALLEY_DENSITY_EXIT,
  FLOW_DEPTH_ALLEY_ENTER_HOLD_MS,
  FLOW_DEPTH_BLOCK_TOP_MIN_V,
  FLOW_DEPTH_FAST_ENTER_HOLD_MS,
  FLOW_DEPTH_FAST_ENTER_MPS,
  FLOW_DEPTH_FAST_RELEASE_MPS,
  FLOW_DEPTH_PRECISION_TTC_SEC,
  LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER,
  LEGACY_FLOW_DEPTH_ALLEY_DENSITY_EXIT,
  LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V,
  LEGACY_FLOW_DEPTH_PRECISION_TURN_M,
  LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M,
  LEGACY_FLOW_DEPTH_TILT,
  FLOW_DEPTH_MAX_BLOCKS,
  FLOW_DEPTH_MIN_DWELL_MS,
  FLOW_DEPTH_PRECISION_TURN_M,
  FLOW_DEPTH_PRECISION_TURN_RELEASE_M,
  FLOW_DEPTH_RUN_ENTER_MPS,
  FLOW_DEPTH_RUN_RELEASE_MPS,
  FLOW_DEPTH_SAFE_TOP_PX,
  FLOW_DEPTH_STOP_MPS,
  FLOW_DEPTH_STOP_RELEASE_MPS,
  FLOW_DEPTH_TILT,
} from '../src/config.ts'
import {
  FlowDepthModeMachine,
  alleyDensityPer100m,
  flowDepthRendererKind,
  resolveFlowDepthMode,
} from '../src/core/navigation/flow-depth-mode.ts'
import {
  FLOW_DEPTH_SETTINGS_KEY,
  FlowDepthSettingsStore,
  createMemoryFlowDepthStorage,
} from '../src/core/flow-depth-settings.ts'
import {
  FD_MAX_BLOCKS,
  FD_PACKED_BYTES,
  FD_POLE_MAX,
  FD_POLE_MIN,
  FD_SAFE_TOP,
  FLOW_DEPTH_TILT_PARAMS,
  flowDepthRawBytes,
  modelGeometryFinite,
  pixelsValid,
  planWcPin,
  renderE,
  renderF2,
  renderFlowDepthFrame,
} from '../src/glasses/flow-depth.ts'
import { TiltCanvas } from '../src/glasses/flow-depth-tilt.ts'
import { PHONE_FLOW_DEPTH_TEXT } from '../src/phone-flow-depth-settings.ts'
import { packGray4, renderSketchGray4, sketchRawBytes } from '../src/glasses/sketch.ts'
import type { SketchModel } from '../src/core/roads.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const readSrc = (rel: string): string => readFileSync(`${root}/src/${rel}`, 'utf-8')

const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]

/** 합성 경로 약도 — 도로·골목 2·건물 4·다음 회전 70·목표 (190,50)·self (144,104) (span 150m) */
function makeModel(over: Partial<SketchModel> = {}): SketchModel {
  const base: SketchModel = {
    mode: 'roads',
    width: 288,
    height: 144,
    spanM: 150,
    mPerPx: 150 / 288,
    lines: [
      { classCode: 5, px: [[0, 100], [288, 100]] },
      { classCode: 4, px: [[60, 0], [60, 132]] },
      { classCode: 5, px: [[232, 20], [232, 120]] },
    ],
    target: [190, 50],
    self: [144, 104],
    headingDeg: 0,
    northDeg: 0,
    route: { passed: [[144, 112], [144, 104]], ahead: [[144, 104], [144, 70], [144, 30]], nextTurn: [144, 70] },
    detail: {
      buildings: [rect(180, 200, 56, 82), rect(202, 226, 58, 88), rect(88, 112, 60, 88), rect(246, 280, 60, 110)],
      parks: [],
      water: [],
      minor: [
        { kind: 'minor', px: [[20, 120], [50, 90]] },
        { kind: 'service', px: [[110, 20], [110, 50]] },
      ],
      label: null,
      stats: {
        buildingCount: 4, buildingVertices: 16, parkCount: 0, waterCount: 0, minorLines: 2, minorVertices: 4,
        buildingsClampedByCount: false, buildingsClampedByVertices: false, minorClamped: false,
      },
    },
  }
  return { ...base, ...over }
}

// ============================================================================ 상수·플래그
describe('v1.2.0 상수·플래그', () => {
  it('버전 1.4.0 · 최상위·하위 롤백 플래그 기본 ON', () => {
    expect(APP_VERSION).toBe('1.4.0')
    expect(DEFAULT_FEATURE_FLAGS.flowDepthAdaptive).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.perspectiveProjection).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.verticalWCBeacon).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.selectiveExtrusion).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.automaticModeSwitch).toBe(true)
    // v1.4.0 FlowDepth Adaptive 2.0 — 마스터 + 항목별 롤백 플래그 기본 ON
    expect(DEFAULT_FEATURE_FLAGS.flowDepthV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthTiltV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthBlockV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthPrecisionEntryV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthInitialReadyV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthModeBadgeV2).toBe(true)
  })

  it('F2 투영 파라미터 — v1.4.0 후보 A(k=0.50 · ty=8 · s0=1.10 · yBot=132) · 롤백은 v1.3.3(k=0.40 · ty=12)', () => {
    expect(FLOW_DEPTH_TILT).toEqual({ yBot: 132, ty: 8, k: 0.5, s0: 1.1 })
    expect(FLOW_DEPTH_TILT_PARAMS).toEqual({ yBot: 132, ty: 8, k: 0.5, s0: 1.1 })
    expect(LEGACY_FLOW_DEPTH_TILT).toEqual({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 })
    expect(FLOW_DEPTH_BLOCK_TOP_MIN_V).toBe(0.8)
    expect(LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V).toBe(0.85)
    expect(FLOW_DEPTH_SAFE_TOP_PX).toBe(6)
    expect(FD_SAFE_TOP).toBe(6)
    expect(FD_POLE_MIN).toBe(6)
    expect(FD_POLE_MAX).toBe(18)
    expect(FD_MAX_BLOCKS).toBe(3)
    expect(FLOW_DEPTH_MAX_BLOCKS).toBe(3)
    expect(FD_PACKED_BYTES).toBe(20736)
    // 소실점 y = ty − (H−ty)/k = 8 − 136/0.5 = −264 (화면 위 외부)
    const ch = new TiltCanvas(FLOW_DEPTH_TILT_PARAMS)
    const p = ch.project(144, 0)
    expect(p[1]).toBeCloseTo(8, 6)
  })

  it('상태 머신 임계값이 계획 값과 일치한다', () => {
    expect(FLOW_DEPTH_STOP_MPS).toBe(0.35)
    expect(FLOW_DEPTH_STOP_RELEASE_MPS).toBe(0.65)
    // v1.4.0 진입 완화 — 회전 20m/TTC 8초 · 골목 12+3초 · 빠른 걸음 2초 · 해제 회전 >30m · 골목 ≤9
    expect(FLOW_DEPTH_PRECISION_TURN_M).toBe(20)
    expect(FLOW_DEPTH_PRECISION_TURN_RELEASE_M).toBe(30)
    expect(FLOW_DEPTH_PRECISION_TTC_SEC).toBe(8)
    expect(FLOW_DEPTH_FAST_ENTER_MPS).toBe(1.9)
    expect(FLOW_DEPTH_FAST_ENTER_HOLD_MS).toBe(2000)
    expect(FLOW_DEPTH_FAST_RELEASE_MPS).toBe(1.6)
    expect(FLOW_DEPTH_RUN_ENTER_MPS).toBe(2.5)
    expect(FLOW_DEPTH_RUN_RELEASE_MPS).toBe(2.1)
    // v1.3.2(flowDepthHysteresis) — 최소 체류 3,000ms → 8,000ms 비대칭(롤백 값은 LEGACY 3,000ms)
    expect(FLOW_DEPTH_MIN_DWELL_MS).toBe(8000)
    expect(FLOW_DEPTH_ALLEY_DENSITY_ENTER).toBe(12)
    expect(FLOW_DEPTH_ALLEY_DENSITY_EXIT).toBe(9)
    expect(FLOW_DEPTH_ALLEY_ENTER_HOLD_MS).toBe(3000)
    // 롤백(v1.3.3) 값
    expect(LEGACY_FLOW_DEPTH_PRECISION_TURN_M).toBe(30)
    expect(LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M).toBe(40)
    expect(LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER).toBe(8)
    expect(LEGACY_FLOW_DEPTH_ALLEY_DENSITY_EXIT).toBe(6)
  })
})

// ============================================================================ 상태 머신
describe('v1.2.0 FlowDepthModeMachine — 전이·히스테리시스', () => {
  const step = (m: FlowDepthModeMachine, nowMs: number, speedMps: number | null, distanceToNextTurnM: number | null = null, alleyDensity = 4) =>
    m.update({ nowMs, speedMps, distanceToNextTurnM, alleyDensity })

  it('WALK 기본 · 다음 회전 ≤30m 이면 PRECISION 진입 즉시(최소 체류 무시)', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 60)).toBe('WALK')
    expect(step(m, 1000, 1.3, FLOW_DEPTH_PRECISION_TURN_M)).toBe('PRECISION')
  })

  it('PRECISION 해제 — 다음 회전 >40m · 빠른 걸음 해제 5초 · 최소 체류 3초를 모두 충족해야 한다', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    // 1초 뒤 >40m 이지만 최소 체류 3초 미달 → 유지
    expect(step(m, 1000, 1.3, 45)).toBe('PRECISION')
    // 속도 표본이 없으면(동결 대신 '빠른 걸음 아님') 빠른 걸음 해제는 충족되지만, 이번엔 최소 체류만 충족(3초) → 해제
    expect(step(m, 3000, null, 45)).toBe('WALK')
  })

  it('PRECISION 해제 — 1.3 m/s 로 5초 이상 <1.6 m/s 가 유지되어야 빠른 걸음 해제', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    expect(step(m, 2000, 1.3, 45)).toBe('PRECISION')
    expect(step(m, 6999, 1.3, 45)).toBe('PRECISION') // fastBelowSince=2000 → 4.999초
    expect(step(m, 7000, 1.3, 45)).toBe('WALK') // 5초 · 체류 7초
  })

  it('빠른 걸음 ≥1.9 m/s 진입 즉시 · <1.6 m/s 가 5초 유지되면 해제', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.89, 100)).toBe('WALK')
    expect(step(m, 1000, 1.9, 100)).toBe('PRECISION')
    expect(step(m, 2000, 1.7, 100)).toBe('PRECISION') // 1.6 이상 — 해제 타이머 리셋
    expect(step(m, 3000, 1.5, 100)).toBe('PRECISION')
    expect(step(m, 7999, 1.5, 100)).toBe('PRECISION')
    expect(step(m, 8000, 1.5, 100)).toBe('WALK')
  })

  it('RUN — ≥2.5 m/s 2초 유지로 진입(즉시) · <2.1 m/s 5초 유지로 해제', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 2.5, 100)).toBe('PRECISION') // 빠른 걸음 조건으로 먼저 진입
    expect(step(m, 1999, 2.5, 100)).toBe('PRECISION')
    expect(step(m, 2000, 2.5, 100)).toBe('RUN')
    // 2.0 m/s(<2.1)로 5초 — 그동안은 RUN 유지
    expect(step(m, 3000, 2.0, 100)).toBe('RUN')
    expect(step(m, 7999, 2.0, 100)).toBe('RUN')
    // 해제 시 2.0 ≥1.9 이므로 PRECISION 으로 내려온다
    expect(step(m, 8000, 2.0, 100)).toBe('PRECISION')
  })

  it('RUN 해제 뒤 느리면 WALK — 1.5 m/s 로 5초', () => {
    const m = new FlowDepthModeMachine()
    step(m, 0, 2.6, 100)
    expect(step(m, 2000, 2.6, 100)).toBe('RUN')
    expect(step(m, 3000, 1.5, 100)).toBe('RUN')
    expect(step(m, 8000, 1.5, 100)).toBe('WALK')
  })

  it('RUN 은 최우선 — PRECISION 조건(회전 근접)이어도 2초 이상 2.5 m/s 면 RUN', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 2.5, 10)).toBe('PRECISION')
    expect(step(m, 2000, 2.5, 10)).toBe('RUN')
  })

  it('속도 표본 null 이면 RUN 을 확인 없이 해제하지 않는다 · WALK 정지 타이머도 동결', () => {
    const run = new FlowDepthModeMachine()
    step(run, 0, 2.6, 100)
    expect(step(run, 2000, 2.6, 100)).toBe('RUN')
    for (let t = 3000; t <= 20000; t += 1000) expect(step(run, t, null, 100)).toBe('RUN')

    const w = new FlowDepthModeMachine()
    expect(step(w, 0, 0.2, 100)).toBe('WALK')
    // 0.2 m/s 로 4초 → 아직 WALK, 이후 표본이 사라져도(null) 타이머가 진행되지 않는다
    expect(step(w, 4000, 0.2, 100)).toBe('WALK')
    expect(step(w, 6000, null, 100)).toBe('WALK')
    expect(step(w, 9000, null, 100)).toBe('WALK')
    // 다시 0.2 m/s 표본이 오면 이어서 5초를 채운다(처음 정지 시작 0 → 5000 경과)
    expect(step(w, 9500, 0.2, 100)).toBe('OVERVIEW')
  })

  it('OVERVIEW — 정지 ≤0.35 m/s 5초 진입 · >0.65 m/s 2초 유지로 WALK 복귀', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 0.35, 100)).toBe('WALK')
    expect(step(m, 4999, 0.3, 100)).toBe('WALK')
    expect(step(m, 5000, 0.3, 100)).toBe('OVERVIEW')
    expect(step(m, 6000, 0.6, 100)).toBe('OVERVIEW') // 0.65 미만
    expect(step(m, 7000, 0.65, 100)).toBe('OVERVIEW')
    expect(step(m, 8999, 0.7, 100)).toBe('OVERVIEW')
    expect(step(m, 9000, 0.7, 100)).toBe('WALK')
  })

  it('OVERVIEW 해제는 최소 체류 3초도 지켜야 한다', () => {
    const m = new FlowDepthModeMachine()
    step(m, 0, 0.2, 100)
    expect(step(m, 5000, 0.2, 100)).toBe('OVERVIEW')
    // 5,000 에 OVERVIEW 진입 직후 0.7 m/s — 2초 뒤에도 체류 2초 < 3초 → 유지
    expect(step(m, 5100, 0.7, 100)).toBe('OVERVIEW')
    expect(step(m, 7100, 0.7, 100)).toBe('OVERVIEW')
    expect(step(m, 8000, 0.7, 100)).toBe('WALK')
  })

  it('복잡한 골목(v1.3.3 기준 밀도 ≥8/100m) 진입 즉시 · 해제는 ≤6/100m + 최소 체류 — 직접 생성한 machine 은 롤백(v1.3.3) 기준', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 100, 7)).toBe('WALK')
    expect(step(m, 1000, 1.3, 100, LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER)).toBe('PRECISION')
    expect(step(m, 2000, 1.3, 100, 7)).toBe('PRECISION') // 해제 임계 6 초과 → 유지
    expect(step(m, 4000, null, 100, LEGACY_FLOW_DEPTH_ALLEY_DENSITY_EXIT)).toBe('WALK')
  })

  it('최소 체류 3초 — PRECISION 진입 직후 조건이 풀려도 3초 전에는 내려오지 않는다', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    expect(step(m, 1000, null, 100)).toBe('PRECISION')
    expect(step(m, 2999, null, 100)).toBe('PRECISION')
    expect(step(m, 3000, null, 100)).toBe('WALK')
  })

  it('임계값을 반복해 오가도 불필요한 전환이 없다(30/40m 지터 · 1.9/1.5 m/s 지터)', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 29)).toBe('PRECISION')
    // 40m 안팎 지터 — 해제(>40)와 재진입(≤30) 사이 간격이 좁아 3초 체류 안에 왕복하지 않는다
    expect(step(m, 1000, 1.3, 45)).toBe('PRECISION')
    expect(step(m, 1500, 1.3, 29)).toBe('PRECISION')
    expect(step(m, 2000, 1.3, 45)).toBe('PRECISION')
    expect(step(m, 2500, 1.3, 29)).toBe('PRECISION')
    expect(step(m, 3000, 1.3, 45)).toBe('PRECISION') // 체류 3초지만 fastBelow 5초 미달

    const v = new FlowDepthModeMachine()
    expect(step(v, 0, 1.9, 100)).toBe('PRECISION')
    let t = 1000
    for (let i = 0; i < 12; i++) {
      // 1.5(<1.6) 와 1.7(≥1.6) 를 번갈아 — <1.6 이 5초 연속으로 이어지지 않는다
      const s = i % 2 === 0 ? 1.5 : 1.7
      expect(step(v, t, s, 100), `t=${t}`).toBe('PRECISION')
      t += 1000
    }
  })

  it('enabled=false → FALLBACK(원출력) · 다시 켜면 WALK 부터', () => {
    const m = new FlowDepthModeMachine()
    expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    m.setEnabled(false)
    expect(m.mode).toBe('FALLBACK')
    expect(step(m, 1000, 1.3, 25)).toBe('FALLBACK')
    m.setEnabled(true)
    expect(m.mode).toBe('WALK')
    expect(step(m, 2000, 1.3, 100)).toBe('WALK')
  })

  it('renderer 종류 · 자동 전환 롤백', () => {
    expect(flowDepthRendererKind('WALK', {})).toBe('F2')
    expect(flowDepthRendererKind('OVERVIEW', {})).toBe('F2')
    expect(flowDepthRendererKind('PRECISION', {})).toBe('E')
    expect(flowDepthRendererKind('RUN', {})).toBe('ORIGINAL')
    expect(flowDepthRendererKind('FALLBACK', {})).toBe('ORIGINAL')
    expect(flowDepthRendererKind('WALK', { flowDepthAdaptive: false })).toBe('ORIGINAL')
    expect(flowDepthRendererKind('WALK', { perspectiveProjection: false })).toBe('E')
    expect(flowDepthRendererKind('PRECISION', { perspectiveProjection: false })).toBe('E')

    expect(resolveFlowDepthMode('PRECISION', {})).toBe('PRECISION')
    expect(resolveFlowDepthMode('PRECISION', { automaticModeSwitch: false })).toBe('WALK')
    expect(resolveFlowDepthMode('RUN', { automaticModeSwitch: false })).toBe('WALK')
    expect(resolveFlowDepthMode('WALK', { automaticModeSwitch: false })).toBe('WALK')
    expect(resolveFlowDepthMode('RUN', { flowDepthAdaptive: false })).toBe('FALLBACK')
  })

  it('alleyDensityPer100m — 100m 당 (도로선 + 골목) 개수 · dots 는 0', () => {
    const m = makeModel()
    expect(alleyDensityPer100m(m)).toBeCloseTo(((3 + 2) * 100) / 150, 6)
    expect(alleyDensityPer100m({ ...m, spanM: 250 })).toBeCloseTo(2, 6)
    expect(alleyDensityPer100m({ ...m, mode: 'dots' })).toBe(0)
    expect(alleyDensityPer100m(null)).toBe(0)
    expect(alleyDensityPer100m({ ...m, detail: null })).toBeCloseTo(2, 6)
  })
})

// ============================================================================ 핀 클램프
describe('v1.2.0 수직 [WC] 비콘 핀 — 클램프·폴백', () => {
  it('기둥 = min(18, cy−12−6) · topY ≥ 6 · 접지점은 목적지 좌표 그대로', () => {
    const night = planWcPin(180, 38)
    expect(night.fallback).toBe(false)
    expect(night.foot).toEqual([180, 38])
    expect(night.poleH).toBe(18)
    expect(night.topY).toBe(8) // ty=12 에서도 야간 핀 상단 여백 8px (>= 6)
    expect(night.safeMargin).toBeGreaterThanOrEqual(6)
    expect(night.badgeTop).toBe(8)
    expect(night.badgeBottom).toBe(20)

    // 경계값 — cy=24 → available 6 → poleH 6 → topY 6
    const edge = planWcPin(100, 24)
    expect(edge.fallback).toBe(false)
    expect(edge.poleH).toBe(6)
    expect(edge.topY).toBe(6)

    // cy=26 → available 8 → poleH 8 → topY 6
    expect(planWcPin(100, 26).topY).toBe(6)

    // 여유가 있는 깊은 위치 — 최대 18 클램프
    const deep = planWcPin(120, 100)
    expect(deep.poleH).toBe(18)
    expect(deep.topY).toBe(70)
  })

  it('기둥 공간이 6px 미만(cy ≤ 23)이면 바닥 [WC] 뱃지로 자동 폴백', () => {
    for (const cy of [23, 22, 18, 12]) {
      const p = planWcPin(100, cy)
      expect(p.fallback, `cy=${cy}`).toBe(true)
      expect(p.poleH).toBe(0)
      expect(p.topY).toBe(cy - 6)
    }
    expect(planWcPin(100, 100, false).fallback).toBe(true) // verticalWCBeacon=false
  })

  it('F2 에서 목표 접지점은 실제 투영 좌표와 1px 이내 — 임의로 끌어오지 않는다', () => {
    const model = makeModel({ target: [190, 34] })
    const ch = new TiltCanvas(FLOW_DEPTH_TILT_PARAMS)
    const raw = ch.project(190, 34)
    const res = renderF2(model)
    expect(res.meta.targetInsideView).toBe(true)
    expect(res.meta.targetScreenRaw![0]).toBeCloseTo(raw[0], 2)
    expect(res.meta.targetScreenRaw![1]).toBeCloseTo(raw[1], 2)
    expect(res.meta.pin).not.toBeNull()
    expect(res.meta.pin!.foot[0]).toBe(Math.round(raw[0]))
    expect(res.meta.pin!.foot[1]).toBe(Math.round(raw[1]))
    // 상단(y≈38)에서도 핀 상단 여백이 6px 이상
    expect(res.meta.pin!.topY).toBeGreaterThanOrEqual(6)
    expect(res.meta.pin!.fallback).toBe(false)
  })

  it('목표가 화면 위 끝에 있어도 뱃지가 y<6 을 침범하지 않는다(바닥 뱃지 폴백 포함)', () => {
    const model = makeModel({ target: [190, -2] }) // 화면 위 끝 → clampToView 가 위쪽 경계(margin 12)로 당김
    const res = renderF2(model)
    expect(res.meta.targetInsideView).toBe(false)
    expect(res.meta.pin!.foot[1]).toBe(12)
    expect(res.meta.pin!.fallback).toBe(true) // cy=12 → 기둥 공간 없음 → 바닥 뱃지
    // 바닥 뱃지 최상단도 안전 여백(6) 이상
    expect(res.meta.pin!.topY).toBeGreaterThanOrEqual(6)
  })
})

// ============================================================================ 렌더 프레임
describe('v1.2.0 렌더 프레임 — 20,736 B · 0..15 · 폴백 · 플래그', () => {
  it('F2(WALK)·E(PRECISION) 모두 288×144 · packed 20,736 B · 픽셀 0..15 정수', () => {
    const model = makeModel()
    for (const mode of ['WALK', 'OVERVIEW', 'PRECISION'] as const) {
      const f = renderFlowDepthFrame(model, mode)
      expect(f.fallback).toBe(false)
      expect(f.px.length).toBe(288 * 144)
      expect(f.packed.length).toBe(20736)
      expect(pixelsValid(f.px)).toBe(true)
      let mn = 255
      let mx = -1
      for (const v of f.px) {
        if (v < mn) mn = v
        if (v > mx) mx = v
      }
      expect(mn).toBeGreaterThanOrEqual(0)
      expect(mx).toBeLessThanOrEqual(15)
    }
    expect(renderFlowDepthFrame(model, 'WALK').kind).toBe('F2')
    expect(renderFlowDepthFrame(model, 'OVERVIEW').kind).toBe('F2')
    expect(renderFlowDepthFrame(model, 'PRECISION').kind).toBe('E')
  })

  it('FLAG OFF(flowDepthAdaptive=false) → v1.1.3 renderSketchGray4 원출력과 바이트 단위 100% 동일', () => {
    const model = makeModel()
    const a = packGray4(renderSketchGray4(model, 288, 144))
    const off = renderFlowDepthFrame(model, 'WALK', { flowDepthAdaptive: false })
    expect(off.kind).toBe('ORIGINAL')
    expect(off.fallback).toBe(false)
    expect(Buffer.compare(Buffer.from(off.packed), Buffer.from(a))).toBe(0)
    expect(Buffer.compare(Buffer.from(flowDepthRawBytes(model, 288, 144, 'WALK', { flowDepthAdaptive: false })), Buffer.from(sketchRawBytes(model, 288, 144)))).toBe(0)
  })

  it('RUN · FALLBACK → 평면 E-70 원출력과 바이트 동일', () => {
    const model = makeModel()
    const a = packGray4(renderSketchGray4(model, 288, 144))
    for (const mode of ['RUN', 'FALLBACK'] as const) {
      const f = renderFlowDepthFrame(model, mode, {})
      expect(f.kind).toBe('ORIGINAL')
      expect(f.fallback).toBe(false)
      expect(Buffer.compare(Buffer.from(f.packed), Buffer.from(a))).toBe(0)
    }
  })

  it('하위 롤백 — perspectiveProjection=false → E 평면 · verticalWCBeacon=false → 바닥 뱃지 · selectiveExtrusion=false → 블록 0', () => {
    const model = makeModel()
    const flat = renderFlowDepthFrame(model, 'WALK', { perspectiveProjection: false })
    expect(flat.kind).toBe('E')
    expect(flat.packed.length).toBe(20736)

    const noPin = renderF2(model, { vertical: false })
    expect(noPin.meta.pin!.fallback).toBe(true)

    const noBlocks = renderF2(model, { blocks: false })
    expect(noBlocks.meta.blocks.count).toBe(0)
    const withBlocks = renderF2(model, { blocks: true })
    expect(withBlocks.meta.blocks.count).toBeGreaterThanOrEqual(1)
  })

  it('선택 블록 — 최대 3개 · 높이 3~4px · 보호 마스크(도로·골목·경로·핀·거리 틱) 가림 0px', () => {
    const model = makeModel()
    for (const over of [{}, { target: [190, 34] as [number, number] }]) {
      const res = renderF2(makeModel(over))
      expect(res.meta.blocks.count).toBeLessThanOrEqual(3)
      for (const b of res.meta.blocks.accepted) {
        expect(b.h).toBeGreaterThanOrEqual(3)
        expect(b.h).toBeLessThanOrEqual(4)
      }
      // 바뀐 픽셀 중 보호 마스크·도로·골목 픽셀 0
      expect(res.meta.occlusion.changedProtected).toBe(0)
      expect(res.meta.occlusion.changedRoad).toBe(0)
      expect(res.meta.occlusion.changedAlley).toBe(0)
      expect(res.meta.blocks.max).toBe(3)
    }
  })

  it('F2 는 축척바 대신 25/50m 거리 틱을 그린다 · E 는 축척바 유지(원근 능선 없음)', () => {
    const model = makeModel()
    const f2 = renderF2(model)
    expect(f2.meta.ticks.length).toBeGreaterThanOrEqual(1)
    expect((f2.meta.ticks[0] as { m: number }).m).toBe(25)
    // 상단 지평선 여백 ty=8 행(v1.4.0 후보 A) — y=7 은 밝기 3, y=0 은 0
    expect(f2.px[7 * 288 + 144]).toBe(3)
    expect(f2.px[0]).toBe(0)

    // E 는 A(평면) 와 달리 수직 [WC] 핀을 그린다 — 목표(y≈52) 위쪽 기둥 픽셀(밝기 12)이 생긴다
    const e = renderE(model)
    expect(e.length).toBe(288 * 144)
    let pinPx = 0
    for (let i = 0; i < e.length; i++) if (e[i] === 12) pinPx++
    expect(pinPx).toBeGreaterThan(0)
  })

  it('E 렌더는 v1.1.3 렌더러와 같은 2D 좌표를 쓴다 — 핀을 빼면 지도 자체는 평면 원본과 일치(변경은 리본·핀·마커 영역만)', () => {
    const model = makeModel()
    const e = renderE(model)
    const a = renderSketchGray4(model, 288, 144)
    let diff = 0
    for (let i = 0; i < e.length; i++) if (e[i] !== a[i]) diff++
    expect(diff).toBeGreaterThan(0)
    // 회전 링·self·나침반·핀 주변을 뺀 좌하단 모서리(지도 외곽)는 동일
    expect(e[140 * 288 + 4]).toBe(a[140 * 288 + 4])
  })

  it('NaN/비유한 좌표 → 자동 ORIGINAL 폴백(fallback=true · 예외 없음 · 20,736 B)', () => {
    const bad = makeModel({ route: { passed: [], ahead: [[144, 104], [NaN, 30]], nextTurn: [144, 70] } })
    expect(modelGeometryFinite(bad)).toBe(false)
    const f = renderFlowDepthFrame(bad, 'WALK', {})
    expect(f.kind).toBe('ORIGINAL')
    expect(f.fallback).toBe(true)
    expect(f.reason).toBe('non-finite')
    expect(f.packed.length).toBe(20736)
    expect(pixelsValid(f.px)).toBe(true)
    const bad2 = makeModel({ spanM: Number.POSITIVE_INFINITY })
    expect(renderFlowDepthFrame(bad2, 'PRECISION', {}).fallback).toBe(true)
  })

  it('크기 불일치·던지는 모델 예외 → 자동 폴백(예외를 밖으로 던지지 않는다)', () => {
    const model = makeModel()
    const small = renderFlowDepthFrame(model, 'WALK', {}, 144, 72)
    expect(small.kind).toBe('ORIGINAL')
    expect(small.fallback).toBe(true)
    expect(small.reason).toBe('size')
    expect(small.packed.length).toBe(Math.ceil((144 * 72) / 2))
    expect(Buffer.compare(Buffer.from(small.packed), Buffer.from(packGray4(renderSketchGray4(model, 144, 72))))).toBe(0)

    // detail 게터가 예외를 던지는 모델 — 원출력 렌더까지 실패하므로 빈 20,736 B 안전 프레임
    const throwing = makeModel()
    Object.defineProperty(throwing, 'detail', {
      get() {
        throw new Error('boom')
      },
      enumerable: true,
      configurable: true,
    })
    const f = renderFlowDepthFrame(throwing, 'WALK', {})
    expect(f.kind).toBe('ORIGINAL')
    expect(f.fallback).toBe(true)
    expect(f.packed.length).toBe(20736)
    expect(pixelsValid(f.px)).toBe(true)
  })

  it('self 앵커 — v1.4.0 후보 A(k=0.50·ty=8) 투영에서 self 화면 y 는 약 104.88, 모드 전환 전후 목표 접지점 일치', () => {
    const model = makeModel()
    const f2 = renderF2(model)
    expect(f2.meta.selfScreen![0]).toBeCloseTo(144, 5)
    // k=0.50·ty=8 투영: 지도 y=104 → 화면 y≈104.88 (v1.3.3 k=0.40·ty=12 에서는 107.87)
    const expected = new TiltCanvas(FLOW_DEPTH_TILT_PARAMS).project(144, 104)[1]
    expect(f2.meta.selfScreen![1]).toBeCloseTo(expected, 1)
    expect(expected).toBeCloseTo(104.88, 1)
    expect(new TiltCanvas({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 }).project(144, 104)[1]).toBeCloseTo(107.87, 1)
    const e = renderFlowDepthFrame(model, 'PRECISION')
    expect(e.kind).toBe('E')
    // E 는 2D 좌표 그대로 — self 는 모델 좌표 (144,104)
    expect(e.fallback).toBe(false)
  })

  it('상단 이탈 배너(banner)가 있으면 F2 대신 평면 E — 배너를 가리지 않는다', () => {
    const model = makeModel({ banner: '경로 이탈 45m · 메뉴에서 재탐색' })
    const f = renderFlowDepthFrame(model, 'WALK', {})
    expect(f.kind).toBe('E')
    expect(f.fallback).toBe(false)
    expect(f.packed.length).toBe(20736)
    // 배너 반전 띠(y=0..23 밝기 15)가 그대로 있다
    expect(f.px[5 * 288 + 5]).toBe(15)
    // 배너가 없으면 같은 모드라도 F2
    expect(renderFlowDepthFrame(makeModel(), 'WALK', {}).kind).toBe('F2')
  })

  it('화면 밖으로 매우 먼 도로선·경로 좌표가 와도 멈추지 않는다(지도 공간 클리핑) — F2 20,736 B', () => {
    const model = makeModel({
      spanM: 200,
      mPerPx: 200 / 288,
      lines: [{ classCode: 3, px: [[144, 465.4], [144, -583.6]] }],
      route: { passed: [], ahead: [[144, 72], [144, -360]], nextTurn: [-14951000.4, 12316305.9] },
      self: [144, 72],
      target: [144, -360],
      detail: null,
    })
    const t0 = Date.now()
    const f = renderFlowDepthFrame(model, 'WALK', {})
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(f.fallback).toBe(false)
    expect(f.kind).toBe('F2')
    expect(f.packed.length).toBe(20736)
    expect(pixelsValid(f.px)).toBe(true)
  })

  it('flowDepthRawBytes — number[] 20,736개 · 모두 0..255', () => {
    const bytes = flowDepthRawBytes(makeModel(), 288, 144, 'WALK', {})
    expect(bytes.length).toBe(20736)
    expect(bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)).toBe(true)
  })
})

// ============================================================================ 폰 설정 토글
describe('v1.2.0 폰 설정 — 입체 지도(2.5D) 토글 저장소 · 5개 국어', () => {
  it('기본 ON · 저장값이 없으면 ON · setEnabled(false) → "0" 저장 · 다시 load 하면 OFF', async () => {
    const storage = createMemoryFlowDepthStorage()
    const s = new FlowDepthSettingsStore(storage)
    expect(s.enabled).toBe(true)
    await s.load()
    expect(s.enabled).toBe(true)
    await s.setEnabled(false)
    expect(s.enabled).toBe(false)
    expect(storage.dump()[FLOW_DEPTH_SETTINGS_KEY]).toBe('0')

    const s2 = new FlowDepthSettingsStore(storage)
    await s2.load()
    expect(s2.enabled).toBe(false)
    await s2.setEnabled(true)
    expect(storage.dump()[FLOW_DEPTH_SETTINGS_KEY]).toBe('1')

    const s3 = new FlowDepthSettingsStore(null)
    await s3.load()
    expect(s3.enabled).toBe(true) // 메모리 fallback 기본 ON
  })

  it('host 저장 실패는 상태를 유지하고 저장 실패를 표시한다(동작은 계속)', async () => {
    const s = new FlowDepthSettingsStore({
      async getLocalStorage() {
        return ''
      },
      async setLocalStorage() {
        return false
      },
    })
    await s.load()
    expect(s.enabled).toBe(true)
    expect(await s.setEnabled(false)).toBe(false)
    expect(s.enabled).toBe(false)
    expect(s.storageKind).toBe('failed')
  })

  it('5개 국어(ko/en/ja/zh-Hans/zh-Hant) 문구가 모두 비어 있지 않다', () => {
    const langs = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const
    for (const l of langs) {
      const T = PHONE_FLOW_DEPTH_TEXT[l]
      expect(T, l).toBeTruthy()
      for (const k of ['title', 'toggleLabel', 'desc', 'offNote', 'privacy'] as const) {
        expect(T[k].length, `${l}.${k}`).toBeGreaterThan(0)
      }
    }
    // 서로 다른 언어가 같은 문구를 복사하지 않았다
    expect(PHONE_FLOW_DEPTH_TEXT.ko.toggleLabel).not.toBe(PHONE_FLOW_DEPTH_TEXT.en.toggleLabel)
  })
})

// ============================================================================ source 배선
describe('v1.2.0 배선 — 플러그인·폰 UI·원출력 경로', () => {
  it('plugin.ts — renderFlowDepthFrame 으로 약도를 그린다 · FLAG OFF 는 원출력 경로 그대로', () => {
    const p = readSrc('glasses/plugin.ts')
    expect(p).toContain('renderFlowDepthFrame, renderMinimalFrame, type FlowDepthFrame } from \'./flow-depth.ts\'')
    expect(p).toContain("import { effectiveFlowDepthRendererKind, isBlankPixels, renderFlowDepthFrame, renderMinimalFrame, type FlowDepthFrame } from './flow-depth.ts'")
    expect(p).toContain('renderFlowDepthFrame(model, mode, flags, w, h)')
    expect(p).toContain('this.nextSketchRaw(model, im.w, im.h, fdMode, fdFlags)')
    expect(p).toContain('this.updateFlowDepthMode(nowMs)')
    expect(p).toContain('setFlowDepthEnabled(enabled: boolean)')
    expect(p).toContain('alleyDensityPer100m(this.sketch)')
    // 렌더러 프레임은 크기 예산 불변
    expect(p).toContain('SKETCH_IMAGE_BYTES')
  })

  it('flow-depth.ts — 원출력(ORIGINAL)은 v1.1.3 renderSketchGray4 + packGray4 를 그대로 쓴다', () => {
    const s = readSrc('glasses/flow-depth.ts')
    expect(s).toContain('renderSketchGray4(model, w, h)')
    expect(s).toContain('packGray4(px)')
    expect(s).toContain("kind: 'ORIGINAL'")
    // 새 외부 호출·권한 없음
    expect(s).not.toMatch(/fetch\(|XMLHttpRequest|navigator\.geolocation/)
  })

  it('main.ts — 폰 토글 설정 저장소·플러그인 반영 · phone-diag 가 `지도 표시` 섹션을 붙인다', () => {
    const m = readSrc('main.ts')
    expect(m).toContain('new FlowDepthSettingsStore(null)')
    expect(m).toContain('flowDepthEnabled: () => flowDepthSettings.enabled')
    expect(m).toContain('pluginRef.current?.setFlowDepthEnabled(on)')
    expect(m).toContain('refreshFlowDepth()')
    const pd = readSrc('phone-diag.ts')
    expect(pd).toContain('mountPhoneFlowDepthSettings')
    expect(pd).toContain('flowDepth?: PhoneFlowDepthDeps')
  })
})
