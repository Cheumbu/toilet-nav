import { describe, expect, it } from 'vitest'
import {
  arrivalState, bearingDeg, cardinalKey, directionArrow, formatDistance, haversineM, prefersImperial, relativeAngle, validLatLon,
} from '../src/core/geo.ts'

describe('거리·방위', () => {
  it('haversine — 부산역→서울역 약 325km, 위도 0.01° ≈ 1.11km', () => {
    const d = haversineM(35.1152, 129.0422, 37.5547, 126.9707)
    expect(d / 1000).toBeGreaterThan(317)
    expect(d / 1000).toBeLessThan(333)
    expect(haversineM(35.0, 129.0, 35.01, 129.0)).toBeGreaterThan(1096)
    expect(haversineM(35.0, 129.0, 35.01, 129.0)).toBeLessThan(1126)
    expect(haversineM(35.1, 129.0, 35.1, 129.0)).toBe(0)
  })

  it('방위 — 북 0°, 동 90°', () => {
    expect(bearingDeg(35.0, 129.0, 35.1, 129.0)).toBeCloseTo(0, 1)
    expect(bearingDeg(35.0, 129.0, 35.0, 129.1)).toBeCloseTo(90, 1)
    expect(cardinalKey(0)).toBe('N')
    expect(cardinalKey(45)).toBe('NE')
    expect(cardinalKey(359)).toBe('N')
    expect(cardinalKey(180)).toBe('S')
  })

  it('화살표 — 북쪽 고정 + heading 이 있으면 상대 방위', () => {
    expect(directionArrow(0)).toBe('↑')
    expect(directionArrow(45)).toBe('↗')
    expect(directionArrow(90)).toBe('→')
    expect(directionArrow(225)).toBe('↙')
    // 사용자가 동쪽(90°)을 보고 있을 때 목표가 북쪽(0°)이면 → 왼쪽(←)은 번호상 270° → '←'? 상대 = (0-90)=270 → ←
    expect(directionArrow(0, 90)).toBe('←')
    expect(directionArrow(90, 90)).toBe('↑')
    expect(relativeAngle(0, 90)).toBe(270)
  })
})

describe('도착 판정 (20~30m, 입구 도착 단정 금지)', () => {
  it('20m 이하 arrived, 30m 이하 near, 그 밖 approach', () => {
    expect(arrivalState(0)).toBe('arrived')
    expect(arrivalState(20)).toBe('arrived')
    expect(arrivalState(20.1)).toBe('near')
    expect(arrivalState(30)).toBe('near')
    expect(arrivalState(30.1)).toBe('approach')
    expect(arrivalState(120)).toBe('approach')
    expect(arrivalState(NaN)).toBe('approach')
  })

  it('v0.7.1 F-02 — 정확도 감산은 양호(≤15m)일 때만: 나쁜 정확도로 먼 거리가 near 가 되지 않는다', () => {
    expect(arrivalState(45, 30)).toBe('approach') // 45m · acc 30m — 감산 금지(역설 제거)
    expect(arrivalState(65, 50)).toBe('approach') // 65 − 50 = 15 ≤ 20 이던 역설
    expect(arrivalState(32, 13)).toBe('near') // 32 − 13 = 19 ≤ 20, acc 양호
    expect(arrivalState(45, 10)).toBe('approach') // 45 - 10 = 35
    expect(arrivalState(400, 20)).toBe('approach')
  })
})

describe('거리 표기', () => {
  it('미터 기본, 1km 이상 km', () => {
    expect(formatDistance(120)).toBe('120m')
    expect(formatDistance(999)).toBe('999m')
    expect(formatDistance(1500)).toBe('1.5 km')
    expect(formatDistance(12345)).toBe('12 km')
  })
  it('en-US 만 ft/mi', () => {
    expect(prefersImperial('en-US')).toBe(true)
    expect(prefersImperial('en-GB')).toBe(false)
    expect(prefersImperial('ko-KR')).toBe(false)
    expect(prefersImperial(null)).toBe(false)
    expect(formatDistance(120, { imperial: true })).toBe('390 ft')
    expect(formatDistance(2000, { imperial: true })).toBe('1.2 mi')
  })
  it('validLatLon', () => {
    expect(validLatLon(35.1, 129.0)).toBe(true)
    expect(validLatLon(0, 0)).toBe(false)
    expect(validLatLon(95, 129)).toBe(false)
    expect(validLatLon(NaN, 129)).toBe(false)
  })
})
