/**
 * G2 약도 렌더러(288×144, 4-bit 그레이스케일) — 픽셀 값 0..15.
 *  - B안(기본): 간선 도로선(등급별 밝기) + 시설 표식 + 현재 위치 표식 + 북쪽 고정 화살표(상단)
 *  - A안(fallback): 도로 데이터 없음 → 점 약도(시설 점 + 현재 위치 점)
 *  - 결과는 4-bit 팩: 픽셀 2개를 한 바이트(상위 니블=앞 픽셀, 하위 니블=뒤 픽셀) → 288×144/2 = 20,736B
 */
import { SKETCH_HEIGHT, SKETCH_WIDTH } from '../config.ts'
import type { SketchModel } from '../core/roads.ts'

export const SKETCH_LEVELS: Record<number, number> = {
  1: 11, 2: 11, 3: 10, 4: 8, 5: 7,
  11: 5, 12: 5, 13: 4, 14: 4, 15: 4,
}

function setPx(px: Uint8Array, w: number, h: number, x: number, y: number, v: number): void {
  if (x < 0 || y < 0 || x >= w || y >= h) return
  const i = y * w + x
  if (v > px[i]) px[i] = v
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
    if ((ax === bx && ay === by) || guard++ > 2000) break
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

function drawRing(px: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number, thick = 1): void {
  const steps = Math.max(16, Math.round(r * 8))
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    for (let t = 0; t < thick; t++) setPx(px, w, h, Math.round(cx + Math.cos(a) * (r + t)), Math.round(cy + Math.sin(a) * (r + t)), v)
  }
}

function drawMarker(px: Uint8Array, w: number, h: number, cx: number, cy: number, v: number): void {
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const d = Math.abs(dx) + Math.abs(dy)
      if (d <= 3) setPx(px, w, h, Math.round(cx) + dx, Math.round(cy) + dy, d === 1 ? 0 : v)
    }
  }
  setPx(px, w, h, Math.round(cx), Math.round(cy), v)
}

function drawNorthArrow(px: Uint8Array, w: number, h: number, v = 15): void {
  const x = w - 12
  drawLine(px, w, h, x, 8, x, 22, v, 1)
  drawLine(px, w, h, x, 8, x - 3, 13, v, 1)
  drawLine(px, w, h, x, 8, x + 3, 13, v, 1)
}

/** SketchModel → 288×144 4-bit 그레이스케일 픽셀(0..15) */
export function renderSketchGray4(model: SketchModel, width = SKETCH_WIDTH, height = SKETCH_HEIGHT): Uint8Array {
  const px = new Uint8Array(width * height)
  if (model.mode === 'roads') {
    for (const ln of model.lines) {
      const v = SKETCH_LEVELS[ln.classCode] ?? 6
      const thick = ln.classCode <= 3 || ln.classCode === 12 ? 2 : 1
      for (let i = 0; i < ln.px.length - 1; i++) {
        const a = ln.px[i]
        const b = ln.px[i + 1]
        drawLine(px, width, height, a[0], a[1], b[0], b[1], v, thick)
      }
    }
  } else {
    // A안 점 약도: 중심에서 목표까지 점선(4점 간격) + 반경 링
    if (model.self && model.target) {
      const [sx, sy] = model.self
      const [tx, ty] = model.target
      const dist = Math.hypot(tx - sx, ty - sy)
      const steps = Math.max(1, Math.round(dist / 3))
      for (let i = 0; i < steps; i++) {
        if (i % 2 === 0) continue
        const x = sx + ((tx - sx) * i) / steps
        const y = sy + ((ty - sy) * i) / steps
        setPx(px, width, height, Math.round(x), Math.round(y), 8)
      }
      drawRing(px, width, height, sx, sy, Math.min(width, height) / 2 - 6, 4, 1)
    }
  }
  if (model.self) drawMarker(px, width, height, model.self[0], model.self[1], 12)
  if (model.target) drawMarker(px, width, height, model.target[0], model.target[1], 15)
  drawNorthArrow(px, width, height, 15)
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
