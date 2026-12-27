/**
 * G2 약도 렌더러(288×144, 4-bit 그레이스케일) — 픽셀 값 0..15. v0.3.0 B안.
 *  - 간선 도로선(등급별 밝기) — **화면 경계 선분 클리핑**(heading-up 회전 뒤에도 화면을 가로지르는 도로가 그려진다)
 *  - 표식 분리: 내 위치 ◎ 13×13px(밝기 12/14), 시설 ◆ 13×13px(밝기 15), 둘을 2px 점선 직선으로 연결(실선 금지)
 *  - 화면 밖 시설은 경계 방향에 ◆ 표식
 *  - 북쪽 표식: 중심 반지름 50→62 고리에 상대 방향(northDeg)으로 회전한 화살표
 *  - 도로 데이터 없음 → 점 약도 fallback
 *  - 결과는 4-bit 팩: 픽셀 2개를 한 바이트(상위 니블=앞 픽셀, 하위 니블=뒤 픽셀) → 288×144/2 = 20,736B
 */
import { SKETCH_HEIGHT, SKETCH_WIDTH } from '../config.ts'
import type { SketchModel } from '../core/roads.ts'

export const SKETCH_LEVELS: Record<number, number> = {
  1: 11, 2: 11, 3: 10, 4: 8, 5: 7,
  11: 5, 12: 5, 13: 4, 14: 4, 15: 4,
}

/** 표식 크기(13×13px) — 반지름 6px */
export const MARKER_RADIUS_PX = 6

function setPx(px: Uint8Array, w: number, h: number, x: number, y: number, v: number): void {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  const i = yi * w + xi
  if (v > px[i]) px[i] = v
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

function drawLine(px: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, v: number, thick = 1): void {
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
  for (;;) {
    for (let tx = 0; tx < thick; tx++) for (let ty = 0; ty < thick; ty++) setPx(px, w, h, ax + tx, ay + ty, v)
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

function drawClippedLine(px: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, v: number, thick = 1): boolean {
  const seg = clipSegment(x0, y0, x1, y1, -thick, -thick, w - 1 + thick, h - 1 + thick)
  if (!seg) return false
  drawLine(px, w, h, seg.x0, seg.y0, seg.x1, seg.y1, v, thick)
  return true
}

function drawRing(px: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number, thick = 1): void {
  const steps = Math.max(16, Math.round(r * 8))
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    for (let t = 0; t < thick; t++) setPx(px, w, h, Math.round(cx + Math.cos(a) * (r + t)), Math.round(cy + Math.sin(a) * (r + t)), v)
  }
}

/** 내 위치 표식 ◎ — 13×13px (고리 + 중심점) */
function drawSelfMarker(px: Uint8Array, w: number, h: number, cx: number, cy: number, forceLevel = 0): void {
  const r = MARKER_RADIUS_PX
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy)
      const xi = Math.round(cx + dx)
      const yi = Math.round(cy + dy)
      if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue
      const i = yi * w + xi
      if (d >= r - 1.2 && d <= r + 0.2) {
        if (forceLevel > 0) px[i] = forceLevel
        else setPx(px, w, h, xi, yi, 12)
      } else if (d <= 2.2) {
        if (forceLevel > 0) px[i] = forceLevel
        else setPx(px, w, h, xi, yi, 14)
      }
    }
  }
}

/** 시설 표식 ◆ — 13×13px 마름모 */
function drawDiamond(px: Uint8Array, w: number, h: number, cx: number, cy: number, v = 15): void {
  const r = MARKER_RADIUS_PX
  const x0 = Math.round(cx)
  const y0 = Math.round(cy)
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= r) setPx(px, w, h, x0 + dx, y0 + dy, v)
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

/** 북쪽 표식 — 중심에서 반지름 50→62, 상대 방향 northDeg(0=위)로 회전한 화살표 */
function drawNorthArrow(px: Uint8Array, w: number, h: number, cx: number, cy: number, northDeg: number, v = 12): void {
  const a = (northDeg * Math.PI) / 180
  const sx = Math.sin(a)
  const sy = -Math.cos(a) // 화면 y 는 아래로 증가
  const x0 = cx + sx * 50
  const y0 = cy + sy * 50
  const x1 = cx + sx * 62
  const y1 = cy + sy * 62
  drawLine(px, w, h, x0, y0, x1, y1, v, 1)
  // 화살촉: 진행 방향 반대쪽으로 ±0.5rad 벌어진 두 획
  for (const da of [-0.5, 0.5]) {
    const b = a + da
    const hx = x1 - Math.sin(b) * 7
    const hy = y1 + Math.cos(b) * 7
    drawLine(px, w, h, x1, y1, hx, hy, v, 1)
  }
}

/** SketchModel → 288×144 4-bit 그레이스케일 픽셀(0..15) */
export function renderSketchGray4(model: SketchModel, width = SKETCH_WIDTH, height = SKETCH_HEIGHT): Uint8Array {
  const px = new Uint8Array(width * height)
  const cx = width / 2
  const cy = height / 2
  const route = model.route
  if (model.mode === 'roads') {
    for (const ln of model.lines) {
      // v0.4.0 도보 경로 모드: 간선도로는 희미하게(밝기 3~4 · 1~2px)로 낮춘다
      const baseV = SKETCH_LEVELS[ln.classCode] ?? 6
      const baseT = ln.classCode <= 3 || ln.classCode === 12 ? 2 : 1
      const v = route ? (ln.classCode <= 3 ? 4 : 3) : baseV
      const thick = route ? (ln.classCode <= 3 ? 2 : 1) : baseT
      for (let i = 0; i < ln.px.length - 1; i++) {
        const a = ln.px[i]
        const b = ln.px[i + 1]
        drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], v, thick)
      }
    }
  } else {
    // 점 약도 fallback: 반경 링 + 목표까지 점선
    drawRing(px, width, height, cx, cy, Math.min(width, height) / 2 - 6, 4, 1)
  }
  if (route) {
    // 지나온 경로(밝기 6 · 2px) → 앞으로 갈 경로(밝기 14 · 3px)
    for (let i = 0; i < route.passed.length - 1; i++) {
      const a = route.passed[i]
      const b = route.passed[i + 1]
      drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], 6, 2)
    }
    for (let i = 0; i < route.ahead.length - 1; i++) {
      const a = route.ahead[i]
      const b = route.ahead[i + 1]
      drawClippedLine(px, width, height, a[0], a[1], b[0], b[1], 14, 3)
    }
    if (route.nextTurn) {
      drawRing(px, width, height, route.nextTurn[0], route.nextTurn[1], 3, 15, 1)
    }
  }
  let tx: number | null = null
  let ty: number | null = null
  if (model.target) {
    const [clampedX, clampedY] = clampToView(model.target[0], model.target[1], width, height, cx, cy)
    tx = clampedX
    ty = clampedY
    // 도보 경로 모드에서는 실제 경로선이 있으므로 직선 점선 참고선을 그리지 않는다
    if (!route) drawDotted(px, width, height, cx, cy, tx, ty, 8, 6)
  }
  if (tx != null && ty != null) drawDiamond(px, width, height, tx, ty, 15)
  if (model.self) {
    // 도보 경로 모드는 ◎ 가 화면 중심이 아닐 수 있다(현재 위치~다음 회전 중간 중심) — 모델 좌표를 그대로 그린다.
    drawSelfMarker(px, width, height, model.self[0], model.self[1], route ? 15 : 0)
  }
  drawNorthArrow(px, width, height, cx, cy, model.northDeg ?? 0, 12)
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
