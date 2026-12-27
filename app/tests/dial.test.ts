import { describe, expect, it } from 'vitest'
import {
  ARROW_DIRECTIONS,
  ARROW_STEP_DEG,
  DIAL_FRAME_CACHE_LIMIT,
  buildArrowMask,
  dialArrowIndex,
  dialCacheStats,
  dialModelKey,
  dialRawBytes,
  dialTextScale,
  pixelTextWidth,
  renderDialGray4,
  resetDialCache,
} from '../src/glasses/dial.ts'
import { DIAL_HEIGHT, DIAL_WIDTH } from '../src/config.ts'

const W = DIAL_WIDTH
const H = DIAL_HEIGHT
const CX = 66
const CY = 46
const px = (img: Uint8Array, x: number, y: number) => img[Math.round(y) * W + Math.round(x)]

describe('다이얼 모델 — 16방향 화살표 · 거리 숫자 · 도착 아이콘', () => {
  it('크기 상수 132×144', () => {
    expect(W).toBe(132)
    expect(H).toBe(144)
    expect(ARROW_DIRECTIONS).toBe(16)
    expect(ARROW_STEP_DEG).toBe(22.5)
  })

  it('dialArrowIndex — 22.5° 격자의 가장 가까운 방향(0=위, 시계 방향)', () => {
    expect(dialArrowIndex(0)).toBe(0)
    expect(dialArrowIndex(11)).toBe(0)
    expect(dialArrowIndex(12)).toBe(1)
    expect(dialArrowIndex(22.5)).toBe(1)
    expect(dialArrowIndex(90)).toBe(4)
    expect(dialArrowIndex(180)).toBe(8)
    expect(dialArrowIndex(270)).toBe(12)
    expect(dialArrowIndex(337.5)).toBe(15)
    expect(dialArrowIndex(359)).toBe(0)
    expect(dialArrowIndex(-90)).toBe(12)
  })

  it('16방향 화살표 마스크는 모두 다르고, 밝기 15 + 안티앨리어싱(중간 밝기)을 쓴다', () => {
    const masks = Array.from({ length: 16 }, (_, i) => buildArrowMask(i * ARROW_STEP_DEG))
    for (const m of masks) expect(m).toHaveLength(W * H)
    const sigs = new Set(masks.map((m) => Buffer.from(m).toString('base64')))
    expect(sigs.size).toBe(16)
    const m0 = masks[0]
    let maxV = 0
    let mid = 0
    for (const v of m0) {
      if (v > maxV) maxV = v
      if (v > 0 && v < 15) mid++
    }
    expect(maxV).toBe(15)
    expect(mid).toBeGreaterThan(20) // 가장자리 슈퍼샘플링 안티앨리어싱
    // 0° 화살표는 위로 — 머리(중심 위 ~35px)는 15, 길이(57px) 밖은 비어 있다
    expect(px(m0, CX, CY - 35)).toBe(15)
    expect(px(m0, CX, CY - 46)).toBe(0) // y=0 — 화살표 끝(약 44px) 밖
  })

  it('화살표는 지정한 방향을 가리킨다 — 90°는 오른쪽, 180°는 아래', () => {
    const right = buildArrowMask(90)
    const left = buildArrowMask(270)
    const e = Array.from({ length: W * H }).map((_, i) => i % W).filter((_, i) => right[i] === 15)
    const w = Array.from({ length: W * H }).map((_, i) => i % W).filter((_, i) => left[i] === 15)
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
    expect(mean(e)).toBeGreaterThan(CX)
    expect(mean(w)).toBeLessThan(CX)
    expect(px(right, CX + 40, CY)).toBe(15) // 바깥쪽이 화살촉
    expect(px(right, CX - 40, CY)).toBe(0) // 반대쪽은 비어 있다
    expect(px(right, CX, CY - 40)).toBe(0) // 위쪽도 비어 있다
  })

  it('도착 상태는 화살표 대신 큰 목표 ◆ 아이콘을 그린다', () => {
    const arrived = renderDialGray4({ mode: 'target', arrowDeg: 0, distanceText: '' })
    expect(px(arrived, 66, 52)).toBe(15)
    expect(px(arrived, 66 + 17, 52)).toBe(15)
    expect(px(arrived, 66 + 19, 52)).toBe(0)
    expect(px(arrived, 66 - 17, 52)).toBe(15)
    const arrow = renderDialGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '' })
    expect(Buffer.from(arrived).equals(Buffer.from(arrow))).toBe(false)
  })

  it('거리 숫자는 하단에 큰 픽셀 글자(밝기 14)로 — 텍스트가 없으면 아래 영역은 비어 있다', () => {
    const noText = renderDialGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '' })
    for (let y = 96; y < H; y++) for (let x = 0; x < W; x++) expect(px(noText, x, y)).toBe(0)
    const withText = renderDialGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '25m' })
    let textPixels = 0
    for (let y = 96; y < H; y++) for (let x = 0; x < W; x++) if (px(withText, x, y) === 14) textPixels++
    expect(textPixels).toBeGreaterThan(100)
    // 가운데 정렬 — 글자 좌우 여백이 대칭에 가깝다
    let minX = W
    let maxX = 0
    for (let y = 96; y < H; y++) for (let x = 0; x < W; x++) if (px(withText, x, y) === 14) { minX = Math.min(minX, x); maxX = Math.max(maxX, x) }
    expect(Math.abs(minX - (W - 1 - maxX))).toBeLessThanOrEqual(1)
  })

  it('글자 scale 자동 — `25m`·`~45m` 는 5, `1.2 km` 은 4 로 줄여 124px 안에 들어간다', () => {
    expect(dialTextScale('25m')).toBe(5)
    expect(dialTextScale('~45m')).toBe(5)
    expect(dialTextScale('1.2 km')).toBe(4)
    expect(dialTextScale('390 ft')).toBe(5)
    for (const t of ['25m', '~45m', '999m', '1.2 km', '12 km', '390 ft', '1.2 mi']) {
      expect(pixelTextWidth(t, dialTextScale(t))).toBeLessThanOrEqual(124)
    }
    expect(pixelTextWidth('~45m', 5)).toBeGreaterThan(pixelTextWidth('45m', 5))
  })

  it('`~` 기호도 픽셀 글리프가 있다 (근사 거리 표시)', () => {
    const a = renderDialGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '45m' })
    const b = renderDialGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '~45m' })
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false)
  })
})

describe('16방향 화살표 사전 생성 캐시', () => {
  it('같은 모델은 캐시된 같은 배열을 돌려주고, 방향마다 마스크는 1회만 만든다', () => {
    resetDialCache()
    expect(dialCacheStats()).toEqual({ arrowMasks: 0, frames: 0 })
    const m = { mode: 'arrow' as const, arrowDeg: 90, distanceText: '25m' }
    const a = renderDialGray4(m)
    const b = renderDialGray4(m)
    expect(a).toBe(b) // 캐시 적중(같은 객체)
    expect(dialCacheStats().arrowMasks).toBe(1)
    renderDialGray4({ ...m, distanceText: '30m' }) // 같은 방향 → 마스크 재사용
    expect(dialCacheStats().arrowMasks).toBe(1)
    // 16방향을 모두 그리면 화살표 마스크 16개가 캐시된다
    for (let i = 0; i < 16; i++) renderDialGray4({ mode: 'arrow', arrowDeg: i * 22.5, distanceText: '' })
    expect(dialCacheStats().arrowMasks).toBe(16)
    // 프레임 캐시는 상한을 넘지 않는다
    expect(dialCacheStats().frames).toBeLessThanOrEqual(DIAL_FRAME_CACHE_LIMIT)
  })

  it('dialModelKey — 도착은 target, 화살표는 방향 인덱스+거리 숫자', () => {
    expect(dialModelKey({ mode: 'target', arrowDeg: 0, distanceText: '9m' })).toBe('target')
    expect(dialModelKey({ mode: 'arrow', arrowDeg: 91, distanceText: '25m' })).toBe('arrow:4:25m')
    expect(dialModelKey({ mode: 'arrow', arrowDeg: 90, distanceText: '25m' })).toBe(dialModelKey({ mode: 'arrow', arrowDeg: 89, distanceText: '25m' }))
    expect(dialModelKey({ mode: 'arrow', arrowDeg: 90, distanceText: '25m' })).not.toBe(dialModelKey({ mode: 'arrow', arrowDeg: 90, distanceText: '26m' }))
  })

  it('dialRawBytes — 132×144 4-bit → 9,504B', () => {
    const raw = dialRawBytes({ mode: 'arrow', arrowDeg: 45, distanceText: '25m' })
    expect(raw).toHaveLength((132 * 144) / 2)
    expect(raw.every((v) => v >= 0 && v <= 255)).toBe(true)
  })

  it('resetDialCache 는 캐시를 비운다', () => {
    renderDialGray4({ mode: 'arrow', arrowDeg: 0, distanceText: '1m' })
    expect(dialCacheStats().arrowMasks).toBeGreaterThan(0)
    resetDialCache()
    expect(dialCacheStats()).toEqual({ arrowMasks: 0, frames: 0 })
  })
})
