/**
 * 적응형 heading 필터 — v0.8.1.
 *
 *  α(Δt, τ) = clamp(1 − exp(−Δt/τ), 0.10, 0.55) · Δt clamp 0.25~5.0 s
 *  τ: 직진 |δ|<15° → 2.5s · 일반 15~45° → 1.2s · 급회전 ≥45° → 0.7s
 *
 *  - α 상한 0.55 — 단일 갱신으로 45° 이상 급점프하지 않는다(급회전 확정은 turn-detector 2-fix 스냅 몫).
 *  - 신뢰도가 낮은 관측(confidence <0.65)은 α 를 0.5 배로 줄여 천천히만 반영한다.
 */
import {
  HEADING_ALPHA_MAX,
  HEADING_ALPHA_MIN,
  HEADING_DT_MAX_S,
  HEADING_DT_MIN_S,
  HEADING_TAU_SHARP_S,
  HEADING_TAU_STRAIGHT_S,
  HEADING_TAU_TURN_S,
} from '../../config.ts'

/** Δt(초) clamp 0.25~5.0 — 0 이하(테스트 고정 시계)·비유한값은 최소값으로 */
export function clampDtSec(dtSec: number): number {
  if (!Number.isFinite(dtSec)) return HEADING_DT_MIN_S
  return Math.max(HEADING_DT_MIN_S, Math.min(HEADING_DT_MAX_S, dtSec))
}

/** 각도 오차(도) → 시상수 τ(초) */
export function tauForErrorDeg(errorDeg: number): number {
  const e = Math.abs(errorDeg)
  if (!Number.isFinite(e)) return HEADING_TAU_STRAIGHT_S
  if (e < 15) return HEADING_TAU_STRAIGHT_S
  if (e < 45) return HEADING_TAU_TURN_S
  return HEADING_TAU_SHARP_S
}

/** α = clamp(1 − exp(−Δt/τ), min, max) */
export function alphaForTau(dtSec: number, tauSec: number, opts: { min?: number; max?: number } = {}): number {
  const dt = clampDtSec(dtSec)
  const tau = Number.isFinite(tauSec) && tauSec > 0 ? tauSec : HEADING_TAU_STRAIGHT_S
  const raw = 1 - Math.exp(-dt / tau)
  const min = opts.min ?? HEADING_ALPHA_MIN
  const max = opts.max ?? HEADING_ALPHA_MAX
  return Math.max(min, Math.min(max, raw))
}

/** 오차에 맞는 τ·α — confidenceFactor<1 이면 보수적으로(α 를 factor 배) */
export function adaptiveAlpha(
  dtSec: number,
  errorDeg: number,
  confidenceFactor = 1,
): { alpha: number; tauSec: number } {
  const tauSec = tauForErrorDeg(errorDeg)
  const base = alphaForTau(dtSec, tauSec)
  const f = Number.isFinite(confidenceFactor) ? Math.max(0.25, Math.min(1, confidenceFactor)) : 1
  if (f >= 1) return { alpha: base, tauSec }
  return { alpha: Math.max(0.05, base * f), tauSec }
}
