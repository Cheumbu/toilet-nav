/**
 * 도착 상태 머신 — v0.7.0 (직선·경로 공통)
 *
 *  - 진입: 목적지 직선거리 ≤ 20m + 정확도 양호(≤25m 또는 미제공) + 경로 모드면 경로 남은 거리도 32m 이내
 *          + 연속 2 fix 일치(ARRIVE_CONFIRM_FIXES) → arrived.
 *  - 해제: 직선거리 > 32m (또는 경로 남은 거리 > 32m) → approach (히스테리시스로 경계 왕복 방지).
 *  - near:   직선거리 ≤ 30m 또는 (직선거리 - accuracy ≤ 20m).
 * 경계에서 왔다 갔다 해도 arrived 가 유지되도록 진입(20m)과 해제(32m) 기준을 분리한다.
 */
import { ARRIVE_ACC_MAX_M, ARRIVE_CONFIRM_FIXES, ARRIVE_ENTER_M, ARRIVE_EXIT_M } from '../../config.ts'

export type ArrivalPhase = 'approach' | 'near' | 'arrived'

export interface ArrivalInput {
  /** 목적지까지 직선거리(m) */
  directM: number
  /** fix accuracy(m) — 미제공(null)이면 양호로 보지 않지만 차단하지도 않는다(기존 동작 호환) */
  accuracyM: number | null
  /** 경로 모드: 경로 남은 거리(m). 직선 모드면 null */
  routeRemainingM?: number | null
  nowMs?: number
}

const NEAR_M = 30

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
    const accOk = acc == null || acc <= ARRIVE_ACC_MAX_M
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
      this.enterRun = 0
    }
    this._phase = this.classify(d, acc, routeRem)
    return this._phase
  }

  private classify(d: number, acc: number | null, routeRem: number | null): ArrivalPhase {
    if (routeRem != null) {
      if (routeRem <= NEAR_M) return 'near'
      if (d <= ARRIVE_ENTER_M && routeRem <= ARRIVE_EXIT_M) return 'near'
      return 'approach'
    }
    if (d <= ARRIVE_ENTER_M) return 'near'
    if (d <= NEAR_M) return 'near'
    if (acc != null && acc > 0 && d - acc <= ARRIVE_ENTER_M) return 'near'
    return 'approach'
  }
}
