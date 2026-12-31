/**
 * 도착 상태 머신 — v0.7.0 (직선·경로 공통) → v0.7.1 F-02 안전 정책 → v1.0.0 arrivalV2
 *
 * v0.7.1 (arrivalV2=false 롤백 경로)
 *  - 진입: 목적지 직선거리 ≤ 20m + 정확도 양호(≤25m) + 경로 모드면 경로 남은 거리도 32m 이내 + 연속 2 fix → arrived.
 *  - accuracy 미제공(unknown)은 추가 일관성 확인(연속 4 fix)을 요구한다.
 *  - 해제: 직선거리 > 32m (또는 경로 남은 거리 > 32m) → approach.
 *
 * v1.0.0 (§4-1 #12 arrivalV2) — "GPS 반경만으로 자동 종료하지 않는다":
 *  - 30m 이내 → `near` (`화장실 근처`)
 *  - 15m 이내 + 정확도 양호(≤25m) → `entrance` (`입구를 확인하세요`)
 *  - `entrance` 에서 연속 2 fix 일치 또는 사용자 확인(confirm()) → `arrived` (`도착 · 주변 확인`)
 *  - 정확도 불량(acc > 25m, 미제공 unknown) 30m 이내 → `checking` (`목적지 근처 · 위치 확인 중`)
 *      · unknown 은 연속 4 fix 가 쌓이면 도착으로 인정한다(v0.7.1 F-02 유지)
 *      · poor(acc > 25m)는 자동 도착 없음 — 사용자 확인만 도착으로 받는다
 *  - 해제: 직선거리 > 32m (또는 경로 남은 거리 > 32m) → approach (히스테리시스)
 */
import {
  ARRIVE_ACC_MAX_M,
  ARRIVE_CHECKING_ACC_M,
  ARRIVE_CONFIRM_FIXES,
  ARRIVE_ENTER_M,
  ARRIVE_ENTRANCE_M,
  ARRIVE_EXIT_M,
  ARRIVE_NEAR_M,
  ARRIVE_NEAR_SUBTRACT_MAX_ACC_M,
  ARRIVE_NEAR_V2_M,
  ARRIVE_UNKNOWN_CONFIRM_FIXES,
  ARRIVE_V2_CONFIRM_FIXES,
} from '../../config.ts'

export type ArrivalPhase = 'approach' | 'near' | 'entrance' | 'checking' | 'arrived'

export interface ArrivalInput {
  /** 목적지까지 직선거리(m) */
  directM: number
  /** fix accuracy(m) — 미제공(null)이면 unknown: 양호로 보지 않고 추가 확인을 요구한다 */
  accuracyM: number | null
  /** 경로 모드: 경로 남은 거리(m). 직선 모드면 null */
  routeRemainingM?: number | null
  nowMs?: number
}

export interface ArrivalOpts {
  /** v1.0.0 — arrivalV2 규칙. false 면 v0.7.1 상태 머신 그대로 */
  v2?: boolean
}

export class ArrivalStateMachine {
  private _phase: ArrivalPhase = 'approach'
  private enterRun = 0
  private readonly v2: boolean

  constructor(opts: ArrivalOpts = {}) {
    this.v2 = opts.v2 === true
  }

  get phase(): ArrivalPhase {
    return this._phase
  }

  /** v1.0.0 — 사용자 확인(`도착 확인`) — 위치 정확도와 무관하게 도착으로 확정한다 */
  confirm(): ArrivalPhase {
    this._phase = 'arrived'
    this.enterRun = 0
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
        return this.v2 ? this.classifyV2(d, acc, routeRem) : this.classify(d, acc, routeRem)
      }
      return 'arrived'
    }

    if (this.v2) return this.updateV2(d, acc, unknown, accOk, routeRem)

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

  private updateV2(d: number, acc: number | null, unknown: boolean, accOk: boolean, routeRem: number | null): ArrivalPhase {
    const routeNearOk = routeRem == null || routeRem <= ARRIVE_EXIT_M
    // 15m 이내 · 정확도 양호 → 입구 확인 단계(연속 2 fix 또는 사용자 확인 후 도착)
    if (d <= ARRIVE_ENTRANCE_M && accOk && routeNearOk) {
      this.enterRun++
      if (this.enterRun >= ARRIVE_V2_CONFIRM_FIXES) {
        this._phase = 'arrived'
        return 'arrived'
      }
      this._phase = 'entrance'
      return this._phase
    }
    // accuracy 미제공(unknown): 확인 불가 → 추가 일관성 확인(연속 4 fix)을 도착으로 인정한다(v0.7.1 F-02 유지)
    if (unknown && d <= ARRIVE_ENTRANCE_M && routeNearOk) {
      this.enterRun++
      if (this.enterRun >= ARRIVE_UNKNOWN_CONFIRM_FIXES) {
        this._phase = 'arrived'
        return 'arrived'
      }
      this._phase = 'checking'
      return this._phase
    }
    this.enterRun = 0
    this._phase = this.classifyV2(d, acc, routeRem)
    return this._phase
  }

  private classifyV2(d: number, acc: number | null, routeRem: number | null): ArrivalPhase {
    const accOk = acc != null && acc <= ARRIVE_CHECKING_ACC_M
    if (routeRem != null) {
      if (routeRem <= ARRIVE_NEAR_V2_M) return accOk ? 'near' : 'checking'
      if (d <= ARRIVE_ENTRANCE_M && routeRem <= ARRIVE_EXIT_M) return accOk ? 'near' : 'checking'
      return 'approach'
    }
    if (d <= ARRIVE_NEAR_V2_M) return accOk ? 'near' : 'checking'
    // 정확도가 양호(≤15m)일 때만 감산을 허용한다 — 나쁜 정확도로 더 먼 거리가 near 가 되는 역설 제거
    if (acc != null && acc > 0 && acc <= ARRIVE_NEAR_SUBTRACT_MAX_ACC_M && d - acc <= ARRIVE_ENTER_M) {
      return acc <= ARRIVE_CHECKING_ACC_M ? 'near' : 'checking'
    }
    return 'approach'
  }

  /** v0.7.1 규칙(롤백 경로) */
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
