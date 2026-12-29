/**
 * v0.9.1 — 경로 보행 중 `방향 보기` 카드(288×144, 4-bit) — 단일 탭 `보기 전환`의 한쪽 화면.
 *
 *  · 우측 288×144 영역(기본: 지도 약도)의 역할을 바꿔 **큰 방향 화살표 + 다음 회전 거리**를 그린다.
 *  · 다이얼(132×144)과 같은 DialModel 을 쓰므로 숫자·화살표가 항상 일치한다.
 *  · 도착(mode='target')이면 큰 ◆ 아이콘.
 *  · BLE 비용은 지도 약도와 같다(288×144 4-bit = 20,736B) — 방향 보기로 바꿔도 절감 가정을 하지 않는다.
 *
 * v0.9.2(D-01·DX-07·MX-02·D-07):
 *  · 중심 CY 48 · 링 반지름 42 · 화살표 최대 반지름 43px(안전 여백) — 0°·90°·180°·270° 모두 잘림·숫자 겹침 0.
 *  · 이탈 배너(카드 상단 24px 고대비 띠)가 있으면 가용 영역(배너 아래 ~ 거리 숫자 위)을 계산해
 *    중심·반지름을 자동 축소한다 — 화살표와 배너가 재충돌하지 않는다.
 */
import { drawBannerBand, packGray4 } from './sketch.ts'
import { DIGIT_GLYPHS, dialArrowIndex, type DialModel } from './dial.ts'

export const DIRECTION_CARD_WIDTH = 288
export const DIRECTION_CARD_HEIGHT = 144
export const DIRECTION_CARD_CX = 144
/** v0.9.2 — 안전 여백 5px(위)·거리 숫자 영역(96..136) 위 5px */
export const DIRECTION_CARD_CY = 48
export const DIRECTION_CARD_RING_R = 42
export const DIRECTION_CARD_ARROW_MAX_R = 43
/** 이탈 배너 띠 높이(px) — 약도 배너(SKETCH_BANNER_H)와 같다 */
export const DIRECTION_CARD_BANNER_H = 24
/** 거리 숫자 예약 영역의 시작 y(가장 큰 배율 8 기준: height − 8 − 5×8 = 96) */
export const DIRECTION_CARD_TEXT_TOP = 96
/** 화살표 길이 대비 끝(화살촉) 콘 지점 비율 — 0.52L + 0.56×0.46L */
const ARROW_TIP_RATIO = 0.52 + 0.56 * 0.46
const ARROW_WIDTH_RATIO = 46 / 81
const ARROW_SHAFT_RATIO = 18 / 81

export interface DirectionCardGeometry {
  cx: number
  cy: number
  ringR: number
  arrowMaxR: number
  tickLong: number
  tickShort: number
  bannerH: number
  textTop: number
}

/**
 * v0.9.2 — 가용 영역에서 화살표·링 기하를 계산한다(DX-07).
 *  · 배너 없음: 중심 48 · 링 42 · 화살표 최대 R 43 (0..95 안 · 숫자 영역 96.. 위 5px 여유).
 *  · 배너 있음(상단 24px): 26..94 영역 → 중심 60 · 화살표 최대 R 34 · 링 30(+눈금 4 = 34).
 */
export function directionCardGeometry(opts: { banner?: boolean; width?: number; height?: number } = {}): DirectionCardGeometry {
  const width = opts.width ?? DIRECTION_CARD_WIDTH
  const height = opts.height ?? DIRECTION_CARD_HEIGHT
  const cx = width / 2
  const textTop = height - 8 - 5 * 8
  if (!opts.banner) {
    return {
      cx, cy: DIRECTION_CARD_CY, ringR: DIRECTION_CARD_RING_R, arrowMaxR: DIRECTION_CARD_ARROW_MAX_R,
      tickLong: 5, tickShort: 3, bannerH: 0, textTop,
    }
  }
  const bannerH = Math.min(DIRECTION_CARD_BANNER_H, height)
  const top = bannerH + 2
  const bottom = textTop - 2
  const arrowMaxR = Math.max(8, Math.floor((bottom - top) / 2))
  const cy = Math.round((top + bottom) / 2)
  const tickLong = 4
  return {
    cx, cy, ringR: Math.max(10, arrowMaxR - tickLong), arrowMaxR,
    tickLong, tickShort: 2, bannerH, textTop,
  }
}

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
export function buildDirectionArrowMask(
  relDeg: number,
  width = DIRECTION_CARD_WIDTH,
  height = DIRECTION_CARD_HEIGHT,
  geom: DirectionCardGeometry = directionCardGeometry({ width, height }),
): Uint8Array {
  const px = new Uint8Array(width * height)
  const cx = geom.cx
  const cy = geom.cy
  // v0.9.2(D-01) — 화살촉 끝이 정확히 arrowMaxR 에 닿도록 길이를 정한다(0° y = cy − 43 = 5 ≥ 0)
  const length = geom.arrowMaxR / ARROW_TIP_RATIO
  const widthPx = length * ARROW_WIDTH_RATIO
  const shaft = length * ARROW_SHAFT_RATIO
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

function drawRing(
  px: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, v: number,
  tickLong = 5, tickShort = 3,
): void {
  const steps = Math.max(96, Math.round(r * 14))
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2
    setPx(px, w, h, cx + Math.sin(t) * r, cy - Math.cos(t) * r, v)
  }
  for (let k = 0; k < 8; k++) {
    const a = (k * 45 * Math.PI) / 180
    const extra = k % 2 === 0 ? tickLong : tickShort
    for (let s = 0; s <= 12; s++) {
      const rr = r + (extra * s) / 12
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

function normalizeBanner(bannerText?: string | null): string | null {
  const s = typeof bannerText === 'string' ? bannerText.trim() : ''
  return s.length > 0 ? s : null
}

export function directionCardKey(model: DialModel, w = DIRECTION_CARD_WIDTH, h = DIRECTION_CARD_HEIGHT, bannerText?: string | null): string {
  const banner = normalizeBanner(bannerText)
  const suffix = banner ? `|b:${banner}` : '|b:none'
  if (model.mode === 'target') return `dir|target|${w}x${h}${suffix}`
  return `dir|arrow:${dialArrowIndex(model.arrowDeg)}:${model.distanceText}|${w}x${h}${suffix}`
}

export function resetDirectionCardCache(): void {
  frameCache.clear()
}

/**
 * DialModel → 288×144 4-bit 방향 보기 카드(0..15)
 * v0.9.2 — bannerText 가 있으면 카드 상단 고대비 이탈 배너를 그리고, 그만큼 화살표 영역을 줄인다(D-07·DX-07).
 */
export function renderDirectionCardGray4(
  model: DialModel,
  width = DIRECTION_CARD_WIDTH,
  height = DIRECTION_CARD_HEIGHT,
  bannerText?: string | null,
): Uint8Array {
  const banner = normalizeBanner(bannerText)
  const key = directionCardKey(model, width, height, banner)
  const cached = frameCache.get(key)
  if (cached) return cached
  const px = new Uint8Array(width * height)
  const geom = directionCardGeometry({ banner: banner != null, width, height })
  const cx = geom.cx
  const cy = geom.cy
  drawRing(px, width, height, cx, cy, geom.ringR, 5, geom.tickLong, geom.tickShort)
  if (model.mode === 'target') {
    drawTargetDiamond(px, width, height, cx, cy, Math.min(34, geom.arrowMaxR - 9), 15)
  } else {
    const mask = buildDirectionArrowMask(dialArrowIndex(model.arrowDeg) * 22.5, width, height, geom)
    for (let i = 0; i < px.length; i++) if (mask[i] > px[i]) px[i] = mask[i]
    if (model.distanceText) {
      const scale = directionTextScale(model.distanceText)
      drawPixelText(px, width, height, cx, height - 8 - 5 * scale, model.distanceText, scale, 14)
    }
  }
  if (banner) drawBannerBand(px, width, height, banner)
  if (frameCache.size >= DIRECTION_CARD_CACHE_LIMIT) {
    const oldest = frameCache.keys().next().value
    if (oldest !== undefined) frameCache.delete(oldest)
  }
  frameCache.set(key, px)
  return px
}

export function directionCardRawBytes(model: DialModel, width = DIRECTION_CARD_WIDTH, height = DIRECTION_CARD_HEIGHT, bannerText?: string | null): number[] {
  return Array.from(packGray4(renderDirectionCardGray4(model, width, height, bannerText)))
}
