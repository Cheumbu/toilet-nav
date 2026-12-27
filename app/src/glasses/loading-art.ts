/**
 * G2 로딩 화면 아트 렌더러(96×110, 4-bit 그레이스케일) — v0.5.3 1안 `위치 핀 + 화장실(남/녀) 픽토그램 + 바닥 리플`.
 *
 * 확정 디자인(toilet-nav/reports/loading-mockups/01-pin-wc-centered.png)을 그대로 옮긴 **순수 픽셀 렌더러**다:
 *  - 위치 핀: 중심 (48,48) 바깥 반지름 36.5 · 안쪽 구멍 반지름 28.5, 아래로 모아지는 물방울 꼬리(끝 99.3)
 *      → 밝기 14 (링 + 꼬리)
 *  - 픽토그램(구멍 안): 남자(머리 원 · 둥근 사각 상체 · 두 다리) · 여자(머리 원 · 사다리꼴 치마 · 두 다리) → 밝기 15
 *  - 가운데 구분선(2px, x=48..49, y=34..63) → 밝기 8
 *  - 바닥 파동 리플(중심 (48,102) 타원 고리 2겹): 안쪽 타원 (a=21.0, b=2.8) 밝기 9 · 바깥 타원 (a=37.0, b=5.4) 밝기 5
 *
 * 모든 픽셀은 4-bit(0..15)이고 3×3 슈퍼샘플링 다수결(≥5/9)로 계단 없는 **선명한** 픽셀 경계를 만든다(안티앨리어싱 없음 —
 * 확정 목업과 같은 크리스프 픽셀 아트). `packGray4`(sketch.ts)로 묶어 `updateImageRawData` 로 보낸다:
 * 96×110 → 5,280B. 결과는 크기별로 1회 계산해 캐시한다.
 */
import { LOADING_ART_HEIGHT, LOADING_ART_WIDTH } from '../config.ts'
import { packGray4 } from './sketch.ts'

/** 픽셀 밝기(0..15) — 확정 목업의 겹별 색 그대로 */
export const LOADING_ART_LEVELS = {
  pin: 14,
  pictogram: 15,
  divider: 8,
  rippleInner: 9,
  rippleOuter: 5,
} as const

/** 핀 원 중심(로컬) · 반지름 */
export const LOADING_PIN_CX = 48
export const LOADING_PIN_CY = 48
export const LOADING_PIN_R_OUT = 36.5
export const LOADING_PIN_R_IN = 28.5
/** 꼬리 끝(로컬 y) */
export const LOADING_TIP_Y = 99.3

/** 리플 타원 중심(로컬) · 반지름 · 고리 두께(px, 거리 허용) */
export const LOADING_RIPPLE_CY = 102
export const LOADING_RIPPLE_OUT = { a: 37.0, b: 5.4, halfT: 0.9 } as const
export const LOADING_RIPPLE_IN = { a: 21.0, b: 2.8, halfT: 0.5 } as const

/**
 * 핀 꼬리 반폭 프로필(로컬 y → 반폭 px) — 원(반지름 36.5) 아래로 이어져 끝(99.3)에서 0으로 모인다.
 * 표 사이는 선형 보간한다.
 */
const TAIL_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [76, 23.3], [78, 20.3], [80, 17.3], [82, 15.3], [84, 13.3], [86, 11.3],
  [88, 10.3], [90, 8.3], [92, 6.3], [94, 4.3], [96, 3.3], [98, 1.3], [LOADING_TIP_Y, 0],
]

const SS = 3
/** 3×3 슈퍼샘플 표본 오프셋(픽셀 중심 기준 −1/3 · 0 · +1/3) */
const OFFSETS_1D: readonly number[] = [-1 / 3, 0, 1 / 3]
/** 9개 표본(SS×SS) 중 이 개수 이상이면 픽셀 켜짐(다수결) */
const THRESHOLD = 5

function circleHalf(y: number): number {
  const d = y - LOADING_PIN_CY
  if (Math.abs(d) > LOADING_PIN_R_OUT) return 0
  return Math.sqrt(LOADING_PIN_R_OUT * LOADING_PIN_R_OUT - d * d)
}

function tailHalf(y: number): number {
  const first = TAIL_PROFILE[0]
  const last = TAIL_PROFILE[TAIL_PROFILE.length - 1]
  if (y < first[0] || y > last[0]) return 0
  for (let i = 0; i < TAIL_PROFILE.length - 1; i++) {
    const [y0, w0] = TAIL_PROFILE[i]
    const [y1, w1] = TAIL_PROFILE[i + 1]
    if (y >= y0 && y <= y1) return w0 + ((w1 - w0) * (y - y0)) / (y1 - y0)
  }
  return 0
}

/** 핀 실루엣(원 + 꼬리) 안인가 — 반폭이 0인 행은 항상 바깥(중심선 위 1px 점 방지) */
function insidePin(x: number, y: number): boolean {
  const w = Math.max(circleHalf(y), tailHalf(y))
  return w > 0 && Math.abs(x - LOADING_PIN_CX) <= w
}

/** 핀 안쪽 구멍(픽토그램 배경) 안인가 */
function insideHole(x: number, y: number): boolean {
  const dx = x - LOADING_PIN_CX
  const dy = y - LOADING_PIN_CY
  return dx * dx + dy * dy < LOADING_PIN_R_IN * LOADING_PIN_R_IN
}

/** 둥근 사각형의 부호 거리(≤0 이면 안) */
function sdRoundBox(x: number, y: number, x0: number, x1: number, y0: number, y1: number, r: number): number {
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const hx = (x1 - x0) / 2
  const hy = (y1 - y0) / 2
  const dx = Math.abs(x - cx) - (hx - r)
  const dy = Math.abs(y - cy) - (hy - r)
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
}

/** 가운데 구분선(2px) — 남/녀 사이 세로줄 */
function insideDivider(x: number, y: number): boolean {
  return x >= 47.5 && x <= 49.5 && y >= 33.5 && y <= 63.5
}

/** 화장실 픽토그램(남/녀) — 구멍 안에서 밝기 15로 그린다 */
function insidePictogram(x: number, y: number): boolean {
  // 남자 머리 (37,36) r 4.6
  if ((x - 37) ** 2 + (y - 36) ** 2 <= 4.6 * 4.6) return true
  // 남자 상체 — 둥근 사각형 x 32..42, y 43..54
  if (sdRoundBox(x, y, 31.5, 42.5, 42.5, 54.5, 2.0) <= 0) return true
  // 남자 다리 두 개 (사이 1px)
  if (x >= 32.5 && x <= 36.5 && y >= 54.5 && y <= 63.5) return true
  if (x >= 37.5 && x <= 41.5 && y >= 54.5 && y <= 63.5) return true
  // 여자 머리 (59,36) r 4.6
  if ((x - 59) ** 2 + (y - 36) ** 2 <= 4.6 * 4.6) return true
  // 여자 치마 — 위 4.5px 반폭에서 아래 7.5px 반폭으로 벌어지는 사다리꼴
  if (y >= 42.5 && y <= 55.5) {
    const hw = 4.5 + ((y - 42.5) * 3.0) / 13.0
    if (Math.abs(x - 59) <= hw) return true
  }
  // 여자 다리 두 개 (사이 1px)
  if (x >= 55.5 && x <= 58.5 && y >= 55.5 && y <= 63.5) return true
  if (x >= 59.5 && x <= 62.5 && y >= 55.5 && y <= 63.5) return true
  return false
}

/** 타원 고리까지의 근사 거리(px) — |F| / |∇F| */
function ellipseRingDist(x: number, y: number, a: number, b: number): number {
  const dx = x - LOADING_PIN_CX
  const dy = y - LOADING_RIPPLE_CY
  const u = dx / a
  const v = dy / b
  const f = u * u + v * v - 1
  const gx = (2 * dx) / (a * a)
  const gy = (2 * dy) / (b * b)
  const g = Math.hypot(gx, gy)
  return g > 1e-9 ? Math.abs(f) / g : 1e9
}

const artCache = new Map<string, Uint8Array>()

/**
 * 로딩 아트 → 96×110 4-bit 그레이스케일 픽셀(0..15). 크기별 1회 계산 후 캐시.
 * 레이어 순서(뒤→앞): 바깥 리플(5) → 안쪽 리플(9) → 핀 링·꼬리(14) → 구멍(0) → 구분선(8) · 픽토그램(15)
 */
export function renderLoadingArtGray4(width = LOADING_ART_WIDTH, height = LOADING_ART_HEIGHT): Uint8Array {
  const key = `${width}x${height}`
  const cached = artCache.get(key)
  if (cached) return cached
  const px = new Uint8Array(width * height)
  const { pin, pictogram, divider, rippleInner, rippleOuter } = LOADING_ART_LEVELS
  for (let iy = 0; iy < height; iy++) {
    for (let ix = 0; ix < width; ix++) {
      let pinC = 0
      let holeC = 0
      let pictoC = 0
      let dividerC = 0
      let ripInC = 0
      let ripOutC = 0
      for (let sy = 0; sy < SS; sy++) {
        const oy = OFFSETS_1D[sy]
        for (let sx = 0; sx < SS; sx++) {
          const ox = OFFSETS_1D[sx]
          const x = ix + ox
          const y = iy + oy
          if (insidePin(x, y)) {
            pinC++
            if (insideHole(x, y)) {
              holeC++
              if (insidePictogram(x, y)) pictoC++
            }
            if (insideDivider(x, y)) dividerC++
          }
          if (ellipseRingDist(x, y, LOADING_RIPPLE_IN.a, LOADING_RIPPLE_IN.b) <= LOADING_RIPPLE_IN.halfT) ripInC++
          if (ellipseRingDist(x, y, LOADING_RIPPLE_OUT.a, LOADING_RIPPLE_OUT.b) <= LOADING_RIPPLE_OUT.halfT) ripOutC++
        }
      }
      let v = 0
      if (ripOutC >= THRESHOLD) v = rippleOuter
      if (ripInC >= THRESHOLD) v = rippleInner
      if (pinC >= THRESHOLD) v = pin
      if (pinC >= THRESHOLD && holeC >= THRESHOLD) {
        v = 0
        if (pictoC >= THRESHOLD) v = pictogram
        if (dividerC >= THRESHOLD) v = divider
      }
      px[iy * width + ix] = v
    }
  }
  artCache.set(key, px)
  return px
}

/** 로딩 아트 → G2 `updateImageRawData` 바이트(number[]) — 96×110 → 5,280B */
export function loadingArtRawBytes(width = LOADING_ART_WIDTH, height = LOADING_ART_HEIGHT): number[] {
  return Array.from(packGray4(renderLoadingArtGray4(width, height)))
}
