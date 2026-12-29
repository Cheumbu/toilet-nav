/**
 * v0.9.1 — 경로 보행 중 `방향 보기` 카드(288×144, 4-bit) — 단일 탭 `보기 전환`의 한쪽 화면.
 *
 *  · 우측 288×144 영역(기본: 지도 약도)의 역할을 바꿔 **큰 방향 화살표 + 다음 회전 거리**를 그린다.
 *  · 다이얼(132×144)과 같은 DialModel 을 쓰므로 숫자·화살표가 항상 일치한다.
 *  · 도착(mode='target')이면 큰 ◆ 아이콘.
 *  · BLE 비용은 지도 약도와 같다(288×144 4-bit = 20,736B) — 방향 보기로 바꿔도 절감 가정을 하지 않는다.
 */
import { packGray4 } from './sketch.ts'
import { DIGIT_GLYPHS, dialArrowIndex, type DialModel } from './dial.ts'

export const DIRECTION_CARD_WIDTH = 288
export const DIRECTION_CARD_HEIGHT = 144
export const DIRECTION_CARD_CX = 144
export const DIRECTION_CARD_CY = 58
export const DIRECTION_CARD_RING_R = 50

function setPx(px: Uint8Array, w: number, h: number, x: number, y: number, v: number): void {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  const i = yi * w + xi
  if (v > px[i]) px[i] = v
}

function pointInPolygon(px: number, py: number, poly: Array<[number, number]>): boolean {
  let inside = false
  const n = poly.length
  let j = n - 1
  for (let i = 0; i < n; i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    const cond = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi
    if (cond) inside = !inside
    j = i
  }
  return inside
}

/** 큰 화살표 마스크 — 카드 중심 기준, 22.5° 격자 (2×2 슈퍼샘플링 안티앨리어싱) */
export function buildDirectionArrowMask(relDeg: number, width = DIRECTION_CARD_WIDTH, height = DIRECTION_CARD_HEIGHT): Uint8Array {
  const px = new Uint8Array(width * height)
  const cx = width / 2
  const cy = DIRECTION_CARD_CY
  const length = DIRECTION_CARD_RING_R * 1.62
  const widthPx = 46
  const shaft = 18
  const headLen = length * 0.46
  const tail = length * 0.52
  const pts: Array<[number, number]> = [
    [0, -tail - headLen * 0.56],
    [widthPx / 2, -tail + headLen * 0.44],
    [shaft / 2, -tail + headLen * 0.44],
    [shaft / 2, tail],
    [-shaft / 2, tail],
    [-shaft / 2, -tail + headLen * 0.44],
    [-widthPx / 2, -tail + headLen * 0.44],
  ]
  const a = (relDeg * Math.PI) / 180
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  const poly = pts.map(([x, y]) => [cx + x * ca - y * sa, cy + x * sa + y * ca] as [number, number])
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let hit = 0
      for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) if (pointInPolygon(x + ox, y + oy, poly)) hit++
      if (hit === 0) continue
      px[y * width + x] = hit === 4 ? 15 : Math.max(6, Math.round(15 * (hit / 4)))
    }
  }
  return px
}

function drawRing(px: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number): void {
  const steps = Math.max(96, Math.round(r * 14))
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2
    setPx(px, w, h, cx + Math.sin(t) * r, cy - Math.cos(t) * r, v)
  }
  for (let k = 0; k < 8; k++) {
    const a = (k * 45 * Math.PI) / 180
    const r1 = r + (k % 2 === 0 ? 7 : 4)
    for (let s = 0; s <= 12; s++) {
      const rr = r + ((r1 - r) * s) / 12
      setPx(px, w, h, cx + Math.sin(a) * rr, cy - Math.cos(a) * rr, 7)
    }
  }
}

function drawTargetDiamond(px: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number): void {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= r + 0.5) setPx(px, w, h, cx + dx, cy + dy, v)
    }
  }
}

export function directionTextWidth(text: string, scale: number, gap = scale): number {
  let total = 0
  for (const ch of text) total += (DIGIT_GLYPHS[ch] ?? DIGIT_GLYPHS[' '])[0].length * scale
  return total + gap * Math.max(0, Array.from(text).length - 1)
}

/** 카드 거리 숫자 배율 — 폭 256px 안에 들어가는 가장 큰 값(8→4) */
export function directionTextScale(text: string, maxWidthPx = 256): number {
  for (let s = 8; s >= 4; s--) {
    if (directionTextWidth(text, s) <= maxWidthPx) return s
  }
  return 4
}

function drawPixelText(px: Uint8Array, w: number, h: number, cx: number, top: number, text: string, scale: number, v: number, gap = scale): void {
  const total = directionTextWidth(text, scale, gap)
  let x = Math.round(cx - total / 2)
  for (const ch of text) {
    const g = DIGIT_GLYPHS[ch] ?? DIGIT_GLYPHS[' ']
    const gw = g[0].length * scale
    for (let ry = 0; ry < g.length; ry++) {
      for (let rx = 0; rx < g[ry].length; rx++) {
        if (g[ry][rx] !== '1') continue
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) setPx(px, w, h, x + rx * scale + sx, top + ry * scale + sy, v)
        }
      }
    }
    x += gw + gap
  }
}

const frameCache = new Map<string, Uint8Array>()
export const DIRECTION_CARD_CACHE_LIMIT = 12

export function directionCardKey(model: DialModel, w = DIRECTION_CARD_WIDTH, h = DIRECTION_CARD_HEIGHT): string {
  if (model.mode === 'target') return `dir|target|${w}x${h}`
  return `dir|arrow:${dialArrowIndex(model.arrowDeg)}:${model.distanceText}|${w}x${h}`
}

export function resetDirectionCardCache(): void {
  frameCache.clear()
}

/** DialModel → 288×144 4-bit 방향 보기 카드(0..15) */
export function renderDirectionCardGray4(model: DialModel, width = DIRECTION_CARD_WIDTH, height = DIRECTION_CARD_HEIGHT): Uint8Array {
  const key = directionCardKey(model, width, height)
  const cached = frameCache.get(key)
  if (cached) return cached
  const px = new Uint8Array(width * height)
  const cx = width / 2
  const cy = DIRECTION_CARD_CY
  drawRing(px, width, height, cx, cy, DIRECTION_CARD_RING_R, 5)
  if (model.mode === 'target') {
    drawTargetDiamond(px, width, height, cx, cy + 4, 34, 15)
  } else {
    const mask = buildDirectionArrowMask(dialArrowIndex(model.arrowDeg) * 22.5, width, height)
    for (let i = 0; i < px.length; i++) if (mask[i] > px[i]) px[i] = mask[i]
    if (model.distanceText) {
      const scale = directionTextScale(model.distanceText)
      drawPixelText(px, width, height, cx, height - 8 - 5 * scale, model.distanceText, scale, 14)
    }
  }
  if (frameCache.size >= DIRECTION_CARD_CACHE_LIMIT) {
    const oldest = frameCache.keys().next().value
    if (oldest !== undefined) frameCache.delete(oldest)
  }
  frameCache.set(key, px)
  return px
}

export function directionCardRawBytes(model: DialModel, width = DIRECTION_CARD_WIDTH, height = DIRECTION_CARD_HEIGHT): number[] {
  return Array.from(packGray4(renderDirectionCardGray4(model, width, height)))
}
