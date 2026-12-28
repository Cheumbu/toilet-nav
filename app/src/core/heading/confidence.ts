/**
 * heading 신뢰도 — v0.8.1.
 *
 *  소스 신뢰도 = 정확도 품질(accuracy) × 이동 근거(motion/speed).
 *  - accuracy 미제공(null)은 unknown — 0m 로 가정하지 않는다(보수적 0.5).
 *  - poor/hold 품질은 0.3 이하.
 *  - 정지 확정 중 관측은 0.3 배 — 방향 근거가 아니다.
 *  - `HEADING_RELIABLE_CONFIDENCE`(0.65) 이상만 급회전 스냅·RECOVERING 일관 복구에 쓴다.
 *    <0.65 의 ≥45° 급점프는 이상치로 버리고 기존 방향을 유지한다.
 */
import { HEADING_ACC_TRUST_M, HEADING_RELIABLE_CONFIDENCE } from '../../config.ts'
import type { HeadingMotion, HeadingQuality } from './types.ts'

export interface HeadingConfidenceInput {
  accuracy?: number | null
  quality?: HeadingQuality | null
  motion?: HeadingMotion | null
  speed?: number | null
}

/** 정확도(m) → 기본 신뢰도 */
export function accuracyConfidence(accuracy?: number | null): number {
  if (accuracy == null || !Number.isFinite(accuracy) || accuracy <= 0) return 0.5
  if (accuracy <= 8) return 0.95
  if (accuracy <= 15) return 0.8
  if (accuracy <= 25) return 0.5
  if (accuracy <= 50) return 0.3
  return 0.1
}

/** fix 1건의 heading 신뢰도(0..1) */
export function headingConfidence(input: HeadingConfidenceInput): number {
  const q = input.quality
  let base: number
  if (q === 'hold') base = 0.1
  else if (q === 'poor') base = 0.3
  else if (q === 'low') base = 0.5
  else if (q === 'good' || q === 'fair') base = accuracyConfidence(input.accuracy ?? (q === 'good' ? 5 : 10))
  else base = accuracyConfidence(input.accuracy)

  const motion = input.motion ?? 'unknown'
  let motionFactor: number
  if (motion === 'stationary') motionFactor = 0.3
  else if (motion === 'moving') motionFactor = 1
  else motionFactor = 0.85

  const speed = input.speed
  let speedFactor = 1
  if (speed != null && Number.isFinite(speed)) {
    if (speed < 0.3) speedFactor = 0.3
    else if (speed < 0.7) speedFactor = 0.6
  }
  const c = base * motionFactor * speedFactor
  return Math.max(0, Math.min(1, c))
}

/** 신뢰 fix 인가 — confidence ≥0.65 이고 accuracy 가 좋음/fair(≤15m) 또는 미제공 */
export function isReliableHeading(confidence: number, accuracy?: number | null): boolean {
  if (!(confidence >= HEADING_RELIABLE_CONFIDENCE)) return false
  if (accuracy == null || !Number.isFinite(accuracy) || accuracy <= 0) return true
  return accuracy <= HEADING_ACC_TRUST_M
}
