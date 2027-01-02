/**
 * G2 약도 렌더러(288×144, 4-bit 그레이스케일) — 픽셀 값 0..15. v0.3.0 B안 → v0.7.1 #55093·#55154·#55347(2안).
 *  - **실제 도로폭(m→px) 비례 렌더링**: `pxW = clamp(도로폭m / (spanM/width), 2, 22)` — `ROAD_WIDTH_M`(classCode별 현실 폭)을
 *    `mPerPx = spanM / width` 로 나눈다(추가 데이터 0). 선분은 중심 기준 두께 선분으로 그려 기울어진 도로·교차로 이음새가 깔끔하다.
 *  - **2-pass 연석(케이싱) + 중앙선**: Pass 1 바깥 경계(큰길 8 · 일반 6 · 골목 5), Pass 2 안쪽 노면 파내기(`innerW = pxW - 2.2 ≥ 1.2`,
 *    큰길 2 · 일반 1, force 덮어쓰기 — 교차로 안쪽의 지저분한 교차선 제거). 넓은 도로가 위로 오도록 좁은→넓은 순서로 두 pass 모두 그린다.
 *    실제 폭이 넓은 큰길(`pxW ≥ 10`)에는 중앙 점선(밝기 5 · 4px선/8px 공백). 직선·경로 모드 공통.
 *  - **도보 경로선**: 앞으로 갈 경로(`ahead`) = 검정 외곽선 5px → 밝기 15 · 두께 3px, 진행 방향 따라 27px 간격으로 검정 쉐브론(`>`/`^`)
 *    절단(빛번짐 방지 + 진행 방향 인지) · 지나온 경로(`passed`) = 밝기 7 · 2px — v0.9.6 부터 현재 위치에서 거꾸로 25m 꼬리만(`SKETCH_PASSED_TAIL_M`, 모델 생성 시 `trimPassedTail`) · `nextTurn` = 검정 원 + 밝기 15 링.
 *  - **우상단 원형 `N` 나침반 뱃지**: (266,22) 반지름 13px — 검정 원형 배경 + 밝기 9 테두리 링 + 북쪽 밝은 침(15) + 남쪽 어두운 꼬리(6)
 *    + 북쪽 테두리 위 검정 백킹 5×5 픽셀 `N` — `northDeg` 로 실제 북쪽을 향한다(기존 얇은 화살표 폐기).
 *  - **표식(v0.7.1 #55093)**: 내 위치 = 신선한 heading(heading-up)이면 **채워진 화살촉 ▲**, north-up 이면 **이중 링+중심점 ◎**,
 *    둘 다 1px 검정 헤일로 · 화장실(목표) = **검정 배경 + 밝은 테두리의 `[WC]` 뱃지(19×13px)** — 직선·경로 공통, 둘을 2px 점선으로 연결(경로 모드 생략).
 *  - 화면 밖 시설은 경계 방향에 [WC] 뱃지 · 도로 데이터 없음 → 점 약도 fallback
 *  - 결과는 4-bit 팩: 픽셀 2개를 한 바이트(상위 니블=앞 픽셀, 하위 니블=뒤 픽셀) → 288×144/2 = 20,736B
 */
import { COMPASS_CY_OFFROUTE, LEGACY_KO_LABEL_GLYPHS, MAP_POLICY, SKETCH_BANNER_H, SKETCH_HEIGHT, SKETCH_TURN_EDGE_MARGIN_PX, SKETCH_TURN_EDGE_TOP_PX, SKETCH_WIDTH } from '../config.ts'
import type { SketchDetailGeometry, SketchModel } from '../core/roads.ts'
import { BANNER_FONT, BANNER_FONT_HEIGHT } from './banner-font.generated.ts'
import { DIGIT_GLYPHS } from './dial.ts'
import { LABEL_FONT, LABEL_FONT_HEIGHT } from './label-font.generated.ts'

export const SKETCH_LEVELS: Record<number, number> = {
  1: 11, 2: 11, 3: 10, 4: 8, 5: 7,
  11: 5, 12: 5, 13: 4, 14: 4, 15: 4,
}

/**
 * v0.7.1 #55347(2안) — classCode별 현실 도로폭(m). `core/roads.ts` 정의와 일치:
 *  1 motorway · 2 trunk · 3 primary · 4 secondary · 5 tertiary · 11~15 motorway~tertiary_link(램프)
 *  (11~15 는 `_link` 램프라 6~4m 로 좁게 둔다.)
 */
export const ROAD_WIDTH_M: Record<number, number> = {
  1: 22, 2: 18, 3: 14, 4: 10, 5: 7,
  11: 6, 12: 5.5, 13: 5, 14: 4.5, 15: 4,
}
/** 실제 도로폭 → 픽셀 폭 클램프 범위 */
export const ROAD_PX_MIN = 2
export const ROAD_PX_MAX = 22
/** 2-pass 케이싱: 안쪽 노면 파내기 최소 폭과 테두리 여유(px) */
export const ROAD_CASING_INSET_PX = 2.2
export const ROAD_INNER_MIN_PX = 1.2
/** 중앙 점선을 그리는 넓은 큰길 기준(px) · 점선 패턴(선/공백 px) */
export const ROAD_CENTERLINE_MIN_PX = 10
export const ROAD_CENTERLINE_DASH_PX = 4
export const ROAD_CENTERLINE_GAP_PX = 8
export const ROAD_CENTERLINE_V = 5

/** 실제 도로폭(m) ÷ mPerPx → 픽셀 폭 (2~22px 로 클램프) */
export function roadWidthPx(classCode: number, mPerPx: number): number {
  const meters = ROAD_WIDTH_M[classCode] ?? 4
  const raw = meters / Math.max(0.001, mPerPx)
  return Math.max(ROAD_PX_MIN, Math.min(ROAD_PX_MAX, raw))
}

/** 표식 기준 반지름(px) — 이중 링 ◎ 과 화살촉 ▲ 의 반폭 */
export const MARKER_RADIUS_PX = 6
/** 화장실 [WC] 뱃지 크기(px) — 검정 배경 + 밝은 테두리 + 5×7 픽셀 글자 W·C */
export const WC_BADGE_W = 19
export const WC_BADGE_H = 13
/** 화면 밖 시설을 경계로 당길 때의 안쪽 여백 — [WC] 뱃지(반폭 9.5 + 헤일로 1)가 잘리지 않게 */
export const SKETCH_TARGET_MARGIN = 12
/** 5×7 픽셀 글리프 ('1' = 밝음) */
const WC_FONT: Record<'W' | 'C', string[]> = {
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
}

function setPx(px: Uint8Array, w: number, h: number, x: number, y: number, v: number): void {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  const i = yi * w + xi
  if (v > px[i]) px[i] = v
}

/** v0.9.2(D-02) — 덮어쓰기(검정 백킹 등). setPx 는 최대값 전용이라 0 을 써도 아무 일이 없었다. */
function setPxForce(px: Uint8Array, w: number, h: number, x: number, y: number, v: number): void {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  px[yi * w + xi] = v
}

export interface Segment {
  x0: number
  y0: number
  x1: number
  y1: number
}

/**
 * 선분을 사각형 [minX,maxX]×[minY,maxY] 로 클리핑(Liang–Barsky). 겹치지 않으면 null.
 */
export function clipSegment(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Segment | null {
  let t0 = 0
  let t1 = 1
  const dx = x1 - x0
  const dy = y1 - y0
  const checks: Array<[number, number]> = [
    [-dx, x0 - minX],
    [dx, maxX - x0],
    [-dy, y0 - minY],
    [dy, maxY - y0],
  ]
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return null
        if (r > t0) t0 = r
      } else {
        if (r < t0) return null
        if (r < t1) t1 = r
      }
    }
  }
  return { x0: x0 + t0 * dx, y0: y0 + t0 * dy, x1: x0 + t1 * dx, y1: y0 + t1 * dy }
}

function drawLine(px: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, v: number, thick = 1, overwrite = false): void {
  let ax = Math.round(x0)
  let ay = Math.round(y0)
  const bx = Math.round(x1)
  const by = Math.round(y1)
  const dx = Math.abs(bx - ax)
  const dy = -Math.abs(by - ay)
  const sx = ax < bx ? 1 : -1
  const sy = ay < by ? 1 : -1
  let err = dx + dy
  let guard = 0
  // v0.7.1 #55347 — 두께 선분을 중심 기준으로 그린다(케이싱·중앙선·쉐브론 정렬이 쉬워진다)
  const a0 = -Math.floor((thick - 1) / 2)
  for (;;) {
    for (let tx = a0; tx < a0 + thick; tx++) {
      for (let ty = a0; ty < a0 + thick; ty++) {
        const xi = ax + tx
        const yi = ay + ty
        if (overwrite) {
          if (xi >= 0 && yi >= 0 && xi < w && yi < h) px[yi * w + xi] = v
        } else setPx(px, w, h, xi, yi, v)
      }
    }
    if ((ax === bx && ay === by) || guard++ > 4000) break
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      ax += sx
    }
    if (e2 <= dx) {
      err += dx
      ay += sy
    }
  }
}

function drawClippedLine(px: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, v: number, thick = 1, overwrite = false): boolean {
  const seg = clipSegment(x0, y0, x1, y1, -thick, -thick, w - 1 + thick, h - 1 + thick)
  if (!seg) return false
  drawLine(px, w, h, seg.x0, seg.y0, seg.x1, seg.y1, v, thick, overwrite)
  return true
}

function drawRing(px: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number, thick = 1): void {
  const steps = Math.max(16, Math.round(r * 8))
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    for (let t = 0; t < thick; t++) setPx(px, w, h, Math.round(cx + Math.cos(a) * (r + t)), Math.round(cy + Math.sin(a) * (r + t)), v)
  }
}

/**
 * v0.7.1 #55093 — 내 위치 표식 픽셀 목록.
 *  ㆍheading-up (신선한 heading): 채워진 화살촉 ▲ (꼭지 (0,−7) · 밑변 ±6 @ y=+5) — 진행 방향이 화면 위
 *  ㆍnorth-up (heading 없음/만료): 이중 링 + 중심점 ◎ — 가짜 방향을 보여 주지 않는다
 */
export function selfMarkerPixels(cx: number, cy: number, arrow: boolean, v = 15): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = []
  const x0 = Math.round(cx)
  const y0 = Math.round(cy)
  if (arrow) {
    for (let dy = -7; dy <= 5; dy++) {
      const halfW = ((dy + 7) / 12) * 6
      for (let dx = -6; dx <= 6; dx++) {
        if (Math.abs(dx) <= halfW + 1e-9) out.push([x0 + dx, y0 + dy, v])
      }
    }
    return out
  }
  for (let dy = -8; dy <= 8; dy++) {
    for (let dx = -8; dx <= 8; dx++) {
      const d = Math.hypot(dx, dy)
      const outer = d <= 6.9 && d >= 5.7
      const inner = d <= 3.5 && d >= 2.7
      const dot = d <= 1.3
      if (outer || inner || dot) out.push([x0 + dx, y0 + dy, v])
    }
  }
  return out
}

/** 픽셀 목록을 1px 검정 헤일로(8이웃)와 함께 덮어 그린다 — 도로·경로 위에서도 표식이 뚜렷하다 */
function drawPixelsWithHalo(px: Uint8Array, w: number, h: number, pixels: Array<[number, number, number]>, halo = 1): void {
  const set = new Set<number>()
  for (const [x, y] of pixels) {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi >= 0 && yi >= 0 && xi < w && yi < h) set.add(yi * w + xi)
  }
  for (const k of set) {
    const x = k % w
    const y = (k - x) / w
    for (let dy = -halo; dy <= halo; dy++) {
      for (let dx = -halo; dx <= halo; dx++) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const nk = ny * w + nx
        if (!set.has(nk)) px[nk] = 0
      }
    }
  }
  for (const [x, y, v] of pixels) {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi >= 0 && yi >= 0 && xi < w && yi < h) px[yi * w + xi] = v
  }
}

/** 화장실 [WC] 뱃지 — 검정 배경(1px 검정 헤일로 포함) + 밝은 1px 테두리 + 5×7 픽셀 글자 */
export function drawWcBadge(px: Uint8Array, w: number, h: number, cx: number, cy: number): void {
  const x0 = Math.round(cx) - Math.floor(WC_BADGE_W / 2)
  const y0 = Math.round(cy) - Math.floor(WC_BADGE_H / 2)
  const put = (x: number, y: number, v: number): void => {
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = v
  }
  // 검정 헤일로(1px) + 검정 배경
  for (let dy = -1; dy <= WC_BADGE_H; dy++) for (let dx = -1; dx <= WC_BADGE_W; dx++) put(x0 + dx, y0 + dy, 0)
  // 밝은 1px 테두리
  for (let dx = 0; dx < WC_BADGE_W; dx++) {
    put(x0 + dx, y0, 15)
    put(x0 + dx, y0 + WC_BADGE_H - 1, 15)
  }
  for (let dy = 0; dy < WC_BADGE_H; dy++) {
    put(x0, y0 + dy, 15)
    put(x0 + WC_BADGE_W - 1, y0 + dy, 15)
  }
  // 글자 W·C — 안쪽 17×11 에 5×7 두 글자 + 1px 간격을 가운데 정렬
  const glyphs: Array<{ rows: string[]; ox: number }> = [
    { rows: WC_FONT.W, ox: 4 },
    { rows: WC_FONT.C, ox: 10 },
  ]
  for (const g of glyphs) {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (String(g.rows[r])[c] === '1') put(x0 + g.ox + c, y0 + 3 + r, 15)
      }
    }
  }
}

/** 2px 점선(6px 간격) — 실선 금지: 내 위치 → 시설 방향 직선 */
function drawDotted(px: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, v = 8, step = 6): void {
  const d = Math.hypot(x1 - x0, y1 - y0)
  if (d < 1) return
  const n = Math.max(1, Math.floor(d / step))
  for (let i = 1; i < n; i++) {
    const t = (i * step) / d
    const x = Math.round(x0 + (x1 - x0) * t)
    const y = Math.round(y0 + (y1 - y0) * t)
    setPx(px, w, h, x, y, v)
    setPx(px, w, h, x + 1, y, v)
    setPx(px, w, h, x, y + 1, v)
    setPx(px, w, h, x + 1, y + 1, v)
  }
}

/**
 * v1.1.3(F-04) — 다음 회전 지점이 안전 표시 영역 안인지 밖인지 판정하고, 밖이면 경계 방향 표시 지점을 계산한다.
 *  · 안: 그대로 회전 링을 그린다(kind: 'ring', 좌표 = 실제 투영 좌표).
 *  · 밖: self(없으면 화면 중앙) → nextTurn 방향 직선이 안전 사각형 경계와 만나는 지점(kind: 'edge')과
 *    그 방향 각도(atan2(dy, dx), 화면 좌표계)를 돌려준다. 배너가 있으면 상단 안전 여백을 BANNER_H 아래로 둔다
 *    — 경계 표시가 상단 이탈 배너를 절대 네게지 않는다.
 *  · 모델의 실제 nextTurn 좌표는 자르지 않는다(테스트·수학용). 이 계산은 렌더러 전용이다.
 */
export interface TurnEdgeIndicator {
  kind: 'ring' | 'edge'
  x: number
  y: number
  angleRad: number
}

export function turnSafeViewport(width: number, height: number, hasBanner: boolean): { minX: number; maxX: number; minY: number; maxY: number } {
  const margin = SKETCH_TURN_EDGE_MARGIN_PX
  const top = hasBanner ? BANNER_H + SKETCH_TURN_EDGE_TOP_PX : SKETCH_TURN_EDGE_TOP_PX
  return { minX: margin, maxX: width - 1 - margin, minY: top, maxY: height - 1 - margin }
}

export function computeTurnIndicator(
  turn: [number, number],
  origin: [number, number],
  width: number,
  height: number,
  hasBanner: boolean,
): TurnEdgeIndicator {
  const rect = turnSafeViewport(width, height, hasBanner)
  const angleRad = Math.atan2(turn[1] - origin[1], turn[0] - origin[0])
  const inside = turn[0] >= rect.minX && turn[0] <= rect.maxX && turn[1] >= rect.minY && turn[1] <= rect.maxY
  if (inside) return { kind: 'ring', x: turn[0], y: turn[1], angleRad }
  const ox = Math.min(rect.maxX, Math.max(rect.minX, origin[0]))
  const oy = Math.min(rect.maxY, Math.max(rect.minY, origin[1]))
  const dx = turn[0] - ox
  const dy = turn[1] - oy
  let t = Infinity
  if (dx > 0) t = Math.min(t, (rect.maxX - ox) / dx)
  if (dx < 0) t = Math.min(t, (rect.minX - ox) / dx)
  if (dy > 0) t = Math.min(t, (rect.maxY - oy) / dy)
  if (dy < 0) t = Math.min(t, (rect.minY - oy) / dy)
  if (!Number.isFinite(t) || t <= 0) {
    return { kind: 'edge', x: Math.round(ox), y: Math.round(oy), angleRad }
  }
  const ex = Math.min(rect.maxX, Math.max(rect.minX, ox + dx * t))
  const ey = Math.min(rect.maxY, Math.max(rect.minY, oy + dy * t))
  return { kind: 'edge', x: Math.round(ex), y: Math.round(ey), angleRad }
}

/**
 * v1.1.3(F-04) — 화면 밖 다음 회전의 경계 방향 표시: 꼭짓점이 경계에 닿는 빈 쉐브론(`>` 모양 두 선).
 *  · 실제 회전 지점 링(검정 원 + 밝기 15 고리)과 형태가 다르다 — “저기 있다”가 아니라 “그쪽이다” 표시.
 *  · 경계 안쪽으로만 그려(쉐브론 꼭짓점 = 경계점, 양 날개는 뒤쪽) 배너·화면 밖을 침범하지 않는다.
 */
export function drawTurnEdgeIndicator(
  px: Uint8Array, w: number, h: number, ex: number, ey: number, angleRad: number,
): void {
  const ux = Math.cos(angleRad)
  const uy = Math.sin(angleRad)
  const pxp = -uy
  const pyp = ux
  const baseX = ex - ux * 8
  const baseY = ey - uy * 8
  const lx = baseX + pxp * 5
  const ly = baseY + pyp * 5
  const rx = baseX - pxp * 5
  const ry = baseY - pyp * 5
  // 1px 검정 헤일로(굵게 깔아 지우기) → 밝기 15 쉐브론 두 선
  drawLine(px, w, h, lx, ly, ex, ey, 0, 3, true)
  drawLine(px, w, h, rx, ry, ex, ey, 0, 3, true)
  drawLine(px, w, h, lx, ly, ex, ey, 15, 1)
  drawLine(px, w, h, rx, ry, ex, ey, 15, 1)
}

/** 화면 밖 목표를 중심→목표 방향의 화면 경계(안쪽 여백)로 당긴다 */
export function clampToView(x: number, y: number, w: number, h: number, cx: number, cy: number, margin = 8): [number, number] {
  const inside = x >= margin && x <= w - 1 - margin && y >= margin && y <= h - 1 - margin
  if (inside) return [Math.round(x), Math.round(y)]
  const dx = x - cx
  const dy = y - cy
  let t = Infinity
  const minX = margin
  const maxX = w - 1 - margin
  const minY = margin
  const maxY = h - 1 - margin
  if (dx > 0) t = Math.min(t, (maxX - cx) / dx)
  if (dx < 0) t = Math.min(t, (minX - cx) / dx)
  if (dy > 0) t = Math.min(t, (maxY - cy) / dy)
  if (dy < 0) t = Math.min(t, (minY - cy) / dy)
  if (!Number.isFinite(t) || t <= 0) return [Math.round(cx), Math.round(cy)]
  return [Math.round(cx + dx * t), Math.round(cy + dy * t)]
}

/**
 * v0.7.1 #55347 — 폴리라인 중앙 점선(큰길 전용): 선 4px / 공백 8px 패턴을 경로 누적 거리 기준으로 이어 그린다.
 */
function drawDashedPolyline(px: Uint8Array, w: number, h: number, pts: Array<[number, number]>, v: number, thick: number, dash: number, gap: number): void {
  const period = dash + gap
  let phase = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[i + 1]
    const len = Math.hypot(x1 - x0, y1 - y0)
    if (len < 1e-6) continue
    let d = 0
    while (d < len) {
      const p = (phase + d) % period
      if (p < dash) {
        const step = Math.min(dash - p, len - d)
        const ax = x0 + ((x1 - x0) * d) / len
        const ay = y0 + ((y1 - y0) * d) / len
        const bx = x0 + ((x1 - x0) * (d + step)) / len
        const by = y0 + ((y1 - y0) * (d + step)) / len
        drawLine(px, w, h, ax, ay, bx, by, v, thick)
        d += step
      } else {
        d += Math.min(period - p, len - d)
      }
    }
    phase = (phase + len) % period
  }
}

export const CHEVRON_SPACING_PX = 27
export const CHEVRON_FIRST_PX = 18

/**
 * v0.7.1 #55347 — 진행 방향 쉐브론(`>`/`^`) 절단: ahead 경로를 따라 27px 간격(첫 18px)으로
 * 검정 V 자를 파내 빛번짐을 막고 진행 방향을 바로 알 수 있게 한다(폴리라인 진행 방향 기준).
 */
function cutChevrons(px: Uint8Array, w: number, h: number, pts: Array<[number, number]>, spacing = CHEVRON_SPACING_PX, first = CHEVRON_FIRST_PX): void {
  let total = 0
  for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
  let s = first
  while (s < total - 4) {
    let rem = s
    let x = 0
    let y = 0
    let dirx = 0
    let diry = 0
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i]
      const [x1, y1] = pts[i + 1]
      const len = Math.hypot(x1 - x0, y1 - y0)
      if (len < 1e-6) continue
      if (rem <= len || i === pts.length - 2) {
        const t2 = Math.min(1, rem / len)
        x = x0 + (x1 - x0) * t2
        y = y0 + (y1 - y0) * t2
        dirx = (x1 - x0) / len
        diry = (y1 - y0) / len
        break
      }
      rem -= len
    }
    if (dirx === 0 && diry === 0) break
    const perpX = -diry
    const perpY = dirx
    const tipX = x + dirx * 3
    const tipY = y + diry * 3
    for (const sign of [-1, 1]) {
      const ax = x - dirx * 2 + perpX * 3.6 * sign
      const ay = y - diry * 2 + perpY * 3.6 * sign
      drawLine(px, w, h, tipX, tipY, ax, ay, 0, 1, true)
    }
    s += spacing
  }
}

/** 우상단 원형 `N` 나침반 뱃지 — 중심 (266,22) · 반지름 13px (v0.7.1 #55221·#55226) */
export const COMPASS_CX = 266
export const COMPASS_CY = 22
/** v0.8.0 A안 — 상단 반전 띠 배너가 떠 있을 때 나침반을 배너 아래로 자동 이동(y=38) */
export const COMPASS_CY_BANNER = COMPASS_CY_OFFROUTE
export const COMPASS_R = 13
export const COMPASS_RING_V = 9
export const COMPASS_NEEDLE_V = 15
export const COMPASS_TAIL_V = 6
const N_FONT5 = ['10001', '11001', '10101', '10011', '10001']

// --------------------------------------------------------------------------- v0.8.0 A안 상단 반전 띠 배너
/** 배너 띠 높이(px) — 약도 y=0..23 100% 폭, 밝기 15 배경 + 검정 0 픽셀 글자 */
export const BANNER_H = SKETCH_BANNER_H
export const BANNER_PAD_X = 3
export const BANNER_BG_V = 15
export const BANNER_TEXT_V = 0
/** 배너가 떠 있을 때 표식([WC]·self)을 배너 아래로 내려 그리는 최소 중심 y */
export const BANNER_MARKER_MIN_CY = BANNER_H + 9

/** 배너 문구의 비트맵 글자 폭(px) — 글리프 advance 합(공백 포함) */
export function bannerTextWidthPx(text: string): number {
  let w = 0
  for (const ch of String(text ?? '')) {
    const g = BANNER_FONT[ch]
    w += g ? g.w : 6
  }
  return w
}

/**
 * v0.8.0 A안 — 상단 반전 띠 배너: y=0..23 100% 폭을 밝기 15 로 채우고,
 * 문구를 `banner-font.generated.ts` 의 4-bit 비트맵 글리프로 **검정 0 픽셀** 로 그린다.
 * (G2 텍스트 컨테이너는 배경 채우기가 없고 글자 밝기만 0..4 라 반전 띠를 그릴 수 없다 —
 *  약도 이미지 안에 띠와 글자를 함께 그려야 밝은 배경 + 검은 글씨가 실제로 보인다.)
 */
export function drawBannerBand(px: Uint8Array, w: number, h: number, text: string): void {
  const bh = Math.min(BANNER_H, h)
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < w; x++) px[y * w + x] = BANNER_BG_V
  }
  const s = String(text ?? '').trim()
  if (!s) return
  const tw = bannerTextWidthPx(s)
  let x = Math.max(BANNER_PAD_X, Math.floor((w - tw) / 2))
  const y0 = Math.max(0, Math.floor((bh - BANNER_FONT_HEIGHT) / 2))
  for (const ch of s) {
    const g = BANNER_FONT[ch]
    if (!g) {
      x += 6
      continue
    }
    for (let r = 0; r < g.rows.length; r++) {
      const yi = y0 + r
      if (yi < 0 || yi >= bh) continue
      const row = g.rows[r]
      for (let c = 0; c < g.w && c < row.length; c++) {
        if (row.charCodeAt(c) === 49) {
          const xi = x + c
          if (xi >= 0 && xi < w) px[yi * w + xi] = BANNER_TEXT_V
        }
      }
    }
    x += g.w
  }
}

/**
 * v0.7.1 #55221·#55226 — 기존 얇은 화살표를 대신하는 우상단 원형 `N` 나침반 뱃지.
 *  검정 원형 배경(1px 여유) + 밝기 9 테두리 링 + 북쪽 밝은 삼각 침(15) + 남쪽 어두운 꼬리(6)
 *  + 북쪽 테두리 위 검정 백킹의 5×5 픽셀 `N` — `northDeg` 로 실제 북쪽을 향한다.
 */
export function drawCompassBadge(px: Uint8Array, w: number, h: number, cx: number, cy: number, northDeg: number): void {
  const rad = COMPASS_R
  const a = (northDeg * Math.PI) / 180
  const sx = Math.sin(a)
  const sy = -Math.cos(a) // 화면 y 는 아래로 증가 — northDeg 0 = 위(북)
  const put = (x: number, y: number, v: number): void => {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi >= 0 && yi >= 0 && xi < w && yi < h) px[yi * w + xi] = v
  }
  // 1) 검정 원형 배경 + 1px 검정 여유
  for (let dy = -rad - 1; dy <= rad + 1; dy++) {
    for (let dx = -rad - 1; dx <= rad + 1; dx++) {
      if (Math.hypot(dx, dy) <= rad + 1) put(cx + dx, cy + dy, 0)
    }
  }
  // 2) 테두리 링(밝기 9)
  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      const d = Math.hypot(dx, dy)
      if (d <= rad && d >= rad - 1.2) put(cx + dx, cy + dy, COMPASS_RING_V)
    }
  }
  // 3) 침 — 남쪽 꼬리(6) 먼저, 북쪽 침(15) 나중(겸침면 덮음)
  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      const d = Math.hypot(dx, dy)
      if (d > rad - 1.3) continue
      const u = dx * sx + dy * sy // 북쪽 성분
      const p = -dx * sy + dy * sx // 직각 성분
      if (u <= 0 && u >= -7 && Math.abs(p) <= 2.4 * (1 + u / 7)) put(cx + dx, cy + dy, COMPASS_TAIL_V)
      if (u >= 0.5 && u <= 9.5 && Math.abs(p) <= 2.8 * ((9.5 - u) / 9)) put(cx + dx, cy + dy, COMPASS_NEEDLE_V)
    }
  }
  // 4) `N` — 북쪽 방향 테두리 위, 검정 백킹 7×7 + 5×5 픽셀 글자(밝기 15)
  const nx = Math.round(cx + sx * (rad - 0.5))
  const ny = Math.round(cy + sy * (rad - 0.5))
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) put(nx + dx, ny + dy, 0)
  for (let r = 0; r < 5; r++) {
    for (let c2 = 0; c2 < 5; c2++) {
      if (N_FONT5[r][c2] === '1') put(nx - 2 + c2, ny - 2 + r, 15)
    }
  }
}

// --------------------------------------------------------------------------- v0.9.1 z14 상세 레이어 렌더
/** 다각형 채움(스캔라인, even-odd) — 기존 픽셀보다 밝은 값으로만 올린다(비파괴) */
function fillPolygon(px: Uint8Array, w: number, h: number, ring: Array<[number, number]>, v: number): void {
  const n = ring.length
  if (n < 3) return
  let minY = Infinity
  let maxY = -Infinity
  for (const p of ring) {
    if (p[1] < minY) minY = p[1]
    if (p[1] > maxY) maxY = p[1]
  }
  const y0 = Math.max(0, Math.floor(minY))
  const y1 = Math.min(h - 1, Math.ceil(maxY))
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5
    const xs: number[] = []
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
        xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      }
    }
    xs.sort((p, q) => p - q)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.max(0, Math.ceil(xs[i] - 0.5))
      const xb = Math.min(w - 1, Math.floor(xs[i + 1] - 0.5))
      for (let x = xa; x <= xb; x++) {
        const k = y * w + x
        if (v > px[k]) px[k] = v
      }
    }
  }
}

/** 닫힌 링 외곽선 — drawClippedLine(비파괴 setPx 최대값) */
function strokeRing(px: Uint8Array, w: number, h: number, ring: Array<[number, number]>, v: number, thick = 1): void {
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    drawClippedLine(px, w, h, a[0], a[1], b[0], b[1], v, thick)
  }
}

/** 골목·이면·보행로의 현실 폭(m) 근사 — 최소 2px(MAP_POLICY.minorMinPx)로 빛번짐 소실을 막는다 */
export const DETAIL_MINOR_WIDTH_M: Record<string, number> = {
  minor: 5,
  service: 3.5,
  footway: 2.5,
  pedestrian: 5,
  path: 2.5,
}

/** v0.9.1 — 상세 레이어 렌더: 공원(1) → 물(2) → 건물(채움 2·외곽선 4) → 골목·보행로(5~6 · 최소 2px) */
export function drawDetailLayer(px: Uint8Array, w: number, h: number, detail: SketchDetailGeometry, mPerPx: number): void {
  for (const ring of detail.parks) fillPolygon(px, w, h, ring, MAP_POLICY.parkBrightness)
  for (const ring of detail.water) fillPolygon(px, w, h, ring, MAP_POLICY.waterBrightness)
  for (const ring of detail.buildings) fillPolygon(px, w, h, ring, MAP_POLICY.buildingFillBrightness)
  for (const ring of detail.buildings) strokeRing(px, w, h, ring, MAP_POLICY.buildingOutlineBrightness, 1)
  for (const ln of detail.minor) {
    const meters = DETAIL_MINOR_WIDTH_M[ln.kind] ?? 3
    const thick = Math.max(MAP_POLICY.minorMinPx, Math.min(6, Math.round(meters / Math.max(0.001, mPerPx))))
    const v = ln.kind === 'minor' || ln.kind === 'service' || ln.kind === 'pedestrian' ? MAP_POLICY.minorBrightness : MAP_POLICY.minorFootwayBrightness
    for (let i = 0; i < ln.px.length - 1; i++) {
      const a = ln.px[i]
      const b = ln.px[i + 1]
      drawClippedLine(px, w, h, a[0], a[1], b[0], b[1], v, thick)
    }
  }
}

/** v0.9.1 — 적응형 축척바 단계(25/50/100m) — 막대 길이 24~64px 안에 드는 가장 큰 단계 */
export function adaptiveScaleBar(spanM: number, width = SKETCH_WIDTH): { meters: number; px: number } {
  const mPerPx = Math.max(0.001, (Number.isFinite(spanM) && spanM > 0 ? spanM : 500) / width)
  const steps: readonly number[] = MAP_POLICY.scaleBarStepsM
  let best: { meters: number; px: number } | null = null
  for (const meters of steps) {
    const px = meters / mPerPx
    if (px >= MAP_POLICY.scaleBarMinPx && px <= MAP_POLICY.scaleBarMaxPx) best = { meters, px: Math.round(px) }
  }
  if (best) return best
  // 범위 밖이면 44px 에 가장 가까운 단계
  let pick: number = steps[steps.length - 1]
  let bestDiff = Infinity
  for (const meters of steps) {
    const d = Math.abs(meters / mPerPx - 44)
    if (d < bestDiff) {
      bestDiff = d
      pick = meters
    }
  }
  return { meters: pick, px: Math.max(8, Math.min(96, Math.round(pick / mPerPx))) }
}

/** 작은 픽셀 글자(축척 숫자용) — DIGIT_GLYPHS(0-9 m k f t . ~ 공백) */
function drawSmallPixelText(px: Uint8Array, w: number, h: number, left: number, top: number, text: string, scale: number, v: number): void {
  let x = left
  for (const ch of text) {
    const g = DIGIT_GLYPHS[ch] ?? DIGIT_GLYPHS[' ']
    const gw = g[0].length * scale
    for (let ry = 0; ry < g.length; ry++) {
      for (let rx = 0; rx < g[ry].length; rx++) {
        if (g[ry][rx] !== '1') continue
        for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) setPx(px, w, h, x + rx * scale + sx, top + ry * scale + sy, v)
      }
    }
    x += gw + scale
  }
}

export const SCALE_BAR_MARGIN_X = 8
export const SCALE_BAR_MARGIN_BOTTOM = 8
export const SCALE_BAR_BRIGHTNESS = 12
export const SCALE_BAR_TEXT_SCALE = 2

/** 하단 좌측 적응형 축척바 — 막대 + 양끝 눈금 + 거리 숫자(예: 50m) */
export function drawScaleBar(px: Uint8Array, w: number, h: number, spanM: number, sketchWidth = SKETCH_WIDTH): { meters: number; px: number } {
  const bar = adaptiveScaleBar(spanM, sketchWidth)
  const x0 = SCALE_BAR_MARGIN_X
  const y = h - SCALE_BAR_MARGIN_BOTTOM
  const len = Math.max(8, Math.min(w - x0 - 40, bar.px))
  // v0.9.2(D-02) — 검정 백킹 1px(덮어쓰기 — 밝기 15 경로선 위에서도 끊기지 않게) → 밝은 막대
  for (let x = x0; x <= x0 + len; x++) {
    setPxForce(px, w, h, x, y - 1, 0)
    setPxForce(px, w, h, x, y, 0)
    setPxForce(px, w, h, x, y + 1, 0)
  }
  for (let x = x0; x <= x0 + len; x++) setPx(px, w, h, x, y, SCALE_BAR_BRIGHTNESS)
  for (let dy = -5; dy <= 5; dy++) {
    setPx(px, w, h, x0, y + dy, SCALE_BAR_BRIGHTNESS)
    setPx(px, w, h, x0 + len, y + dy, SCALE_BAR_BRIGHTNESS)
  }
  const txt = `${bar.meters}m`
  const textTop = y - 5 * SCALE_BAR_TEXT_SCALE
  let textLeft = x0 + len + 4
  let textW = 0
  for (const ch of txt) textW += ((DIGIT_GLYPHS[ch] ?? DIGIT_GLYPHS[' '])[0].length * SCALE_BAR_TEXT_SCALE) + SCALE_BAR_TEXT_SCALE
  textW -= SCALE_BAR_TEXT_SCALE
  if (textLeft + textW > w - 2) textLeft = Math.max(2, x0 + len - textW - 4)
  drawSmallPixelText(px, w, h, textLeft, textTop, txt, SCALE_BAR_TEXT_SCALE, SCALE_BAR_BRIGHTNESS)
  return bar
}

// --------------------------------------------------------------------------- v0.9.1 라벨(최대 1개 · 12px · 회전 없음)
export const MAP_LABEL_PADDING_X = 3
export const MAP_LABEL_PADDING_Y = 1
export const MAP_LABEL_BG_V = 0
export const MAP_LABEL_BORDER_V = 10
export const MAP_LABEL_TEXT_V = 12

// --------------------------------------------------------------------------- v1.4.1(K1) 라벨 로케일 정책 · 폴백 진단
export interface LabelPolicy {
  /** mapLabelLocaleV2 — NFC 정규화 · 현지어 우선 · 미지원/영어 폴백 진단 카운터 */
  localeV2: boolean
  /** labelFontKoExpandV1 — 확충 한글 글리프 사용(off → v1.4.0 한글 14자 제한) */
  koExpand: boolean
}
let labelPolicy: LabelPolicy = { localeV2: true, koExpand: true }
/** 플러그인이 플래그(inputReliabilityV3 + mapLabelLocaleV2/labelFontKoExpandV1)에 따라 설정한다 */
export function setLabelPolicy(p: Partial<LabelPolicy>): void {
  labelPolicy = { ...labelPolicy, ...p }
}
export function getLabelPolicy(): LabelPolicy {
  return { ...labelPolicy }
}
const LEGACY_KO_LABEL_SET = new Set(Array.from(LEGACY_KO_LABEL_GLYPHS))

export interface LabelFallbackStats {
  /** 어떤 후보도 지원하지 못해 라벨을 그리지 못한 횟수 */
  unsupported: number
  /** 대표(현지어) 이름을 못 써서 대체(영어 등) 이름으로 폴백한 횟수 */
  altUsed: number
  lastUnsupported: string | null
  lastAlt: string | null
}
const labelStats: LabelFallbackStats = { unsupported: 0, altUsed: 0, lastUnsupported: null, lastAlt: null }
export function labelFallbackStats(): LabelFallbackStats {
  return { ...labelStats }
}
export function resetLabelFallbackStats(): void {
  labelStats.unsupported = 0
  labelStats.altUsed = 0
  labelStats.lastUnsupported = null
  labelStats.lastAlt = null
}

/** 라벨 문자열 정규화 — mapLabelLocaleV2 면 NFC 로 맞춘다(C12 NFD·결합 문자) */
function normalizeLabelText(text: string): string {
  const raw = String(text ?? '').trim()
  if (!labelPolicy.localeV2) return raw
  try {
    return raw.normalize('NFC')
  } catch {
    return raw
  }
}

/** 지원하지 않는 첫 글자(없으면 null). labelFontKoExpandV1 OFF 면 한글은 v1.4.0 14자만 허용 */
export function labelMissingChar(text: string): string | null {
  const s = normalizeLabelText(text)
  if (!s) return null
  for (const ch of s) {
    if (ch === ' ') continue
    if (!LABEL_FONT[ch]) return ch
    if (labelPolicy.koExpand === false && !LEGACY_KO_LABEL_SET.has(ch) && ch >= '\uac00' && ch <= '\ud7a3') return ch
  }
  return null
}

/** 라벨에 쓸 글자 중 비트맵 글리프가 없는 글자가 있으면 false(그 라벨은 그리지 않는다) */
export function labelTextSupported(text: string): boolean {
  const s = normalizeLabelText(text)
  if (!s) return false
  return labelMissingChar(s) === null
}

export function labelTextWidthPx(text: string): number {
  let w = 0
  for (const ch of normalizeLabelText(text)) w += (LABEL_FONT[ch] ?? LABEL_FONT[' ']).w
  return w
}

interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0
}

/**
 * v0.9.1 — 라벨을 약도 픽셀 안에 직접 그린다(검정 알약 배경 + 밝은 글자 · 회전 없음 · 최소 11px).
 * 앵커는 지점 위·아래·오른쪽·왼쪽 순으로 자리를 옮겨 배너·나침반·[WC]·내 위치와 겹치면 피한다.
 * 피할 자리가 없거나 글리프가 없는 글자면 그리지 않는다(겹침 회피 · 과밀 방지).
 */
export function drawMapLabel(
  px: Uint8Array,
  w: number,
  h: number,
  text: string,
  anchorX: number,
  anchorY: number,
  obstacles: { bannerH: number; compass: [number, number, number]; target: [number, number] | null; self: [number, number] | null; alts?: string[] },
): Rect | null {
  // v0.9.2(D-06) — 대표 이름의 글리프가 없으면 폴백 이름(예: `name:en`)을 차례로 시도하고, 모두 미지원이면 안전 생략
  // v1.4.1(K1 mapLabelLocaleV2) — NFC 정규화 · 현지어 우선 · 미지원/대체 폴백 진단 카운터
  const textCandidates = [text, ...(obstacles.alts ?? [])].map((t) => normalizeLabelText(t)).filter((t) => t.length > 0)
  const primary = textCandidates[0] ?? ''
  const s = textCandidates.find((t) => labelTextSupported(t)) ?? ''
  if (labelPolicy.localeV2 && primary.length > 0 && !labelTextSupported(primary)) {
    labelStats.lastUnsupported = labelMissingChar(primary)
    if (s && s !== primary) {
      labelStats.altUsed++
      labelStats.lastAlt = s
    } else {
      labelStats.unsupported++
      labelStats.lastAlt = null
    }
  }
  if (!s) return null
  if (LABEL_FONT_HEIGHT < MAP_POLICY.labelMinPx) return null
  const tw = labelTextWidthPx(s)
  const bw = tw + MAP_LABEL_PADDING_X * 2
  const bh = LABEL_FONT_HEIGHT + MAP_LABEL_PADDING_Y * 2
  const clampRect = (x0: number, y0: number): Rect => {
    const cx0 = Math.max(2, Math.min(w - 2 - bw, Math.round(x0)))
    const cy0 = Math.max(obstacles.bannerH + 2, Math.min(h - 2 - bh, Math.round(y0)))
    return { x0: cx0, y0: cy0, x1: cx0 + bw, y1: cy0 + bh }
  }
  const candidates: Rect[] = [
    clampRect(anchorX - bw / 2, anchorY - bh - 5),
    clampRect(anchorX - bw / 2, anchorY + 5),
    clampRect(anchorX + 6, anchorY - bh / 2),
    clampRect(anchorX - bw - 6, anchorY - bh / 2),
  ]
  const [ccx, ccy, cr] = obstacles.compass
  const compassRect: Rect = { x0: ccx - cr, y0: ccy - cr, x1: ccx + cr, y1: ccy + cr }
  const targetRect: Rect | null = obstacles.target ? { x0: obstacles.target[0] - 12, y0: obstacles.target[1] - 9, x1: obstacles.target[0] + 12, y1: obstacles.target[1] + 9 } : null
  const selfRect: Rect | null = obstacles.self ? { x0: obstacles.self[0] - 9, y0: obstacles.self[1] - 9, x1: obstacles.self[0] + 9, y1: obstacles.self[1] + 9 } : null
  const scaleRect: Rect = { x0: 0, y0: h - 22, x1: 110, y1: h }
  const ok = (r: Rect): boolean => {
    if (r.x1 > w - 2 || r.y1 > h - 2) return false
    if (obstacles.bannerH > 0 && r.y0 < obstacles.bannerH + 1) return false
    if (rectsOverlap(r, compassRect)) return false
    if (targetRect && rectsOverlap(r, targetRect)) return false
    if (selfRect && rectsOverlap(r, selfRect)) return false
    if (rectsOverlap(r, scaleRect)) return false
    return true
  }
  const chosen = candidates.find(ok)
  if (!chosen) return null
  // 1) 검정 알약 배경(비파괴 최대값이 아니라 덮어쓰기 — 도로 위에서도 읽히게)
  for (let y = chosen.y0; y < chosen.y1; y++) {
    for (let x = chosen.x0; x < chosen.x1; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue
      px[y * w + x] = MAP_LABEL_BG_V
    }
  }
  // 2) 1px 테두리(밝기 10)
  for (let x = chosen.x0; x < chosen.x1; x++) {
    const top = chosen.y0 * w + x
    const bot = (chosen.y1 - 1) * w + x
    px[top] = MAP_LABEL_BORDER_V
    px[bot] = MAP_LABEL_BORDER_V
  }
  for (let y = chosen.y0; y < chosen.y1; y++) {
    px[y * w + chosen.x0] = MAP_LABEL_BORDER_V
    px[y * w + chosen.x1 - 1] = MAP_LABEL_BORDER_V
  }
  // 3) 글리프(밝기 12)
  let gx = chosen.x0 + MAP_LABEL_PADDING_X
  const gy = chosen.y0 + MAP_LABEL_PADDING_Y
  for (const ch of s) {
    const g = LABEL_FONT[ch]
    if (!g) {
      gx += 3
      continue
    }
    for (let r = 0; r < g.rows.length; r++) {
      const row = g.rows[r]
      for (let c = 0; c < g.w && c < row.length; c++) {
        if (row[c] !== '1') continue
        const xi = gx + c
        const yi = gy + r
        if (xi >= 0 && yi >= 0 && xi < w && yi < h) px[yi * w + xi] = MAP_LABEL_TEXT_V
      }
    }
    gx += g.w
  }
  return chosen
}

/** SketchModel → 288×144 4-bit 그레이스케일 픽셀(0..15) */
export function renderSketchGray4(model: SketchModel, width = SKETCH_WIDTH, height = SKETCH_HEIGHT): Uint8Array {
  const px = new Uint8Array(width * height)
  const cx = width / 2
  const cy = height / 2
  const route = model.route
  // v0.9.1 — z14 상세 레이어(공원 → 물 → 건물 → 골목)를 기본 간선 약도 아래에 합성한다.
  //  · 공원 채움 1 · 물 2 · 건물 채움 2/외곽선 4 · 골목 5(보행로 6) · 최소 두께 2px(빛번짐 방지)
  //  · 렌더 상한(건물 120개·정점 8,000 등)은 buildDetailGeometry 가 이미 강제했다.
  if (model.detail) drawDetailLayer(px, width, height, model.detail, model.spanM / width)
  if (model.mode === 'roads') {
    // v0.7.1 #55347(2안) — 실제 도로폭(m→px) 비례 렌더링 + 2-pass 연석(케이싱) + 중앙 점선.
    //  넓은 도로가 위(교차로에서 자연스러운 합류)로 오도록 좁은→넓은 순서로 두 pass 를 그린다.
    const mPerPx = model.spanM / width
    const items = model.lines
      .map((ln) => ({ ln, pxW: roadWidthPx(ln.classCode, mPerPx), major: ln.classCode <= 3, general: ln.classCode === 4 || ln.classCode === 5 }))
      .sort((a, b) => a.pxW - b.pxW)
    // Pass 1 — 연석(바깥 경계): 큰길 8 · 일반 6 · 골목(램프 포함) 5
    for (const it of items) {
      const casingV = it.major ? 8 : it.general ? 6 : 5
      const thick = Math.max(1, Math.round(it.pxW))
      for (let i = 0; i < it.ln.px.length - 1; i++) {
        const a = it.ln.px[i]
        const b = it.ln.px[i + 1]
        drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], casingV, thick)
      }
    }
    // Pass 2 — 안쪽 노면 파내기(force 덮어쓰기): innerW = pxW - 2.2 ≥ 1.2px → 큰길 2 · 일반/골목 1
    for (const it of items) {
      const innerW = it.pxW - ROAD_CASING_INSET_PX
      if (innerW < ROAD_INNER_MIN_PX) continue
      const surfaceV = it.major ? 2 : 1
      const thick = Math.max(1, Math.round(innerW))
      for (let i = 0; i < it.ln.px.length - 1; i++) {
        const a = it.ln.px[i]
        const b = it.ln.px[i + 1]
        drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], surfaceV, thick, true)
      }
    }
    // 중앙 점선 — 실제 폭이 넓은 큰길(pxW ≥ 10)에만: 밝기 5 · 4px선 / 8px 공백
    for (const it of items) {
      if (it.major && it.pxW >= ROAD_CENTERLINE_MIN_PX) {
        drawDashedPolyline(px, width, height, it.ln.px, ROAD_CENTERLINE_V, 1, ROAD_CENTERLINE_DASH_PX, ROAD_CENTERLINE_GAP_PX)
      }
    }
  } else {
    // 점 약도 fallback: 반경 링 + 목표까지 점선
    drawRing(px, width, height, cx, cy, Math.min(width, height) / 2 - 6, 4, 1)
  }
  const bannerText = typeof model.banner === 'string' && model.banner.trim().length > 0 ? model.banner.trim() : null
  if (route) {
    // 지나온 경로(밝기 7 · 2px) → 앞으로 갈 경로: 검정 외곽선 5px → 밝기 15 · 두께 3px + 진행 방향 쉐브론 절단
    for (let i = 0; i < route.passed.length - 1; i++) {
      const a = route.passed[i]
      const b = route.passed[i + 1]
      drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], 7, 2)
    }
    // 헤일로는 (-1,-1) 만큼 비켜 두께 5px 로 그려 위·아래·양옆 모두 1px 씩 검정 여백이 남게 한다
    for (let i = 0; i < route.ahead.length - 1; i++) {
      const a = route.ahead[i]
      const b = route.ahead[i + 1]
      drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], 0, 5, true)
    }
    for (let i = 0; i < route.ahead.length - 1; i++) {
      const a = route.ahead[i]
      const b = route.ahead[i + 1]
      drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], 15, 3)
    }
    cutChevrons(px, width, height, route.ahead)
    if (route.nextTurn) {
      // v1.1.3(F-04) — 투영 좌표가 안전 표시 영역 안이면 실제 회전 링, 밖이면 경계 빈 쉐브론 방향 표시(배너 침범 금지)
      const origin: [number, number] = model.self ? [model.self[0], model.self[1]] : [cx, cy]
      const indicator = computeTurnIndicator(route.nextTurn, origin, width, height, bannerText != null)
      if (indicator.kind === 'ring') {
        // 회전 지점 링 — 1px 검정 헤일로 원판을 먼저 지운 뒤 밝기 15 고리
        const nx = indicator.x
        const ny = indicator.y
        for (let dy = -5; dy <= 5; dy++) {
          for (let dx = -5; dx <= 5; dx++) {
            if (Math.hypot(dx, dy) > 4.6) continue
            const xi = Math.round(nx + dx)
            const yi = Math.round(ny + dy)
            if (xi >= 0 && yi >= 0 && xi < width && yi < height) px[yi * width + xi] = 0
          }
        }
        drawRing(px, width, height, nx, ny, 3, 15, 1)
      } else {
        drawTurnEdgeIndicator(px, width, height, indicator.x, indicator.y, indicator.angleRad)
      }
    }
  }
  let tx: number | null = null
  let ty: number | null = null
  if (model.target) {
    const [clampedX, clampedY] = clampToView(model.target[0], model.target[1], width, height, cx, cy, SKETCH_TARGET_MARGIN)
    tx = clampedX
    ty = clampedY
    // 도보 경로 모드에서는 실제 경로선이 있으므로 직선 점선 참고선을 그리지 않는다
    if (!route) drawDotted(px, width, height, cx, cy, tx, ty, 8, 6)
  }
  // v0.9.1 — 적응형 축척바(25/50/100m · 하단 좌측) — 지도 약도가 그려질 때만
  if (model.mode === 'roads') drawScaleBar(px, width, height, model.spanM, width)
  // v0.9.1 — 라벨(최대 1개 · 회전 없음 · 겹침 회피) — 배너·나침반·표식과 겹치면 자리를 옮기거나 생략한다
  if (model.detail?.label) {
    const compassCy = bannerText ? COMPASS_CY_BANNER : COMPASS_CY
    drawMapLabel(px, width, height, model.detail.label.text, model.detail.label.x, model.detail.label.y, {
      bannerH: bannerText ? BANNER_H : 0,
      compass: [COMPASS_CX, compassCy, COMPASS_R + 2],
      target: tx != null && ty != null ? [tx, ty] : null,
      self: model.self ? [model.self[0], bannerText ? Math.max(model.self[1], BANNER_MARKER_MIN_CY) : model.self[1]] : null,
      alts: model.detail.label.alts,
    })
  }
  // v0.8.0 — 이탈 중 로컬 복귀 점선(API 호출 0회): self → 원래 경로의 가장 가까운 점(밝기 15 점선)
  if (model.returnPoint && model.self) {
    const rx = model.returnPoint[0]
    const ry = model.returnPoint[1]
    // 복귀점이 배너 영역 위면 배너를 덮지 않도록 아래로 내린다
    const safeY = bannerText ? Math.max(ry, BANNER_MARKER_MIN_CY) : ry
    drawDotted(px, width, height, model.self[0], model.self[1], rx, safeY, 15, 6)
  }
  // v0.8.0 A안 — 상단 반전 띠 배너(y=0..23)를 도로·경로 위에 덮어 그린다
  if (bannerText) drawBannerBand(px, width, height, bannerText)
  // v0.7.1 #55221·#55226 — 우상단 원형 `N` 나침반 뱃지(기존 중심 화살표 폐기) · northDeg 로 실제 북쪽 회전 반영.
  // v0.8.0 — 배너가 떠 있으면 배너 아래(COMPASS_CY_BANNER=38)로 자동 이동해 절대 가려지지 않는다.
  // 점선·도로·배너 위에, 마커([WC] 뱃지·내 위치) 아래 순서로 그려 목적지가 이 영역에 당겨져도 마커가 가리지 않게 한다.
  drawCompassBadge(px, width, height, COMPASS_CX, bannerText ? COMPASS_CY_BANNER : COMPASS_CY, model.northDeg ?? 0)
  if (bannerText && ty != null && ty < BANNER_MARKER_MIN_CY) ty = BANNER_MARKER_MIN_CY
  if (model.self) {
    // 도보 경로 모드는 내 위치가 화면 중심이 아닐 수 있다 — 모델 좌표를 그대로 그린다.
    // v0.7.1 #55093 — heading-up(fresh heading)이면 채워진 화살촉 ▲, north-up 이면 이중 링+중심점 ◎ (1px 검정 헤일로)
    // v0.8.0 — 배너가 떠 있으면 표식이 배너를 뚫지 않도록 배너 아래로 내려 그린다
    const sx = model.self[0]
    const sy = bannerText ? Math.max(model.self[1], BANNER_MARKER_MIN_CY) : model.self[1]
    const headingUp = model.headingDeg != null && Number.isFinite(model.headingDeg)
    drawPixelsWithHalo(px, width, height, selfMarkerPixels(sx, sy, headingUp, 15))
  }
  if (tx != null && ty != null) drawWcBadge(px, width, height, tx, ty)
  return px
}

/** 4-bit 팩: 픽셀 2개를 한 바이트로(상위 니블=앞 픽셀, 하위 니블=뒤 픽셀) */
export function packGray4(pixels: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(pixels.length / 2))
  for (let i = 0; i < out.length; i++) {
    const hi = (pixels[i * 2] ?? 0) & 0x0f
    const lo = (pixels[i * 2 + 1] ?? 0) & 0x0f
    out[i] = (hi << 4) | lo
  }
  return out
}

export function unpackGray4(bytes: Uint8Array, pixelCount: number): Uint8Array {
  const out = new Uint8Array(pixelCount)
  for (let i = 0; i < pixelCount; i++) {
    const b = bytes[i >> 1] ?? 0
    out[i] = i % 2 === 0 ? (b >> 4) & 0x0f : b & 0x0f
  }
  return out
}

/** 모델 → G2 `updateImageRawData` 에 넘길 바이트(number[]) */
export function sketchRawBytes(model: SketchModel, width = SKETCH_WIDTH, height = SKETCH_HEIGHT): number[] {
  return Array.from(packGray4(renderSketchGray4(model, width, height)))
}
