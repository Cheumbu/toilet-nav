/**
 * Turn-detector — v0.8.1 급회전 2-fix 스냅.
 *
 *  - 오차 ≥45° 인 **신뢰** 관측이 2개 일치(확산 ≤20° · 5초 내)하면 그 평균으로 즉시 스냅(α=1).
 *    → 90° 모퉁이를 2 fix(1Hz 약 2초 · 걷기 2~3걸음) 안에 따라잡는다.
 *  - |δ| ≥ 165°(180° 유턴)는 첫 관측에서 임의의 중간 방향을 만들지 않는다(방향 유지, pending).
 *    두 번째 관측이 같은 방향(확산 ≤20°)이면 스냅 — 정확히 180° 반대에서도 고착 0.
 *  - 45° 이상이면 무조건 스냅하지 않는다(단일 이상치·골목 다중경로 차단은 confidence 게이트가 맡는다).
 */
import { HEADING_TURN_MAX_AGE_MS, HEADING_TURN_SPREAD_MAX_DEG } from '../../config.ts'
import { circularWeightedMean, shortestAngle } from './circular-math.ts'

export interface TurnCandidateInfo {
  readonly firstDeg: number
  readonly firstAtMs: number
  readonly reversal: boolean
}

export class TurnDetector {
  private firstDeg: number | null = null
  private firstAtMs = 0
  private reversal = false

  reset(): void {
    this.firstDeg = null
    this.firstAtMs = 0
    this.reversal = false
  }

  get pending(): TurnCandidateInfo | null {
    if (this.firstDeg == null) return null
    return { firstDeg: this.firstDeg, firstAtMs: this.firstAtMs, reversal: this.reversal }
  }

  /** 대기 후보가 있고 새 관측이 (확산 ≤20° · 5초 내) 일치하는가 */
  matches(angleDeg: number, nowMs: number): boolean {
    if (this.firstDeg == null) return false
    if (nowMs - this.firstAtMs > HEADING_TURN_MAX_AGE_MS) return false
    return Math.abs(shortestAngle(angleDeg - this.firstDeg)) <= HEADING_TURN_SPREAD_MAX_DEG
  }

  /**
   * 관측 1건을 넣는다.
   *  - 일치하는 두 번째 관측이면 스냅할 각도(두 관측 평균)를 돌려주고 후보를 비운다.
   *  - 아니면 이 관측으로 후보를 (다시) 세운다.
   */
  observe(
    angleDeg: number,
    nowMs: number,
    opts: { reversal?: boolean } = {},
  ): { snapDeg: number | null; reversal: boolean } {
    if (this.matches(angleDeg, nowMs)) {
      const mean = circularWeightedMean([
        { deg: this.firstDeg as number, weight: 1 },
        { deg: angleDeg, weight: 1 },
      ])
      const rev = this.reversal
      this.reset()
      return { snapDeg: mean ?? angleDeg, reversal: rev }
    }
    this.firstDeg = angleDeg
    this.firstAtMs = nowMs
    this.reversal = opts.reversal === true
    return { snapDeg: null, reversal: this.reversal }
  }
}
