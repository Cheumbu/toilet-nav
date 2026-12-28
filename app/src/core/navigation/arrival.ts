/**
 * 도착 상태 머신 — v0.7.0 (직선·경로 공통) → v0.7.1 F-02 안전 정책
 *
 *  - 진입: 목적지 직선거리 ≤ 20m + **정확도 양호(있고 ≤25m)** + 경로 모드면 경로 남은 거리도 32m 이내
 *          + 연속 2 fix 일치(ARRIVE_CONFIRM_FIXES) → arrived.
 *  - accuracy 미제공(unknown, null)은 정확도 양호로 보지 않는다: 도착은 **추가 일관성 확인**
 *    (연속 4 fix, ARRIVE_UNKNOWN_CONFIRM_FIXES)을 요구하고, 그 전에는 최대 `near`(곧 도착 · 주변 확인)로 제한한다.
 *  - 해제: 직선거리 > 32m (또는 경로 남은 거리 > 32m) → approach (히스테리시스로 경계 왕복 방지).
 *  - near:   직선거리 ≤ 30m 또는 (직선거리 ≤ 20m && 경로 남은 ≤ 32m) 또는
 *            (정확도 양호 ≤ 15m 이고 직선거리 − accuracy ≤ 20m).
 *            v0.7.1: 65m · 정확도 50m → `65 − 50 = 15 ≤ 20` 역설 제거 — 정확도가 나쁠 때는 감산하지 않는다.
 */
import {
  ARRIVE_ACC_MAX_M,
  ARRIVE_CONFIRM_FIXES,
  ARRIVE_ENTER_M,
  ARRIVE_EXIT_M,
  ARRIVE_NEAR_M,
  ARRIVE_NEAR_SUBTRACT_MAX_ACC_M,
  ARRIVE_UNKNOWN_CONFIRM_FIXES,
} from '../../config.ts'

export type ArrivalPhase = 'approach' | 'near' | 'arrived'

export interface ArrivalInput {
  /** 목적지까지 직선거리(m) */
  directM: number
  /** fix accuracy(m) — 미제공(null)이면 unknown: 양호로 보지 않고 추가 확인을 요구한다 */
  accuracyM: number | null
  /** 경로 모드: 경로 남은 거리(m). 직선 모드면 null */
  routeRemainingM?: number | null
  nowMs?: number
}

export class ArrivalStateMachine {
  private _phase: ArrivalPhase = 'approach'
  private enterRun = 0

  get phase(): ArrivalPhase {
    return this._phase
  }

  reset(): void {
    this._phase = 'approach'
    this.enterRun = 0
  }

  update(input: ArrivalInput): ArrivalPhase {
    const d = input.directM
    if (!Number.isFinite(d)) {
      this.enterRun = 0
      this._phase = 'approach'
      return this._phase
    }
    const acc = input.accuracyM
    const unknown = acc == null
    const accOk = !unknown && acc <= ARRIVE_ACC_MAX_M
    const routeRem = input.routeRemainingM ?? null

    if (this._phase === 'arrived') {
      const released = d > ARRIVE_EXIT_M || (routeRem != null && routeRem > ARRIVE_EXIT_M)
      if (released) {
        this._phase = 'approach'
        this.enterRun = 0
        return this.classify(d, acc, routeRem)
      }
      return 'arrived'
    }

    const routeNearOk = routeRem == null || routeRem <= ARRIVE_EXIT_M
    const inside = d <= ARRIVE_ENTER_M && accOk && routeNearOk
    if (inside) {
      this.enterRun++
      if (this.enterRun >= ARRIVE_CONFIRM_FIXES) {
        this._phase = 'arrived'
        return 'arrived'
      }
    } else {
      // accuracy 미제공(unknown): 확인 불가 → 추가 일관성 확인(연속 4 fix)을 요구하고, 확인되면 arrived 수준으로 인정한다.
      // 확인 전에는 near 로만 표시한다("확인할 수 없다면 주변 확인 수준으로 제한").
      if (unknown && d <= ARRIVE_ENTER_M && routeNearOk) {
        this.enterRun++
        if (this.enterRun >= ARRIVE_UNKNOWN_CONFIRM_FIXES) {
          this._phase = 'arrived'
          return 'arrived'
        }
      } else {
        this.enterRun = 0
      }
    }
    this._phase = this.classify(d, acc, routeRem)
    return this._phase
  }

  private classify(d: number, acc: number | null, routeRem: number | null): ArrivalPhase {
    if (routeRem != null) {
      if (routeRem <= ARRIVE_NEAR_M) return 'near'
      if (d <= ARRIVE_ENTER_M && routeRem <= ARRIVE_EXIT_M) return 'near'
      return 'approach'
    }
    if (d <= ARRIVE_ENTER_M) return 'near'
    if (d <= ARRIVE_NEAR_M) return 'near'
    // 정확도가 양호(≤15m)일 때만 감산을 허용한다 — 나쁜 정확도/미제공으로 더 먼 거리가 near 가 되는 역설 제거
    if (acc != null && acc > 0 && acc <= ARRIVE_NEAR_SUBTRACT_MAX_ACC_M && d - acc <= ARRIVE_ENTER_M) return 'near'
    return 'approach'
  }
}
