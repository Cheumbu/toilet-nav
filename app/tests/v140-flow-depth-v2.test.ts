/**
 * v1.4.0 Beta — FlowDepth Adaptive 2.0 (후보 A k=0.50 · ty=8 · V≥0.80 + 상태 머신 진입 완화 + 첫 화면 준비 상태 + 짧은 모드 배지).
 *
 *  · 4인 회의 2027-01-02 합의(후보 A · 마스터 flowDepthV2 + 항목별 롤백 플래그 기본 ON) 회귀 고정.
 *  · 도보 250m 씬: 블록 3/3 채택 · 보호 마스크 가림 0px · 리본 원거리 최소 3px · 20,736 B.
 *  · 야간 복잡 골목 150m 씬: ty=8 에서도 [WC] 핀 topY ≥ 6(안전 클램프) · 잘림 0 · 블록 3/3 가림 0px.
 *  · PRECISION 진입: 회전 ≤20m / 신뢰 TTC ≤8s · 골목 ≥12 가 3초 지속 · 빠른 걸음 ≥1.9 가 2초 지속 · 해제 >30m/≤9.
 *  · 안전 불변: RUN ≥2.5 2초 · 이탈 배너 즉시 E · 8초 dwell · 5초 배너 유예 유지.
 *  · 첫 화면 INITIALIZING: dots 빈 프레임(≈6.2%) 미전송 · 직전 정상 프레임 유지 · `지도 준비 중…` · 도로 도착 뒤 F2/E.
 *  · 짧은 모드 배지: 실제 렌더러 기준 `2.5D`/`평면` 한 토큰(기존 bodyInfo 범례 줄) · rebuild 0 · 토글 명칭 `적응형 입체 지도` 5개 국어.
 *  · 롤백: flowDepthV2=false → v1.3.3(k=0.40·ty=12·V≥0.85·30m/8 즉시·dots 첫 프레임·배지 없음), 항목별 OFF 도 각각 복귀.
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
  FLOW_DEPTH_BANNER_RELEASE_GRACE_MS,
  FLOW_DEPTH_BLOCK_TOP_MIN_V,
  FLOW_DEPTH_FAST_ENTER_HOLD_MS,
  FLOW_DEPTH_FAST_ENTER_MPS,
  FLOW_DEPTH_MIN_DWELL_MS,
  FLOW_DEPTH_PRECISION_TTC_SEC,
  FLOW_DEPTH_PRECISION_TURN_M,
  FLOW_DEPTH_PRECISION_TURN_RELEASE_M,
  FLOW_DEPTH_RUN_ENTER_HOLD_MS,
  FLOW_DEPTH_RUN_ENTER_MPS,
  FLOW_DEPTH_SAFE_TOP_PX,
  FLOW_DEPTH_TILT,
  LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER,
  LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V,
  LEGACY_FLOW_DEPTH_PRECISION_TURN_M,
  LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M,
  LEGACY_FLOW_DEPTH_TILT,
} from '../src/config.ts'
import {
  FlowDepthModeMachine,
  alleyDensityPer100m,
  flowDepthBlockV2Enabled,
  flowDepthInitialReadyV2Enabled,
  flowDepthModeBadgeV2Enabled,
  flowDepthPrecisionEntryV2Enabled,
  flowDepthTiltV2Enabled,
  flowDepthV2Enabled,
} from '../src/core/navigation/flow-depth-mode.ts'
import {
  FLOW_DEPTH_TILT_PARAMS,
  LEGACY_FLOW_DEPTH_TILT_PARAMS,
  buildRibbonFinal,
  drawRibbonFinal,
  effectiveFlowDepthRendererKind,
  pixelsValid,
  planWcPin,
  renderE,
  renderF2,
  renderFlowDepthFrame,
} from '../src/glasses/flow-depth.ts'
import { TiltCanvas } from '../src/glasses/flow-depth-tilt.ts'
import {
  FLOW_DEPTH_F2_CHEVRON_FIRST_PX,
  FLOW_DEPTH_F2_CHEVRON_SPACING_PX,
} from '../src/config.ts'
import { PHONE_FLOW_DEPTH_TEXT, PHONE_FLOW_DEPTH_TEXT_V133 } from '../src/phone-flow-depth-settings.ts'
import { ToiletGlassesPlugin, CID, type GlassesBridgeLike } from '../src/glasses/plugin.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import type { RoadLine, SketchModel } from '../src/core/roads.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import { buildNightScene, buildWalkScene } from './helpers/flow-depth-scenes.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const W = 288
const H = 144

/** 리본 실측 — 원거리(dM≥50%) 최소 두께(쉐브론 절단부 제외)와 샘플 커버리지 */
function ribbonFarMinPx(model: SketchModel, tilt: typeof FLOW_DEPTH_TILT_PARAMS): { farMinPx: number | null; covered: number; samples: number; wNear: number | null; wFar: number | null } {
  const ch = new TiltCanvas(tilt)
  const mPerPx = model.spanM / W
  const ahead = (model.route?.ahead ?? []) as Array<[number, number]>
  const samples = buildRibbonFinal((x, y) => ch.project(x, y), ahead, mPerPx)
  const buf = new Uint8Array(W * H)
  drawRibbonFinal(buf, samples, null, FLOW_DEPTH_F2_CHEVRON_SPACING_PX, FLOW_DEPTH_F2_CHEVRON_FIRST_PX)
  const rib = (x: number, y: number) => {
    const xi = Math.round(x)
    const yi = Math.round(y)
    return xi >= 0 && yi >= 0 && xi < W && yi < H && buf[yi * W + xi] >= 10
  }
  let covered = 0
  for (const s of samples) {
    let hit = false
    for (let dy = -2; dy <= 2 && !hit; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx * dx + dy * dy > 5) continue
        if (rib(s.sx + dx, s.sy + dy)) {
          hit = true
          break
        }
      }
    }
    if (hit) covered++
  }
  const arc: number[] = [0]
  for (let i = 1; i < samples.length; i++) arc.push(arc[i - 1] + Math.hypot(samples[i].sx - samples[i - 1].sx, samples[i].sy - samples[i - 1].sy))
  const cuts: number[] = []
  {
    let acc = 0
    let next = FLOW_DEPTH_F2_CHEVRON_FIRST_PX
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i]
      const b = samples[i + 1]
      const seg = Math.hypot(b.sx - a.sx, b.sy - a.sy)
      if (seg < 1e-6) continue
      while (next <= acc + seg) {
        cuts.push(next)
        next += FLOW_DEPTH_F2_CHEVRON_SPACING_PX
      }
      acc += seg
    }
  }
  const nearCut = (s: number): boolean => cuts.some((c) => s >= c - 3.5 && s <= c + 4.5)
  const totalM = samples.length ? samples[samples.length - 1].dM : 0
  let farMinPx = Infinity
  for (let i = 1; i < samples.length - 1; i++) {
    const s = samples[i]
    if (s.dM < totalM * 0.5) continue
    if (nearCut(arc[i])) continue
    const a = samples[i - 1]
    const b = samples[i + 1]
    let tx = b.sx - a.sx
    let ty = b.sy - a.sy
    const tl = Math.hypot(tx, ty)
    if (tl < 1e-6) continue
    tx /= tl
    ty /= tl
    let run = 0
    let best = 0
    for (let t = -6; t <= 6; t += 0.25) {
      if (rib(s.sx - ty * t, s.sy + tx * t)) {
        run += 0.25
        if (run > best) best = run
      } else run = 0
    }
    if (best < farMinPx) farMinPx = best
  }
  return {
    farMinPx: farMinPx === Infinity ? null : farMinPx,
    covered,
    samples: samples.length,
    wNear: samples.length ? samples[0].w : null,
    wFar: samples.length ? samples[samples.length - 1].w : null,
  }
}

// ============================================================================ 상수 · 후보 A
describe('v1.4.0 FlowDepth Adaptive 2.0 — 상수·롤백 플래그', () => {
  it('버전 1.4.0 · 마스터 flowDepthV2 + 항목별 롤백 플래그 5종 기본 ON', () => {
    expect(APP_VERSION).toBe('1.4.1')
    for (const k of [
      'flowDepthV2',
      'flowDepthTiltV2',
      'flowDepthBlockV2',
      'flowDepthPrecisionEntryV2',
      'flowDepthInitialReadyV2',
      'flowDepthModeBadgeV2',
    ] as const) {
      expect(DEFAULT_FEATURE_FLAGS[k], k).toBe(true)
    }
    // 기존 v1.2.0·v1.3.2 플래그 유지
    expect(DEFAULT_FEATURE_FLAGS.flowDepthAdaptive).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.flowDepthHysteresis).toBe(true)
  })

  it('후보 A 수치 — k=0.50 · ty=8 · s0=1.10 · yBot=132 · 블록 V≥0.80 · 롤백 값 분리', () => {
    expect(FLOW_DEPTH_TILT).toEqual({ yBot: 132, ty: 8, k: 0.5, s0: 1.1 })
    expect(FLOW_DEPTH_TILT_PARAMS).toEqual({ yBot: 132, ty: 8, k: 0.5, s0: 1.1 })
    expect(LEGACY_FLOW_DEPTH_TILT).toEqual({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 })
    expect(LEGACY_FLOW_DEPTH_TILT_PARAMS).toEqual({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 })
    expect(FLOW_DEPTH_BLOCK_TOP_MIN_V).toBe(0.8)
    expect(LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V).toBe(0.85)
    // 소실점은 화면 위 외부: 8 − 136/0.5 = −264
    expect(8 - (H - 8) / 0.5).toBe(-264)
  })

  it('PRECISION 진입 완화 수치 — 회전 20m/TTC 8s(해제 >30m) · 골목 12+3초(해제 ≤9) · 빠른 걸음 2초 · 안전 수치 유지', () => {
    expect(FLOW_DEPTH_PRECISION_TURN_M).toBe(20)
    expect(FLOW_DEPTH_PRECISION_TURN_RELEASE_M).toBe(30)
    expect(FLOW_DEPTH_PRECISION_TTC_SEC).toBe(8)
    expect(FLOW_DEPTH_ALLEY_DENSITY_ENTER).toBe(12)
    expect(FLOW_DEPTH_ALLEY_DENSITY_EXIT).toBe(9)
    expect(FLOW_DEPTH_ALLEY_ENTER_HOLD_MS).toBe(3000)
    expect(FLOW_DEPTH_FAST_ENTER_MPS).toBe(1.9)
    expect(FLOW_DEPTH_FAST_ENTER_HOLD_MS).toBe(2000)
    // 안전 불변
    expect(FLOW_DEPTH_RUN_ENTER_MPS).toBe(2.5)
    expect(FLOW_DEPTH_RUN_ENTER_HOLD_MS).toBe(2000)
    expect(FLOW_DEPTH_MIN_DWELL_MS).toBe(8000)
    expect(FLOW_DEPTH_BANNER_RELEASE_GRACE_MS).toBe(5000)
    // 롤백(v1.3.3)
    expect(LEGACY_FLOW_DEPTH_PRECISION_TURN_M).toBe(30)
    expect(LEGACY_FLOW_DEPTH_PRECISION_TURN_RELEASE_M).toBe(40)
    expect(LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER).toBe(8)
  })

  it('플래그 헬퍼 — 마스터 OFF 면 모든 항목 OFF · 항목만 OFF 도 각각 롤백', () => {
    expect(flowDepthV2Enabled({})).toBe(true)
    expect(flowDepthTiltV2Enabled({ flowDepthV2: false })).toBe(false)
    expect(flowDepthBlockV2Enabled({ flowDepthV2: false })).toBe(false)
    expect(flowDepthPrecisionEntryV2Enabled({ flowDepthV2: false })).toBe(false)
    expect(flowDepthInitialReadyV2Enabled({ flowDepthV2: false })).toBe(false)
    expect(flowDepthModeBadgeV2Enabled({ flowDepthV2: false })).toBe(false)
    expect(flowDepthTiltV2Enabled({ flowDepthTiltV2: false })).toBe(false)
    expect(flowDepthTiltV2Enabled({ flowDepthBlockV2: false })).toBe(true)
    expect(flowDepthBlockV2Enabled({ flowDepthBlockV2: false })).toBe(false)
    expect(flowDepthPrecisionEntryV2Enabled({ flowDepthPrecisionEntryV2: false })).toBe(false)
  })
})

// ============================================================================ 실제 렌더러 — 도보 250m · 야간 150m
describe('v1.4.0 렌더러 — 도보 250m 씬 블록 3/3 · 가림 0px · 리본 ≥3px', () => {
  const walk = buildWalkScene()

  it('장면 확인 — span 250m · 도로 8 + 골목 6 · 건물 44 · 회전 42m (밀도 5.6 → 상태 머신 WALK)', () => {
    expect(walk.model.spanM).toBe(250)
    expect(walk.model.lines.length).toBe(8)
    expect(walk.model.detail?.minor.length).toBe(6)
    expect(walk.model.detail?.buildings.length).toBe(44)
    expect(alleyDensityPer100m(walk.model)).toBeCloseTo(5.6, 5)
  })

  it('F2 후보 A — 블록 3/3 채택(h 3~4) · 보호 마스크/도로/골목 가림 0px · 20,736 B', () => {
    const f = renderFlowDepthFrame(walk.model, 'WALK', {})
    expect(f.kind).toBe('F2')
    expect(f.fallback).toBe(false)
    expect(f.packed.length).toBe(20736)
    expect(pixelsValid(f.px)).toBe(true)
    const meta = f.meta as unknown as ReturnType<typeof renderF2>['meta']
    expect(meta.tilt).toEqual({ yBot: 132, ty: 8, k: 0.5, s0: 1.1 })
    expect(meta.blocks.count).toBe(3)
    for (const b of meta.blocks.accepted) {
      expect(b.h).toBeGreaterThanOrEqual(3)
      expect(b.h).toBeLessThanOrEqual(4)
    }
    expect(meta.occlusion.changedProtected).toBe(0)
    expect(meta.occlusion.changedRoad).toBe(0)
    expect(meta.occlusion.changedAlley).toBe(0)
    expect(meta.occlusion.changedPx).toBeGreaterThan(0)
  })

  it('리본 — 근거리 5px → 원거리 3px · 원거리 최소 3px · 샘플 전부 커버(단절 0)', () => {
    const f2 = renderF2(walk.model)
    expect(f2.meta.ribbon.wNear).toBe(5)
    expect(f2.meta.ribbon.wFar).toBe(3)
    const rib = ribbonFarMinPx(walk.model, FLOW_DEPTH_TILT_PARAMS)
    expect(rib.wNear).toBe(5)
    expect(rib.wFar).toBe(3)
    expect(rib.farMinPx).not.toBeNull()
    expect(rib.farMinPx!).toBeGreaterThanOrEqual(3)
    expect(rib.covered).toBe(rib.samples)
  })

  it('롤백 — flowDepthV2=false → v1.3.3(k=0.40·ty=12·V≥0.85) 블록 0 · flowDepthTiltV2=false(k=0.40·ty=12) 블록 0 · flowDepthBlockV2=false(V≥0.85) 는 야간 V=0.843 블록 기각', () => {
    const legacy = renderFlowDepthFrame(walk.model, 'WALK', { flowDepthV2: false })
    expect(legacy.kind).toBe('F2')
    const lm = legacy.meta as unknown as ReturnType<typeof renderF2>['meta']
    expect(lm.tilt).toEqual({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 })
    expect(lm.blocks.count).toBe(0)

    const oldTilt = renderFlowDepthFrame(walk.model, 'WALK', { flowDepthTiltV2: false })
    const tm = oldTilt.meta as unknown as ReturnType<typeof renderF2>['meta']
    expect(tm.tilt).toEqual({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 })
    expect(tm.blocks.count).toBe(0)

    // 후보 A 와 v1.3.3 출력은 실제로 다르다
    const cur = renderFlowDepthFrame(walk.model, 'WALK', {})
    let diff = 0
    for (let i = 0; i < legacy.px.length; i++) if (legacy.px[i] !== cur.px[i]) diff++
    expect(diff).toBeGreaterThan(1000)
  })

  it('항목 롤백 — flowDepthBlockV2=false(V≥0.85) 면 야간 씬 V=0.843 블록이 기각돼 2/3 (기본 0.80 은 3/3)', () => {
    const night = buildNightScene()
    const def = renderF2(night.model)
    expect(def.meta.blocks.count).toBe(3)
    expect(def.meta.blocks.accepted.some((b) => b.vertScale < 0.85)).toBe(true)
    const oldV = renderFlowDepthFrame(night.model, 'WALK', { flowDepthBlockV2: false })
    const om = oldV.meta as unknown as ReturnType<typeof renderF2>['meta']
    expect(om.tilt).toEqual({ yBot: 132, ty: 8, k: 0.5, s0: 1.1 })
    expect(om.blocks.count).toBe(2)
    expect(om.occlusion.changedProtected).toBe(0)
  })
})

describe('v1.4.0 렌더러 — 야간 복잡 골목 150m 씬 ty=8 [WC] 핀 안전 클램프', () => {
  const night = buildNightScene()

  it('장면 확인 — span 150m · 도로 4 + 골목 11 · 회전 9m (밀도 10.0 → 상태 머신 PRECISION/E)', () => {
    expect(night.model.spanM).toBe(150)
    expect(night.model.lines.length).toBe(4)
    expect(night.model.detail?.minor.length).toBe(11)
    expect(alleyDensityPer100m(night.model)).toBeCloseTo(10, 5)
  })

  it('F2(ty=8) — [WC] 핀 topY=6(≥ 안전 여백 6, 안전 클램프) · fallback=false · 화면 밖 잘림 0 · 배지 6..18', () => {
    const res = renderF2(night.model)
    const pin = res.meta.pin
    expect(pin).not.toBeNull()
    expect(pin!.fallback).toBe(false)
    expect(pin!.safeMargin).toBe(pin!.topY)
    expect(pin!.topY).toBeGreaterThanOrEqual(FLOW_DEPTH_SAFE_TOP_PX)
    expect(pin!.topY).toBe(6) // 실측: cy=33 → poleH=15 → topY=6 (안전 클램프 경계, 잘림 아님)
    expect(pin!.badgeTop).toBe(6)
    expect(pin!.badgeBottom).toBeLessThan(H)
    expect(pin!.foot[1]).toBe(33)
    // 픽셀 예산·가림 불변
    expect(pixelsValid(res.px)).toBe(true)
    expect(res.meta.occlusion.changedProtected).toBe(0)
    expect(res.meta.occlusion.changedRoad).toBe(0)
    expect(res.meta.occlusion.changedAlley).toBe(0)
    expect(res.meta.blocks.count).toBe(3)
  })

  it('planWcPin 안전 클램프 — 목표 접지 y(클램프 후 ≥12) 어디서도 topY ≥ 6 (위로 잘리거나 화면 밖으로 넘어가지 않는다)', () => {
    for (const cy of [12, 13, 20, 23, 24, 26, 30, 33, 38, 60, 100, 143]) {
      const p = planWcPin(100, cy)
      expect(p.topY, `cy=${cy}`).toBeGreaterThanOrEqual(FLOW_DEPTH_SAFE_TOP_PX)
      expect(p.badgeBottom, `cy=${cy}`).toBeLessThan(H)
      expect(p.topY, `cy=${cy}`).toBeLessThanOrEqual(cy)
    }
    expect(planWcPin(178, 33).topY).toBe(6)
  })

  it('야간 씬 F2 리본 원거리 최소 3px · 3/3 블록 · E 렌더와 다른 출력', () => {
    const f2 = renderF2(night.model)
    const rib = ribbonFarMinPx(night.model, FLOW_DEPTH_TILT_PARAMS)
    expect(rib.farMinPx).not.toBeNull()
    expect(rib.farMinPx!).toBeGreaterThanOrEqual(3)
    expect(rib.covered).toBe(rib.samples)
    const e = renderE(night.model, {})
    expect(e.length).toBe(W * H)
    expect(f2.px.some((v, i) => v !== e[i])).toBe(true)
  })
})

// ============================================================================ 상태 머신 v2
describe('v1.4.0 FlowDepthModeMachine — PRECISION 진입 완화(flowDepthV2) · 안전 불변', () => {
  type Step = (m: FlowDepthModeMachine, nowMs: number, speed: number | null, turn?: number | null, density?: number, banner?: boolean, ttcSec?: number | null) => string
  const step: Step = (m, nowMs, speed, turn = null, density = 4, banner = false, ttcSec = null) =>
    m.update({ nowMs, speedMps: speed, distanceToNextTurnM: turn, alleyDensity: density, banner, ttcSec })
  const v2 = () => new FlowDepthModeMachine({ hysteresisV2: true, flowDepthV2: true })

  it('회전 임박 — 진입 ≤20m (25m 는 WALK) · 해제 >30m (30m 는 유지)', () => {
    const m = v2()
    expect(step(m, 0, 1.3, 25)).toBe('WALK')
    expect(step(m, 1000, 1.3, 21)).toBe('WALK')
    expect(step(m, 2000, 1.3, 20)).toBe('PRECISION')
    // 8초 dwell 전에는 31m 여도 유지 (진입 t=2000 → 해제는 ≥10000)
    expect(step(m, 5000, 1.3, 31)).toBe('PRECISION')
    expect(step(m, 9999, 1.3, 31)).toBe('PRECISION')
    expect(step(m, 10000, 1.3, 31)).toBe('WALK')
    // 30m(경계)는 해제 조건 >30m 미충족 — 빠른 걸음 해제 타이머도 진입 시 리셋(1.3 m/s <1.6 이 5초)
    const n = v2()
    expect(step(n, 0, 1.3, 20)).toBe('PRECISION')
    expect(step(n, 8000, 1.3, 30)).toBe('PRECISION')
    expect(step(n, 9000, 1.3, 30.1)).toBe('PRECISION') // fastBelow 8,000 시작 → 1초 < 5초
    expect(step(n, 12999, 1.3, 30.1)).toBe('PRECISION')
    expect(step(n, 13000, 1.3, 30.1)).toBe('WALK')
  })

  it('TTC ≤8초 병행 — 속도 표본이 있을 때만(신뢰 TTC). 8.1초·속도 null TTC 6초는 무시', () => {
    const m = v2()
    expect(step(m, 0, 1.3, 100, 4, false, 8.1)).toBe('WALK')
    expect(step(m, 1000, 1.3, 100, 4, false, 8)).toBe('PRECISION')
    const t = v2()
    expect(step(t, 0, null, 100, 4, false, 6)).toBe('WALK') // 신뢰할 속도가 없으면 TTC 무시
    const r = v2()
    expect(step(r, 0, 1.3, 100, 4, false, 6)).toBe('PRECISION')
    // TTC 가 8초를 넘고 다음 회전도 멀면(>30) — 빠른 걸음 해제 5초(4,000 시작) + dwell 8초 → 9,000 해제
    expect(step(r, 4000, 1.3, 100, 4, false, null)).toBe('PRECISION')
    expect(step(r, 8000, 1.3, 100, 4, false, null)).toBe('PRECISION') // fastBelow 4,000 + 5,000 = 9,000 전
    expect(step(r, 8999, 1.3, 100, 4, false, null)).toBe('PRECISION')
    expect(step(r, 9000, 1.3, 100, 4, false, null)).toBe('WALK')
  })

  it('골목 밀도 — ≥12 가 3초 지속돼야 진입 · 11 은 제외 · 해제 ≤9', () => {
    const m = v2()
    expect(step(m, 0, 1.3, 100, 11)).toBe('WALK')
    expect(step(m, 1000, 1.3, 100, 12)).toBe('WALK') // 지속 시작 1,000
    expect(step(m, 3999, 1.3, 100, 12)).toBe('WALK')
    expect(step(m, 4000, 1.3, 100, 12)).toBe('PRECISION')
    // 지속 조건 리셋 — 12가 11로 떨어지면 타이머 초기화
    const j = v2()
    expect(step(j, 0, 1.3, 100, 12)).toBe('WALK')
    expect(step(j, 2000, 1.3, 100, 11)).toBe('WALK')
    expect(step(j, 3000, 1.3, 100, 12)).toBe('WALK')
    expect(step(j, 5000, 1.3, 100, 12)).toBe('WALK')
    expect(step(j, 6000, 1.3, 100, 12)).toBe('PRECISION')
    // 해제 — 밀도 10 은 ≤9 아님(유지), 9 + dwell 8초 뒤 WALK
    const m2 = v2()
    expect(step(m2, 0, 1.3, 100, 12)).toBe('WALK')
    expect(step(m2, 3000, 1.3, 100, 12)).toBe('PRECISION')
    expect(step(m2, 5000, 1.3, 100, 10)).toBe('PRECISION')
    expect(step(m2, 7000, 1.3, 100, 9)).toBe('PRECISION')
    expect(step(m2, 10999, 1.3, 100, 9)).toBe('PRECISION') // dwell 7.999초
    expect(step(m2, 11000, 1.3, 100, 9)).toBe('WALK') // 3,000 진입 + 8,000 dwell
  })

  it('빠른 걸음 — ≥1.9 m/s 가 2초 지속돼야 진입 · 1회 표본은 즉시 진입하지 않는다 · 해제 <1.6 5초 + dwell', () => {
    const m = v2()
    expect(step(m, 0, 1.9, 100)).toBe('WALK')
    expect(step(m, 1999, 1.9, 100)).toBe('WALK')
    expect(step(m, 2000, 1.9, 100)).toBe('PRECISION')
    // 노이즈 1회 표본
    const n = v2()
    expect(step(n, 0, 1.9, 100)).toBe('WALK')
    expect(step(n, 1000, 1.7, 100)).toBe('WALK')
    expect(step(n, 2000, 1.9, 100)).toBe('WALK')
    expect(step(n, 3000, 1.7, 100)).toBe('WALK')
    // 해제 — entry t=2000(dwell ≥10000) · <1.6 from 3000 → 8000 에도 dwell 미달, 10000 에 WALK
    const r = v2()
    expect(step(r, 0, 1.9, 100)).toBe('WALK')
    expect(step(r, 2000, 1.9, 100)).toBe('PRECISION')
    expect(step(r, 3000, 1.5, 100)).toBe('PRECISION')
    expect(step(r, 7999, 1.5, 100)).toBe('PRECISION')
    expect(step(r, 8000, 1.5, 100)).toBe('PRECISION') // dwell 6초
    expect(step(r, 10000, 1.5, 100)).toBe('WALK')
  })

  it('안전 불변 — RUN ≥2.5 m/s 2초(최우선) · 이탈 배너 즉시 E · 8초 dwell · 배너 해제 5초 유예', () => {
    const run = v2()
    expect(step(run, 0, 2.5, 100)).toBe('WALK')
    expect(step(run, 1999, 2.5, 100)).toBe('WALK')
    expect(step(run, 2000, 2.5, 100)).toBe('RUN')

    const b = v2()
    expect(step(b, 0, 1.3, 100, 4, true)).toBe('PRECISION')
    expect(step(b, 1000, 1.3, 100, 4, false)).toBe('PRECISION')
    // 1,000 해제 → 빠른 걸음 해제 5초(6,000) + 정상 상태 5초(11,000) · dwell 8초 모두 충족해야
    expect(step(b, 6000, 1.3, 100, 4, false)).toBe('PRECISION')
    expect(step(b, 8000, 1.3, 100, 4, false)).toBe('PRECISION') // dwell 8초 충족이지만 유예 미충족
    expect(step(b, 10999, 1.3, 100, 4, false)).toBe('PRECISION')
    expect(step(b, 11000, 1.3, 100, 4, false)).toBe('WALK')

    // 배너가 오래 유지되다 풀리면 그 시점부터 5초 정상 상태 유예(8초 dwell 은 이미 충족)
    const g = v2()
    expect(step(g, 0, 1.3, 100, 4, true)).toBe('PRECISION')
    for (let tt = 1000; tt <= 9000; tt += 1000) expect(step(g, tt, 1.3, 100, 4, true), `t=${tt}`).toBe('PRECISION')
    expect(step(g, 10000, 1.3, 100, 4, false)).toBe('PRECISION')
    expect(step(g, 14999, 1.3, 100, 4, false)).toBe('PRECISION')
    expect(step(g, 15000, 1.3, 100, 4, false)).toBe('WALK')
  })

  it('롤백 — flowDepthV2 미지정/ false → v1.3.3 기준(30m 즉시·골목 8 즉시·빠른 걸음 1회 즉시)', () => {
    for (const opts of [{ hysteresisV2: true, flowDepthV2: false }, { hysteresisV2: true }]) {
      const m = new FlowDepthModeMachine(opts)
      expect(step(m, 0, 1.3, 25)).toBe('PRECISION')
    }
    const a = new FlowDepthModeMachine({ hysteresisV2: true })
    expect(step(a, 0, 1.3, 100, LEGACY_FLOW_DEPTH_ALLEY_DENSITY_ENTER)).toBe('PRECISION')
    const f = new FlowDepthModeMachine({ hysteresisV2: true })
    expect(step(f, 0, 1.9, 100)).toBe('PRECISION')
    // 플러그인은 flowDepthPrecisionEntryV2=false 일 때 machine flowDepthV2=false 로 만든다(소스 배선 고정)
    const src = readFileSync(fileURLToPath(new URL('../src/glasses/plugin.ts', import.meta.url)), 'utf-8')
    expect(src).toContain("flowDepthV2: this.flowDepthV2Flag('flowDepthPrecisionEntryV2')")
  })
})

// ============================================================================ 실제 렌더러 판정
describe('v1.4.0 실제 렌더러 판정 · 모드 배지 근거', () => {
  it('effectiveFlowDepthRendererKind — F2→2.5D · E/배너 강제 E/ORIGINAL→평면', () => {
    const model = { banner: undefined as string | undefined }
    expect(effectiveFlowDepthRendererKind(model, 'WALK', {})).toBe('F2')
    expect(effectiveFlowDepthRendererKind(model, 'OVERVIEW', {})).toBe('F2')
    expect(effectiveFlowDepthRendererKind(model, 'PRECISION', {})).toBe('E')
    expect(effectiveFlowDepthRendererKind(model, 'RUN', {})).toBe('ORIGINAL')
    expect(effectiveFlowDepthRendererKind(model, 'FALLBACK', {})).toBe('ORIGINAL')
    expect(effectiveFlowDepthRendererKind(model, 'WALK', { flowDepthAdaptive: false })).toBe('ORIGINAL')
    // 이탈 배너가 있으면 WALK 라도 실제 프레임은 E
    expect(effectiveFlowDepthRendererKind({ banner: '경로 이탈 30m · 메뉴에서 재탐색' }, 'WALK', {})).toBe('E')
    expect(effectiveFlowDepthRendererKind(model, 'WALK', { perspectiveProjection: false })).toBe('E')
  })
})

// ============================================================================ 폰 설정 토글 명칭
describe('v1.4.0 폰 설정 — 적응형 입체 지도(5개 국어) · 롤백 문구 분리', () => {
  it('토글 명칭 `적응형 입체 지도` + 1줄 설명(입체 2.5D · 회전/골목/빠른 걸음 평면) — 5개 국어', () => {
    expect(PHONE_FLOW_DEPTH_TEXT.ko.toggleLabel).toBe('적응형 입체 지도')
    expect(PHONE_FLOW_DEPTH_TEXT.ko.desc).toContain('2.5D')
    expect(PHONE_FLOW_DEPTH_TEXT.ko.desc).toContain('평면')
    expect(PHONE_FLOW_DEPTH_TEXT.ko.desc).toContain('회전')
    expect(PHONE_FLOW_DEPTH_TEXT.ko.desc).toContain('골목')
    const langs = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant'] as const
    for (const l of langs) {
      expect(PHONE_FLOW_DEPTH_TEXT[l].toggleLabel.length, l).toBeGreaterThan(0)
      expect(PHONE_FLOW_DEPTH_TEXT[l].desc, l).toContain('2.5D')
      expect(PHONE_FLOW_DEPTH_TEXT[l].toggleLabel, l).not.toBe('입체 지도(2.5D) 사용')
    }
    expect(new Set(langs.map((l) => PHONE_FLOW_DEPTH_TEXT[l].toggleLabel)).size).toBe(5)
  })

  it('롤백 문구 — PHONE_FLOW_DEPTH_TEXT_V133 은 v1.3.3 이름 `입체 지도(2.5D) 사용` 그대로', () => {
    expect(PHONE_FLOW_DEPTH_TEXT_V133.ko.toggleLabel).toBe('입체 지도(2.5D) 사용')
    expect(PHONE_FLOW_DEPTH_TEXT_V133.en.toggleLabel).toBe('Use 3D-style map (2.5D)')
    expect(PHONE_FLOW_DEPTH_TEXT_V133.ko.desc).toContain('회전이 가까우면 평면')
  })
})

// ============================================================================ plugin 통합 — 첫 화면 INITIALIZING · 모드 배지 · 롤백
const NOW0 = new Date('2027-01-02T12:00:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }
function east(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.lat, longitude: BASE.lon + m * LON_PER_M }
}
function fac(id: string, lat: number, lon: number, name = '화장실'): DisplayFacility {
  return {
    id, lat, lon, name, access: 'public', opening_hours: '24/7', timezone: 'Asia/Seoul', fee: 'no',
    wheelchair: 'yes', changing_table: null, source_refs: [id], source_updated_at: null,
    location_confidence: 0.9, layer: 'odbl',
  } as DisplayFacility
}
const ROADS: RoadLine[] = [{ classCode: 3, points: [[BASE.lat, BASE.lon - 0.003], [BASE.lat, BASE.lon + 0.005]] }]

function fakeBridge() {
  const calls = { image: [] as any[], rebuild: [] as any[], upgrade: [] as any[] }
  let locCb: ((l: any) => void) | null = null
  const storage = new Map<string, string>()
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer() { return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: any) { calls.image.push(d); return 0 },
    onEvenHubEvent() { return () => undefined },
    async shutDownPageContainer() { return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
    async getLocalStorage(key: string) { return storage.get(key) ?? '' },
    async setLocalStorage(key: string, value: string) { storage.set(key, value); return true },
  }
  return { bridge, calls, storage, loc: (l: any) => locCb?.(l) }
}

function routeFor(turnM = 40, totalM = 300): RouteResult {
  return {
    provider: 'ors', distance: totalM, duration: 240,
    polyline: [
      [BASE.lon, BASE.lat] as Coord,
      [BASE.lon + turnM * LON_PER_M, BASE.lat] as Coord,
      [BASE.lon + totalM * LON_PER_M, BASE.lat] as Coord,
    ],
    steps: [
      { distance: turnM, duration: 30, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0, location: [BASE.lon, BASE.lat] as Coord },
      { distance: totalM - turnM, duration: 210, maneuverType: 'right', instruction: INSTR, geometryIndex: 1, location: [BASE.lon + turnM * LON_PER_M, BASE.lat] as Coord },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: INSTR, geometryIndex: 2, location: [BASE.lon + totalM * LON_PER_M, BASE.lat] as Coord },
    ],
    fetchedAt: 1, origin: [BASE.lon, BASE.lat] as Coord, destination: { lat: BASE.lat, lon: BASE.lon + totalM * LON_PER_M } as unknown as Coord,
    attribution: 'ORS · OSM 도보경로',
  }
}

async function setup(opts: { flags?: Record<string, boolean>; deferredRoads?: boolean; turnM?: number } = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const facilities = [fac('osm:n1', east(300).latitude, east(300).longitude, '부산역 화장실')]
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const route = routeFor(opts.turnM ?? 40, 300)
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (_req: RouteRequest) => Promise.resolve({ ...route, provider: id }),
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now })
  const fb = fakeBridge()
  let resolveRoads: ((lines: RoadLine[] | null) => void) | null = null
  const roadGate = opts.deferredRoads === true
    ? new Promise<RoadLine[] | null>((resolve) => { resolveRoads = resolve })
    : null
  let roadCalls = 0
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: { latitude: BASE.lat, longitude: BASE.lon, heading: 90, accuracy: 8, timestamp: NOW0 },
    loadFacilities: async () => ({ facilities, region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => {
      roadCalls++
      if (roadGate) return roadGate
      return ROADS
    },
    lang: 'ko', now, unlockDelayMs: 1, flags: { inputReliabilityV3: false, ...(opts.flags ?? {}) },
    routingSettings: store, routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  const p: any = plugin as any
  return {
    fb, plugin, p,
    advance(ms: number) { nowMs += ms },
    resolveRoads(lines: RoadLine[] | null = ROADS) { resolveRoads?.(lines) },
    roadCalls: () => roadCalls,
    async toMove(index = 0) {
      await plugin.handleEvent({ listEvent: { currentSelectItemIndex: index, eventType: CLICK } })
      await sleep(6)
      await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
      await sleep(20)
    },
    async routeIt() {
      const r = await plugin.handleEvent({ textEvent: { eventType: CLICK } })
      await sleep(20)
      return r
    },
  }
}

const sketchImages = (fb: { calls: { image: any[] } }) => fb.calls.image.filter((d) => d.containerID === CID.sketch)
const textOf = (spec: any, name: string) => spec.texts.find((x: any) => x.name === name)?.content ?? ''

describe('v1.4.0 첫 화면 INITIALIZING — dots 빈 프레임 미노출 · 지도 준비 중 · 도로 도착 뒤 F2', () => {
  it('도로 응답 전: sketch 프레임 0장(전송 보류) · 다이얼은 즉시 전송 · 본문 `지도 준비 중…` · 도로 도착 뒤 F2 1장', async () => {
    const s = await setup({ deferredRoads: true })
    await s.toMove()
    // 도로 요청은 시작됐고 아직 응답 전
    expect(s.roadCalls()).toBeGreaterThanOrEqual(1)
    expect(s.p.roadPendingKey).not.toBe('')
    expect(s.plugin.snapshot().flowDepthMapState).toBe('INITIALIZING')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('지도 준비 중…')
    // 방향·거리 텍스트·다이얼은 네트워크 대기 없이 즉시 선출력(다이얼 이미지 전송 확인)
    expect(s.fb.calls.image.some((d) => d.containerID === CID.dial)).toBe(true)
    // dots 빈 프레임(비검정 6.2%)을 그대로 노출하지 않는다 — 약도 이미지 0장
    expect(sketchImages(s.fb).length).toBe(0)

    s.resolveRoads(ROADS)
    await sleep(40)
    expect(s.plugin.snapshot().flowDepthMapState).toBe('READY')
    const info = textOf(s.plugin.buildSpec(), 'bodyInfo')
    expect(info).not.toContain('지도 준비 중…')
    expect(info).toContain('2.5D')
    expect(info).toContain('약도 · 안내 아님')
    const sketches = sketchImages(s.fb)
    expect(sketches.length).toBe(1)
    expect(sketches[0].imageData.length).toBe(20736)
    // 실제 전송 프레임 = 현재 모델의 F2 후보 A 출력과 바이트 동일
    const expected = renderFlowDepthFrame(s.p.sketch, 'WALK', s.p.flowDepthFlags())
    expect(expected.kind).toBe('F2')
    expect(sketches[0].imageData).toEqual(Array.from(expected.packed))
  })

  it('직전 정상 프레임이 있으면 우선 유지 — 도로 대기 중에도 그 프레임을 그대로 보여 준다(준비 안내는 본문에)', async () => {
    const s = await setup({ deferredRoads: true })
    const sentinel = new Array(20736).fill(9)
    s.p.lastValidSketchRaw = sentinel
    s.p.lastValidSketchSize = '288x144'
    await s.toMove()
    expect(s.plugin.snapshot().flowDepthMapState).toBe('INITIALIZING')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('지도 준비 중…')
    const sketches = sketchImages(s.fb)
    expect(sketches.length).toBe(1)
    expect(sketches[0].imageData).toEqual(sentinel)
  })

  it('안전 조건 우선 — 회전 15m(≤20) 경로는 도로 도착 뒤 첫 약도가 F2 가 아니라 E(평면) · 배지 `평면`', async () => {
    const s = await setup({ deferredRoads: true, turnM: 15 })
    await s.toMove()
    expect(await s.routeIt()).toBe('routed')
    // 도로 응답 전이라 약도는 아직 없지만 상태 머신은 이미 회전 ≤20m → PRECISION
    expect(s.plugin.snapshot().flowDepthMode).toBe('PRECISION')
    expect(s.plugin.snapshot().flowDepthRenderer).toBe('E')
    expect(s.plugin.snapshot().flowDepthBadge).toBe('평면')
    expect(sketchImages(s.fb).length).toBe(0)
    s.resolveRoads(ROADS)
    await sleep(60)
    expect(s.plugin.snapshot().flowDepthMapState).toBe('READY')
    expect(s.plugin.snapshot().flowDepthRenderer).toBe('E')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).toContain('평면')
    const sketches = sketchImages(s.fb)
    expect(sketches.length).toBeGreaterThanOrEqual(1)
    const expected = renderFlowDepthFrame(s.p.sketch, 'PRECISION', s.p.flowDepthFlags())
    expect(expected.kind).toBe('E')
    expect(sketches[sketches.length - 1].imageData).toEqual(Array.from(expected.packed))
  })

  it('롤백 — flowDepthInitialReadyV2=false 면 v1.3.3 처럼 dots 프레임을 먼저 보낸다(지도 준비 중 없음)', async () => {
    const s = await setup({ deferredRoads: true, flags: { flowDepthInitialReadyV2: false } })
    await s.toMove()
    expect(s.plugin.snapshot().flowDepthMapState).toBe('READY')
    expect(textOf(s.plugin.buildSpec(), 'bodyInfo')).not.toContain('지도 준비 중…')
    expect(sketchImages(s.fb).length).toBe(1) // dots F2 원출력 즉시 전송(v1.3.3)
    s.resolveRoads(ROADS)
    await sleep(30)
    // 도로 도착 → 재기준(새 키)은 다음 예약 간격(고정 시계 4초) 뒤 전송된다
    s.advance(5000)
    await s.p.renderPage()
    await sleep(20)
    expect(sketchImages(s.fb).length).toBe(2) // dots → roads 교체(v1.3.3)
  })
})

describe('v1.4.0 짧은 모드 배지 — 실제 렌더러 기준 1토큰 · 기존 bodyInfo 재사용 · rebuild 0 · 롤백', () => {
  it('일반 보행(F2) → 범례 줄 끝 `· 2.5D` · 텍스트 컨테이너 추가 없음(8개 그대로) · 지도 가림 없음', async () => {
    const s = await setup()
    await s.toMove()
    const spec: any = s.plugin.buildSpec()
    const info = textOf(spec, 'bodyInfo')
    expect(info).toContain('약도 · 안내 아님 · ▲ 나 · [WC] 화장실 · 2.5D')
    expect(spec.texts.map((t: any) => t.name)).toEqual([
      'dirWord', 'dirDist', 'dirState', 'dirBasis', 'dialLabel', 'bodyName', 'bodyInfo', 'hintMove',
    ])
    expect(spec.images.map((i: any) => i.name)).toEqual(['dial', 'sketch'])
    expect(s.plugin.snapshot().flowDepthBadge).toBe('2.5D')
  })

  it('렌더러가 E 로 바뀌면(PRECISION) 같은 컨테이너 문구만 `평면` 으로 바뀌고 좌표·크기는 그대로(레이아웃 서명 불변 → rebuild 0)', async () => {
    const s = await setup()
    await s.toMove()
    const walkSpec: any = s.plugin.buildSpec()
    const geom = (sp: any) => sp.texts.map((t: any) => [t.id, t.name, t.x, t.y, t.w, t.h])
    const before = JSON.stringify(geom(walkSpec))
    expect(textOf(walkSpec, 'bodyInfo')).toContain('2.5D')
    // 상태 머신이 PRECISION(E) 을 고른 상황을 만든다
    const rebuildsBefore = s.fb.calls.rebuild.length
    s.p.flowDepthMode = 'PRECISION'
    const eSpec: any = s.plugin.buildSpec()
    expect(textOf(eSpec, 'bodyInfo')).toContain('평면')
    expect(textOf(eSpec, 'bodyInfo')).not.toContain('2.5D')
    expect(JSON.stringify(geom(eSpec))).toBe(before)
    expect(eSpec.texts.length).toBe(walkSpec.texts.length)
    expect(s.plugin.snapshot().flowDepthBadge).toBe('평면')
    // 실제 렌더 요청 — 배지·모드 변경은 기존 텍스트 컨테이너 업그레이드만으로 처리(rebuildPageContainer 0회)
    // (Fast 텍스트 티어 600ms — 고정 시계를 700ms 진행시켜 textContainerUpgrade 가 실행되게 한다)
    s.advance(700)
    await s.p.renderPage()
    await sleep(15)
    expect(s.fb.calls.rebuild.length).toBe(rebuildsBefore)
    expect(s.fb.calls.upgrade.length).toBeGreaterThan(0)
  })

  it('롤백 — flowDepthModeBadgeV2=false 또는 flowDepthV2=false 면 배지 없음(v1.3.3 범례 문구 그대로)', async () => {
    const variants: Array<Record<string, boolean>> = [{ flowDepthModeBadgeV2: false }, { flowDepthV2: false }]
    for (const flags of variants) {
      const s = await setup({ flags })
      await s.toMove()
      const info = textOf(s.plugin.buildSpec(), 'bodyInfo')
      expect(info).toContain('약도 · 안내 아님 · ▲ 나 · [WC] 화장실')
      expect(info).not.toContain('2.5D')
      expect(info).not.toContain('평면')
      expect(s.plugin.snapshot().flowDepthBadge).toBeNull()
    }
  })

  it('롤백 — flowDepthV2=false 면 첫 화면도 v1.3.3(dots 먼저) · 렌더러도 k=0.40·ty=12 원 출력', async () => {
    const s = await setup({ flags: { flowDepthV2: false } })
    await s.toMove()
    expect(s.plugin.snapshot().flowDepthV2).toBe(false)
    s.p.flowDepthMode = 'WALK'
    const frame = renderFlowDepthFrame(s.p.sketch, 'WALK', s.p.flowDepthFlags())
    expect(frame.kind).toBe('F2')
    expect((frame.meta as any).tilt).toEqual({ yBot: 132, ty: 12, k: 0.4, s0: 1.1 })
  })
})
