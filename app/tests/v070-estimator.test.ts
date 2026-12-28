/**
 * v0.7.0 — ② 위치 추정기(LocationEstimator) 회귀 테스트
 *  - accuracy 게이트: >25m 보류 + `~` / >50m 실내 고정 / 미제공(null)은 0m 로 가정하지 않는다
 *  - 데드존(moved < 1.5m && acc > 15m) 무시
 *  - 이상치 격리(v > 12 m/s && acc > 20m) 1회 보류 → 2~3 fix 지지 확인 후 채택
 *  - 적응형 EMA α(정확·이동 0.65~0.80 / 보통 0.40~0.60 / 낮음 0.20~0.35 / 정지 0.10~0.20 / 재초기화 1.00)
 *  - 이동/정지 판별(5~8초 무이동 → stationary, 2연속 이동 확인 → moving)
 *  - 중복·역순(source timestamp) fix 처리
 */
import { describe, expect, it } from 'vitest'
import {
  LocationEstimator,
  alphaForQuality,
  displayStepForQuality,
  parseFixTimestamp,
  qualityForAccuracy,
} from '../src/core/location/estimator.ts'
import { haversineM } from '../src/core/geo.ts'
import { EST_EMA_ALPHA_REINIT, EST_STATIONARY_MS } from '../src/config.ts'

const EST_EMA_ALPHA = { REINIT: EST_EMA_ALPHA_REINIT }

const BASE = { latitude: 35.1152, longitude: 129.0422 }
function east(m: number): { latitude: number; longitude: number } {
  return { latitude: BASE.latitude, longitude: BASE.longitude + m / (Math.cos((BASE.latitude * Math.PI) / 180) * 111320) }
}

describe('v0.7.0 위치 추정기 — 정확도 게이트·미제공 처리', () => {
  it('qualityForAccuracy — 0~8 good · 8~15 fair · 15~25 low · 25~50 poor · >50 hold · 미제공(undefined/null) unknown (0m 가정 금지)', () => {
    expect(qualityForAccuracy(3)).toBe('good')
    expect(qualityForAccuracy(8)).toBe('good')
    expect(qualityForAccuracy(9)).toBe('fair')
    expect(qualityForAccuracy(15)).toBe('fair')
    expect(qualityForAccuracy(16)).toBe('low')
    expect(qualityForAccuracy(25)).toBe('low')
    expect(qualityForAccuracy(26)).toBe('poor')
    expect(qualityForAccuracy(50)).toBe('poor')
    expect(qualityForAccuracy(51)).toBe('hold')
    expect(qualityForAccuracy(undefined)).toBe('unknown')
    expect(qualityForAccuracy(null)).toBe('unknown')
    expect(qualityForAccuracy(0)).toBe('unknown')
    // 표시 단계 — game 2/5, fair 5, low 10, unknown 2/5, poor/hold 는 유지(0)
    expect(displayStepForQuality('good', 78)).toBe(2)
    expect(displayStepForQuality('good', 120)).toBe(5)
    expect(displayStepForQuality('fair', 78)).toBe(5)
    expect(displayStepForQuality('low', 78)).toBe(10)
    expect(displayStepForQuality('unknown', 78)).toBe(2)
    expect(displayStepForQuality('unknown', 120)).toBe(5)
    expect(displayStepForQuality('poor', 78)).toBe(0)
    expect(displayStepForQuality('hold', 78)).toBe(0)
  })

  it('적응형 EMA α — 정확·이동 0.65~0.80 / 보통 0.40~0.60 / 낮음 0.20~0.35 / 정지 0.10~0.20 / 재초기화 1.00', () => {
    expect(alphaForQuality('good', 'moving')).toBeGreaterThanOrEqual(0.65)
    expect(alphaForQuality('good', 'moving')).toBeLessThanOrEqual(0.8)
    expect(alphaForQuality('fair', 'moving')).toBeGreaterThanOrEqual(0.4)
    expect(alphaForQuality('fair', 'moving')).toBeLessThanOrEqual(0.6)
    expect(alphaForQuality('low', 'moving')).toBeGreaterThanOrEqual(0.2)
    expect(alphaForQuality('low', 'moving')).toBeLessThanOrEqual(0.35)
    expect(alphaForQuality('good', 'stationary')).toBeGreaterThanOrEqual(0.1)
    expect(alphaForQuality('good', 'stationary')).toBeLessThanOrEqual(0.2)
    expect(EST_EMA_ALPHA.REINIT).toBe(1)
  })

  it('accuracy >25m 는 위치 갱신을 보류하고 `~`(approx) 를 표시한다', () => {
    const est = new LocationEstimator()
    const a = est.ingest({ ...east(0), accuracy: 5 }, 1000)
    expect(a?.accepted).toBe(true)
    expect(a?.approx).toBe(false)
    // 30m 정확도로 10m 이동 — 보류(위치 유지) + approx
    const b = est.ingest({ ...east(10), accuracy: 30 }, 2000)
    expect(b?.accepted).toBe(false)
    expect(b?.approx).toBe(true)
    expect(b?.quality).toBe('poor')
    expect(haversineM(b!.lat, b!.lon, BASE.latitude, BASE.longitude)).toBeLessThan(0.01)
    // 표시 거리는 이전 값을 쓴다(엔진이 유지)
  })

  it('accuracy >50m 는 실내 고정(hold) — 3연속 일관 fix 가 와도 위치를 고정한다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5 }, 1000)
    for (let i = 1; i <= 4; i++) {
      const h = est.ingest({ ...east(20), accuracy: 60 }, 1000 + i * 1000)
      expect(h?.quality).toBe('hold')
      expect(h?.accepted).toBe(false)
      expect(h?.approx).toBe(true)
      expect(haversineM(h!.lat, h!.lon, BASE.latitude, BASE.longitude)).toBeLessThan(0.01)
    }
  })

  it('>25m 일관된 fix 가 3회 연속이면 제한적으로 재초기화한다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5 }, 1000)
    const r1 = est.ingest({ ...east(30), accuracy: 30 }, 2000)
    const r2 = est.ingest({ ...east(31), accuracy: 30 }, 3000)
    expect(r1?.accepted).toBe(false)
    expect(r2?.accepted).toBe(false)
    const r3 = est.ingest({ ...east(31), accuracy: 30 }, 4000)
    expect(r3?.accepted).toBe(true)
    expect(r3?.approx).toBe(true)
    expect(haversineM(r3!.lat, r3!.lon, east(31).latitude, east(31).longitude)).toBeLessThan(2)
  })

  it('v0.7.1 F-02 — accuracy 가 없으면(undefined) 0m 로 가정하지 않고 안전 정책(unknown)을 쓴다: quality unknown, approx=true(~·위치 약함), 정확도 null', () => {
    const est = new LocationEstimator()
    const a = est.ingest({ ...east(0) }, 1000)
    expect(a?.quality).toBe('unknown')
    expect(a?.accuracy).toBeNull()
    expect(a?.approx).toBe(true) // v0.7.1 — unknown 도 낮은 신뢰도: `~`·`위치 약함` 이 무력화되지 않는다
    const b = est.ingest({ ...east(6) }, 2000)
    expect(b?.quality).toBe('unknown')
    expect(b?.approx).toBe(true)
    expect(b?.accepted).toBe(true) // 일괄 hold 금지(앱이 멈추지 않게)
  })

  it('데드존 — moved < 1.5m && acc > 15m 는 무시한다(15m 이하는 반영)', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 20 }, 1000)
    const jitter = est.ingest({ ...east(0.8), accuracy: 20 }, 2000)
    expect(jitter?.accepted).toBe(false)
    expect(jitter?.alpha).toBe(0)
    const small = est.ingest({ ...east(0.8), accuracy: 10 }, 3000)
    expect(small?.accepted).toBe(true)
    expect(small?.alpha).toBeGreaterThan(0)
  })
})

describe('v0.7.0 위치 추정기 — EMA·이상치·이동/정지', () => {
  it('적응형 EMA — 정확도가 낮을수록 α 가 작아 덜 따라간다', () => {
    const run = (acc: number) => {
      const est = new LocationEstimator()
      est.ingest({ ...east(0), accuracy: acc }, 1000)
      const r = est.ingest({ ...east(6), accuracy: acc }, 2000)
      return haversineM(east(0).latitude, east(0).longitude, r!.lat, r!.lon)
    }
    const good = run(5)
    const fair = run(12)
    const low = run(20)
    expect(good).toBeGreaterThan(fair)
    expect(fair).toBeGreaterThan(low)
    expect(good).toBeCloseTo(6 * alphaForQuality('good', 'moving'), 1)
  })

  it('정지 추정(6초 무이동)에서는 α 가 0.10~0.20 으로 낮아진다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5 }, 1000)
    est.ingest({ ...east(3), accuracy: 5 }, 2000) // moving
    let last = est.ingest({ ...east(3.2), accuracy: 5 }, 2000 + EST_STATIONARY_MS + 100)
    expect(last?.motion).toBe('stationary')
    last = est.ingest({ ...east(6), accuracy: 5 }, 2000 + EST_STATIONARY_MS + 2100)
    expect(last?.alpha).toBeLessThanOrEqual(0.2)
    expect(last?.alpha).toBeGreaterThanOrEqual(0.1)
  })

  it('장시간 공백(20초) 뒤 첫 fix 는 재초기화(α=1.00)한다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5 }, 1000)
    const r = est.ingest({ ...east(10), accuracy: 5 }, 1000 + 25_000)
    expect(r?.alpha).toBe(1)
    expect(haversineM(r!.lat, r!.lon, east(10).latitude, east(10).longitude)).toBeLessThan(0.05)
  })

  it('이상치 격리 — v > 12 m/s && acc > 20m 는 1회 보류하고, 3 fix 가 같은 곳을 지지하면 채택한다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 25 }, 1000)
    est.ingest({ ...east(2), accuracy: 25 }, 2000) // 확립
    // 1초 만에 50m 점프(50 m/s) + accuracy 25m(>20) → 보류
    const q1 = est.ingest({ ...east(52), accuracy: 25 }, 3000)
    expect(q1?.outlierRejected).toBe(true)
    expect(q1?.accepted).toBe(false)
    expect(haversineM(q1!.lat, q1!.lon, east(2).latitude, east(2).longitude)).toBeLessThan(3)
    const q2 = est.ingest({ ...east(52.5), accuracy: 25 }, 4000)
    expect(q2?.outlierRejected).toBe(true)
    expect(q2?.accepted).toBe(false)
    const q3 = est.ingest({ ...east(52.2), accuracy: 25 }, 5000)
    expect(q3?.accepted).toBe(true)
    expect(haversineM(q3!.lat, q3!.lon, east(52.2).latitude, east(52.2).longitude)).toBeLessThan(3)
  })

  it('점프라도 정확도가 좋으면(≤20m) 이상치로 보지 않는다 — tunnel 출구 등 실제 위치 변경', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5 }, 1000)
    const r = est.ingest({ ...east(40), accuracy: 5 }, 2000)
    expect(r?.outlierRejected).toBe(false)
    expect(r?.accepted).toBe(true)
  })

  it('정지 → 이동은 연속 2 fix 확인 후에만 바뀐다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5 }, 1000)
    est.ingest({ ...east(2), accuracy: 5 }, 2000)
    est.ingest({ ...east(2), accuracy: 5 }, 2000 + EST_STATIONARY_MS + 100)
    expect(est.current?.motion).toBe('stationary')
    // 1회 이동으로는 아직 stationary
    est.ingest({ ...east(5), accuracy: 5 }, 2000 + EST_STATIONARY_MS + 1100)
    expect(est.current?.motion).toBe('stationary')
    est.ingest({ ...east(8), accuracy: 5 }, 2000 + EST_STATIONARY_MS + 2100)
    expect(est.current?.motion).toBe('moving')
  })

  it('중복 fix(같은 좌표·같은 timestamp)는 위치를 바꾸지 않고, 역순(더 오래된 source timestamp) fix 는 버린다', () => {
    const est = new LocationEstimator()
    est.ingest({ ...east(0), accuracy: 5, timestamp: 5000 }, 1000)
    const dup = est.ingest({ ...east(0), accuracy: 5, timestamp: 5000 }, 2000)
    expect(dup?.accepted).toBe(false)
    expect(dup?.alpha).toBe(0)
    const stale = est.ingest({ ...east(30), accuracy: 5, timestamp: 4000 }, 3000)
    expect(stale?.accepted).toBe(false)
    expect(haversineM(stale!.lat, stale!.lon, BASE.latitude, BASE.longitude)).toBeLessThan(0.01)
    expect(parseFixTimestamp(1700000000)).toBe(1700000000000)
    expect(parseFixTimestamp('2026-12-28T00:00:00Z')).toBe(Date.parse('2026-12-28T00:00:00Z'))
    expect(parseFixTimestamp(null)).toBeNull()
  })
})
