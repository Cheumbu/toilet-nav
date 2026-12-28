/**
 * G2 이동 화면 다이얼 이미지 렌더러(132×144, 4-bit 그레이스케일) — v0.3.0 B안.
 *
 * 구성(위→아래):
 *  - 나침반 고리(중심 66,46 · 반지름 38 · 8눈금, 정면=위 삼각 표시) — 밝기 5/7/9
 *  - 16방향 대형 픽셀 화살표(22.5° 간격, 밝기 15 · 2×2 슈퍼샘플링 안티앨리어싱) — 방향별 마스크를 사전 생성해 캐시
 *  - 하단 큰 픽셀 거리 숫자(`25m`, `~45m`, `1.2 km`) — 밝기 14 · 글자 폭에 맞춰 scale 5→3 자동
 *  - 도착 상태: 화살표 대신 목표 ◆ 아이콘(밝기 15)
 *
 * 모든 픽셀은 4-bit(0..15). `packGray4`(sketch.ts)로 묶어 `updateImageRawData` 로 보낸다: 132×144 → 9,504B.
 */
import { DIAL_HEIGHT, DIAL_WIDTH } from '../config.ts'
import { normalizeDeg } from '../core/geo.ts'
import { packGray4 } from './sketch.ts'

export interface DialModel {
  /** arrow: 방향 화살표 + 거리 숫자 · target: 도착(목표 ◆ 아이콘) */
  mode: 'arrow' | 'target'
  /** 화살표가 가리키는 상대 방향(도, 0=위·시계 방향). 22.5° 격자로 양자화해 그린다 */
  arrowDeg: number
  /** 하단 큰 거리 숫자(예: `25m`, `~45m`, `1.2 km`). 빈 문자열이면 그리지 않는다 */
  distanceText: string
}

export const DIAL_CENTER_X = 66
export const DIAL_CENTER_Y = 46
export const DIAL_RING_RADIUS = 38
export const ARROW_DIRECTIONS = 16
export const ARROW_STEP_DEG = 360 / ARROW_DIRECTIONS
export const DIAL_TEXT_BASELINE_Y = 92

/** 픽셀 글자 5×5 (glyphs.py 와 같은 글리프 + `~` 추가) */
export const DIGIT_GLYPHS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  m: ['00000', '00000', '11111', '10101', '10101'],
  k: ['1000', '1010', '1100', '1010', '1001'],
  f: ['011', '010', '110', '010', '010'],
  t: ['010', '111', '010', '010', '011'],
  i: ['010', '000', '010', '010', '010'],
  '.': ['000', '000', '000', '000', '010'],
  '~': ['00000', '01001', '10110', '00000', '00000'],
  ' ': ['000', '000', '000', '000', '000'],
}

/** 화살표 방향 인덱스(0..15, 22.5° 간격) */
export function dialArrowIndex(deg: number): number {
  return Math.round(normalizeDeg(deg) / ARROW_STEP_DEG) % ARROW_DIRECTIONS
}

function setPx(px: Uint8Array, w: number, h: number, x: number, y: number, v: number): void {
  const xi = Math.round(x)
  const yi = Math.round(y)
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return
  const i = yi * w + xi
  if (v > px[i]) px[i] = v
}

function drawRingTemplate(w: number, h: number): Uint8Array {
  const px = new Uint8Array(w * h)
  const cx = DIAL_CENTER_X
  const cy = DIAL_CENTER_Y
  const r = DIAL_RING_RADIUS
  const steps = Math.max(64, Math.round(r * 12))
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2
    setPx(px, w, h, cx + Math.sin(t) * r, cy - Math.cos(t) * r, 5)
  }
  for (let k = 0; k < 8; k++) {
    const a = (k * (360 / 8) * Math.PI) / 180
    const major = k % 2 === 0
    const r1 = r + (major ? 5 : 3)
    for (let s = 0; s <= 10; s++) {
      const rr = r + ((r1 - r) * s) / 10
      setPx(px, w, h, cx + Math.sin(a) * rr, cy - Math.cos(a) * rr, 7)
    }
  }
  // 정면(위) 표시 삼각형
  for (let dy = 0; dy <= 5; dy++) {
    for (let dx = -dy - 1; dx <= dy + 1; dx++) {
      setPx(px, w, h, cx + dx, cy - r - 1 - (5 - dy), 9)
    }
  }
  return px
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

/** 큰 화살표 마스크(단일 채널 0..15) — relDeg 0=위, 시계 방향. 2×2 슈퍼샘플링 안티앨리어싱 */
export function buildArrowMask(relDeg: number, w = DIAL_WIDTH, h = DIAL_HEIGHT): Uint8Array {
  const px = new Uint8Array(w * h)
  const cx = DIAL_CENTER_X
  const cy = DIAL_CENTER_Y
  const length = DIAL_RING_RADIUS * 1.5 // 57px
  const width = 30
  const shaft = 14
  const headLen = length * 0.46
  const tail = length * 0.52
  const pts: Array<[number, number]> = [
    [0, -tail - headLen * 0.56],
    [width / 2, -tail + headLen * 0.44],
    [shaft / 2, -tail + headLen * 0.44],
    [shaft / 2, tail],
    [-shaft / 2, tail],
    [-shaft / 2, -tail + headLen * 0.44],
    [-width / 2, -tail + headLen * 0.44],
  ]
  const a = (relDeg * Math.PI) / 180
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  const poly = pts.map(([x, y]) => [cx + x * ca - y * sa, cy + x * sa + y * ca] as [number, number])
  const SS = 2
  const offs = [0.25, 0.75]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hit = 0
      for (const oy of offs) for (const ox of offs) if (pointInPolygon(x + ox, y + oy, poly)) hit++
      if (hit === 0) continue
      const cov = hit / (SS * SS)
      const level = hit === SS * SS ? 15 : Math.max(6, Math.round(15 * cov))
      px[y * w + x] = level
    }
  }
  return px
}

/** 큰 목표 ◆ 아이콘(도착 상태) — 132×144 안, 중심 (66,52), 반지름 18 */
export function buildTargetMask(w = DIAL_WIDTH, h = DIAL_HEIGHT): Uint8Array {
  const px = new Uint8Array(w * h)
  const cx = w / 2
  const cy = 52
  const r = 18
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= r + 0.5) setPx(px, w, h, cx + dx, cy + dy, 15)
    }
  }
  return px
}

export function pixelTextWidth(text: string, scale: number, gap = scale): number {
  let total = 0
  for (const ch of text) total += (DIGIT_GLYPHS[ch] ?? DIGIT_GLYPHS[' '])[0].length * scale
  return total + gap * Math.max(0, Array.from(text).length - 1)
}

/** 거리 숫자에 맞는 scale — 폭 124px 이내로 들어가는 가장 큰 값(5→3) */
export function dialTextScale(text: string, maxWidthPx = 124): number {
  for (let s = 5; s >= 3; s--) {
    if (pixelTextWidth(text, s) <= maxWidthPx) return s
  }
  return 3
}

function drawPixelText(px: Uint8Array, w: number, h: number, cx: number, top: number, text: string, scale: number, v: number, gap = scale): void {
  const total = pixelTextWidth(text, scale, gap)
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

// ------------------------------------------------------------------ cache
let ringCache: Uint8Array | null = null
let targetCache: Uint8Array | null = null
const arrowMaskCache = new Map<number, Uint8Array>()
const frameCache = new Map<string, Uint8Array>()
export const DIAL_FRAME_CACHE_LIMIT = 12

export function dialModelKey(model: DialModel): string {
  if (model.mode === 'target') return 'target'
  return `arrow:${dialArrowIndex(model.arrowDeg)}:${model.distanceText}`
}

export function dialCacheStats(): { arrowMasks: number; frames: number } {
  return { arrowMasks: arrowMaskCache.size, frames: frameCache.size }
}

export function resetDialCache(): void {
  ringCache = null
  targetCache = null
  arrowMaskCache.clear()
  frameCache.clear()
}

function arrowMask(idx: number, w: number, h: number): Uint8Array {
  const key = w * 1000 + h * 1 + idx
  let m = arrowMaskCache.get(key)
  if (!m) {
    m = buildArrowMask(idx * ARROW_STEP_DEG, w, h)
    arrowMaskCache.set(key, m)
  }
  return m
}

/** DialModel → 132×144 4-bit 그레이스케일 픽셀(0..15) */
export function renderDialGray4(model: DialModel, width = DIAL_WIDTH, height = DIAL_HEIGHT): Uint8Array {
  const key = `${width}x${height}|${dialModelKey(model)}`
  const cached = frameCache.get(key)
  if (cached) return cached
  const px = new Uint8Array(width * height)
  if (!ringCache || ringCache.length !== width * height) ringCache = drawRingTemplate(width, height)
  px.set(ringCache)
  if (model.mode === 'target') {
    if (!targetCache || targetCache.length !== width * height) targetCache = buildTargetMask(width, height)
    for (let i = 0; i < px.length; i++) if (targetCache[i] > px[i]) px[i] = targetCache[i]
  } else {
    const mask = arrowMask(dialArrowIndex(model.arrowDeg), width, height)
    for (let i = 0; i < px.length; i++) if (mask[i] > px[i]) px[i] = mask[i]
    if (model.distanceText) {
      const scale = dialTextScale(model.distanceText)
      const top = DIAL_TEXT_BASELINE_Y + Math.max(0, 5 - scale) * 3
      drawPixelText(px, width, height, width / 2, top, model.distanceText, scale, 14)
    }
  }
  if (frameCache.size >= DIAL_FRAME_CACHE_LIMIT) {
    const oldest = frameCache.keys().next().value
    if (oldest !== undefined) frameCache.delete(oldest)
  }
  frameCache.set(key, px)
  return px
}

/** 모델 → G2 `updateImageRawData` 바이트(number[]) — 132×144 → 9,504B */
export function dialRawBytes(model: DialModel, width = DIAL_WIDTH, height = DIAL_HEIGHT): number[] {
  return Array.from(packGray4(renderDialGray4(model, width, height)))
}
