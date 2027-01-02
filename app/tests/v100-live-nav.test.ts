/**
 * v1.0.0 Beta — 통합 실시간 내비 패치 단위 테스트.
 *
 *  ① 상수·롤백 플래그 표 (adaptiveSketch · urgentSketch · unifiedScheduler · fastLocationFallback ·
 *     autoHeadingFusion · compassPrompt · unifiedNavView · adaptiveTurnDistance · freshnessUI ·
 *     autoRerouteDefault · localRejoinHint · arrivalV2 · voiceHaptic(기본 OFF) · quickDestinationSwitch)
 *  ② RenderScheduler — 3초 약도 티어 · 긴급 약도 예산(1,500ms · 41,472B/min · 20,736B 버스트) ·
 *     공통 이미지 예산(550KB/min) · BLE 적체 5초 폴백
 *  ③ 단계형 회전 카운트다운(≥100m 10m · 30~100m 5m · 10~30m 2m · <10m 1m · poor 보수적)
 *  ④ maneuver 5개 국어 `곧 우회전` / `여기서 우회전` · `여기서` 2 fix 일관성(정확도 ≤25m)
 *  ⑤ arrivalV2 — 30m 근처 · 15m 입구 확인 · 연속 확인/사용자 확인 도착 · 정확도 불량 확인 중(자동 종료 금지)
 *  ⑥ AutoRerouteGuard — max(35m, 2×acc) · HOLD 금지 · 동시 1건 · 일일 40/50 예약 · 기본 ON 설정
 *  ⑦ 로컬 복귀 방향(경로 선분 투영 · 8방향 화살표 · API 0회)
 *  ⑧ quickDestinationSwitch 후보 순위(API 0 · 자동 전환 없음 — 순수 함수)
 *  ⑨ compassPrompt — Android deviceorientationabsolute 지원 기기에서만 1회
 *  ⑩ freshnessUI — `위치 갱신 중` · `GPS 지연 · N초 전` · `위치 신호 대기` · `위치 갱신 완료`
 *  ⑪ voiceHaptic — 기능 탐지 · 기본 OFF · 5개 국어 문구 · 상태 전이 1회만
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FEATURE_FLAGS,
  LOC_POLL_INTERVAL_MS,
  LOC_PUSH_DEGRADED_GAP_MS,
  MANEUVER_HERE_MAX_ACC_M,
  MANEUVER_HERE_M,
  MANEUVER_IMMINENT_M,
  RENDER_SKETCH_MAX_WAIT_MS,
  RENDER_SKETCH_MIN_MS,
  RENDER_SKETCH_MOVE_M,
  RENDER_SKETCH_ROTATE_DEG,
  ROUTE_AUTO_DAILY_CAP,
  ROUTE_AUTO_RESERVE,
  ROUTE_DAILY_CAP,
  SHARED_IMAGE_BUDGET_PER_MIN_BYTES,
  SKETCH_IMAGE_BYTES,
  URGENT_SKETCH_BUDGET,
  URGENT_SKETCH_BURST,
  URGENT_SKETCH_MIN_MS,
} from '../src/config.ts'
import { SharedImageBudget, RenderScheduler } from '../src/glasses/render-scheduler.ts'
import { nextTurnStepM, NavigationEngine } from '../src/core/navigation/engine.ts'
import { ArrivalStateMachine } from '../src/core/navigation/arrival.ts'
import {
  approachParts,
  formatTurnDistance,
  hereWord,
  soonWord,
} from '../src/core/routing/maneuver.ts'
import { AutoRerouteGuard } from '../src/core/routing/auto-reroute.ts'
import { RoutingSettingsStore, createMemoryRoutingStorage } from '../src/core/routing/settings.ts'
import { computeRejoinHint, rejoinArrowGlyph, REJOIN_ARROWS } from '../src/core/routing/rejoin.ts'
import { rankQuickSwitchCandidates } from '../src/core/navigation/quick-switch.ts'
import { isAbsoluteCompassSupported, shouldShowCompassPrompt } from '../src/glasses/compass-prompt.ts'
import { freshnessStatusText } from '../src/glasses/freshness.ts'
import {
  VoiceHapticController,
  detectVoiceHapticCapabilities,
  voiceHapticCopy,
  voiceHapticVibrationPattern,
  VOICE_HAPTIC_EVENTS,
} from '../src/glasses/voice-haptic.ts'
import { SUPPORTED_LANGUAGES, t } from '../src/i18n/index.ts'
import { haversineM } from '../src/core/geo.ts'
import type { TrackerState } from '../src/core/routing/tracker.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
void sleep

const BASE = { lat: 35.1152, lon: 129.0422 }
const LON_PER_M = 1 / (Math.cos((BASE.lat * Math.PI) / 180) * 111320)
const LAT_PER_M = 1 / 110540
void haversineM

// =========================================================================== ① 상수·롤백 플래그
describe('v1.0.0 ① 상수 · 롤백 플래그 표', () => {
  it('adaptiveSketch — 약도 3,000ms · 3m(v1.3.2 재기준 5m) · 최대 대기 6,000ms (회전 15° 유지)', () => {
    expect(RENDER_SKETCH_MIN_MS).toBe(3000)
    // v1.3.2(adaptiveSketchInterval) — 위치 재기준 3m → 5m
    expect(RENDER_SKETCH_MOVE_M).toBe(5)
    expect(RENDER_SKETCH_MAX_WAIT_MS).toBe(6000)
    expect(RENDER_SKETCH_ROTATE_DEG).toBe(15)
  })

  it('urgentSketch · unifiedScheduler · fastLocationFallback · adaptiveTurnDistance 상수', () => {
    expect(URGENT_SKETCH_MIN_MS).toBe(1500)
    expect(URGENT_SKETCH_BUDGET).toBe(41_472)
    expect(URGENT_SKETCH_BURST).toBe(20_736)
    expect(SKETCH_IMAGE_BYTES).toBe(20_736)
    expect(SHARED_IMAGE_BUDGET_PER_MIN_BYTES).toBe(550 * 1024)
    expect(LOC_PUSH_DEGRADED_GAP_MS).toBe(2000)
    expect(LOC_POLL_INTERVAL_MS).toBe(1500)
    expect(MANEUVER_IMMINENT_M).toBe(30)
    expect(MANEUVER_HERE_M).toBe(5)
    expect(MANEUVER_HERE_MAX_ACC_M).toBe(25)
    expect(ROUTE_AUTO_DAILY_CAP).toBe(40)
    expect(ROUTE_DAILY_CAP).toBe(50)
    expect(ROUTE_AUTO_RESERVE).toBe(10)
  })

  it('롤백 플래그 — 항목별 기본값(voiceHaptic 만 기본 OFF · headingDisplacement 기본 ON)', () => {
    for (const f of [
      'adaptiveSketch', 'urgentSketch', 'unifiedScheduler', 'fastLocationFallback', 'autoHeadingFusion',
      'compassPrompt', 'unifiedNavView', 'adaptiveTurnDistance', 'freshnessUI', 'autoRerouteDefault',
      'localRejoinHint', 'arrivalV2', 'quickDestinationSwitch',
    ] as const) {
      expect(DEFAULT_FEATURE_FLAGS[f], f).toBe(true)
    }
    expect(DEFAULT_FEATURE_FLAGS.voiceHaptic).toBe(false)
    expect(DEFAULT_FEATURE_FLAGS.headingDisplacement).toBe(true)
  })
})

// =========================================================================== ② RenderScheduler
describe('v1.0.0 ② RenderScheduler — 3초 티어 · 긴급 약도 예산 · 공통 예산 · 적체 폴백', () => {
  it('기본 간격 — fast 600 · dial 1,500 · sketch 3,000 · move 5m · rotate 15° · maxWait 6,000', () => {
    const s = new RenderScheduler()
    expect(s.intervals.fastMs).toBe(600)
    expect(s.intervals.dialMs).toBe(1500)
    expect(s.intervals.sketchMs).toBe(3000)
    expect(s.intervals.sketchMoveM).toBe(5)
    expect(s.intervals.sketchRotateDeg).toBe(15)
    expect(s.intervals.sketchMaxWaitMs).toBe(6000)
    expect(s.intervals.urgentSketchMs).toBe(1500)
    expect(s.intervals.congestedSketchMs).toBe(5000)
  })

  it('롤백 값 덮어쓰기 — sketchMs 5000 · move 10 · maxWait 15000', () => {
    const s = new RenderScheduler({ sketchMs: 5000, sketchMoveM: 10, sketchMaxWaitMs: 15_000 })
    s.markSketchSent(1000)
    expect(s.sketchDue(5999)).toBe(false)
    expect(s.sketchDue(6000)).toBe(true)
  })

  it('긴급 약도 — 1,500ms 하한 · 버스트 1장(20,736B) · 분당 2장(41,472B) · 전환 예산과 분리', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(0)
    expect(s.sketchUrgentDue(1499)).toBe(false)
    expect(s.sketchUrgentDue(1500)).toBe(true)
    expect(s.sketchUrgentBudgetRemaining(0)).toBe(URGENT_SKETCH_BURST)
    // 1장 긴급 전송(예약 티어 3,000ms 보다 먼저) → 긴급 예산만 소모 · 전환 예산은 그대로
    s.markSketchSent(1500, true, 'urgent')
    expect(s.sketchUrgentBytesLastMinute(1500)).toBe(SKETCH_IMAGE_BYTES)
    expect(s.sketchUrgentBudgetRemaining(1500)).toBe(URGENT_SKETCH_BURST - SKETCH_IMAGE_BYTES)
    expect(s.sketchSwitchBytesLastMinute(1500)).toBe(0)
    expect(s.sketchSwitchBudgetRemaining(1500)).toBe(SKETCH_IMAGE_BYTES * 2)
    // 버스트가 비어 다음 긴급 1장은 약 30초(20,736B ÷ 691.2B/s) 뒤
    expect(s.sketchUrgentReady(2000)).toBe(false)
    expect(s.sketchUrgentBudgetOk(1500 + 29_000)).toBe(false)
    expect(s.sketchUrgentBudgetOk(1500 + 30_100)).toBe(true)
    // 예약 티어(3,000ms)가 지난 전송은 긴급 표시여도 예산을 쓰지 않는다
    s.reset()
    s.markSketchSent(0)
    s.markSketchSent(3000, true, 'urgent')
    expect(s.sketchUrgentBytesLastMinute(3000)).toBe(0)
  })

  it('탭 전환 전용 예산(300ms · 2회 버스트)은 긴급 약도 예산과 섞이지 않는다', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(0)
    s.markSketchSent(1000, true, 'switch')
    expect(s.sketchSwitchBytesLastMinute(1000)).toBe(SKETCH_IMAGE_BYTES)
    expect(s.sketchUrgentBytesLastMinute(1000)).toBe(0)
    expect(s.sketchUrgentBudgetRemaining(1000)).toBe(URGENT_SKETCH_BURST)
  })

  it('공통 이미지 예산 — 분당 550KB 상한: 넘으면 막고, 60초 창이 지나면 다시 연다', () => {
    const b = new SharedImageBudget(SHARED_IMAGE_BUDGET_PER_MIN_BYTES)
    expect(b.canSend(SKETCH_IMAGE_BYTES, 0)).toBe(true)
    // 약도 27장(27×20,736 = 559,872B ≤ 563,200B)까지 — 28장째가 상한 초과
    for (let i = 0; i < 27; i++) {
      expect(b.canSend(SKETCH_IMAGE_BYTES, i * 1000), `sketch ${i}`).toBe(true)
      b.record(SKETCH_IMAGE_BYTES, i * 1000)
    }
    expect(b.bytesLastMinute(26_000)).toBe(27 * SKETCH_IMAGE_BYTES)
    expect(b.canSend(SKETCH_IMAGE_BYTES, 26_000)).toBe(false) // 28장째는 상한 초과
    expect(b.waitMs(SKETCH_IMAGE_BYTES, 26_000)).toBeGreaterThan(0)
    // 60초가 지나 가장 오래된 기록이 빠지면 다시 허용
    expect(b.canSend(SKETCH_IMAGE_BYTES, 60_001)).toBe(true)
  })

  it('공통 예산은 scheduler.sharedImageOk 로 판정 · unifiedScheduler=false 면 무시', () => {
    const s = new RenderScheduler()
    expect(s.sharedImageOk(SHARED_IMAGE_BUDGET_PER_MIN_BYTES + 1, 0)).toBe(false)
    expect(s.sharedImageOk(SKETCH_IMAGE_BYTES, 0)).toBe(true)
    for (let i = 0; i < 27; i++) s.markDialSent(i * 100, true)
    expect(s.sharedImageBytesLastMinute(26 * 100)).toBeGreaterThan(0)
    const off = new RenderScheduler({}, { sharedBudget: false })
    expect(off.sharedImageOk(SHARED_IMAGE_BUDGET_PER_MIN_BYTES * 10, 0)).toBe(true)
    // 긴급 약도도 공통 예산을 통과해야 한다
    expect(off.sharedImageOk(SKETCH_IMAGE_BYTES, 0)).toBe(true)
  })

  it('BLE 적체 — 긴급 약도를 끄고 약도 간격을 5,000ms 로 폴백', () => {
    const s = new RenderScheduler()
    s.reset()
    s.markSketchSent(0)
    expect(s.sketchIntervalMs()).toBe(3000)
    expect(s.sketchUrgentDue(1500)).toBe(true)
    s.setCongested(true)
    expect(s.sketchIntervalMs()).toBe(5000)
    expect(s.sketchUrgentDue(1500)).toBe(false)
    expect(s.sketchUrgentReady(1500)).toBe(false)
    expect(s.sketchDue(2999)).toBe(false)
    expect(s.sketchDue(4999)).toBe(false)
    expect(s.sketchDue(5000)).toBe(true)
    expect(s.sketchWaitMs(2000)).toBe(3000)
    s.setCongested(false)
    expect(s.sketchIntervalMs()).toBe(3000)
    expect(s.sketchUrgentDue(1500)).toBe(true)
  })
})

// =========================================================================== ③ 단계형 회전 카운트다운
describe('v1.0.0 ③ adaptiveTurnDistance — 단계형 회전 카운트다운', () => {
  it('단계 — ≥100m 10m · 30~100m 5m · 10~30m 2m · <10m 1m', () => {
    expect(nextTurnStepM(250, 'good')).toBe(10)
    expect(nextTurnStepM(100, 'good')).toBe(10)
    expect(nextTurnStepM(99, 'good')).toBe(5)
    expect(nextTurnStepM(30, 'good')).toBe(5)
    expect(nextTurnStepM(29, 'good')).toBe(2)
    expect(nextTurnStepM(10, 'good')).toBe(2)
    expect(nextTurnStepM(9, 'good')).toBe(1)
    expect(nextTurnStepM(2, 'good')).toBe(1)
  })

  it('정확도 불량(poor·hold·unknown·stale)은 보수적 반올림(10m/5m)', () => {
    for (const q of ['poor', 'hold', 'unknown', 'stale'] as const) {
      expect(nextTurnStepM(250, q), q).toBe(10)
      expect(nextTurnStepM(120, q), q).toBe(10)
      expect(nextTurnStepM(70, q), q).toBe(5)
      expect(nextTurnStepM(12, q), q).toBe(5)
      expect(nextTurnStepM(3, q), q).toBe(5)
    }
  })

  it('NavigationEngine — 표시 다음 회전 거리가 단계형으로 양자화된다', () => {
    const good = { lat: BASE.lat, lon: BASE.lon, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const at = (stepM: number, remainingM = 200): TrackerState => ({
      hasFix: true, alongM: 0, remainingM, totalM: 500, crossTrackM: 0, offRoute: false, offRouteForMs: 0,
      arrived: false, near: false, segIndex: 0, t: 0, snapped: { lat: BASE.lat, lon: BASE.lon },
      nextStepIndex: 1, nextStep: null, nextManeuver: 'right', distanceToNextStepM: stepM, etaSec: 60,
    })
    const eng = new NavigationEngine()
    eng.resetTrip('route')
    const show = (stepM: number, nowMs: number, est = good) =>
      eng.updateRoute({ est, state: at(stepM), directDistanceM: 80, headingDeg: 90, nowMs, routeRevision: 1 }).displayedNextTurnM
    expect(show(168, 1000)).toBe(170) // 100m+ → 10m
    expect(show(68, 4000)).toBe(70) // 30~100m → 5m
    expect(show(24, 7000)).toBe(24) // 10~30m → 2m
    expect(show(7, 10_000)).toBe(7) // <10m → 1m
    const poor = { ...good, accuracy: 40, quality: 'poor' as const, approx: true }
    const eng2 = new NavigationEngine()
    eng2.resetTrip('route')
    const s2 = eng2.updateRoute({ est: poor, state: at(24), directDistanceM: 80, headingDeg: 90, nowMs: 1000, routeRevision: 1 })
    expect(s2.displayedNextTurnM).toBe(25) // poor → 5m 보수 반올림
  })
})

// =========================================================================== ④ maneuver — 곧/여기서 5개 국어 · 2 fix 일관성
describe('v1.0.0 ④ maneuver — `곧 ○○` · `여기서 ○○` 5개 국어 · 2 fix 일관성', () => {
  it("soonWord('right') 5개 국어 — 곧 우회전 / Turn right soon / まもなく右折 / 即将右转 / 即將右轉", () => {
    expect(soonWord('right', 'ko')).toBe('곧 우회전')
    expect(soonWord('right', 'en')).toBe('Turn right soon')
    expect(soonWord('right', 'ja')).toBe('まもなく右折')
    expect(soonWord('right', 'zh-Hans')).toBe('即将右转')
    expect(soonWord('right', 'zh-Hant')).toBe('即將右轉')
    expect(soonWord('left', 'ko')).toBe('곧 좌회전')
    expect(soonWord('uturn', 'en')).toBe('U-turn soon')
  })

  it("hereWord('right') 5개 국어 — 여기서 우회전 / Right here / ここで右折 / 在此右转 / 在此右轉", () => {
    expect(hereWord('right', 'ko')).toBe('여기서 우회전')
    expect(hereWord('right', 'en')).toBe('Right here')
    expect(hereWord('right', 'ja')).toBe('ここで右折')
    expect(hereWord('right', 'zh-Hans')).toBe('在此右转')
    expect(hereWord('right', 'zh-Hant')).toBe('在此右轉')
  })

  it('approachParts — 30m 이하 `곧`, 35m 거리 문구(단계형), here `여기서 ○○`', () => {
    expect(approachParts('right', 30, 'ko')).toEqual({ dir: '우회전', dist: '곧' })
    expect(approachParts('right', 35, 'ko')).toEqual({ dir: '우회전', dist: '35m 후' })
    expect(approachParts('right', 14, 'ko')).toEqual({ dir: '우회전', dist: '곧' })
    expect(approachParts('right', 3, 'ko', 'here')).toEqual({ dir: '여기서 우회전', dist: '' })
    expect(formatTurnDistance(35)).toBe('35m')
    expect(formatTurnDistance(24)).toBe('24m')
    expect(formatTurnDistance(7)).toBe('7m')
  })

  it('`여기서` 2 fix 일관성 — 첫 fix imminent · 두 번째 fix here · 정확도 25m 초과는 here 아님', () => {
    const good = { lat: BASE.lat, lon: BASE.lon, accuracy: 8, quality: 'good' as const, motion: 'moving' as const, seq: 1, accepted: true, approx: false, outlierRejected: false, alpha: 0.7, movedM: 3 }
    const st = (d: number): TrackerState => ({
      hasFix: true, alongM: 45, remainingM: 30, totalM: 78, crossTrackM: 0, offRoute: false, offRouteForMs: 0,
      arrived: false, near: false, segIndex: 0, t: 0, snapped: { lat: BASE.lat, lon: BASE.lon },
      nextStepIndex: 1, nextStep: null, nextManeuver: 'right', distanceToNextStepM: d, etaSec: 20,
    })
    const eng = new NavigationEngine()
    eng.resetTrip('route')
    const a = eng.updateRoute({ est: good, state: st(4), directDistanceM: 30, headingDeg: 90, nowMs: 1000, routeRevision: 1 })
    expect(a.maneuverPhase).toBe('imminent') // 1 fix — 아직 here 아님
    const b = eng.updateRoute({ est: good, state: st(4), directDistanceM: 30, headingDeg: 90, nowMs: 1500, routeRevision: 1 })
    expect(b.maneuverPhase).toBe('here')
    // 정확도 20m(fair 아님→low) 이지만 25m 이하 + good/fair 아님 → 신뢰 조건은 good/fair 만
    const acc30 = { ...good, accuracy: 30, quality: 'low' as const }
    const eng2 = new NavigationEngine()
    eng2.resetTrip('route')
    for (let i = 0; i < 3; i++) {
      const s = eng2.updateRoute({ est: acc30, state: st(4), directDistanceM: 30, headingDeg: 90, nowMs: 1000 + i * 500, routeRevision: 1 })
      expect(s.maneuverPhase).not.toBe('here')
    }
    // 정확도 20m 인 good(fair 보다 낮은 품질이면 여전히 good/fair 조건이 먼저) — good + acc 20 → 2 fix 뒤 here
    const acc20good = { ...good, accuracy: 20 }
    const eng3 = new NavigationEngine()
    eng3.resetTrip('route')
    eng3.updateRoute({ est: acc20good, state: st(4), directDistanceM: 30, headingDeg: 90, nowMs: 1000, routeRevision: 1 })
    const c = eng3.updateRoute({ est: acc20good, state: st(4), directDistanceM: 30, headingDeg: 90, nowMs: 1500, routeRevision: 1 })
    expect(c.maneuverPhase).toBe('here')
  })
})

// =========================================================================== ⑤ arrivalV2
describe('v1.0.0 ⑤ arrivalV2 — 30m 근처 · 15m 입구 확인 · 확인 후 도착 · 정확도 불량 확인 중', () => {
  it('40m approach → 30m near → 15m entrance → 연속 2 fix arrived', () => {
    const a = new ArrivalStateMachine({ v2: true })
    expect(a.update({ directM: 40, accuracyM: 8, nowMs: 1 })).toBe('approach')
    expect(a.update({ directM: 30, accuracyM: 8, nowMs: 2 })).toBe('near')
    expect(a.update({ directM: 16, accuracyM: 8, nowMs: 3 })).toBe('near')
    expect(a.update({ directM: 15, accuracyM: 8, nowMs: 4 })).toBe('entrance')
    expect(a.update({ directM: 14, accuracyM: 8, nowMs: 5 })).toBe('arrived')
  })

  it('정확도 불량(40m)은 10m 에 있어도 자동 도착 없음 — `checking` 유지, 사용자 확인(confirm)만 도착', () => {
    const a = new ArrivalStateMachine({ v2: true })
    for (let i = 0; i < 6; i++) expect(a.update({ directM: 10, accuracyM: 40, nowMs: i })).toBe('checking')
    expect(a.phase).toBe('checking')
    expect(a.confirm()).toBe('arrived')
    expect(a.update({ directM: 10, accuracyM: 40, nowMs: 10 })).toBe('arrived')
    // 32m 넘게 멀어지면 해제
    expect(a.update({ directM: 33, accuracyM: 8, nowMs: 11 })).toBe('approach')
  })

  it('accuracy 미제공(unknown)은 연속 4 fix 확인 전까지 checking (자동 arrived 금지)', () => {
    const a = new ArrivalStateMachine({ v2: true })
    expect(a.update({ directM: 10, accuracyM: null, nowMs: 1 })).toBe('checking')
    expect(a.update({ directM: 10, accuracyM: null, nowMs: 2 })).toBe('checking')
    expect(a.update({ directM: 10, accuracyM: null, nowMs: 3 })).toBe('checking')
    expect(a.update({ directM: 10, accuracyM: null, nowMs: 4 })).toBe('arrived')
  })

  it('v2=false(롤백) — v0.7.1 상태 머신 그대로: 18m·정확도 5m 2 fix → arrived', () => {
    const a = new ArrivalStateMachine({ v2: false })
    expect(a.update({ directM: 18, accuracyM: 5, nowMs: 1 })).toBe('near')
    expect(a.update({ directM: 18, accuracyM: 5, nowMs: 2 })).toBe('arrived')
    expect(a.update({ directM: 25, accuracyM: 5, nowMs: 3 })).toBe('arrived')
    expect(a.update({ directM: 33, accuracyM: 5, nowMs: 4 })).toBe('approach')
  })
})

// =========================================================================== ⑥ AutoRerouteGuard v1.0.0
describe('v1.0.0 ⑥ AutoRerouteGuard — max(35m, 2×acc) · HOLD 금지 · 동시 1건 · 일일 40/50 예약', () => {
  const base = {
    nowMs: 0, tripEpoch: 1, enabled: true, routeActive: true, arrived: false, offRoute: true,
    offRouteDistanceM: 60, trustedFix: true, paused: false, locating: false, managerCooldown: false,
  }

  it('정확도 보정 게이트 max(35m, 2×acc) — acc 25m → 50m 미만은 이탈 게이트 미달', () => {
    const g = new AutoRerouteGuard()
    expect(g.distanceGateM(10)).toBe(35)
    expect(g.distanceGateM(25)).toBe(50)
    expect(g.distanceGateM(40)).toBe(80)
    expect(g.evaluate({ ...base, accuracyM: 25, offRouteDistanceM: 45 })).toBe('idle')
    expect(g.evaluate({ ...base, accuracyM: 25, offRouteDistanceM: 50, nowMs: 0 })).toBe('hold')
    expect(g.evaluate({ ...base, accuracyM: 25, offRouteDistanceM: 50, nowMs: 10_000 })).toBe('eligible')
  })

  it('35m 이상 · 10초 연속 → eligible · noteAttempt 뒤 30초 쿨다운', () => {
    const g = new AutoRerouteGuard()
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 34 })).toBe('idle')
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 35, nowMs: 0 })).toBe('hold')
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 36, nowMs: 9_999 })).toBe('hold')
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 36, nowMs: 10_000 })).toBe('eligible')
    g.noteAttempt(10_000)
    // hardSince 초기화 뒤 10초가 지나면(25,000ms) 쿨다운 판정 — 30초(40,000ms) 전까지
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 36, nowMs: 15_000 })).toBe('hold')
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 36, nowMs: 25_000 })).toBe('cooldown')
    expect(g.evaluate({ ...base, accuracyM: 8, offRouteDistanceM: 36, nowMs: 40_001 })).toBe('eligible')
  })

  it('방향 HOLD 중에는 자동 재탐색 금지(heading_hold) · 동시 1건(in_flight)', () => {
    const g = new AutoRerouteGuard()
    expect(g.evaluate({ ...base, accuracyM: 8, headingHold: true, nowMs: 0 })).toBe('heading_hold')
    expect(g.evaluate({ ...base, accuracyM: 8, inFlight: true, nowMs: 0 })).toBe('in_flight')
    expect(g.evaluate({ ...base, accuracyM: 8, nowMs: 0 })).toBe('hold') // 조건을 채우면 정상 hold
  })

  it('일일 상한 50회 중 자동은 40회까지만 — 39회는 eligible · 40회면 daily_limit(명시 요청 10회 예약)', () => {
    const g = new AutoRerouteGuard()
    expect(g.evaluate({ ...base, accuracyM: 8, nowMs: 0, dailyCount: 39, dailyCap: 50 })).toBe('hold')
    expect(g.evaluate({ ...base, accuracyM: 8, nowMs: 10_000, dailyCount: 39, dailyCap: 50 })).toBe('eligible')
    expect(g.evaluate({ ...base, accuracyM: 8, nowMs: 0, dailyCount: 40, dailyCap: 50 })).toBe('daily_limit')
    expect(g.evaluate({ ...base, accuracyM: 8, nowMs: 0, dailyCount: 45, dailyCap: 50 })).toBe('daily_limit')
  })

  it('자동 재탐색 기본 ON 설정 — 미저장 시 true · 명시 0 이면 false · 롤백(autoRerouteDefault=false)이면 OFF', async () => {
    const store = new RoutingSettingsStore(createMemoryRoutingStorage())
    await store.load()
    expect(store.autoReroute).toBe(true)
    expect(store.autoRerouteExplicit).toBe(false)
    await store.setAutoReroute(false)
    expect(store.autoReroute).toBe(false)
    expect(store.autoRerouteExplicit).toBe(true)
    const legacy = new RoutingSettingsStore(createMemoryRoutingStorage(), { autoRerouteDefault: false })
    await legacy.load()
    expect(legacy.autoReroute).toBe(false)
  })
})

// =========================================================================== ⑦ 로컬 복귀 방향
describe('v1.0.0 ⑦ localRejoinHint — 경로 선분 투영 · 8방향 화살표(API 0회)', () => {
  it('상대 각도 → 8방향 화살표 글리프', () => {
    expect(REJOIN_ARROWS).toEqual(['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'])
    expect(rejoinArrowGlyph(0)).toBe('↑')
    expect(rejoinArrowGlyph(45)).toBe('↗')
    expect(rejoinArrowGlyph(90)).toBe('→')
    expect(rejoinArrowGlyph(135)).toBe('↘')
    expect(rejoinArrowGlyph(180)).toBe('↓')
    expect(rejoinArrowGlyph(225)).toBe('↙')
    expect(rejoinArrowGlyph(270)).toBe('←')
    expect(rejoinArrowGlyph(315)).toBe('↖')
    expect(rejoinArrowGlyph(359)).toBe('↑')
  })

  it('경로(동쪽 직선) 남쪽 40m 이탈 — 진행 방향(동) 기준 복귀 방향은 왼쪽(←, 북쪽), 북쪽 기준이면 ↑', () => {
    const pts = [
      { lat: BASE.lat, lon: BASE.lon },
      { lat: BASE.lat, lon: BASE.lon + 100 * LON_PER_M },
    ]
    // 경로 위 50m 지점의 남쪽 40m
    const cur = { lat: BASE.lat - 40 * LAT_PER_M, lon: BASE.lon + 50 * LON_PER_M }
    const h = computeRejoinHint(cur, pts, null, { anchorAlongM: 50, headingDeg: 90 })!
    expect(h).not.toBeNull()
    // 경로는 북쪽(0°) — 동쪽을 보고 있으면 북쪽은 왼쪽 90°(←)
    expect(h.bearingDeg < 20 || h.bearingDeg > 340).toBe(true)
    expect(h.arrow).toBe('←')
    expect(h.distanceM).toBeGreaterThan(38)
    expect(h.distanceM).toBeLessThan(42)
    expect(h.crossTrackM).toBeGreaterThan(38)
    // 같은 위치 · 북쪽 기준(heading 없음) → 절대 방위(북) = ↑
    expect(computeRejoinHint(cur, pts, null, { anchorAlongM: 50, headingDeg: null })!.arrow).toBe('↑')
    // 남쪽을 보고 있으면(180°) 북쪽은 뒤 → ↓
    expect(computeRejoinHint(cur, pts, null, { anchorAlongM: 50, headingDeg: 180 })!.arrow).toBe('↓')
  })

  it('최근 구간 우선 — 먼 평행 구간이 아니라 진행 지점 주변의 경로점으로 투영한다', () => {
    // 동 100m → 북 40m → 서 100m (평행 구간이 40m 위)
    const P0 = { lat: BASE.lat, lon: BASE.lon }
    const P1 = { lat: BASE.lat, lon: BASE.lon + 100 * LON_PER_M }
    const P2 = { lat: BASE.lat + 40 * LAT_PER_M, lon: BASE.lon + 100 * LON_PER_M }
    const P3 = { lat: BASE.lat + 40 * LAT_PER_M, lon: BASE.lon }
    const cur = { lat: BASE.lat, lon: BASE.lon + 50 * LON_PER_M }
    // 진행 지점(anchor 50m)이 첫 구간이면 위(북) 평행 구간은 창 밖 → 첫 구간이 최단
    const h = computeRejoinHint(cur, [P0, P1, P2, P3], null, { anchorAlongM: 50, headingDeg: 90 })!
    expect(h.crossTrackM).toBeLessThan(1)
    // 이탈한 경우 — 남쪽 30m → 경로(북)는 동쪽을 보는 기준 왼쪽(←), 거리 ≈30m(먼 평행 구간 10m 아님)
    const off = { lat: BASE.lat - 30 * LAT_PER_M, lon: BASE.lon + 50 * LON_PER_M }
    const h2 = computeRejoinHint(off, [P0, P1, P2, P3], null, { anchorAlongM: 50, headingDeg: 90 })!
    expect(h2.arrow).toBe('←')
    expect(h2.distanceM).toBeGreaterThan(25)
    expect(h2.distanceM).toBeLessThan(35)
  })

  it('빈 경로·잘못된 좌표는 null', () => {
    expect(computeRejoinHint({ lat: BASE.lat, lon: BASE.lon }, [], null)).toBeNull()
    expect(computeRejoinHint({ lat: NaN, lon: BASE.lon }, [{ lat: BASE.lat, lon: BASE.lon }], null)).toBeNull()
  })

  it('이탈 배너 5개 국어 문구 — `경로 이탈 · 복귀 방향으로`', () => {
    expect(t('ko', 'routeBannerRejoin', { dist: '45m', arrow: '↘' })).toBe('경로 이탈 45m · 복귀 방향으로 ↘')
    expect(t('en', 'routeBannerRejoin', { dist: '45m', arrow: '↘' })).toBe('Off route 45m · Head back ↘')
    expect(t('ja', 'routeBannerRejoin', { dist: '45m', arrow: '↘' })).toBe('経路逸脱 45m · 戻る方向へ ↘')
    expect(t('zh-Hans', 'routeBannerRejoin', { dist: '45m', arrow: '↘' })).toBe('偏离路线 45m · 返回方向 ↘')
    expect(t('zh-Hant', 'routeBannerRejoin', { dist: '45m', arrow: '↘' })).toBe('偏離路線 45m · 返回方向 ↘')
  })
})

// =========================================================================== ⑧ quickDestinationSwitch 후보 순위
describe('v1.0.0 ⑧ quickDestinationSwitch — 캐시 후보 순위(순수 · 자동 전환 없음)', () => {
  const cur = { lat: BASE.lat, lon: BASE.lon }
  const place = (id: string, eastM: number, name = id) => ({ id, name, lat: BASE.lat, lon: BASE.lon + eastM * LON_PER_M })

  it('현재 목적지(120m)보다 25m 이상 가까운 후보만 가까운 순으로 · 현재 목적지는 제외', () => {
    const places = [place('cur', 120), place('a', 60), place('b', 95), place('c', 99), place('d', 130), place('e', 30)]
    const out = rankQuickSwitchCandidates(cur, 'cur', 120, places)
    // 95m → saved 25 (>=25 포함), 99m → saved 21 제외, 130m 제외
    expect(out.map((c) => c.id)).toEqual(['e', 'a', 'b'])
    expect(out[0].distanceM).toBeCloseTo(30, 0)
    expect(out[0].savedM).toBeCloseTo(90, 0)
  })

  it('최대 3개 · minGain 옵션 · 이름 없는 후보는 name null', () => {
    const places = [place('a', 10, null as never), place('b', 20), place('c', 30), place('d', 40), place('e', 50)]
    expect(rankQuickSwitchCandidates(cur, 'cur', 120, places).length).toBe(3)
    expect(rankQuickSwitchCandidates(cur, 'cur', 120, places, { minGainM: 100 }).map((c) => c.id)).toEqual(['a', 'b'])
    expect(rankQuickSwitchCandidates(cur, 'cur', 120, places)[0].name).toBeNull()
  })

  it('후보 없음 · 잘못된 입력은 빈 배열(자동으로 바꾸지 않는다)', () => {
    expect(rankQuickSwitchCandidates(cur, 'cur', 120, [place('a', 110)])).toEqual([])
    expect(rankQuickSwitchCandidates(cur, 'cur', 120, [place('cur', 120)])).toEqual([])
    expect(rankQuickSwitchCandidates(cur, 'cur', NaN, [place('a', 10)])).toEqual([])
  })
})

// =========================================================================== ⑨ compassPrompt
describe('v1.0.0 ⑨ compassPrompt — Android deviceorientationabsolute 지원 기기에서만 1회', () => {
  it('지원 판정 — Android 절대 방향 이벤트 있음(true) · iOS requestPermission 있음(false) · 미지원 false', () => {
    expect(isAbsoluteCompassSupported({ DeviceOrientationEvent: function DO() {}, ondeviceorientationabsolute: null })).toBe(true)
    expect(isAbsoluteCompassSupported({ DeviceOrientationEvent: { requestPermission: async () => 'granted' } as never })).toBe(false)
    expect(isAbsoluteCompassSupported({ DeviceOrientationEvent: function DO() {} })).toBe(false)
    expect(isAbsoluteCompassSupported({})).toBe(false)
    expect(isAbsoluteCompassSupported(null)).toBe(false)
  })

  it('1회 조건 — 플래그 ON · 지원 · 미동의 · 안 보여 줌일 때만', () => {
    const base = { flagOn: true, supported: true, compassEnabled: false, alreadyShown: false }
    expect(shouldShowCompassPrompt(base)).toBe(true)
    expect(shouldShowCompassPrompt({ ...base, flagOn: false })).toBe(false)
    expect(shouldShowCompassPrompt({ ...base, supported: false })).toBe(false)
    expect(shouldShowCompassPrompt({ ...base, compassEnabled: true })).toBe(false)
    expect(shouldShowCompassPrompt({ ...base, alreadyShown: true })).toBe(false)
  })

  it('카드 문구 5개 국어', () => {
    for (const l of SUPPORTED_LANGUAGES) {
      for (const k of ['compassPromptTitle', 'compassPromptSub', 'compassPromptHint', 'cardActionCompass'] as const) {
        expect(t(l, k).trim().length, `${l}.${k}`).toBeGreaterThan(0)
      }
    }
    expect(t('ko', 'compassPromptSub')).toBe('제자리에서 돌 때도 방향을 알려 드릴게요')
  })
})

// =========================================================================== ⑩ freshnessUI
describe('v1.0.0 ⑩ freshnessUI — 위치 신선도 문구', () => {
  it('v2 — 3~5s `위치 갱신 중` · 5~10s `GPS 지연 · N초 전` · 10s+ `위치 신호 대기` · 회복 `위치 갱신 완료`', () => {
    expect(freshnessStatusText('ko', 'live', { ageMs: 1000 })).toBeNull()
    expect(freshnessStatusText('ko', 'delay', { ageMs: 3500 })).toBe('위치 갱신 중')
    expect(freshnessStatusText('ko', 'checking', { ageMs: 6000 })).toBe('GPS 지연 · 6초 전')
    expect(freshnessStatusText('ko', 'checking', { ageMs: 9400 })).toBe('GPS 지연 · 9초 전')
    expect(freshnessStatusText('ko', 'locating', { ageMs: 12_000 })).toBe('위치 신호 대기')
    expect(freshnessStatusText('ko', 'recovered', { ageMs: 500 })).toBe('위치 갱신 완료')
  })

  it('v2=false(롤백) — v0.7.1 문구 그대로', () => {
    expect(freshnessStatusText('ko', 'delay', { v2: false })).toBe('위치 갱신 지연')
    expect(freshnessStatusText('ko', 'checking', { v2: false })).toBe('위치 확인 중')
    expect(freshnessStatusText('ko', 'locating', { v2: false })).toBe('위치 보정 중')
    expect(freshnessStatusText('ko', 'recovered', { v2: false })).toBe('위치 복구')
  })

  it('5개 국어 모두 비어 있지 않다', () => {
    for (const l of SUPPORTED_LANGUAGES) {
      for (const h of ['delay', 'checking', 'locating', 'recovered'] as const) {
        expect(freshnessStatusText(l, h, { ageMs: 6000 })!.trim().length, `${l}.${h}`).toBeGreaterThan(0)
      }
    }
    expect(freshnessStatusText('en', 'checking', { ageMs: 6000 })).toBe('GPS delay · 6s ago')
  })
})

// =========================================================================== ⑫ unifiedNavView · 메뉴 확장
import { resolveMoveInteraction, type MoveInteractionInput } from '../src/glasses/move-interaction.ts'
describe('v1.0.0 ⑫ unifiedNavView — 기본 약도 상시(map) · 방향 카드는 탭 보조 · closer/near 메뉴', () => {
  const base: MoveInteractionInput = {
    pageEpoch: 1, interactionEpoch: 2, routeActive: true, routeStatus: 'active', arrived: false, offRoute: false,
    autoLimitReached: false, routingAvailable: true, viewMode: 'map', fallbackKind: null,
  }
  it('기본 보기 모드는 map(약도 상시) · 탭 = 보기 전환(방향 카드는 보조) 계약 유지', () => {
    const m = resolveMoveInteraction(base)
    expect(m.viewMode).toBe('map')
    expect(m.tapAction).toBe('toggleView')
    expect(m.hintKey).toBe('hintMoveRoute')
    expect(m.doubleTapAction).toBe('back')
    expect(m.menuActions.map((e) => e.action)).toEqual(['back', 'reroute', 'toDirect', 'refresh'])
  })
  it('closer/near 가 있을 때만 `더 가까운 화장실` · `도착 확인` 메뉴 항목이 끼어든다', () => {
    const m = resolveMoveInteraction({ ...base, closer: true, near: true })
    expect(m.menuActions.map((e) => e.action)).toEqual(['back', 'reroute', 'confirmArrival', 'switchCloser', 'toDirect', 'refresh'])
    expect(m.menuActions.map((e) => e.labelKey)).toEqual(['menuBack', 'menuReroute', 'menuArriveConfirm', 'menuSwitchCloser', 'menuToDirect', 'menuRefreshLocation'])
    // 직선 화면도 같은 규칙
    const s = resolveMoveInteraction({ ...base, routeActive: false, routeStatus: 'idle', closer: true, near: false })
    expect(s.menuActions.map((e) => e.action)).toEqual(['back', 'startRoute', 'switchCloser', 'refreshDirect'])
    expect(s.tapAction).toBe('startRoute') // 탭 계약은 그대로
  })
})

// =========================================================================== ⑪ voiceHaptic
describe('v1.0.0 ⑪ voiceHaptic — 탐지 · 기본 OFF · 5개 국어 · 상태 전이 1회', () => {
  it('기본 OFF — DEFAULT_FEATURE_FLAGS.voiceHaptic === false · 컨트롤러는 아무것도 하지 않는다', () => {
    expect(DEFAULT_FEATURE_FLAGS.voiceHaptic).toBe(false)
    let spoken = 0
    let vibrated = 0
    const env = {
      speechSynthesis: { speak: () => { spoken++ } },
      SpeechSynthesisUtterance: class { text: string; lang?: string; constructor(t: string) { this.text = t } },
      navigator: { vibrate: () => { vibrated++; return true } },
    }
    const v = new VoiceHapticController({ enabled: false, env: env as never, getLang: () => 'ko' })
    expect(v.capabilities()).toEqual({ speech: true, vibrate: true })
    expect(v.active).toBe(false)
    const r = v.emit('turnHere', 'right')
    expect(r).toEqual({ spoken: false, vibrated: false, skipped: 'disabled' })
    expect(spoken).toBe(0)
    expect(vibrated).toBe(0)
  })

  it('기능 탐지 — speechSynthesis · navigator.vibrate 유무만 본다(호출 없음)', () => {
    expect(detectVoiceHapticCapabilities({})).toEqual({ speech: false, vibrate: false })
    expect(detectVoiceHapticCapabilities({ speechSynthesis: { speak: () => {} }, SpeechSynthesisUtterance: class {} as never })).toEqual({ speech: true, vibrate: false })
    expect(detectVoiceHapticCapabilities({ navigator: { vibrate: () => true } })).toEqual({ speech: false, vibrate: true })
    expect(detectVoiceHapticCapabilities(null)).toEqual({ speech: false, vibrate: false })
  })

  it('켜면 상태 전이에서 한 번 소리·진동 — 같은 이벤트 연타는 dedupe · 매초 반복 없음', () => {
    const spoken: string[] = []
    const patterns: Array<number | number[]> = []
    let nowMs = 1000
    const env = {
      speechSynthesis: { speak: (u: { text: string }) => { spoken.push(u.text) } },
      SpeechSynthesisUtterance: class { text: string; lang?: string; constructor(t: string) { this.text = t } },
      navigator: { vibrate: (p: number | number[]) => { patterns.push(p); return true } },
    }
    const v = new VoiceHapticController({ enabled: true, env: env as never, getLang: () => 'ko', now: () => nowMs, minGapMs: 1500 })
    expect(v.active).toBe(true)
    const r1 = v.emit('turnHere', 'right')
    expect(r1).toEqual({ spoken: true, vibrated: true, skipped: null })
    expect(spoken).toEqual(['여기서 우회전하세요'])
    expect(patterns).toEqual([[120, 60, 120]])
    // 1.5초 안의 같은 이벤트는 무시(매초 반복 방지)
    nowMs += 500
    expect(v.emit('turnHere', 'right')).toEqual({ spoken: false, vibrated: false, skipped: 'dedupe' })
    expect(spoken).toHaveLength(1)
    // 다른 이벤트는 바로 나간다
    nowMs += 100
    expect(v.emit('offRoute').spoken).toBe(true)
    expect(spoken).toHaveLength(2)
    // 미지원 환경이면 unsupported
    const none = new VoiceHapticController({ enabled: true, env: {} as never })
    expect(none.emit('arriving')).toEqual({ spoken: false, vibrated: false, skipped: 'unsupported' })
  })

  it('문구 5개 국어 — 20~30m 전 · 여기서 · 이탈 · 재탐색 완료 · 근처(비어 있지 않고 서로 다르다)', () => {
    for (const ev of VOICE_HAPTIC_EVENTS) {
      const seen = new Set<string>()
      for (const l of SUPPORTED_LANGUAGES) {
        const s = voiceHapticCopy(ev, l, 'right')
        expect(s.trim().length, `${ev}.${l}`).toBeGreaterThan(0)
        seen.add(s)
      }
      expect(seen.size, `${ev} 5개 국어 구분`).toBe(5)
      expect(typeof voiceHapticVibrationPattern(ev)).not.toBe('undefined')
    }
    expect(voiceHapticCopy('turnSoon', 'ko', 'right')).toBe('잠시 후 우회전하세요')
    expect(voiceHapticCopy('turnSoon', 'en', 'right')).toBe('Turn right soon')
    expect(voiceHapticCopy('turnHere', 'en', 'left')).toBe('Turn left here')
    expect(voiceHapticCopy('offRoute', 'ko')).toBe('경로를 다시 확인합니다')
    expect(voiceHapticCopy('rerouted', 'ko')).toBe('새로운 경로로 안내합니다')
    expect(voiceHapticCopy('arriving', 'ko')).toBe('화장실 근처입니다')
  })
})
