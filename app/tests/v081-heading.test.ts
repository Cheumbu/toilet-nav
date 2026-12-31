/**
 * v0.8.1 Beta — 내비급 방향·헤딩 엔진 회귀 테스트.
 *
 *  ① P0 180° 유턴 고착 제거 — 최단각 보간 θ'=wrap360(θ+α·δ) (sin/cos 평균 대체)
 *  ② 적응형 필터 τ 2.5/1.2/0.7s · α 상한 0.55 · Δt clamp 0.25~5.0s
 *  ③ Turn-detector 2-fix 스냅 — 90° 회전 2 fix 수렴 · 180° 첫 관측 유지 → 둘째 일치에서 스냅
 *  ④ heading 신선도 vs 위치 신선도 분리 — 정지 확정 중 같은 옛 course 반복 무효
 *  ⑤ 상태 머신 TRACKING/HOLD/NORTH/RECOVERING — HOLD clamp(2.2·medianΔt,4,7)초 ·
 *     NORTH 최소 유지 1.5초 · 정지 확정 15초 후 NORTH · RECOVERING 일관 2회(≤30°) → TRACKING
 *  ⑥ 보수적 변위 벡터 fallback — 기본 OFF · 3m 변위 금지 · ≥12m + acc/speed 게이트 · 회전 시 초기화
 *  ⑦ 긴급 다이얼 갱신 — 하한 1,000ms · 분당 60KB 추가 예산(버스트 32KB) · 약도는 5초 유지
 *  ⑧ 회전 5m 이내 `여기서`(5개 국어) — `10m`↔`여기서 ○○` 모순 제거
 *  ⑨ 행동 유도 문구 `방향 잡는 중` / `몇 걸음 걸어 보세요` (5개 국어 · 156px/572px)
 *  ⑩ v0.8.0 무회귀 — 이탈 배너 · 자동 재탐색 기본 OFF · 더블탭 힌트
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FEATURE_FLAGS,
  DIAL_IMAGE_BYTES,
  HEADING_ACC_TRUST_M,
  HEADING_ALPHA_MAX,
  HEADING_ALPHA_MIN,
  HEADING_HOLD_MAX_MS,
  HEADING_HOLD_MIN_MS,
  HEADING_NORTH_MIN_HOLD_MS,
  HEADING_STATIONARY_RELEASE_MS,
  MANEUVER_HERE_M,
  URGENT_BUDGET_CAPACITY_BYTES,
  URGENT_BUDGET_PER_MIN_BYTES,
  URGENT_DIAL_MIN_MS,
} from '../src/config.ts'
import { smoothHeading } from '../src/core/geo.ts'
import { circularLerp, circularWeightedMean, shortestAngle, wrap360 } from '../src/core/heading/circular-math.ts'
import { adaptiveAlpha, alphaForTau, clampDtSec, tauForErrorDeg } from '../src/core/heading/adaptive-filter.ts'
import { headingConfidence } from '../src/core/heading/confidence.ts'
import { TurnDetector } from '../src/core/heading/turn-detector.ts'
import { DisplacementHeading } from '../src/core/heading/displacement.ts'
import { HeadingModeTracker, holdTimeoutMs, medianOf } from '../src/core/heading/state-machine.ts'
import { HeadingEngine } from '../src/core/heading/engine.ts'
import { RenderScheduler, UrgentImageBudget } from '../src/glasses/render-scheduler.ts'
import { buildRouteMoveTexts } from '../src/glasses/route-view.ts'
import { fitLinePx, textWidthPx } from '../src/glasses/metrics.ts'
import {
  CID,
  ToiletGlassesPlugin,
  type GlassesBridgeLike,
  type PageSpec,
} from '../src/glasses/plugin.ts'
import { AutoRerouteGuard } from '../src/core/routing/auto-reroute.ts'
import { RoutingManager } from '../src/core/routing/manager.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { RouteTracker } from '../src/core/routing/tracker.ts'
import { NavigationEngine } from '../src/core/navigation/engine.ts'
import type { Coord, ProviderId, RouteRequest, RouteResult, RoutingProvider } from '../src/core/routing/types.ts'
import type { RoadLine } from '../src/core/roads.ts'
import type { DisplayFacility } from '../src/core/dedupe.ts'
import { SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'

const NOW0 = new Date('2026-12-28T22:30:00+09:00').getTime()
const BASE = { lat: 35.1152, lon: 129.0422 }
const CLICK = 0
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const withAcc = (l: any) => (l && l.accuracy === undefined ? { ...l, accuracy: 8 } : l)

function offset(lat: number, lon: number, eastM: number, northM: number): Coord {
  return [lon + eastM / (Math.cos((lat * Math.PI) / 180) * 111320), lat + northM / 110540]
}
function ll(eastM: number, northM: number): Coord {
  return offset(BASE.lat, BASE.lon, eastM, northM)
}
function eastPoint(eastM: number): { latitude: number; longitude: number } {
  const c = offset(BASE.lat, BASE.lon, eastM, 0)
  return { latitude: c[1], longitude: c[0] }
}

/** 엔진 단위 테스트용 fix — 걷는 중(3m 이동) · good 정확도 */
function gfix(eastM: number, northM: number, heading: number | null, t: number, over: Record<string, unknown> = {}) {
  const c = offset(BASE.lat, BASE.lon, eastM, northM)
  return {
    lat: c[1],
    lon: c[0],
    heading,
    accuracy: 8,
    timestamp: NOW0 + t,
    motion: 'moving' as const,
    quality: 'good' as const,
    ...over,
  }
}

/** 엔진 update — 테스트 시각 t(ms) 는 NOW0 기준 오프셋, nowMs 도 NOW0+t (ms epoch > 1e12) */
function upd(eng: HeadingEngine, eastM: number, northM: number, heading: number | null, t: number, over: Record<string, unknown> = {}) {
  return eng.update(gfix(eastM, northM, heading, t, over), NOW0 + t)
}

// =========================================================================== ① 최단각 원형 수학 · P0 180° 고착 제거
describe('v0.8.1 ① 최단각 원형 수학 — 180° 유턴 고착 제거', () => {
  it('wrap360 · shortestAngle — 359↔1° 는 ±2° 로, 180° 는 -180 으로', () => {
    expect(wrap360(-10)).toBe(350)
    expect(wrap360(370)).toBe(10)
    expect(wrap360(360)).toBe(0)
    expect(shortestAngle(1 - 359)).toBe(2)
    expect(shortestAngle(359 - 1)).toBe(-2)
    expect(shortestAngle(180)).toBe(-180)
    expect(shortestAngle(-180)).toBe(-180)
    expect(Math.abs(shortestAngle(181))).toBeCloseTo(179, 6)
  })

  it('circularLerp — 0°→180° 를 즉시 반대로 돌지 않고 최단각 보간으로 수렴한다(고착 0)', () => {
    expect(circularLerp(0, 0.3, shortestAngle(180 - 0))).toBeCloseTo(306, 6)
    // 기존 sin/cos 성분 평균(0°→180°, α=0.3)은 0° 그대로 고착했다 — smoothHeading 이 최단각 보간으로 교체됐는지 확인
    let h = 0
    for (let i = 0; i < 15; i++) h = smoothHeading(h, 180, 0.3)
    expect(Math.abs(shortestAngle(180 - h))).toBeLessThan(2)
    // 359°→1° 도 358° 로 반대로 돌지 않는다
    expect(smoothHeading(359, 1, 0.5)).toBeCloseTo(0, 6)
  })

  it('circularWeightedMean — 같은 쪽 관측의 평균', () => {
    const m = circularWeightedMean([{ deg: 350, weight: 1 }, { deg: 10, weight: 1 }])!
    expect(Math.abs(shortestAngle(m - 0))).toBeLessThan(1e-6)
    expect(circularWeightedMean([])).toBeNull()
  })
})

// =========================================================================== ② 적응형 필터
describe('v0.8.1 ② 적응형 필터 — τ 2.5/1.2/0.7s · α ≤ 0.55', () => {
  it('τ 구간 — 직진(<15°) 2.5s · 일반(15~45°) 1.2s · 급회전(≥45°) 0.7s', () => {
    expect(tauForErrorDeg(5)).toBe(2.5)
    expect(tauForErrorDeg(30)).toBe(1.2)
    expect(tauForErrorDeg(60)).toBe(0.7)
  })

  it('α = clamp(1 − exp(−Δt/τ), 0.10, 0.55) · Δt clamp 0.25~5.0s', () => {
    expect(HEADING_ALPHA_MAX).toBe(0.55)
    expect(HEADING_ALPHA_MIN).toBe(0.1)
    expect(clampDtSec(0)).toBe(0.25)
    expect(clampDtSec(30)).toBe(5)
    expect(clampDtSec(1)).toBe(1)
    // 1초 fix — α(τ 2.5)=0.330 · α(τ 1.2)=0.565→0.55 상한 · α(τ 0.7)=0.760→0.55 상한
    expect(alphaForTau(1, 2.5)).toBeCloseTo(0.3297, 3)
    expect(alphaForTau(1, 1.2)).toBeCloseTo(0.55, 6)
    expect(alphaForTau(1, 0.7)).toBeCloseTo(0.55, 6)
    // 어떤 Δt·오차에서도 α 상한 0.55 를 넘지 않는다
    for (const dt of [0.1, 0.25, 1, 2, 5, 10]) {
      for (const err of [0, 10, 30, 60, 120]) {
        const { alpha } = adaptiveAlpha(dt, err)
        expect(alpha, `dt=${dt} err=${err}`).toBeLessThanOrEqual(HEADING_ALPHA_MAX + 1e-9)
        expect(alpha).toBeGreaterThanOrEqual(0.05)
      }
    }
  })

  it('신뢰도 — accuracy ≤15m·moving 이면 ≥0.65, poor/unknown/정지 는 낮다', () => {
    expect(HEADING_ACC_TRUST_M).toBe(15)
    expect(headingConfidence({ accuracy: 8, quality: 'good', motion: 'moving' })).toBeGreaterThanOrEqual(0.65)
    expect(headingConfidence({ accuracy: 15, quality: 'fair', motion: 'moving' })).toBeGreaterThanOrEqual(0.65)
    expect(headingConfidence({ accuracy: 30, quality: 'low', motion: 'moving' })).toBeLessThan(0.65)
    expect(headingConfidence({ accuracy: 40, quality: 'poor', motion: 'moving' })).toBeLessThan(0.65)
    expect(headingConfidence({ accuracy: null, quality: 'unknown', motion: 'moving' })).toBeLessThan(0.65)
    expect(headingConfidence({ accuracy: 8, quality: 'good', motion: 'stationary' })).toBeLessThan(0.65)
  })
})

// =========================================================================== ③ Turn-detector 2-fix 스냅
describe('v0.8.1 ③ Turn-detector — 90°/180° 를 2 fix 안에 스냅', () => {
  it('TurnDetector — 첫 관측은 후보, 확산 ≤20°·5초 내 둘째 관측에서 평균으로 스냅', () => {
    const td = new TurnDetector()
    expect(td.observe(90, 0).snapDeg).toBeNull()
    expect(td.matches(100, 1000)).toBe(true)
    expect(td.matches(130, 1000)).toBe(false) // 확산 40° > 20°
    expect(td.observe(100, 1000).snapDeg).toBeCloseTo(95, 6)
    // 5초가 지나면 후보 만료
    td.observe(90, 0)
    expect(td.matches(90, 5001)).toBe(false)
  })

  it('90° 모퉁이 — 2 fix 안에 목표 각도로 수렴(α 상한 0.55 로 첫 fix 는 절반 정도)', () => {
    const eng = new HeadingEngine()
    let t = 0
    let s = upd(eng, 0, 0, 0, t)
    expect(s.mode).toBe('tracking')
    expect(s.headingDeg).toBe(0)
    t = 1000
    s = upd(eng, 0, 3, 90, t)
    expect(s.snapped).toBe(false)
    // 첫 관측 급회전 후보 — α≤0.55 라 0→90 에서 49.5° 이하
    expect(s.headingDeg!).toBeGreaterThan(0)
    expect(s.headingDeg!).toBeLessThanOrEqual(90 * HEADING_ALPHA_MAX + 1e-6)
    t = 2000
    s = upd(eng, 0, 6, 90, t)
    expect(s.snapped).toBe(true)
    expect(s.snapKind).toBe('turn')
    expect(s.headingDeg!).toBeCloseTo(90, 5) // 2 fix 스냅
  })

  it('정확히 180° 유턴 — 첫 관측은 기존 방향 유지(모호), 둘째 일치 관측에서 스냅 (고착 0)', () => {
    const eng = new HeadingEngine()
    let t = 0
    let s = upd(eng, 0, 0, 0, t)
    expect(s.headingDeg).toBe(0)
    t = 1000
    s = upd(eng, 0, 3, 180, t)
    expect(s.mode).toBe('tracking')
    expect(s.headingDeg).toBe(0) // 임의의 중간 방향 금지
    expect(s.snapped).toBe(false)
    t = 2000
    s = upd(eng, 0, 6, 180, t)
    expect(s.snapped).toBe(true)
    expect(s.snapKind).toBe('reversal')
    expect(s.headingDeg!).toBeCloseTo(180, 5)
    t = 3000
    s = upd(eng, 0, 9, 180, t)
    expect(s.headingDeg!).toBeCloseTo(180, 5) // 고착 없음
  })

  it('신뢰도 <0.65 의 ≥45° 급점프(단일 이상치)는 버리고 기존 방향을 유지한다', () => {
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 0, t)
    t = 1000
    // accuracy 30m(low) → confidence 0.5 < 0.65 — 90° 급점프는 이상치
    let s = upd(eng, 0, 3, 90, t, { accuracy: 30, quality: 'low' })
    expect(s.headingDeg).toBe(0)
    expect(s.snapped).toBe(false)
    // poor(40m) 도 거절
    t = 2000
    s = upd(eng, 0, 6, 90, t, { accuracy: 40, quality: 'poor' })
    expect(s.headingDeg).toBe(0)
    // 신뢰 fix 가 이어지면 정상 2-fix 스냅
    t = 3000
    upd(eng, 0, 9, 90, t)
    t = 4000
    s = upd(eng, 0, 12, 90, t)
    expect(s.snapped).toBe(true)
    expect(s.headingDeg!).toBeCloseTo(90, 5)
  })

  it('불규칙 fix 간격 — Δt 0.25~5.0 clamp · 작은 회전(2°)은 359→1 경계에서도 반대로 돌지 않는다', () => {
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 359, t)
    t = 1000
    let s = upd(eng, 0, 3, 1, t)
    expect(s.headingDeg!).toBeGreaterThan(359)
    expect(s.headingDeg!).toBeLessThan(360)
    // 긴 간격(6초)도 α 상한 0.55 이하로만 움직인다 — 30° 변화에 최대 16.5° (360° 경계를 넘어 16°대로 감김)
    t = 7000
    const before = s.headingDeg!
    s = upd(eng, 0, 6, 30, t)
    const moved = shortestAngle(s.headingDeg! - before)
    expect(moved).toBeGreaterThan(0)
    expect(moved).toBeLessThanOrEqual(30.4 * HEADING_ALPHA_MAX + 1e-6)
  })

  it('음수·범위 밖 heading 은 결측으로 본다(이상치로 쓰지 않는다)', () => {
    const eng = new HeadingEngine()
    let s = upd(eng, 0, 0, -5 as unknown as number, 0)
    expect(s.headingDeg).toBeNull()
    expect(s.mode).toBe('north')
    s = upd(eng, 0, 3, 400, 1000)
    expect(s.headingDeg).toBeNull()
  })
})

// =========================================================================== ④·⑤ 상태 머신
describe('v0.8.1 ④·⑤ 상태 머신 — HOLD / NORTH / RECOVERING · 정지 15초 해제', () => {
  it('holdTimeoutMs = clamp(2.2·median(Δt), 4, 7)초', () => {
    expect(HEADING_HOLD_MIN_MS).toBe(4000)
    expect(HEADING_HOLD_MAX_MS).toBe(7000)
    expect(medianOf([1000, 2000, 3000])).toBe(2000)
    expect(holdTimeoutMs(null)).toBe(4000)
    expect(holdTimeoutMs(1000)).toBe(4000)
    expect(holdTimeoutMs(2500)).toBe(5500)
    expect(holdTimeoutMs(6000)).toBe(7000)
  })

  it('NORTH 최소 유지 1.5초 상수와 모드 추적기', () => {
    expect(HEADING_NORTH_MIN_HOLD_MS).toBe(1500)
    const tr = new HeadingModeTracker()
    expect(tr.mode).toBe('north')
    expect(tr.northMinHoldElapsed(0)).toBe(true) // 초기 NORTH 는 최소 유지가 최초 획득을 막지 않는다
    expect(tr.set('tracking', 1000)).toBe(true)
    expect(tr.set('north', 5000)).toBe(true)
    expect(tr.northMinHoldElapsed(6499)).toBe(false)
    expect(tr.northMinHoldElapsed(6500)).toBe(true)
  })

  it('단일 heading 결측 → NORTH 가 아니라 HOLD(방향 유지) · HOLD 만료 뒤 NORTH', () => {
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 45, t)
    t = 1000
    let s = upd(eng, 0, 3, null, t)
    expect(s.mode).toBe('hold')
    expect(s.headingDeg).toBeCloseTo(45, 6) // NORTH 전환 0회
    t = 2000
    s = upd(eng, 0, 6, null, t)
    expect(s.mode).toBe('hold')
    t = 3000
    s = upd(eng, 0, 9, null, t)
    expect(s.mode).toBe('hold')
    t = 4000 // lastTrusted(0) + 4,000
    s = upd(eng, 0, 12, null, t)
    expect(s.mode).toBe('north')
    expect(s.modeChanged).toBe(true)
    expect(s.headingDeg).toBeNull()
  })

  it('HOLD 중 신뢰 방향이 돌아오면 즉시 TRACKING · NORTH 는 1.5초 최소 유지(◎↔▲ 깜빡임 방지)', () => {
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 0, t)
    t = 1000
    upd(eng, 0, 3, null, t)
    expect(eng.mode).toBe('hold')
    t = 2000
    let s = upd(eng, 0, 6, 5, t)
    expect(s.mode).toBe('tracking')
    // 정지 확정 15초 → NORTH
    t = 10_000
    s = upd(eng, 0, 6, 5, t, { motion: 'stationary' })
    // stationarySince = 10,000 → 25,000 에 해제
    t = 25_000
    s = upd(eng, 0, 6, 5, t, { motion: 'stationary' })
    expect(s.mode).toBe('north')
    expect(s.modeChanged).toBe(true)
    // 500ms 뒤(1.5초 미만) 신뢰 방향이 와도 NORTH 유지
    t = 25_500
    s = upd(eng, 0, 6, 5, t, { motion: 'moving' })
    expect(s.mode).toBe('north')
    // 1.5초가 지나면 RECOVERING
    t = 26_600
    s = upd(eng, 0, 9, 5, t, { motion: 'moving' })
    expect(s.mode).toBe('recovering')
    expect(s.headingDeg).toBeNull()
    t = 27_600
    s = upd(eng, 0, 12, 5, t, { motion: 'moving' })
    expect(s.mode).toBe('tracking')
    expect(s.headingDeg).toBeCloseTo(5, 6)
  })

  it('정지 확정 후 같은 옛 course 반복은 신뢰 시각을 갱신하지 않는다(무기한 stale 방지)', () => {
    expect(HEADING_STATIONARY_RELEASE_MS).toBe(15_000)
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 90, t)
    expect(eng.lastTrustedAt).toBe(NOW0)
    // 정지 확정(stationary) 중 같은 course 90 반복 — 새 timestamp 여도 무효
    for (t = 1000; t <= 15_000; t += 1000) {
      const s = upd(eng, 0, 0, 90, t, { motion: 'stationary' })
      expect(eng.lastTrustedAt, `t=${t}`).toBe(NOW0)
      expect(s.headingDeg, `t=${t}`).toBeCloseTo(90, 6) // HOLD 로 방향은 유지
    }
    // stationarySince=1000 → +15초 = 16,000 에 NORTH 해제
    let s = upd(eng, 0, 0, 90, 16_000, { motion: 'stationary' })
    expect(s.mode).toBe('north')
    expect(s.headingDeg).toBeNull()
  })

  it('RECOVERING 은 일관된 신뢰 fix 2회(차 ≤30°)여야 TRACKING — 불일치면 NORTH', () => {
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 0, t)
    // 정지 확정 15초로 NORTH 만들기
    t = 1000
    upd(eng, 0, 0, 0, t, { motion: 'stationary' })
    t = 16_000
    let s = upd(eng, 0, 0, 0, t, { motion: 'stationary' })
    expect(s.mode).toBe('north')
    // NORTH 최소 유지 1.5초 뒤 첫 신뢰 방향 → RECOVERING
    t = 18_000
    s = upd(eng, 0, 3, 100, t)
    expect(s.mode).toBe('recovering')
    // 두 번째가 50° 이상 다르면(차 >30°) NORTH 로 되돌아간다
    t = 19_000
    s = upd(eng, 0, 6, 150, t)
    expect(s.mode).toBe('north')
    // 다시 2회 일치 → TRACKING (NORTH 최소 유지 1.5초 뒤부터)
    t = 21_000
    s = upd(eng, 0, 9, 150, t)
    expect(s.mode).toBe('recovering')
    t = 22_000
    s = upd(eng, 0, 12, 150, t)
    expect(s.mode).toBe('tracking')
    expect(s.headingDeg).toBeCloseTo(150, 6)
  })

  it('장시간 공백(≥20초) 뒤 첫 관측은 재초기화 seed(α=1) — 새 방향을 바로 쓴다', () => {
    const eng = new HeadingEngine()
    let t = 0
    upd(eng, 0, 0, 0, t)
    t = 25_000
    const s = upd(eng, 0, 3, 90, t)
    expect(s.mode).toBe('tracking')
    expect(s.headingDeg).toBeCloseTo(90, 6)
    expect(s.snapped).toBe(true)
  })
})

// =========================================================================== ⑥ 보수적 변위 벡터 fallback
describe('v0.8.1 ⑥ 보수적 변위 벡터 fallback — 기본 OFF · 3m 변위 금지', () => {
  it('기본 feature flag — headingEngineV2 켜짐 · v1.0.0 headingDisplacement 기본 ON(롤백 autoHeadingFusion)', () => {
    expect(DEFAULT_FEATURE_FLAGS.headingEngineV2).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.headingDisplacement).toBe(true)
    expect(DEFAULT_FEATURE_FLAGS.autoHeadingFusion).toBe(true)
  })

  it('3m 변위는 금지 — 누적 12m 미만이면 null', () => {
    const d = new DisplacementHeading()
    let out: number | null = null
    for (let i = 0; i < 3; i++) {
      const c = offset(BASE.lat, BASE.lon, i * 3, 0)
      out = d.update({ lat: c[1], lon: c[0], accuracy: 5 }, 1000 * i)
    }
    expect(out).toBeNull() // 6m 누적 — 최소 12m 미만
  })

  it('≥12m 누적 + acc≤15/20 · dt 0.8~8s · speed≥0.7 이면 변위 방향이 나온다', () => {
    const d = new DisplacementHeading()
    let out: number | null = null
    for (let i = 0; i < 3; i++) {
      const c = offset(BASE.lat, BASE.lon, i * 12, 0)
      out = d.update({ lat: c[1], lon: c[0], accuracy: 5 }, 1000 * i)
    }
    expect(out).not.toBeNull()
    expect(out!).toBeCloseTo(90, 0) // 동쪽 이동 → 방위 90°
  })

  it('정확도·속도 게이트 실패면 버퍼를 비운다 · 회전 감지(현재 heading 과 ≥45°) 시 초기화', () => {
    const d = new DisplacementHeading()
    for (let i = 0; i < 3; i++) {
      const c = offset(BASE.lat, BASE.lon, i * 15, 0)
      // accuracy 30m → 게이트 실패
      expect(d.update({ lat: c[1], lon: c[0], accuracy: 30 }, 1000 * i)).toBeNull()
    }
    // 다시 정상 12m×3 — 현재 heading 이 180° 이면 변위(동 90°)와 90° 차이 → 채택하지 않는다
    let out: number | null = null
    for (let i = 0; i < 3; i++) {
      const c = offset(BASE.lat, BASE.lon, i * 12, 0)
      out = d.update({ lat: c[1], lon: c[0], accuracy: 5 }, 1000 * i, 180)
    }
    expect(out).toBeNull()
  })

  it('엔진 — flag OFF(기본)면 GNSS heading 결측 시 변위로 방향을 만들지 않는다 · flag ON 이면 보조', () => {
    const off = new HeadingEngine()
    for (let i = 0; i < 6; i++) {
      const c = offset(BASE.lat, BASE.lon, i * 15, 0)
      off.update({ lat: c[1], lon: c[0], heading: null, accuracy: 5, timestamp: 1000 * i, motion: 'moving', quality: 'good' }, 1000 * i)
    }
    expect(off.mode).toBe('north')
    expect(off.headingDeg).toBeNull()

    const on = new HeadingEngine({ displacementEnabled: true })
    let s = on.update({ lat: offset(BASE.lat, BASE.lon, 0, 0)[1], lon: offset(BASE.lat, BASE.lon, 0, 0)[0], heading: null, accuracy: 5, timestamp: 0, motion: 'moving', quality: 'good' }, 0)
    for (let i = 1; i < 5 && s.headingDeg == null; i++) {
      const c = offset(BASE.lat, BASE.lon, i * 15, 0)
      s = on.update({ lat: c[1], lon: c[0], heading: null, accuracy: 5, timestamp: 1000 * i, motion: 'moving', quality: 'good' }, 1000 * i)
    }
    expect(s.headingDeg).not.toBeNull()
    expect(s.source).toBe('displacement')
    expect(s.headingDeg!).toBeCloseTo(90, 0)
  })
})

// =========================================================================== ⑦ 긴급 다이얼 갱신
describe('v0.8.1 ⑦ 긴급 다이얼 갱신 — 하한 1,000ms · 분당 60KB 추가 예산(버스트 32KB)', () => {
  it('상수 — 1,000ms 하한 · 예산 60KB/분 · 버스트 32KB · 다이얼 9,504B', () => {
    expect(URGENT_DIAL_MIN_MS).toBe(1000)
    expect(URGENT_BUDGET_PER_MIN_BYTES).toBe(60_000)
    expect(URGENT_BUDGET_CAPACITY_BYTES).toBe(32_000)
    expect(DIAL_IMAGE_BYTES).toBe(9_504)
  })

  it('긴급 다이얼은 예약 1,500ms 보다 먼저, 하한 1,000ms 보다 일찍은 안 된다', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markDialSent(1000)
    expect(s.dialDue(2000)).toBe(false) // 예약 1,500ms 전
    expect(s.dialUrgentDue(1999)).toBe(false) // 999ms — 하한 미달
    expect(s.dialUrgentDue(2000)).toBe(true) // 1,000ms
    expect(s.urgentDialReady(2000)).toBe(true)
    s.markDialSent(2000, true) // 예약 간격보다 이르니 추가 예산 소모
    expect(s.urgentBudgetRemaining(2000)).toBe(URGENT_BUDGET_CAPACITY_BYTES - DIAL_IMAGE_BYTES)
    expect(s.urgentBytesLastMinute(2000)).toBe(DIAL_IMAGE_BYTES)
  })

  it('예약 간격(1,500ms)을 넘겼으면 긴급 표시여도 추가 예산을 쓰지 않는다(대체 시 중복 계산 금지)', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markDialSent(1000)
    s.markDialSent(2500, true) // 1,500ms 경과 → 예약 전송이 대체
    expect(s.urgentBytesLastMinute(2500)).toBe(0)
    expect(s.urgentBudgetRemaining(2500)).toBe(URGENT_BUDGET_CAPACITY_BYTES)
  })

  it('버스트 32KB — 다이얼 3장까지 즉시 · 4장째는 예산 부족 · 분당 60KB 충전', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markDialSent(0) // 화면 진입 직후 첫 다이얼(예약 — 추가 예산 0)
    let t = 0
    for (let i = 0; i < 3; i++) {
      t += 1000
      expect(s.urgentDialReady(t), `burst ${i}`).toBe(true)
      s.markDialSent(t, true)
    }
    t += 1000
    expect(s.dialUrgentDue(t)).toBe(true)
    expect(s.urgentDialReady(t)).toBe(false) // 남은 예산 4,488B < 9,504B
    // 1초당 1,000B 충전 — 6.02초 뒤 9,504B 확보
    expect(s.urgentDialReady(t + 6100)).toBe(true)
  })

  it('60초 동안 긴급 전송을 반복해도 추가 전송량이 버스트+60KB 선 안이다', () => {
    const s = new RenderScheduler()
    s.reset()
    let lastDial = 0
    s.markDialSent(0)
    let early = 0
    for (let t = 0; t <= 60_000; t += 250) {
      if (s.dialUrgentDue(t) && s.urgentDialReady(t)) {
        if (t - lastDial < 1500) early++ // 예약 1,500ms 보다 먼저 = 추가 예산 소모
        s.markDialSent(t, true)
        lastDial = t
      }
    }
    const last = 60_250
    expect(s.urgentBytesLastMinute(last)).toBeLessThanOrEqual(URGENT_BUDGET_PER_MIN_BYTES + URGENT_BUDGET_CAPACITY_BYTES)
    // 추가(예약보다 이른) 전송은 (32,000 + 60,000) / 9,504 ≈ 9.7 → 최대 10장
    expect(early).toBeLessThanOrEqual(10)
    expect(early).toBeGreaterThanOrEqual(8)
  })

  it('UrgentImageBudget — 충전은 capacity 에서 멈춘다', () => {
    const b = new UrgentImageBudget()
    b.consume(DIAL_IMAGE_BYTES, 0)
    expect(b.remaining(600_000)).toBe(URGENT_BUDGET_CAPACITY_BYTES)
  })

  it('약도 예약 티어(v1.0.0 3,000ms) — 긴급 약도는 별도 예산(1,500ms·41,472B/min), 전환은 300ms·전용 예산', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(1000)
    expect(s.sketchDue(3999)).toBe(false)
    expect(s.sketchDue(4000)).toBe(true)
    // v0.9.3 — 전환 긴급 경로(하한 300ms)는 별도 플래그·예산을 쓰는 호출부에서만 탄다
    expect(s.sketchSwitchDue(1299)).toBe(false)
    expect(s.sketchSwitchDue(1300)).toBe(true)
    // v1.0.0(#2) — 긴급 약도는 전환 예산과 분리된 자체 예산(버스트 1장 20,736B · 분당 41,472B)
    expect(s.sketchUrgentDue(2499)).toBe(false)
    expect(s.sketchUrgentDue(2500)).toBe(true)
    expect(s.sketchUrgentBudgetRemaining(1000)).toBe(20_736)
  })
})

// =========================================================================== ⑧ 회전 5m 이내 `여기서`
describe('v0.8.1 ⑧ 회전 5m 이내 `여기서` — `10m`↔`여기서 ○○` 모순 제거', () => {
  const INSTR = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }
  function turnRoute(req: RouteRequest): RouteResult {
    const p0 = req.origin as Coord
    const p1 = ll(50, 0)
    const p2 = ll(78, 0)
    return {
      provider: 'ors', distance: 78, duration: 62, polyline: [p0, p1, p2],
      steps: [
        { distance: 50, duration: 40, maneuverType: 'depart', instruction: INSTR, geometryIndex: 0 },
        { distance: 28, duration: 22, maneuverType: 'right', instruction: { ko: '우회전', en: 'Right', ja: '右折', 'zh-Hans': '右转', 'zh-Hant': '右轉' }, geometryIndex: 1 },
        { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': '到达', 'zh-Hant': '到達' }, geometryIndex: 2 },
      ],
      fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: 'ORS · OSM 도보경로',
    }
  }

  it('회전 5m 이내 + 신뢰 fix → 다이얼 거리 숫자를 비우고 hereNow · 5개 국어 `여기서` ≤132px', () => {
    expect(MANEUVER_HERE_M).toBe(5)
    const route = turnRoute({ origin: [BASE.lon, BASE.lat] as Coord, destination: ll(78, 0) })
    const tracker = RouteTracker.fromRoute(route)
    const eng = new NavigationEngine({ staleMs: 10_000 })
    eng.resetTrip('route')
    const good = { lat: 0, lon: 0, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const c47 = offset(BASE.lat, BASE.lon, 47, 0)
    const at = { lat: c47[1], lon: c47[0], accuracy: 8 }
    const st = tracker.update(at, 1000)
    expect(st.distanceToNextStepM).toBeLessThanOrEqual(5)
    // v1.0.0(#8) — `여기서` 는 연속 2 fix 일관성: 첫 fix 는 imminent, 두 번째 fix 에서 here
    const snap1 = eng.updateRoute({ est: { ...good, ...at }, state: st, directDistanceM: 31, headingDeg: 90, nowMs: 1000, routeRevision: 1, provider: 'ors' })
    expect(snap1.maneuverPhase).toBe('imminent')
    const snap = eng.updateRoute({ est: { ...good, ...at }, state: st, directDistanceM: 31, headingDeg: 90, nowMs: 2000, routeRevision: 1, provider: 'ors' })
    expect(snap.maneuverPhase).toBe('here')
    for (const lang of SUPPORTED_LANGUAGES) {
      const rt = buildRouteMoveTexts({
        lang, state: st, headingFresh: true, provider: 'ors', status: 'active',
        display: { nextTurnM: snap.displayedNextTurnM ?? 10, remainingM: snap.displayedRemainingM ?? 31, maneuverPhase: 'here' },
      })
      expect(rt.hereNow, lang).toBe(true)
      expect(rt.dial.distanceText, lang).toBe('') // 숫자 10m 를 보여 주지 않는다
      expect(rt.dial.arrowDeg).toBe(90) // 우회전 화살표
      const here = t(lang, 'dialHere')
      expect(textWidthPx(here), `${lang} ${here}`).toBeLessThanOrEqual(132)
      expect(fitLinePx(here, 132)).toBe(here)
    }
    // 5개 국어 문자 그대로
    expect(t('ko', 'dialHere')).toBe('여기서')
    expect(t('en', 'dialHere')).toBe('Here')
    expect(t('ja', 'dialHere')).toBe('ここ')
    expect(t('zh-Hans', 'dialHere')).toBe('这里')
    expect(t('zh-Hant', 'dialHere')).toBe('這裡')
    // 직전(imminent, ≤15m)에서는 여전히 숫자와 `곧`
    const rtSoon = buildRouteMoveTexts({ lang: 'ko', state: st, headingFresh: true, provider: 'ors', status: 'active', display: { nextTurnM: 10, maneuverPhase: 'imminent' } })
    expect(rtSoon.hereNow).toBe(false)
    expect(rtSoon.dial.distanceText).toBe('10m')
    expect(rtSoon.dirDist).toBe('곧')
  })
})

// =========================================================================== ⑨ 5개 국어 문구
describe('v0.8.1 ⑨ 행동 유도 문구 — 방향 잡는 중 / 몇 걸음 걸어 보세요 (5개 국어)', () => {
  it('5개 국어 표기 그대로 · 156px(dirState) / 572px(bodyInfo) 예산 안', () => {
    const expected: Record<string, [string, string]> = {
      ko: ['방향 잡는 중', '몇 걸음 걸어 보세요'],
      en: ['Finding direction', 'Walk a few steps'],
      ja: ['方向確認中', '数歩歩いてください'],
      'zh-Hans': ['正在确定方向', '请走几步'],
      'zh-Hant': ['正在確定方向', '請走幾步'],
    }
    for (const lang of SUPPORTED_LANGUAGES) {
      const [f, w] = expected[lang]
      expect(t(lang, 'headingFinding')).toBe(f)
      expect(t(lang, 'headingWalkHint')).toBe(w)
      expect(textWidthPx(f), `${lang} finding ${f}`).toBeLessThanOrEqual(156)
      expect(fitLinePx(f, 156)).toBe(f)
      expect(textWidthPx(w), `${lang} walk ${w}`).toBeLessThanOrEqual(572)
      expect(fitLinePx(w, 572)).toBe(w)
    }
  })
})

// =========================================================================== ⑩ plugin 통합 — 긴급 다이얼 · 안내 문구 · v0.8.0 무회귀
const F1_COORD = ll(78, 0)
const F1: DisplayFacility = {
  id: 'osm:n1', name: '부산역 화장실', lat: F1_COORD[1], lon: F1_COORD[0], access: 'public', opening_hours: '24/7',
  timezone: 'Asia/Seoul', fee: 'no', wheelchair: 'yes', changing_table: null, source_refs: ['osm:n1'],
  source_updated_at: null, location_confidence: 0.9, layer: 'odbl',
} as DisplayFacility
const ROADS: RoadLine[] = [{ classCode: 3, points: [[35.1152, 129.0422], [35.1156, 129.043]] }]

function fakeBridge() {
  const calls = { create: [] as any[], rebuild: [] as any[], upgrade: [] as any[], image: [] as any[], shutdown: [] as any[] }
  const listeners: Array<(e: any) => void> = []
  let locCb: ((l: any) => void) | null = null
  const bridge: GlassesBridgeLike = {
    async createStartUpPageContainer(c: unknown) { calls.create.push(c); return 0 },
    async rebuildPageContainer(c: unknown) { calls.rebuild.push(c); return true },
    async textContainerUpgrade(c: unknown) { calls.upgrade.push(c); return true },
    async updateImageRawData(d: unknown) { calls.image.push(d); return 0 },
    onEvenHubEvent(cb: (e: any) => void) { listeners.push(cb); return () => undefined },
    async shutDownPageContainer(mode?: number) { calls.shutdown.push(mode ?? 0); return true },
    async getAppLocation() { return null },
    async startAppLocationUpdates() { return true },
    async stopAppLocationUpdates() { return true },
    onAppLocationChanged(cb: (l: any) => void) { locCb = cb; return () => { locCb = null } },
  }
  return { bridge, calls, loc: (l: any) => locCb?.(withAcc(l)) }
}

interface SetupOpts {
  renderTiers?: { fastMs?: number; dialMs?: number; sketchMs?: number }
  imageMinIntervalMs?: number
  withRoute?: boolean
  flags?: Record<string, boolean>
}

async function setup(opts: SetupOpts = {}) {
  let nowMs = NOW0
  const now = () => new Date(nowMs)
  const store = new RoutingSettingsStore(createMemoryRoutingStorage(), { now })
  await store.load()
  await store.setProvider('ors')
  await store.setKey('ors', 'eyTESTKEY1234567890')
  await store.setConsent()
  const mk = (id: ProviderId): RoutingProvider => ({
    id, attribution: 'x',
    fetchRoute: (req: RouteRequest) => Promise.resolve(opts.withRoute ? turnRouteImpl(req, id) : ({} as RouteResult)),
  })
  const manager = new RoutingManager({ settings: store, providers: { ors: mk('ors'), tmap: mk('tmap') }, now, cacheOriginRadiusM: 0, cacheTtlMs: 0 })
  const fb = fakeBridge()
  const plugin = new ToiletGlassesPlugin({
    bridge: fb.bridge,
    initialLocation: withAcc({ latitude: BASE.lat, longitude: BASE.lon, heading: 0, timestamp: NOW0 }),
    loadFacilities: async () => ({ facilities: [F1], region: 'kr', regions: ['kr'] }),
    loadRoadLines: async () => ROADS,
    lang: 'ko', now, unlockDelayMs: 1,
    ...(opts.renderTiers ? { renderTiers: opts.renderTiers as any } : {}),
    ...(opts.imageMinIntervalMs != null ? { imageMinIntervalMs: opts.imageMinIntervalMs } : {}),
    ...(opts.flags ? { flags: opts.flags as any } : {}),
    routingSettings: store, routingManager: manager,
  })
  await plugin.start()
  await sleep(5)
  return {
    fb, plugin, store, manager,
    advance(ms: number) { nowMs += ms },
    nowMs: () => nowMs,
  }
}

const INSTR0 = { ko: '', en: '', ja: '', 'zh-Hans': '', 'zh-Hant': '' }
function turnRouteImpl(req: RouteRequest, provider: ProviderId = 'ors'): RouteResult {
  const p0 = req.origin as Coord
  const p1 = ll(50, 0)
  const p2 = ll(78, 0)
  return {
    provider, distance: 78, duration: 62, polyline: [p0, p1, p2],
    steps: [
      { distance: 50, duration: 40, maneuverType: 'depart', instruction: INSTR0, geometryIndex: 0 },
      { distance: 28, duration: 22, maneuverType: 'right', instruction: { ko: '우회전', en: 'Right', ja: '右折', 'zh-Hans': '右转', 'zh-Hant': '右轉' }, geometryIndex: 1 },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: { ko: '도착', en: 'Arrived', ja: '到着', 'zh-Hans': '到达', 'zh-Hant': '到達' }, geometryIndex: 2 },
    ],
    fetchedAt: 1, origin: req.origin, destination: req.destination, attribution: 'ORS · OSM 도보경로',
  }
}

const textOf = (spec: PageSpec, name: string): string => spec.texts.find((x) => x.name === name)?.content ?? ''
async function toMove(plugin: ToiletGlassesPlugin): Promise<void> {
  await plugin.handleEvent({ listEvent: { currentSelectItemIndex: 0, eventType: CLICK } })
  await sleep(5)
  await plugin.handleEvent({ sysEvent: { eventType: CLICK } })
  await sleep(10)
  expect(plugin.snapshot().view).toBe('move')
}

describe('v0.8.1 ⑩ plugin 통합 — 긴급 다이얼 · 안내 문구 · `여기서` · v0.8.0 무회귀', () => {
  it('turn-detector 스냅(90°)은 예약 1,500ms 를 기다리지 않고 1,000ms 하한에서 다이얼을 보낸다', async () => {
    const s = await setup({ renderTiers: { fastMs: 0, dialMs: 1500, sketchMs: 5000 } })
    await toMove(s.plugin)
    await sleep(20)
    const dial = () => s.fb.calls.image.filter((x: any) => x.containerID === CID.dial)
    const dial0 = dial().length
    const t0 = (s.plugin as any).lastImagePushAt.get(CID.dial) as number
    expect(t0).toBe(s.nowMs())

    // 90° 회전 첫 관측 — 아직 스냅 전 후보. 예약 1,500ms 전이라 다이얼은 바로 보내지 않는다
    s.fb.loc({ ...eastPoint(0), heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(dial().length).toBe(dial0)
    expect(s.plugin.snapshot().dialUrgentPending).toBe(false)

    // 1,000ms 뒤 두 번째 일치 관측 → 2-fix 스냅 + 긴급 다이얼(하한 1,000ms 도달)
    s.advance(1000)
    s.fb.loc({ ...eastPoint(0), heading: 90, timestamp: s.nowMs() })
    await sleep(30)
    expect(s.plugin.snapshot().headingMode).toBe('tracking')
    expect(s.plugin.snapshot().heading!).toBeCloseTo(90, 1)
    expect(dial().length).toBe(dial0 + 1)
    expect((s.plugin as any).lastImagePushAt.get(CID.dial)).toBe(s.nowMs())
    expect(s.plugin.snapshot().dialUrgentPending).toBe(false)
    // 약도는 긴급 갱신 없음 — 이 짧은 시간에 sketch 재전송 0
    expect(s.fb.calls.image.filter((x: any) => x.containerID === CID.sketch).length).toBeLessThanOrEqual(1)
  })

  it('방향 없음(NORTH) — dirState `방향 잡는 중` · bodyInfo 첫 줄 `몇 걸음 걸어 보세요` (직선)', async () => {
    const s = await setup({ imageMinIntervalMs: 0 })
    await toMove(s.plugin)
    // heading 이 없는 위치 — HOLD 최대 유지(4초)를 넘긴 시각 → NORTH
    s.advance(8000)
    s.fb.loc({ latitude: BASE.lat, longitude: BASE.lon, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().headingMode).toBe('north')
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirBasis')).toBe('북쪽 기준')
    expect(textOf(spec, 'dirDist')).toBe('직선 안내')
    expect(textOf(spec, 'dirState')).toBe('직선 방향\n방향 잡는 중')
    expect(textOf(spec, 'bodyInfo').split('\n')[0]).toBe('몇 걸음 걸어 보세요')
    expect(textOf(spec, 'bodyInfo')).toContain('약도 · 안내 아님')
  })

  it('경로 모드 회전 5m 이내 — 다이얼 숫자 비움 · 라벨 `여기서` (플러그인 통합)', async () => {
    const s = await setup({ imageMinIntervalMs: 0, withRoute: true })
    await toMove(s.plugin)
    expect(await s.plugin.handleEvent({ textEvent: { eventType: CLICK } })).toBe('routed')
    expect(s.plugin.snapshot().moveMode).toBe('route')
    expect(textOf(s.plugin.buildSpec(), 'dialLabel')).toBe('회전까지')
    // 47m 지점으로 이동 — 회전(50m) 3m 전 → v1.0.0(#8) 연속 2 fix 일관성 뒤 `여기서 우회전`
    s.advance(1000)
    s.fb.loc({ ...eastPoint(47), heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().maneuverPhase).toBe('imminent') // 첫 fix — 2 fix 일관성 대기
    s.advance(300)
    s.fb.loc({ ...eastPoint(47), heading: 90, timestamp: s.nowMs() })
    await sleep(20)
    expect(s.plugin.snapshot().maneuverPhase).toBe('here')
    const spec = s.plugin.buildSpec()
    expect(textOf(spec, 'dirWord')).toBe('여기서 우회전')
    expect(textOf(spec, 'dialLabel')).toBe('여기서')
    expect((s.plugin as any).dialModel.distanceText).toBe('')
    expect(s.plugin.snapshot().routeBanner).toBeNull() // 이탈 아님 — v0.8.0 배너 없음
  })

  it('v0.8.0 무회귀 — 이탈 배너 문구 · 자동 재탐색 기본 OFF · 더블탭 힌트 5개 국어', () => {
    expect(t('ko', 'routeBanner', { dist: '40m' })).toBe('경로 이탈 40m · 메뉴에서 재탐색')
    expect(t('ko', 'hintMoveRoute')).toBe('탭: 방향 보기 · 더블탭: 뒤로')
    expect(t('en', 'hintMoveRoute')).toContain('Double-tap')
    expect(t('ko', 'routeBannerLimit')).toBe('자동 재탐색 3회 완료 · 메뉴에서 재탐색')
    const g = new AutoRerouteGuard()
    const v = g.evaluate({
      nowMs: 1000, tripEpoch: 1, enabled: false, routeActive: true, arrived: false, offRoute: true,
      offRouteDistanceM: 60, trustedFix: true, paused: false, locating: false, managerCooldown: false,
    })
    expect(v).toBe('disabled') // 기본 OFF — 자동 재탐색 API 호출 0
  })

  it('롤백 플래그 headingEngineV2=false → v0.8.0 원형 EMA 경로(최단각 보간 smoothHeading)로 동작', async () => {
    const s = await setup({ imageMinIntervalMs: 0, flags: { headingEngineV2: false } })
    await toMove(s.plugin)
    expect(s.plugin.snapshot().headingMode).toBeNull()
    expect(s.plugin.snapshot().headingBasis).toBe('heading')
    s.advance(1000)
    s.fb.loc({ ...eastPoint(10), heading: 30, timestamp: s.nowMs() })
    await sleep(15)
    expect(s.plugin.snapshot().heading!).toBeGreaterThan(0)
    expect(s.plugin.snapshot().heading!).toBeLessThan(30)
  })
})
