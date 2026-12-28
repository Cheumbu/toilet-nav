import { describe, expect, it } from 'vitest'
import {
  CARDINAL_KEYS,
  RELATIVE_KEYS,
  angularDiffDeg,
  arrow16Index,
  normalizeDeg,
  quantizeWithHysteresis,
  relativeKey,
  sectorIndex,
  smoothHeading,
} from '../src/core/geo.ts'
import { relativeMessageKey } from '../src/glasses/view.ts'
import { t } from '../src/i18n/index.ts'

describe('원형 EMA heading 평활 (α=0.3)', () => {
  it('prev 가 없으면 next 를 그대로 쓴다', () => {
    expect(smoothHeading(null, 123)).toBe(123)
    expect(smoothHeading(undefined, 359)).toBe(359)
  })

  it('0/360 경계를 넘어도 끊기지 않는다 — 350°에서 10°로 평활하면 360° 를 넘지 않고 350..360 사이', () => {
    const s = smoothHeading(350, 10)
    expect(s).toBeGreaterThan(350)
    expect(s).toBeLessThan(360)
    expect(angularDiffDeg(356, s)).toBeLessThan(1)
  })

  it('0°에서 90°로 한 번 평활하면 최단각 보간 θ=0+0.3·90 = 27° (v0.8.1 — sin/cos 평균 23.2° 대체)', () => {
    expect(smoothHeading(0, 90)).toBeCloseTo(27, 6)
    // v0.8.1 P0 — 정확히 180° 반대에서도 고착하지 않고 최단각으로 돈다(이전 sin/cos 평균은 0°에 고착했다)
    let h = 0
    for (let i = 0; i < 20; i++) h = smoothHeading(h, 180)
    expect(Math.abs(angularDiffDeg(180, h))).toBeLessThan(1)
  })

  it('같은 값이 반복되면 고정점', () => {
    let h = 40
    for (let i = 0; i < 60; i++) h = smoothHeading(h, 40)
    expect(h).toBeCloseTo(40, 4)
  })

  it('여러 번 반복하면 목표 heading 으로 수렴한다', () => {
    let h = 0
    for (let i = 0; i < 60; i++) h = smoothHeading(h, 135)
    expect(Math.abs(angularDiffDeg(135, h))).toBeLessThan(0.3)
  })

  it('alpha 를 1 로 주면 새 값을 그대로 쓴다', () => {
    expect(smoothHeading(10, 200, 1)).toBeCloseTo(200, 6)
  })

  it('normalizeDeg — 음수·360 초과를 0..360 으로', () => {
    expect(normalizeDeg(-10)).toBe(350)
    expect(normalizeDeg(370)).toBe(10)
    expect(normalizeDeg(0)).toBe(0)
  })
})

describe('구간 양자화 · 히스테리시스 5°', () => {
  it('sectorIndex 16구간 — 22.5° 격자 중심, 경계는 시작 포함·끝 미포함', () => {
    expect(sectorIndex(0, 16)).toBe(0)
    expect(sectorIndex(11.2, 16)).toBe(0)
    expect(sectorIndex(11.25, 16)).toBe(1) // 경계 11.25° 는 다음 구간의 시작
    expect(sectorIndex(90, 16)).toBe(4)
    expect(sectorIndex(180, 16)).toBe(8)
    expect(sectorIndex(348.74, 16)).toBe(15)
    expect(sectorIndex(348.75, 16)).toBe(0) // 0번 구간의 시작(-11.25° = 348.75°)
  })

  it('quantizeWithHysteresis — 이전 구간 중심에서 step/2 + 5° 를 넘어야 바꾼다', () => {
    // 16구간: 반폭 11.25°, 히스테리시스 포함 16.25°
    expect(quantizeWithHysteresis(80, 16, 4, 5)).toBe(4) // 90 중심에서 10° — 유지
    expect(quantizeWithHysteresis(75, 16, 4, 5)).toBe(4) // 15° ≤ 16.25 — 유지
    expect(quantizeWithHysteresis(73, 16, 4, 5)).toBe(3) // 17° > 16.25 — 3번 구간(67.5°)으로
    expect(quantizeWithHysteresis(100, 16, 4, 5)).toBe(4) // 10° — 유지
    expect(quantizeWithHysteresis(107, 16, 4, 5)).toBe(5) // 17° — 5번 구간(112.5°)으로
    // prev 가 없으면 가장 가까운 구간
    expect(quantizeWithHysteresis(80, 16, null, 5)).toBe(4)
    expect(quantizeWithHysteresis(80, 16, undefined, 5)).toBe(4)
    // 잘못된 prev 는 무시
    expect(quantizeWithHysteresis(80, 16, 99, 5)).toBe(4)
  })

  it('arrow16Index — 22.5° 격자 + 5° 히스테리시스 (0=위, 시계 방향)', () => {
    expect(arrow16Index(0)).toBe(0)
    expect(arrow16Index(90)).toBe(4)
    expect(arrow16Index(180)).toBe(8)
    expect(arrow16Index(270)).toBe(12)
    expect(arrow16Index(359)).toBe(0)
    expect(arrow16Index(22.5)).toBe(1)
    // 히스테리시스: 90° 에서 73° 로 돌면 인덱스 3, 80° 로는 4 유지
    expect(arrow16Index(73, 4)).toBe(3)
    expect(arrow16Index(80, 4)).toBe(4)
  })
})

describe('상대 방위 8구간 어휘 (ko/en/ja)', () => {
  it('45° 간격 8구간 — 경계 ±22.5° 시작 포함·끝 미포함', () => {
    expect(relativeKey(0, 0)).toBe('ahead')
    expect(relativeKey(22.4, 0)).toBe('ahead')
    expect(relativeKey(22.5, 0)).toBe('aheadRight')
    expect(relativeKey(45, 0)).toBe('aheadRight')
    expect(relativeKey(90, 0)).toBe('right')
    expect(relativeKey(135, 0)).toBe('behindRight')
    expect(relativeKey(180, 0)).toBe('behind')
    expect(relativeKey(225, 0)).toBe('behindLeft')
    expect(relativeKey(270, 0)).toBe('left')
    expect(relativeKey(315, 0)).toBe('aheadLeft')
    expect(relativeKey(337.4, 0)).toBe('aheadLeft')
    expect(relativeKey(337.5, 0)).toBe('ahead')
  })

  it('heading 을 빼고 상대 각을 계산한다 (0/360 경계 포함)', () => {
    // heading 250°, 목표 326.6° → 상대 76.6° → 오른쪽
    expect(relativeKey(326.6, 250)).toBe('right')
    // heading 100°, 목표 110° → 상대 10° → 바로 앞
    expect(relativeKey(110, 100)).toBe('ahead')
    // heading 10°, 목표 350° → 상대 340°(-20°) → 바로 앞
    expect(relativeKey(350, 10)).toBe('ahead')
    // heading 10°, 목표 330° → 상대 320°(-40°) → 왼쪽 앞
    expect(relativeKey(330, 10)).toBe('aheadLeft')
    // heading 350°, 목표 10° → 상대 20° → 바로 앞
    expect(relativeKey(10, 350)).toBe('ahead')
  })

  it('heading 이 없으면 절대 8방위 키(CARDINAL_KEYS)', () => {
    expect(relativeKey(90, null)).toBe(CARDINAL_KEYS[2])
    expect(relativeKey(225, null)).toBe(CARDINAL_KEYS[5])
    expect(relativeKey(359, undefined)).toBe(CARDINAL_KEYS[0])
  })

  it('ko/en/ja 8구간 어휘가 모두 있고 서로 다르다', () => {
    const koExpect = ['바로 앞', '오른쪽 앞', '오른쪽', '오른쪽 뒤', '뒤쪽', '왼쪽 뒤', '왼쪽', '왼쪽 앞']
    const enExpect = ['Ahead', 'Ahead right', 'Right', 'Behind right', 'Behind', 'Behind left', 'Left', 'Ahead left']
    const jaExpect = ['正面', '右前方', '右', '右後方', '真後ろ', '左後方', '左', '左前方']
    RELATIVE_KEYS.forEach((k, i) => {
      const key = relativeMessageKey(k)
      expect(t('ko', key)).toBe(koExpect[i])
      expect(t('en', key)).toBe(enExpect[i])
      expect(t('ja', key)).toBe(jaExpect[i])
    })
    expect(new Set(RELATIVE_KEYS.map((k) => t('ko', relativeMessageKey(k)))).size).toBe(8)
  })

  it('기준 라벨·약도 고지 3개 언어', () => {
    expect(t('ko', 'basisHeading')).toBe('진행 방향')
    expect(t('ko', 'basisNorth')).toBe('북쪽 기준')
    expect(t('en', 'basisNorth')).toBe('North up')
    expect(t('ja', 'basisNorth')).toBe('北が上')
    expect(t('zh-Hans', 'basisHeading')).toBe('行进方向')
    expect(t('zh-Hans', 'basisNorth')).toBe('北向上')
    expect(t('zh-Hant', 'basisHeading')).toBe('行進方向')
    expect(t('zh-Hant', 'basisNorth')).toBe('北向上')
    expect(t('zh-Hans', 'sketchDisclaimer')).toBe('示意图 · 非导航')
    expect(t('zh-Hant', 'sketchDisclaimer')).toBe('示意圖 · 非導航')
    expect(t('ko', 'sketchDisclaimer')).toBe('약도 · 안내 아님')
    expect(t('en', 'sketchDisclaimer')).toBe('Sketch · not directions')
    expect(t('ja', 'sketchDisclaimer')).toBe('略図 · 道案内ではありません')
  })
})
