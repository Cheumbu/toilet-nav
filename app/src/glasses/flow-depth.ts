/**
 * v1.2.0 → v1.4.0 — G2 FlowDepth Adaptive 2.0 적응형 2.5D 약도 렌더러.
 *
 *  · F2 — 원근(k=0.50 · s0=1.10 · ty=8 · yBot=132 — v1.4.0 후보 A) + 수직 [WC] 비콘 핀 + 테이퍼 경로 리본
 *         + 보호 마스크를 통과한 선택 솔리드 블록(최대 3개 · 높이 3~4px · 상단 압축 하한 V≥0.80) + 25/50m 거리 틱(축척바 대신).
 *         롤백(flowDepthV2=false 또는 flowDepthTiltV2=false) → v1.3.3(k=0.40 · ty=12 · V≥0.85).
 *  · E  — 평면 E-70(2D 좌표 그대로) + 수직 [WC] 핀 + 테이퍼 리본 + 기존 축척바.
 *  · ORIGINAL — v1.1.3 `renderSketchGray4()` 원출력(run·fallback·플래그 OFF) — 바이트 동일.
 *  · 모든 프레임 288×144 · 4-bit packed 정확히 20,736 B · 픽셀 0..15 정수.
 *  · NaN/비유한 좌표·예외·크기 불일치 → 자동으로 ORIGINAL 폴백(가짜 프레임 금지).
 *  · 새 권한·새 서버 호출·추가 BLE 프레임 0(다음 예약 약도 프레임이 새 모드를 그린다).
 */
import {
  FLOW_DEPTH_BLOCK_H_MAX,
  FLOW_DEPTH_BLOCK_H_MIN,
  FLOW_DEPTH_BLOCK_TOP_MIN_V,
  FLOW_DEPTH_E_CHEVRON_FIRST_PX,
  FLOW_DEPTH_E_CHEVRON_SPACING_PX,
  FLOW_DEPTH_F2_CHEVRON_FIRST_PX,
  FLOW_DEPTH_F2_CHEVRON_SPACING_PX,
  FLOW_DEPTH_MAX_BLOCKS,
  FLOW_DEPTH_PIN_BADGE_H,
  FLOW_DEPTH_PIN_BADGE_W,
  FLOW_DEPTH_POLE_MAX_PX,
  FLOW_DEPTH_POLE_MIN_PX,
  FLOW_DEPTH_PROTECT_RADII,
  FLOW_DEPTH_RIBBON_CORE_PX,
  FLOW_DEPTH_RIBBON_CORE_V,
  FLOW_DEPTH_RIBBON_OUTER_V,
  FLOW_DEPTH_RIBBON_W_FAR,
  FLOW_DEPTH_RIBBON_W_NEAR,
  FLOW_DEPTH_SAFE_TOP_PX,
  FLOW_DEPTH_TICK_METERS,
  FLOW_DEPTH_TILT,
  LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V,
  LEGACY_FLOW_DEPTH_TILT,
  SKETCH_HEIGHT,
  SKETCH_WIDTH,
} from '../config.ts'
import type { SketchModel } from '../core/roads.ts'
import {
  flowDepthBlockV2Enabled,
  flowDepthRendererKind,
  flowDepthTiltV2Enabled,
  type FlowDepthFlagSubset,
  type FlowDepthMode,
  type FlowDepthRendererKind,
} from '../core/navigation/flow-depth-mode.ts'
import { DIGIT_GLYPHS } from './dial.ts'
import {
  FD_H,
  FD_W,
  TiltCanvas,
  type Pt,
  type TiltParams,
  clamp,
  densify,
  drawMinorTilt,
  drawPassedTilt,
  drawRoadsTilt,
  drawSelfMarker,
  drawThick,
  drawTurnRing,
  fillRing,
  pickCornerBlocks,
  ringBBox,
  strokeRoofEdge,
} from './flow-depth-tilt.ts'
import {
  BANNER_H,
  BANNER_MARKER_MIN_CY,
  COMPASS_CX,
  COMPASS_CY,
  COMPASS_R,
  SKETCH_TARGET_MARGIN,
  WC_BADGE_H,
  WC_BADGE_W,
  clampToView,
  computeTurnIndicator,
  drawBannerBand,
  drawCompassBadge,
  drawMapLabel,
  drawScaleBar,
  drawTurnEdgeIndicator,
  drawWcBadge,
  packGray4,
  renderSketchGray4,
} from './sketch.ts'

/** F2 확정 파라미터(v1.4.0 후보 A — k=0.50 · ty=8 · s0=1.10 · yBot=132) */
export const FLOW_DEPTH_TILT_PARAMS: TiltParams = { ...FLOW_DEPTH_TILT }
/** v1.4.0 롤백 파라미터 — v1.3.3 값(k=0.40 · ty=12 · s0=1.10 · yBot=132) */
export const LEGACY_FLOW_DEPTH_TILT_PARAMS: TiltParams = { ...LEGACY_FLOW_DEPTH_TILT }
export const FD_MAX_BLOCKS = FLOW_DEPTH_MAX_BLOCKS
export const FD_SAFE_TOP = FLOW_DEPTH_SAFE_TOP_PX
export const FD_POLE_MIN = FLOW_DEPTH_POLE_MIN_PX
export const FD_POLE_MAX = FLOW_DEPTH_POLE_MAX_PX
export const FD_PROTECT = FLOW_DEPTH_PROTECT_RADII
export const FD_PACKED_BYTES = (SKETCH_WIDTH * SKETCH_HEIGHT) / 2

// ============================================================================ 수직 [WC] 비콘 핀 (E · F2 공용 규칙)
export interface PinResult {
  foot: [number, number]
  poleH: number
  topY: number
  badgeTop: number
  badgeBottom: number
  safeMargin: number
  fallback: boolean
}

/**
 * 수직 [WC] 비콘 계획 — 접지 고리 + 접지점(밝기 15) + 기둥 `poleH = min(18, targetY − 12 − safeTop)` + 꼭대기 뱃지.
 *  · topY = cy − poleH − 12 ≥ safeTop(6) 를 수학적으로 보장한다. (ty=12 에서도 안전)
 *  · 기둥 공간이 6px 미만이거나 vertical=false 면 바닥 [WC] 뱃지(fallback=true)로 대체한다.
 *  · 접지점 foot 은 넘겨받은 목적지 화면 좌표를 그대로 반올림한 값 — 실제 좌표를 옮기지 않는다.
 */
export function planWcPin(x: number, y: number, vertical = true): PinResult {
  const cx = Math.round(x)
  const cy = Math.round(y)
  if (!vertical) {
    const topY = cy - Math.floor(WC_BADGE_H / 2)
    return {
      foot: [cx, cy],
      poleH: 0,
      topY,
      badgeTop: topY,
      badgeBottom: topY + WC_BADGE_H - 1,
      safeMargin: topY,
      fallback: true,
    }
  }
  const available = cy - 12 - FD_SAFE_TOP
  const poleH = Math.min(FD_POLE_MAX, available)
  if (poleH < FD_POLE_MIN) {
    const topY = cy - Math.floor(WC_BADGE_H / 2)
    return {
      foot: [cx, cy],
      poleH: 0,
      topY,
      badgeTop: topY,
      badgeBottom: topY + WC_BADGE_H - 1,
      safeMargin: topY,
      fallback: true,
    }
  }
  const badgeCy = cy - poleH - 6
  const topY = badgeCy - 6
  return {
    foot: [cx, cy],
    poleH,
    topY,
    badgeTop: topY,
    badgeBottom: badgeCy + 6,
    safeMargin: topY,
    fallback: false,
  }
}

/** PinResult 대로 픽셀에 그린다 — 수직 핀 또는 바닥 [WC] 뱃지 */
export function drawWcPinByPlan(px: Uint8Array, plan: PinResult): void {
  const [cx, cy] = plan.foot
  if (plan.fallback) {
    drawWcBadge(px, FD_W, FD_H, cx, cy)
    return
  }
  const poleH = plan.poleH
  // 1) 바닥 접지 고리(지면에 누운 타원 — 원근 단서) + 접지점(밝기 15)
  const rx = 6.5
  const ry = 2.6
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -7; dx <= 7; dx++) {
      const e = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)
      if (e <= 1.05 && e >= 0.55) {
        const xi = cx + dx
        const yi = cy + dy
        if (xi >= 0 && yi >= 0 && xi < FD_W && yi < FD_H) px[yi * FD_W + xi] = 13
      }
    }
  }
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (Math.hypot(dx, dy) <= 1.3) {
        const xi = cx + dx
        const yi = cy + dy
        if (xi >= 0 && yi >= 0 && xi < FD_W && yi < FD_H) px[yi * FD_W + xi] = 15
      }
    }
  }
  // 2) 기둥 — 4px 검정 헤일로 + 2px 폭 밝기 12 (접지점 → 꼭대기 cy−poleH)
  drawThick(px, cx, cy, cx, cy - poleH, 0, 4, true, null)
  drawThick(px, cx, cy - 1, cx, cy - poleH, 12, 2, true, null)
  // 3) 꼭대기 [WC] 뱃지 — 뱃지 최하단 행 = 기둥 꼭대기 행(cy−poleH) → topY = cy−poleH−12
  const badgeCy = cy - poleH - 6
  drawWcBadge(px, FD_W, FD_H, cx, badgeCy)
}

/** 수직 [WC] 비콘 핀을 계획하고 그린다(편의 함수) */
export function drawWcPinFinal(px: Uint8Array, x: number, y: number, vertical = true): PinResult {
  const plan = planWcPin(x, y, vertical)
  drawWcPinByPlan(px, plan)
  return plan
}

// ============================================================================ 테이퍼 경로 리본 (E · F2 공용 규칙)
export interface RibbonSampleF {
  sx: number
  sy: number
  dM: number
  w: number
}

/** 경로 ahead 를 0.6px 간격 샘플로 따라가며 거리별 리본 폭 5→3px(지수 감쇠, λ=max(22, 0.42·총거리)) 계산 */
export function buildRibbonFinal(
  project: (x: number, y: number) => [number, number],
  ahead: Pt[],
  mPerPx: number,
): RibbonSampleF[] {
  const sub = densify(ahead, 0.6)
  let cum = 0
  const out: RibbonSampleF[] = []
  for (let i = 0; i < sub.length; i++) {
    if (i > 0) cum += Math.hypot(sub[i][0] - sub[i - 1][0], sub[i][1] - sub[i - 1][1])
    const pr = project(sub[i][0], sub[i][1])
    out.push({ sx: pr[0], sy: pr[1], dM: cum * mPerPx, w: FLOW_DEPTH_RIBBON_W_FAR })
  }
  const total = out.length ? out[out.length - 1].dM : 0
  const lambda = Math.max(22, total * 0.42)
  for (const s of out) {
    const f = Math.exp(-s.dM / lambda)
    s.w = clamp(Math.round(FLOW_DEPTH_RIBBON_W_FAR + 2 * f), FLOW_DEPTH_RIBBON_W_FAR, FLOW_DEPTH_RIBBON_W_NEAR)
  }
  return out
}

/**
 * 테이퍼 리본 렌더 — 검정 헤일로(w+2) → 외곽(w px·밝기 10, 5→3px) → 중심선(3px 고정·밝기 15) → 진행 방향 쉐브론 절단.
 *  E  : chevSpacing=27 · chevFirst=18 (현행 sketch.ts cutChevrons 와 같은 간격)
 *  F2 : chevSpacing=20 · chevFirst=14 (D 의 drawRibbonTilt 와 같은 화면 간격)
 */
export function drawRibbonFinal(
  px: Uint8Array,
  samples: RibbonSampleF[],
  guard: Uint8Array | null,
  chevSpacingPx: number,
  chevFirstPx: number,
  maskOut?: Uint8Array | null,
): void {
  if (samples.length < 2) return
  // 1) 검정 헤일로 — 외곽 폭 + 2
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    drawThick(px, a.sx, a.sy, b.sx, b.sy, 0, Math.max(a.w, b.w) + 2, true, guard)
    if (maskOut) drawThick(maskOut, a.sx, a.sy, b.sx, b.sy, 1, Math.max(a.w, b.w) + 2, true, guard)
  }
  // 2) 외곽 리본 — 가까울수록 5px, 멀수록 3px · 밝기 10 고정
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    drawThick(px, a.sx, a.sy, b.sx, b.sy, FLOW_DEPTH_RIBBON_OUTER_V, Math.max(a.w, b.w), true, guard)
  }
  // 3) 중심선 — 3px 고정 · 밝기 15 고정
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    drawThick(px, a.sx, a.sy, b.sx, b.sy, FLOW_DEPTH_RIBBON_CORE_V, FLOW_DEPTH_RIBBON_CORE_PX, true, guard)
  }
  // 4) 진행 방향 쉐브론 절단 (검정 V) — 리본 폭에 비례
  let acc = 0
  let next = chevFirstPx
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    const seg = Math.hypot(b.sx - a.sx, b.sy - a.sy)
    if (seg < 1e-6) continue
    while (next <= acc + seg) {
      const t = (next - acc) / seg
      const x = a.sx + (b.sx - a.sx) * t
      const y = a.sy + (b.sy - a.sy) * t
      const ux = (b.sx - a.sx) / seg
      const uy = (b.sy - a.sy) / seg
      const w = a.w + (b.w - a.w) * t
      const half = w / 2 + 0.9
      const tipX = x + ux * 2.8
      const tipY = y + uy * 2.8
      for (const sgn of [-1, 1]) {
        const wx = x - ux * 2.0 - uy * half * sgn
        const wy = y - uy * 2.0 + ux * half * sgn
        drawThick(px, tipX, tipY, wx, wy, 0, 1, true, guard)
      }
      next += chevSpacingPx
    }
    acc += seg
  }
}

// ============================================================================ E — 평면 E-70 + 수직 [WC] 핀 + 테이퍼 리본
export function renderE(model: SketchModel, flags: FlowDepthFlagSubset = {}): Uint8Array {
  const vertical = flags.verticalWCBeacon !== false
  // 기준 지도: A(renderSketchGray4)와 같은 함수·같은 좌표. [WC] 뱃지(목표)와 지도 라벨만 뺀 상태로 먼저 그린 뒤
  //  리본·핀·라벨을 A 와 같은 Z 순서(경로 → 회전 링 → 축척바 → 라벨 → 나침반 → self → [WC])로 다시 얹는다.
  const baseModel: SketchModel = {
    ...model,
    target: null,
    detail: model.detail ? { ...model.detail, label: null } : model.detail,
  }
  const px = renderSketchGray4(baseModel, FD_W, FD_H)

  const ahead = (model.route?.ahead ?? []) as Pt[]
  const mPerPx = model.spanM / FD_W
  const samples = ahead.length >= 2 ? buildRibbonFinal((x, y) => [x, y], ahead, mPerPx) : []
  drawRibbonFinal(px, samples, null, FLOW_DEPTH_E_CHEVRON_SPACING_PX, FLOW_DEPTH_E_CHEVRON_FIRST_PX)

  const bannerText = typeof model.banner === 'string' && model.banner.trim().length > 0 ? model.banner.trim() : null
  // 다음 회전 표시 — A 와 같은 규칙(안전 영역 안이면 링, 밖이면 경계 빈 쉐브론)
  if (model.route?.nextTurn) {
    const origin: Pt = model.self ? [model.self[0], model.self[1]] : [FD_W / 2, FD_H / 2]
    const ind = computeTurnIndicator(model.route.nextTurn, origin, FD_W, FD_H, bannerText != null)
    if (ind.kind === 'ring') drawTurnRing(px, ind.x, ind.y)
    else drawTurnEdgeIndicator(px, FD_W, FD_H, ind.x, ind.y, ind.angleRad)
  }
  // 적응형 축척바 유지 (A 와 동일 — 리본·마커 뒤에 다시 얹어 가리지 않게)
  if (model.mode === 'roads') drawScaleBar(px, FD_W, FD_H, model.spanM, FD_W)

  let tx: number | null = null
  let ty: number | null = null
  if (model.target) {
    const c = clampToView(model.target[0], model.target[1], FD_W, FD_H, FD_W / 2, FD_H / 2, SKETCH_TARGET_MARGIN)
    tx = c[0]
    ty = bannerText ? Math.max(c[1], BANNER_MARKER_MIN_CY) : c[1]
  }
  if (model.detail?.label) {
    drawMapLabel(px, FD_W, FD_H, model.detail.label.text, model.detail.label.x, model.detail.label.y, {
      bannerH: bannerText ? BANNER_H : 0,
      compass: [COMPASS_CX, bannerText ? COMPASS_CY + 16 : COMPASS_CY, COMPASS_R + 2],
      target: tx != null && ty != null ? [tx, ty] : null,
      self: model.self
        ? [model.self[0], bannerText ? Math.max(model.self[1], BANNER_MARKER_MIN_CY) : model.self[1]]
        : null,
      alts: model.detail.label.alts,
    })
  }
  drawCompassBadge(px, FD_W, FD_H, COMPASS_CX, bannerText ? COMPASS_CY + 16 : COMPASS_CY, model.northDeg ?? 0)
  if (model.self) {
    // v1.3.1 — 배너가 떠 있으면 self 표식도 배너 아래로 내려 그린다(sketch.ts drawSketchGray4 와 동일 규칙)
    const sy = bannerText ? Math.max(model.self[1], BANNER_MARKER_MIN_CY) : model.self[1]
    drawSelfMarker(px, model.self[0], sy)
  }
  if (tx != null && ty != null) drawWcPinFinal(px, tx, ty, vertical)
  // v1.3.1 — 배너 최상단 고정: 리본·회전 링·축척바·라벨·나침반·self·[WC] 핀이 리본을 그리며
  //  배너 띠(y=0..BANNER_H-1)를 덮었더라도, 마지막에 drawBannerBand 를 다시 호출해 픽셀을 정확히 되돌린다.
  if (bannerText) drawBannerBand(px, FD_W, FD_H, bannerText)
  return px
}

// ============================================================================ F2 — 완만한 기울임 k=0.40 + 핀 + 블록 ≤3
function vertScale(ch: TiltCanvas, yMap: number): number {
  const p = ch.p
  const v = yMap / p.yBot
  const D = 1 + p.k * (1 - v)
  return ((FD_H - p.ty) / p.yBot) * (1 + p.k) / (D * D)
}

export interface F2Protection {
  /** 경성 보호 마스크 = 도로·골목 래스터 ∪ 경로 회랑 ∪ 보호 원/핀 ∪ 거리 틱 (팽창 없음 — 실제로 그려진 의미 픽셀 그대로) */
  mask: Uint8Array
  roadMask: Uint8Array
  corridorMask: Uint8Array
  circleMask: Uint8Array
  tickMask: Uint8Array
  roadPx: number
  corridorPx: number
  circlePx: number
  tickPx: number
  maskPx: number
  roadBuf: Uint8Array
}

/**
 * F2 보호 마스크 — "도로 의미 영역 전체 + 경로 + 회전점 + 목적지(접지점 7px·핀 기둥/뱃지) + self + 거리 틱"
 */
export function buildF2ProtectionMask(
  model: SketchModel,
  ch: TiltCanvas,
  samples: RibbonSampleF[],
  selfPx: Pt | null,
  turnPx: Pt | null,
  pin: PinResult | null,
  tickMask: Uint8Array | null,
): F2Protection {
  const roadBuf = new Uint8Array(FD_W * FD_H)
  drawMinorTilt(roadBuf, ch, model)
  drawRoadsTilt(roadBuf, ch, model)
  const roadMask = new Uint8Array(FD_W * FD_H)
  let roadPx = 0
  for (let k = 0; k < FD_W * FD_H; k++) {
    if (roadBuf[k] > 0) {
      roadMask[k] = 1
      roadPx++
    }
  }
  const corridorMask = new Uint8Array(FD_W * FD_H)
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    drawThick(corridorMask, a.sx, a.sy, b.sx, b.sy, 1, Math.max(a.w, b.w) + 5, true, ch.valid)
  }
  const corridorPx = countMask(corridorMask)
  const circleMask = new Uint8Array(FD_W * FD_H)
  const circle = (cx: number, cy: number, r: number): void => {
    const ri = Math.ceil(r)
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        if (Math.hypot(dx, dy) > r) continue
        const xi = Math.round(cx) + dx
        const yi = Math.round(cy) + dy
        if (xi < 0 || yi < 0 || xi >= FD_W || yi >= FD_H) continue
        circleMask[yi * FD_W + xi] = 1
      }
    }
  }
  if (selfPx) circle(selfPx[0], selfPx[1], FD_PROTECT.self)
  if (turnPx) circle(turnPx[0], turnPx[1], FD_PROTECT.turn)
  if (pin) {
    circle(pin.foot[0], pin.foot[1], FD_PROTECT.targetFoot)
    // 핀 기둥 + 뱃지 사각형 (뱃지 19×13 + 1px 여유, 기둥 ±3). 바닥 뱃지 폴백이면 뱃지 전체를 보호한다
    const x0 = pin.foot[0] - Math.ceil(FLOW_DEPTH_PIN_BADGE_W / 2) - 1
    const x1 = pin.foot[0] + Math.ceil(FLOW_DEPTH_PIN_BADGE_W / 2) + 1
    const y0 = pin.topY - 1
    const y1 = pin.fallback ? pin.topY + WC_BADGE_H + 1 : pin.foot[1] - pin.poleH + 1
    for (let y = Math.max(0, y0); y <= Math.min(FD_H - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(FD_W - 1, x1); x++) circleMask[y * FD_W + x] = 1
    }
  }
  const circlePx = countMask(circleMask)
  const out = new Uint8Array(FD_W * FD_H)
  let tickPx = 0
  for (let k = 0; k < FD_W * FD_H; k++) {
    if (roadMask[k] || corridorMask[k] || circleMask[k] || (tickMask && tickMask[k])) out[k] = 1
    if (tickMask && tickMask[k]) tickPx++
  }
  return {
    mask: out,
    roadMask,
    corridorMask,
    circleMask,
    tickMask: tickMask ?? new Uint8Array(FD_W * FD_H),
    roadPx,
    corridorPx,
    circlePx,
    tickPx,
    maskPx: countMask(out),
    roadBuf,
  }
}

function countMask(mask: Uint8Array): number {
  let n = 0
  for (let k = 0; k < mask.length; k++) if (mask[k]) n++
  return n
}

export interface F2Block {
  index: number
  h: number
  h0: number
  floor: Pt[]
  roof: Pt[]
  centroidPx: [number, number]
  centroidScreen: [number, number]
  screenBBox: [number, number, number, number]
  scale: number
  vertScale: number
  score: number
  distTurn: number
  distTarget: number
  areaPx2: number
}

export interface F2BlockSelection {
  accepted: F2Block[]
  considered: Array<Record<string, unknown>>
  drawOrder: F2Block[]
  /** 블록까지 그린 최종 픽셀 버퍼 */
  px: Uint8Array
  /** 블록이 바꾼 픽셀 수 · 그중 보호 마스크·도로·골목 픽셀 수(가림 0px 검증용) */
  occlusion: { changedPx: number; changedProtected: number; changedRoad: number; changedAlley: number }
}

/**
 * 코너·목적지 주변 후보 중 보호 마스크를 통과한 것만 최대 3개 · 높이 3~4px.
 * 판정은 근사가 아니라 "그려 보고 비교": 후보 블록을 임시 버퍼에 실제 규칙(옆면 2 · 지붕 1 · 외곽선 4/5)으로 그린 뒤
 * 바뀐 픽셀이 보호 마스크(도로·골목·경로 회랑·보호 원/핀·거리 틱)나 이미 채택된 블록과 겹치면 그 높이를 기각한다.
 */
export function selectF2Blocks(
  model: SketchModel,
  ch: TiltCanvas,
  prot: F2Protection,
  basePx: Uint8Array,
  maxBlocks = FD_MAX_BLOCKS,
  topMinV: number = FLOW_DEPTH_BLOCK_TOP_MIN_V,
): F2BlockSelection {
  const d = model.detail
  const accepted: F2Block[] = []
  const considered: Array<Record<string, unknown>> = []
  const zeroOcc = { changedPx: 0, changedProtected: 0, changedRoad: 0, changedAlley: 0 }
  if (!d) return { accepted, considered, drawOrder: [], px: basePx, occlusion: zeroOcc }
  let work = basePx
  const covered = new Uint8Array(FD_W * FD_H)
  const picks = pickCornerBlocks(model, 16)
  for (const b of picks) {
    if (accepted.length >= maxBlocks) break
    const ring = d.buildings[b.index] as Pt[]
    const floor = ring.map(([x, y]) => ch.project(x, y) as Pt)
    const bb = ringBBox(floor)
    const scale = ch.scaleAtY(b.centroidPx[1])
    const vScale = vertScale(ch, b.centroidPx[1])
    const rec: Record<string, unknown> = {
      index: b.index,
      centroidPx: b.centroidPx,
      score: Math.round(b.score * 1000) / 1000,
      distTurn: b.distTurn,
      distTarget: b.distTarget,
      areaPx2: b.areaPx2,
      screenBBox: bb.map((v) => Math.round(v * 10) / 10),
      scale: Math.round(scale * 1000) / 1000,
      vertScale: Math.round(vScale * 1000) / 1000,
    }
    if (bb[2] < 0 || bb[0] > FD_W - 1 || bb[3] < ch.p.ty || bb[1] > FD_H - 1) {
      rec.reject = 'offscreen'
      considered.push(rec)
      continue
    }
    // 상단 압축 구간(세로 배율 < V 하한) — 지붕·측면 구분 곤란 → 제외(v1.4.0: 0.80 · 롤백 0.85)
    if (vScale < topMinV) {
      rec.reject = `top-compressed (V=${vScale.toFixed(3)}<${topMinV.toFixed(2)})`
      considered.push(rec)
      continue
    }
    // 화면상 세로 폭이 4px 미만이면 3~4px 압출의 지붕/측면이 구분되지 않음 → 제외
    if (bb[3] - bb[1] < 4) {
      rec.reject = `too-thin (screenH=${(bb[3] - bb[1]).toFixed(1)}px<4)`
      considered.push(rec)
      continue
    }
    // 압출 높이 3~4px — 면적이 아니라 화면 배율(원근 깊이)에만 비례, 클램프 3..4 (면적→높이 환산 금지)
    const h0 = clamp(Math.round(4 * scale), FLOW_DEPTH_BLOCK_H_MIN, FLOW_DEPTH_BLOCK_H_MAX)
    let chosen = 0
    let lastReason = ''
    for (let h = h0; h >= FLOW_DEPTH_BLOCK_H_MIN; h--) {
      const roof = floor.map(([x, y]) => [x, y - h] as Pt)
      const trial = work.slice()
      fillRing(trial, floor, 2, true, null)
      fillRing(trial, roof, 1, true, null)
      strokeRoofEdge(trial, roof, 4, 5)
      const x0 = Math.max(0, Math.floor(bb[0]) - 1)
      const x1 = Math.min(FD_W - 1, Math.ceil(bb[2]) + 1)
      const y0 = Math.max(0, Math.floor(bb[1]) - h - 1)
      const y1 = Math.min(FD_H - 1, Math.ceil(bb[3]) + 1)
      let changed = 0
      let hitHard = 0
      let hitRoad = 0
      let hitCorr = 0
      let hitCirc = 0
      let hitTick = 0
      let hitBlk = 0
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const k = y * FD_W + x
          if (trial[k] === work[k]) continue
          changed++
          if (prot.mask[k]) hitHard++
          if (prot.roadMask[k]) hitRoad++
          if (prot.corridorMask[k]) hitCorr++
          if (prot.circleMask[k]) hitCirc++
          if (prot.tickMask[k]) hitTick++
          if (covered[k]) hitBlk++
        }
      }
      if (hitHard > 0 || hitBlk > 0) {
        rec[`h${h}_hitPx`] = changed
        rec[`h${h}_hit`] = { protection: hitHard, road: hitRoad, corridor: hitCorr, circle: hitCirc, tick: hitTick, prevBlock: hitBlk }
        lastReason = hitBlk > 0 && hitHard === 0 ? 'block-overlap' : 'protection'
        continue
      }
      chosen = h
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const k = y * FD_W + x
          if (trial[k] !== work[k]) covered[k] = 1
        }
      }
      work = trial
      break
    }
    if (!chosen) {
      rec.reject = lastReason || 'protection'
      considered.push(rec)
      continue
    }
    const roof = floor.map(([x, y]) => [x, y - chosen] as Pt)
    const cxS = (bb[0] + bb[2]) / 2
    const cyS = (bb[1] + bb[3]) / 2 - chosen / 2
    rec.accept = { h: chosen, h0 }
    rec.reject = null
    considered.push(rec)
    accepted.push({
      index: b.index,
      h: chosen,
      h0,
      floor,
      roof,
      centroidPx: b.centroidPx,
      centroidScreen: [Math.round(cxS * 10) / 10, Math.round(cyS * 10) / 10],
      screenBBox: bb,
      scale: Math.round(scale * 1000) / 1000,
      vertScale: Math.round(vScale * 1000) / 1000,
      score: Math.round(b.score * 1000) / 1000,
      distTurn: b.distTurn,
      distTarget: b.distTarget,
      areaPx2: b.areaPx2,
    })
  }
  // 먼 곳(위)부터 그려 가까운(아래) 블록이 앞을 덮게
  const drawOrder = accepted.slice().sort((a, b) => a.screenBBox[3] - b.screenBBox[3])
  const occlusion = { changedPx: 0, changedProtected: 0, changedRoad: 0, changedAlley: 0 }
  for (let k = 0; k < FD_W * FD_H; k++) {
    if (work[k] === basePx[k]) continue
    occlusion.changedPx++
    if (prot.mask[k]) occlusion.changedProtected++
    if (prot.roadBuf[k] > 0) occlusion.changedRoad++
    if (basePx[k] === 5 || basePx[k] === 6) occlusion.changedAlley++
  }
  return { accepted, considered, drawOrder, px: work, occlusion }
}

// ---- 25/50m 거리 틱 (축척바 대체 — 원근 모드에서만)
function drawPixelDigits(px: Uint8Array, left: number, top: number, text: string, scale: number, v: number, maskOut?: Uint8Array | null): void {
  let x = left
  for (const ch of text) {
    const g = DIGIT_GLYPHS[ch] ?? DIGIT_GLYPHS[' ']
    const gw = g[0].length * scale
    for (let ry = 0; ry < g.length; ry++) {
      for (let rx = 0; rx < g[ry].length; rx++) {
        if (g[ry][rx] !== '1') continue
        for (let ty = 0; ty < scale; ty++) {
          for (let tx = 0; tx < scale; tx++) {
            const xi = x + rx * scale + tx
            const yi = top + ry * scale + ty
            if (xi < 0 || yi < 0 || xi >= FD_W || yi >= FD_H) continue
            const k = yi * FD_W + xi
            if (v > px[k]) px[k] = v
            if (maskOut) maskOut[k] = 1
          }
        }
      }
    }
    x += gw + scale
  }
}

export interface DistanceTick {
  m: number
  sy: number
  x0: number
  x1: number
  label: [number, number]
}

/**
 * F2 거리 틱 — self 에서 25m · 50m 앞 지도 행을 틸트 캔버스로 투영한 화면 행에
 * 점선 호선(밝기 3, 어두운 바닥에만) + 양끝 세로 눈금(5px·밝기 12) + 좌측 끝 "25m/50m" 숫자(2배 픽셀 글꼴·밝기 12).
 */
export function drawDistanceTicksF2(
  px: Uint8Array,
  ch: TiltCanvas,
  model: SketchModel,
  tickMask?: Uint8Array | null,
): Array<DistanceTick | Record<string, unknown>> {
  const self = model.self
  const out: Array<DistanceTick | Record<string, unknown>> = []
  if (!self) return out
  const mPerPx = model.spanM / FD_W
  for (const dm of FLOW_DEPTH_TICK_METERS) {
    const yRow = self[1] - dm / mPerPx
    if (yRow < 0 || yRow > ch.p.yBot) {
      out.push({ m: dm, skipped: 'yRow beyond map' })
      continue
    }
    const sy = Math.round(ch.project(FD_W / 2, yRow)[1])
    if (sy <= ch.p.ty + 1 || sy >= FD_H - 1) {
      out.push({ m: dm, skipped: 'row out of map area', sy })
      continue
    }
    let x0 = -1
    let x1 = -1
    for (let sx = 0; sx < FD_W; sx++) {
      if (ch.valid[sy * FD_W + sx]) {
        if (x0 < 0) x0 = sx
        x1 = sx
      }
    }
    if (x0 < 0) continue
    // 점선 호선 — 어두운 바닥(px ≤ 2)에만 밝기 3 (보호 마스크에는 넣지 않는다 — 블록이 이 호선을 가리는 것은 자연스러운 겹침)
    for (let sx = x0; sx <= x1; sx++) {
      const k = sy * FD_W + sx
      if (px[k] > 2) continue
      if ((sx + sy) % 8 < 4) px[k] = 3
    }
    // 양끝 눈금 — 세로 5px · 밝기 12
    for (const tx of [x0, x1]) {
      for (let dy = -2; dy <= 2; dy++) {
        const yi = sy + dy
        if (yi < 0 || yi >= FD_H) continue
        const k = yi * FD_W + tx
        if (px[k] < 12) px[k] = 12
        if (tickMask) tickMask[k] = 1
      }
    }
    // 숫자 — 좌측 끝 눈금 바로 오른쪽·호선 아래 2px, 2배 글리프(10px 높이) · 밝기 12
    const labelX = Math.min(x0 + 3, FD_W - 30)
    const labelY = sy + 2
    drawPixelDigits(px, labelX, labelY, `${dm}m`, 2, 12, tickMask)
    out.push({ m: dm, sy, x0, x1, label: [labelX, labelY] })
  }
  return out
}

export interface F2Opts {
  blocks?: boolean
  ribbon?: boolean
  markers?: boolean
  ticks?: boolean
  vertical?: boolean
  /** v1.4.0 — 투영 파라미터 재정의(롤백·검증 하네스용). 기본 FLOW_DEPTH_TILT_PARAMS(후보 A) */
  tilt?: TiltParams
  /** v1.4.0 — 블록 상단 압축 하한 V 재정의. 기본 FLOW_DEPTH_BLOCK_TOP_MIN_V(0.80) · 롤백 0.85 */
  topMinV?: number
}

export interface F2Meta {
  mode: 'F2'
  tilt: TiltParams
  pin: PinResult | null
  targetScreenRaw?: [number, number]
  targetInsideView?: boolean
  ticks: Array<DistanceTick | Record<string, unknown>>
  protection: { maskPx: number; roadPx: number; corridorPx: number; circlePx: number; tickPx: number; radii: typeof FD_PROTECT }
  blocks: { max: number; count: number; accepted: F2Block[]; considered: Array<Record<string, unknown>> }
  occlusion: { changedPx: number; changedProtected: number; changedRoad: number; changedAlley: number }
  selfScreen: [number, number] | null
  turnScreen: [number, number] | null
  ribbon: { samples: number; wNear: number | null; wFar: number | null; totalM: number | null }
}

/** F2 — v1.4.0 후보 A(k=0.50 · s0=1.10 · ty=8) + 수직 [WC] 핀 + 보호 마스크 통과 블록 ≤3(V≥0.80) + 25/50m 거리 틱 */
export function renderF2(model: SketchModel, opts: F2Opts = {}): { px: Uint8Array; meta: F2Meta } {
  const withBlocks = opts.blocks !== false
  const withRibbon = opts.ribbon !== false
  const withMarkers = opts.markers !== false
  const withTicks = opts.ticks !== false
  const vertical = opts.vertical !== false
  const tilt = opts.tilt ?? FLOW_DEPTH_TILT_PARAMS
  const topMinV = opts.topMinV ?? FLOW_DEPTH_BLOCK_TOP_MIN_V
  const ch = new TiltCanvas(tilt)
  const px = new Uint8Array(FD_W * FD_H)

  // 1) 상단 여백(지평선) — ty 위로 3/2/1 계단 (ty=12 → 12행)
  for (let y = 0; y < tilt.ty; y++) {
    const dTop = tilt.ty - 1 - y
    let v = 0
    if (dTop === 0) v = 3
    else if (dTop === 1) v = 2
    else if (dTop <= 5) v = 1
    if (v) for (let x = 0; x < FD_W; x++) px[y * FD_W + x] = v
  }

  // 2) 지면 상세 + 도로
  const d = model.detail
  if (d) {
    for (const ring of d.parks) ch.fillMapRing(px, ring as Pt[], 1)
    for (const ring of d.water) ch.fillMapRing(px, ring as Pt[], 2)
    for (const ring of d.buildings) ch.fillMapRing(px, ring as Pt[], 1)
    for (const ring of d.buildings) ch.strokeMapRing(px, ring as Pt[], 3, 1)
    drawMinorTilt(px, ch, model)
  }
  drawRoadsTilt(px, ch, model)

  // 3) 25/50m 거리 틱 (축척바 대체) — 지면 위·블록 아래
  const tickMask = new Uint8Array(FD_W * FD_H)
  const ticks = withTicks ? drawDistanceTicksF2(px, ch, model, tickMask) : []

  // 4) 경로 샘플·지점 좌표
  const mPerPx = model.spanM / FD_W
  const ahead = (model.route?.ahead ?? []) as Pt[]
  const passed = (model.route?.passed ?? []) as Pt[]
  const samples = ahead.length >= 2 ? buildRibbonFinal((x, y) => ch.project(x, y), ahead, mPerPx) : []
  const selfPx: Pt | null = model.self ? ch.project(model.self[0], model.self[1]) : null
  const turnPx: Pt | null = model.route?.nextTurn ? ch.project(model.route.nextTurn[0], model.route.nextTurn[1]) : null
  let targetPx: Pt | null = null
  let targetScreenRaw: [number, number] | undefined
  let targetInsideView: boolean | undefined
  if (model.target) {
    const raw = ch.project(model.target[0], model.target[1])
    const inside =
      raw[0] >= SKETCH_TARGET_MARGIN &&
      raw[0] <= FD_W - 1 - SKETCH_TARGET_MARGIN &&
      raw[1] >= SKETCH_TARGET_MARGIN &&
      raw[1] <= FD_H - 1 - SKETCH_TARGET_MARGIN
    // 목적지 접지점 = 실제 투영 좌표(화면 안이면 반올림만) — 내부에서 임의로 옮기지 않는다
    if (inside) targetPx = [Math.round(raw[0]), Math.round(raw[1])]
    else targetPx = clampToView(raw[0], raw[1], FD_W, FD_H, FD_W / 2, FD_H / 2, SKETCH_TARGET_MARGIN)
    targetScreenRaw = [Math.round(raw[0] * 100) / 100, Math.round(raw[1] * 100) / 100]
    targetInsideView = inside
  }

  // 5) 핀 계획(보호 마스크에 필요)
  let pin: PinResult | null = null
  if (targetPx) pin = planWcPin(targetPx[0], targetPx[1], vertical)

  // 6) 보호 마스크 + 블록 선택(그려 보고 비교하는 정확 판정)
  const prot = buildF2ProtectionMask(model, ch, samples, selfPx, turnPx, pin, withTicks ? tickMask : null)
  const beforeBlocks = px.slice()
  let selection: F2BlockSelection = {
    accepted: [], considered: [], drawOrder: [], px, occlusion: { changedPx: 0, changedProtected: 0, changedRoad: 0, changedAlley: 0 },
  }
  if (d && withBlocks) selection = selectF2Blocks(model, ch, prot, beforeBlocks, FD_MAX_BLOCKS, topMinV)
  if (withBlocks) px.set(selection.px)

  // 8) 지나온 경로 → 테이퍼 리본
  if (withRibbon) {
    drawPassedTilt(px, ch, passed)
    if (samples.length) drawRibbonFinal(px, samples, ch.valid, FLOW_DEPTH_F2_CHEVRON_SPACING_PX, FLOW_DEPTH_F2_CHEVRON_FIRST_PX)
  }

  // 9) 마커·라벨·나침반·핀
  if (withMarkers) {
    if (turnPx) drawTurnRing(px, turnPx[0], turnPx[1])
    if (pin) drawWcPinByPlan(px, pin)
    if (selfPx) drawSelfMarker(px, selfPx[0], selfPx[1])
    drawCompassBadge(px, FD_W, FD_H, COMPASS_CX, COMPASS_CY, model.northDeg ?? 0)
    if (d?.label) {
      const lp = ch.project(d.label.x, d.label.y)
      drawMapLabel(px, FD_W, FD_H, d.label.text, lp[0], lp[1], {
        bannerH: 0,
        compass: [COMPASS_CX, COMPASS_CY, COMPASS_R + 2],
        target: targetPx ? [targetPx[0], targetPx[1]] : null,
        self: selfPx ? [Math.round(selfPx[0]), Math.round(selfPx[1])] : null,
        alts: d.label.alts,
      })
    }
    // 사다리꼴 지도 판 가장자리 — 어두운 배경 위에만 1px(밝기 2)
    const TL = ch.project(0, 0)
    const BL = ch.project(0, tilt.yBot)
    const TR = ch.project(FD_W, 0)
    const BR = ch.project(FD_W, tilt.yBot)
    const edgePlot = (x0: number, y0: number, x1: number, y1: number): void => {
      const dx = x1 - x0
      const dy = y1 - y0
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))))
      for (let i = 0; i <= n; i++) {
        const xi = Math.round(x0 + (dx * i) / n)
        const yi = Math.round(y0 + (dy * i) / n)
        if (xi < 0 || yi < 0 || xi >= FD_W || yi >= FD_H) continue
        const k = yi * FD_W + xi
        if (px[k] === 0) px[k] = 2
      }
    }
    edgePlot(TL[0], TL[1], BL[0], BL[1])
    edgePlot(TR[0], TR[1], BR[0], BR[1])
  }

  const meta: F2Meta = {
    mode: 'F2',
    tilt: { ...tilt },
    pin,
    targetScreenRaw,
    targetInsideView,
    ticks,
    protection: {
      maskPx: prot.maskPx,
      roadPx: prot.roadPx,
      corridorPx: prot.corridorPx,
      circlePx: prot.circlePx,
      tickPx: prot.tickPx,
      radii: FD_PROTECT,
    },
    blocks: {
      max: FD_MAX_BLOCKS,
      count: selection.accepted.length,
      accepted: selection.accepted,
      considered: selection.considered,
    },
    occlusion: selection.occlusion,
    selfScreen: selfPx ? [Math.round(selfPx[0] * 100) / 100, Math.round(selfPx[1] * 100) / 100] : null,
    turnScreen: turnPx ? [Math.round(turnPx[0] * 100) / 100, Math.round(turnPx[1] * 100) / 100] : null,
    ribbon: {
      samples: samples.length,
      wNear: samples.length ? samples[0].w : null,
      wFar: samples.length ? samples[samples.length - 1].w : null,
      totalM: samples.length ? Math.round(samples[samples.length - 1].dM) : null,
    },
  }
  return { px, meta }
}

// ============================================================================ 프레임 검증 · 폴백 · 공개 API
export function modelGeometryFinite(model: SketchModel | null | undefined): boolean {
  if (!model || typeof model !== 'object') return false
  if (!Number.isFinite(model.spanM) || !(model.spanM > 0)) return false
  const f2 = (p: unknown): boolean =>
    Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
  if (model.self != null && !f2(model.self)) return false
  if (model.target != null && !f2(model.target)) return false
  if (model.route) {
    if (model.route.nextTurn != null && !f2(model.route.nextTurn)) return false
    for (const arr of [model.route.ahead, model.route.passed]) {
      if (!Array.isArray(arr)) return false
      for (const p of arr) if (!f2(p)) return false
    }
  }
  if (model.detail) {
    for (const key of ['buildings', 'parks', 'water'] as const) {
      const rings = model.detail[key]
      if (!Array.isArray(rings)) return false
      for (const ring of rings) {
        if (!Array.isArray(ring)) return false
        for (const p of ring) if (!f2(p)) return false
      }
    }
    if (!Array.isArray(model.detail.minor)) return false
    for (const ln of model.detail.minor) {
      if (!ln || !Array.isArray(ln.px)) return false
      for (const p of ln.px) if (!f2(p)) return false
    }
    const lb = model.detail.label
    if (lb && (!Number.isFinite(lb.x) || !Number.isFinite(lb.y))) return false
  }
  for (const ln of model.lines ?? []) {
    if (!ln || !Array.isArray(ln.px)) return false
    for (const p of ln.px) if (!f2(p)) return false
  }
  return true
}

/** 픽셀 예산 검증 — 길이 · 0..15 정수만 */
export function pixelsValid(px: Uint8Array, w = SKETCH_WIDTH, h = SKETCH_HEIGHT): boolean {
  if (!(px instanceof Uint8Array) || px.length !== w * h) return false
  for (let i = 0; i < px.length; i++) {
    const v = px[i]
    if (!Number.isInteger(v) || v < 0 || v > 15) return false
  }
  return true
}

export interface FlowDepthFrame {
  px: Uint8Array
  packed: Uint8Array
  kind: FlowDepthRendererKind
  fallback: boolean
  reason?: string
  meta?: Record<string, unknown>
  /** v1.3.0(continuousSketchV2) — 전부 0 인 빈 프레임(정상 프레임으로 반환 금지 — 플러그인이 마지막 정상 프레임으로 대체) */
  blank?: boolean
}

/** v1.3.0 — 전부 0 인 빈 프레임인가(검은 20,736 B) */
export function isBlankPixels(px: Uint8Array): boolean {
  if (!(px instanceof Uint8Array) || px.length === 0) return true
  for (let i = 0; i < px.length; i++) if (px[i] !== 0) return false
  return true
}

function originalFrame(model: SketchModel, w: number, h: number, fallback = false, reason?: string): FlowDepthFrame {
  const px = renderSketchGray4(model, w, h)
  return { px, packed: packGray4(px), kind: 'ORIGINAL', fallback, ...(reason ? { reason } : {}) }
}

/** 마지막 안전판 — 빈 20,736 B 프레임(blank=true 로 표시해 정상 프레임과 구분한다) */
function blankFrame(w: number, h: number, reason?: string): FlowDepthFrame {
  const px = new Uint8Array(w * h)
  return { px, packed: packGray4(px), kind: 'ORIGINAL', fallback: true, blank: true, ...(reason ? { reason } : {}) }
}

/**
 * v1.3.0(continuousSketchV2) — 최소 약도 폴백: 자/목표/도로 없이 점 약도 + 나침반만 그리는 안전 모델.
 *  원출력 렌더가 예외로 실패해도 빈 프레임(지도 꺼짐) 대신 이 최소 약도를 쓴다.
 */
export function renderMinimalFrame(w: number, h: number, reason?: string): FlowDepthFrame {
  try {
    const minimal: SketchModel = {
      mode: 'dots', width: w, height: h, spanM: 300, mPerPx: 300 / Math.max(1, w),
      lines: [], target: null, self: null, headingDeg: null, northDeg: 0,
    }
    const px = renderSketchGray4(minimal, w, h)
    if (isBlankPixels(px)) return blankFrame(w, h, reason)
    return { px, packed: packGray4(px), kind: 'ORIGINAL', fallback: true, ...(reason ? { reason } : {}) }
  } catch {
    return blankFrame(w, h, reason)
  }
}

function safeOriginal(model: SketchModel, w: number, h: number, reason?: string): FlowDepthFrame {
  try {
    const f = originalFrame(model, w, h, true, reason)
    if (isBlankPixels(f.px)) return renderMinimalFrame(w, h, reason)
    return f
  } catch {
    return renderMinimalFrame(w, h, reason)
  }
}

/**
 * 실제 프레임에 그려지는 렌더러 종류 — 모드·플래그·배너 강제 E 까지 반영했다.
 *  · v1.4.0 모드 배지는 진단 필드(flowDepthMode)가 아니라 이 값 기준으로 표시한다(F2 → `2.5D`, 그 밖 → `평면`).
 */
export function effectiveFlowDepthRendererKind(
  model: Pick<SketchModel, 'banner'> | null | undefined,
  mode: FlowDepthMode,
  flags: FlowDepthFlagSubset = {},
): FlowDepthRendererKind {
  const kind = flowDepthRendererKind(mode, flags)
  if (kind === 'ORIGINAL') return 'ORIGINAL'
  const hasBanner = typeof model?.banner === 'string' && model!.banner!.trim().length > 0
  if (kind === 'E' || hasBanner) return 'E'
  return 'F2'
}

/**
 * 최종 프레임 — 모드·플래그에 따라 F2 / E / ORIGINAL(v1.1.3 원출력)을 고르고,
 * 예외·비유한 좌표·크기 불일치·픽셀 예산 위반이면 자동으로 ORIGINAL 폴백한다.
 * v1.4.0: flowDepthV2(마스터) · flowDepthTiltV2 · flowDepthBlockV2 에 따라 후보 A 또는 v1.3.3 값을 고른다.
 */
export function renderFlowDepthFrame(
  model: SketchModel,
  mode: FlowDepthMode,
  flags: FlowDepthFlagSubset = {},
  w = SKETCH_WIDTH,
  h = SKETCH_HEIGHT,
): FlowDepthFrame {
  const kind = flowDepthRendererKind(mode, flags)
  if (kind === 'ORIGINAL') {
    // v1.3.0 — 원출력 경로도 예외·빈 프레임을 밖으로 내보내지 않는다(최소 약도 폴백)
    try {
      const f = originalFrame(model, w, h)
      if (isBlankPixels(f.px)) return renderMinimalFrame(w, h, 'blank')
      return f
    } catch (e) {
      return renderMinimalFrame(w, h, e instanceof Error ? e.message : String(e))
    }
  }
  try {
    if (w !== FD_W || h !== FD_H) return safeOriginal(model, w, h, 'size')
    if (!modelGeometryFinite(model)) return safeOriginal(model, w, h, 'non-finite')
    // 상단 이탈 배너·복귀 점선이 있는 프레임은 원근(F2)을 쓰지 않는다 — 배너 가림·좌표 압축을 피하고 평면 E 로
    const hasBanner = typeof model.banner === 'string' && model.banner.trim().length > 0
    if (kind === 'E' || hasBanner) {
      const px = renderE(model, flags)
      if (!pixelsValid(px, w, h)) return safeOriginal(model, w, h, 'invalid-pixel')
      const packed = packGray4(px)
      if (packed.length !== FD_PACKED_BYTES) return safeOriginal(model, w, h, 'packed-size')
      return { px, packed, kind: 'E', fallback: false }
    }
    const res = renderF2(model, {
      blocks: flags.selectiveExtrusion !== false,
      vertical: flags.verticalWCBeacon !== false,
      tilt: flowDepthTiltV2Enabled(flags) ? FLOW_DEPTH_TILT_PARAMS : LEGACY_FLOW_DEPTH_TILT_PARAMS,
      topMinV: flowDepthBlockV2Enabled(flags) ? FLOW_DEPTH_BLOCK_TOP_MIN_V : LEGACY_FLOW_DEPTH_BLOCK_TOP_MIN_V,
    })
    if (!pixelsValid(res.px, w, h)) return safeOriginal(model, w, h, 'invalid-pixel')
    const packed = packGray4(res.px)
    if (packed.length !== FD_PACKED_BYTES) return safeOriginal(model, w, h, 'packed-size')
    return { px: res.px, packed, kind: 'F2', fallback: false, meta: res.meta as unknown as Record<string, unknown> }
  } catch (e) {
    return safeOriginal(model, w, h, e instanceof Error ? e.message : String(e))
  }
}

/** G2 `updateImageRawData` 에 넘길 바이트(number[]) — 플래그 OFF·ORIGINAL 은 v1.1.3 `sketchRawBytes` 와 바이트 동일 */
export function flowDepthRawBytes(
  model: SketchModel,
  w: number,
  h: number,
  mode: FlowDepthMode,
  flags: FlowDepthFlagSubset = {},
): number[] {
  return Array.from(renderFlowDepthFrame(model, mode, flags, w, h).packed)
}

