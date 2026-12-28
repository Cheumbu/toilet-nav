/**
 * v0.9.0 — 폰 나침반 융합 (축소안 A: 정지·저속 + 손에 든 폰).
 *
 *  회의 REPORT §4·§5 의 축소안 A 만 구현한다.
 *  ① 자세(손에 든 폰) 게이트: 화면 켜짐(`screenVisible`) + 허용 기울기(beta 8~82° · |gamma| ≤ 40°)가
 *     COMPASS_POSE_HOLD_MS(3초) 유지돼야 `handheld`. 화면 꺼짐·백그라운드·극단 기울기(주머니/가방/책상)는
 *     **즉시** handheld 해제 → `w_cmp = 0` (사용자에게 알리지 않는 조용한 GPS fallback).
 *  ② 상황별 가중치(축소안 A):
 *       STOPPED(정지 확정) → w_cmp = 0.80 · w_gps = 0.00  (나침반 단독)
 *       SLOW(0.3 ≤ speed < 0.7 m/s) → w_cmp = 0.65 · w_gps = 0.25 (원형 가중 평균, R ≥ 0.65 만)
 *       그 밖(빠른 보행 등) → w_cmp = 0 (GNSS 우위 유지 — B안은 향후 확장)
 *  ③ 신선도: 마지막 유효 관측 후 0.5초까지 1 · 2초에 0 으로 선형 감쇠.
 *  ④ 자기 간섭·발산 차단: GPS course 와 나침반이 `|gps − compass| > 45°` 로 3연속 어긋나면
 *     w_cmp = 0 + COMPASS_COOLDOWN_MS(20초) 쿨다운. 8자 교정 안내는 폰 화면에서만(`calibrationHint`).
 *  ⑤ 순수 TS — SDK·타이머·DOM 무관. 모든 시간은 인자로 받는다(테스트 가능).
 *
 *  이 모듈은 어떤 값을 저장·전송하지 않는다(센서값은 메모리에서만 계산).
 */
import {
  COMPASS_BETA_MAX_DEG,
  COMPASS_BETA_MIN_DEG,
  COMPASS_CALIBRATION_HINT_MS,
  COMPASS_COOLDOWN_MS,
  COMPASS_DIVERGENCE_COUNT,
  COMPASS_DIVERGENCE_DEG,
  COMPASS_FRESH_FULL_MS,
  COMPASS_FRESH_ZERO_MS,
  COMPASS_GAMMA_MAX_DEG,
  COMPASS_POSE_HOLD_MS,
  COMPASS_R_MIN,
  COMPASS_SLOW_SPEED_MAX_MPS,
  COMPASS_SLOW_SPEED_MIN_MPS,
  COMPASS_W_GPS_SLOW,
  COMPASS_W_SLOW,
  COMPASS_W_STOPPED,
} from '../../config.ts'
import { circularWeightedMean, shortestAngle, wrap360 } from './circular-math.ts'

export type CompassPoseState = 'unknown' | 'handheld'
export type CompassSituation = 'off' | 'stopped' | 'slow' | 'fast'
export type CompassObservationSource = 'compass' | 'fused'

/** 나침반 어댑터가 넘기는 최신 샘플(화면 방향 보정·스무딩된 절대 방위) */
export interface CompassFusionSample {
  /** 화면 보정된 절대 방위(도, 0=북) — wrap360(360 − alpha + screenOrientationAngle) */
  headingDeg: number
  betaDeg: number | null
  gammaDeg: number | null
  /** 샘플 시각(ms epoch) — 신선도 판정용 */
  atMs: number
}

export interface CompassFusionInput {
  /** 사용자 opt-in ∧ release flag ∧ 센서 가동 */
  enabled: boolean
  /** 화면 가시(visible). false(꺼짐/백그라운드)면 즉시 handheld 해제 */
  screenVisible: boolean
  sample: CompassFusionSample | null
  /** 원시 GNSS course(읽기만 — 절대 수정하지 않는다) */
  gpsHeadingDeg: number | null
  /** GNSS course 를 비교 가능한 신뢰 관측으로 볼 수 있는가(정확도 good/fair · 이동 중) */
  gpsReliable: boolean
  motion: 'moving' | 'stationary' | 'unknown'
  speedMps: number | null
  nowMs: number
}

export interface CompassEngineObservation {
  headingDeg: number
  confidence: number
  source: CompassObservationSource
}

export interface CompassFusionResult {
  situation: CompassSituation
  pose: CompassPoseState
  handheld: boolean
  /** 0..1 신선도 */
  fresh: number
  /** 유효 가중치 w_cmp (0..0.80) */
  weightCompass: number
  /** 유효 가중치 w_gps (0..0.25) */
  weightGps: number
  /** 두 소스를 함께 쓸 때의 원형 일관성 R (한 소스면 null) */
  resultantR: number | null
  source: CompassObservationSource | null
  /** HeadingEngine 에 넘길 관측(없으면 null — 엔진은 기존 GNSS 상태 유지) */
  engineObservation: CompassEngineObservation | null
  /** 간섭 쿨다운 중인가 */
  interference: boolean
  cooldownRemainingMs: number
  /** 폰 화면에서만 표시하는 8자 교정 안내 표시 여부 */
  calibrationHint: boolean
  /** 켜져 있는데 손에 든 폰이 아니라서 GPS 로 조용히 폴백 중인가 */
  poseFallback: boolean
}

/** 신선도 계수 — 0.5초까지 1 · 2초에 0 (선형 감쇠) */
export function compassFreshFactor(ageMs: number): number {
  if (!Number.isFinite(ageMs)) return 0
  if (ageMs < 0) return ageMs >= -COMPASS_FRESH_FULL_MS ? 1 : 0
  if (ageMs <= COMPASS_FRESH_FULL_MS) return 1
  if (ageMs >= COMPASS_FRESH_ZERO_MS) return 0
  return (COMPASS_FRESH_ZERO_MS - ageMs) / (COMPASS_FRESH_ZERO_MS - COMPASS_FRESH_FULL_MS)
}

/** alpha(도) → 북쪽 기준 헤딩(도): wrap360(360 − alpha + screenOrientationAngle) */
export function compassHeadingFromAlpha(alphaDeg: number, screenOrientationAngleDeg: number | null | undefined): number {
  const angle = typeof screenOrientationAngleDeg === 'number' && Number.isFinite(screenOrientationAngleDeg) ? screenOrientationAngleDeg : 0
  return wrap360(360 - alphaDeg + angle)
}

/** 손에 든 폰으로 볼 수 있는 기울기인가 — beta 8~82° 이고 |gamma| ≤ 40° (실기기 손 파지 15~19°·γ 2~4° 포함) */
export function isHandheldTilt(betaDeg: number | null | undefined, gammaDeg: number | null | undefined): boolean {
  if (typeof betaDeg !== 'number' || !Number.isFinite(betaDeg)) return false
  if (betaDeg < COMPASS_BETA_MIN_DEG || betaDeg > COMPASS_BETA_MAX_DEG) return false
  if (typeof gammaDeg !== 'number' || !Number.isFinite(gammaDeg)) return false
  return Math.abs(gammaDeg) <= COMPASS_GAMMA_MAX_DEG
}

export interface CompassFusionCounters {
  /** 간섭 쿨다운 진입 횟수(누적) */
  cooldownEntries: number
  /** 자세 fallback(손에 든 폰 아님) 에피소드 횟수(누적) */
  poseFallbacks: number
}

const EMPTY_RESULT: CompassFusionResult = Object.freeze({
  situation: 'off',
  pose: 'unknown',
  handheld: false,
  fresh: 0,
  weightCompass: 0,
  weightGps: 0,
  resultantR: null,
  source: null,
  engineObservation: null,
  interference: false,
  cooldownRemainingMs: 0,
  calibrationHint: false,
  poseFallback: false,
})

export class CompassFusion {
  private pose: CompassPoseState = 'unknown'
  private handSince: number | null = null
  private cooldownUntil = -Infinity
  private calibrationUntil = -Infinity
  private divergeCount = 0
  private fallbackEpisode = false
  private _counters: CompassFusionCounters = { cooldownEntries: 0, poseFallbacks: 0 }

  get counters(): CompassFusionCounters {
    return { ...this._counters }
  }

  get poseState(): CompassPoseState {
    return this.pose
  }

  get cooldownUntilMs(): number | null {
    return Number.isFinite(this.cooldownUntil) ? this.cooldownUntil : null
  }

  /** 폰 화면에서만 보여 줄 8자 교정 안내가 지금 유효한가 */
  calibrationHintAt(nowMs: number): boolean {
    return nowMs < this.calibrationUntil
  }

  /** 토글 OFF·리셋 — 자세·발산·쿨다운 상태를 모두 비운다(누적 카운터는 유지) */
  reset(): void {
    this.pose = 'unknown'
    this.handSince = null
    this.cooldownUntil = -Infinity
    this.calibrationUntil = -Infinity
    this.divergeCount = 0
    this.fallbackEpisode = false
  }

  private baseResult(input: CompassFusionInput, nowMs: number, situation: CompassSituation, fresh: number): CompassFusionResult {
    const interference = nowMs < this.cooldownUntil
    return {
      ...EMPTY_RESULT,
      situation,
      pose: this.pose,
      handheld: this.pose === 'handheld',
      fresh,
      interference,
      cooldownRemainingMs: interference ? Math.max(0, this.cooldownUntil - nowMs) : 0,
      calibrationHint: this.calibrationHintAt(nowMs),
    }
  }

  /**
   * 센서 샘플·위치 fix·가시성 변화가 있을 때 4 Hz 이하로 부른다.
   * 순수 계산 — 반환값이 `engineObservation` 이면 플러그인이 `HeadingEngine.updateCompass()` 로 넘긴다.
   */
  update(input: CompassFusionInput, nowMs: number = input.nowMs): CompassFusionResult {
    const sample = input.sample
    const fresh = input.enabled && sample != null && Number.isFinite(sample.headingDeg) ? compassFreshFactor(nowMs - sample.atMs) : 0

    // ── ① 상황 분류
    let situation: CompassSituation = 'off'
    if (input.enabled) {
      if (input.motion === 'stationary') situation = 'stopped'
      else if (
        input.speedMps != null &&
        Number.isFinite(input.speedMps) &&
        input.speedMps >= COMPASS_SLOW_SPEED_MIN_MPS &&
        input.speedMps < COMPASS_SLOW_SPEED_MAX_MPS
      ) {
        situation = 'slow'
      } else situation = 'fast'
    }

    // ── ② 자세 게이트 (진입 3초 히스테리시스 · 이탈 즉시)
    if (!input.enabled || !input.screenVisible) {
      this.handSince = null
      this.pose = 'unknown'
    } else {
      const tiltOk = sample != null && isHandheldTilt(sample.betaDeg, sample.gammaDeg)
      if (!tiltOk) {
        this.handSince = null
        this.pose = 'unknown'
      } else if (this.handSince == null) {
        this.handSince = nowMs
        this.pose = 'unknown'
      } else if (nowMs - this.handSince >= COMPASS_POSE_HOLD_MS) {
        this.pose = 'handheld'
      }
    }

    if (!input.enabled) {
      this.fallbackEpisode = false
      return this.baseResult(input, nowMs, 'off', 0)
    }
    if (situation === 'fast') {
      // 고속 보행: GNSS 우위 유지 — 나침반 관측 없음(w_cmp = 0). 자세 상태만 갱신해 둔다.
      this.fallbackEpisode = false
      return this.baseResult(input, nowMs, 'fast', fresh)
    }

    const interference = nowMs < this.cooldownUntil
    const handheld = this.pose === 'handheld'

    // ── ③ 손에 든 폰 아님 / 신선도 없음 / 쿨다운 → w_cmp = 0 (조용한 GPS fallback)
    if (!handheld || fresh <= 0 || interference) {
      if (!handheld && input.screenVisible && sample != null) {
        if (!this.fallbackEpisode) {
          this._counters.poseFallbacks++
          this.fallbackEpisode = true
        }
      } else if (handheld) {
        this.fallbackEpisode = false
      }
      const base = this.baseResult(input, nowMs, situation, fresh)
      return { ...base, poseFallback: !handheld, interference }
    }
    this.fallbackEpisode = false

    const compassHeading = wrap360(sample!.headingDeg)
    const bCmp = situation === 'stopped' ? COMPASS_W_STOPPED : COMPASS_W_SLOW
    const bGps = situation === 'slow' ? COMPASS_W_GPS_SLOW : 0
    const gpsHeading =
      typeof input.gpsHeadingDeg === 'number' && Number.isFinite(input.gpsHeadingDeg) ? wrap360(input.gpsHeadingDeg) : null
    const gpsValid = bGps > 0 && input.gpsReliable === true && gpsHeading != null

    // ── ④ 자기 간섭·발산 차단 — 비교 가능한 GPS course 가 있을 때(SLOW)만
    if (gpsValid) {
      const divergence = Math.abs(shortestAngle(gpsHeading! - compassHeading))
      if (divergence > COMPASS_DIVERGENCE_DEG) this.divergeCount++
      else this.divergeCount = 0
      if (this.divergeCount >= COMPASS_DIVERGENCE_COUNT) {
        this.cooldownUntil = nowMs + COMPASS_COOLDOWN_MS
        this.calibrationUntil = nowMs + COMPASS_CALIBRATION_HINT_MS
        this._counters.cooldownEntries++
        this.divergeCount = 0
        return {
          ...this.baseResult(input, nowMs, situation, fresh),
          poseFallback: false,
          interference: true,
          cooldownRemainingMs: COMPASS_COOLDOWN_MS,
          calibrationHint: true,
        }
      }
    } else {
      this.divergeCount = 0
    }

    // ── ⑤ 원형 가중 평균 (STOPPED: 나침반 단독 · SLOW: 나침반 0.65 + GPS 0.25)
    const wCmp = bCmp * fresh
    const wGps = gpsValid ? bGps : 0
    let fused = compassHeading
    let source: CompassObservationSource = 'compass'
    let r: number | null = null
    let confidence = 0.8
    if (wGps > 0 && gpsHeading != null) {
      const rad = Math.PI / 180
      const x = wCmp * Math.cos(compassHeading * rad) + wGps * Math.cos(gpsHeading * rad)
      const y = wCmp * Math.sin(compassHeading * rad) + wGps * Math.sin(gpsHeading * rad)
      r = Math.sqrt(x * x + y * y) / (wCmp + wGps)
      if (r >= COMPASS_R_MIN) {
        const mean = circularWeightedMean([
          { deg: compassHeading, weight: wCmp },
          { deg: gpsHeading, weight: wGps },
        ])
        fused = mean ?? wrap360((Math.atan2(y, x) * 180) / Math.PI)
        source = 'fused'
        confidence = Math.max(0.5, Math.min(1, 0.8 * r))
      } else {
        // 평균 폐기 → 우선 소스(나침반 0.65 > 0.25) 단독
        fused = compassHeading
        source = 'compass'
        confidence = 0.8
      }
    }

    return {
      situation,
      pose: this.pose,
      handheld: true,
      fresh,
      weightCompass: wCmp,
      weightGps: wGps,
      resultantR: r,
      source,
      engineObservation: { headingDeg: fused, confidence, source },
      interference: false,
      cooldownRemainingMs: 0,
      calibrationHint: false,
      poseFallback: false,
    }
  }
}
