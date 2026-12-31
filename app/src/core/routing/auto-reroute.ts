/**
 * 옵트인 자동 재탐색 안전장치(3중) — v0.8.0.
 *
 * 자동 재탐색은 기본 OFF(설정 `자동 재탐색` 토글)다. 켜져 있고 BYOK 키·동의가 있을 때만 동작하며,
 * 아래 3중 안전장치를 모두 통과한 순간에만 1회 자동 요청을 허용한다:
 *   ① 이탈 조건 강화: 경로 밖 35m 이상 · 10초 연속 + 정지/실내(>50m) 아님 + 유효한 신뢰 fix
 *   ② 최소 30초 쿨다운: 직전 자동 재탐색 시도로부터 30초 이내 재호출 금지
 *   ③ 이동당 최대 3회 상한: tripEpoch 기준 자동 횟수가 3회에 도달하면 자동 호출을 멈추고 반자동 배너로 강등
 *
 * 순수 상태 기계다(네트워크·타이머 없음). 안경 플러그인이 fix 마다 evaluate() 를 부르고,
 * 'eligible' 일 때만 noteAttempt() 뒤 실제 요청을 보낸다. 기본 OFF 상태에서는 evaluate() 가
 * 'disabled' 만 돌려주므로 이 모듈이 API 호출을 만들 수 없다.
 */
import {
  ROUTE_AUTO_ACC_FACTOR,
  ROUTE_AUTO_COOLDOWN_MS,
  ROUTE_AUTO_DAILY_CAP,
  ROUTE_AUTO_MAX_PER_TRIP,
  ROUTE_AUTO_OFFROUTE_HOLD_MS,
  ROUTE_AUTO_OFFROUTE_M,
  ROUTE_DAILY_CAP,
} from '../../config.ts'

export type AutoRerouteVerdict =
  /** 설정 OFF 또는 BYOK 키·동의·경로 모드가 아님 — 자동 호출 절대 금지 */
  | 'disabled'
  /** 자동 조건이 아님(이탈 아님 · max(35m, 2×acc) 미만 · 정지/실내/위치 보정 중 · 신뢰 fix 아님) */
  | 'idle'
  /** 35m 이상 이탈이 시작됐지만 10초 연속을 채우지 못함 */
  | 'hold'
  /** v1.0.0 — 방향 HOLD 중(나침반·방위 유지 상태)에는 자동 재탐색 금지 */
  | 'heading_hold'
  /** v1.0.0 — 이미 재탐색 요청이 진행 중(동시 1건) */
  | 'in_flight'
  /** 직전 자동 시도로부터 30초 쿨다운 중 */
  | 'cooldown'
  /** 이동당 3회 상한 도달 — 반자동(탭=재탐색) 배너로 강등 */
  | 'limit'
  /** v1.0.0 — 일일 상한 50회 중 자동 40회에 도달(나머지 10회는 명시 요청 예약) */
  | 'daily_limit'
  /** 지금 자동 재탐색 1회를 보내도 된다 */
  | 'eligible'

export interface AutoRerouteGuardInput {
  nowMs: number
  tripEpoch: number
  /** 설정 `자동 재탐색` ON && routingAvailable() (모드 key · 동의 · 키) */
  enabled: boolean
  /** 이동 화면 · 활성 경로 · 요청 중 아님 · 도착 아님 */
  routeActive: boolean
  arrived: boolean
  offRoute: boolean
  offRouteDistanceM: number
  /** 유효한 신뢰 fix(good/fair ≤ 15m) */
  trustedFix: boolean
  paused: boolean
  locating: boolean
  /** v0.8.0 — 라우팅 관리자의 최소 간격(30초) 쿨다운이 아직 남아 있음 — 자동 시도를 낭비하지 않는다 */
  managerCooldown?: boolean
  /** v1.0.0 — 현재 fix 정확도(m) — 게이트는 max(35m, 2×accuracy) */
  accuracyM?: number | null
  /** v1.0.0 — 방향 엔진이 HOLD 상태(위치 동결·중간 회전 추정) */
  headingHold?: boolean
  /** v1.0.0 — 재탐색 요청이 이미 진행 중(동시 1건 제한) */
  inFlight?: boolean
  /** v1.0.0 — 오늘 사용한 일일 호출 수(명시 요청 포함)와 상한 */
  dailyCount?: number
  dailyCap?: number
  /** v1.0.0 — 자동 재탐색이 쓸 수 있는 일일 상한(기본 40 · 나머지는 명시 요청 예약) */
  dailyAutoCap?: number
}

export interface AutoRerouteGuardOpts {
  hardDistanceM?: number
  hardHoldMs?: number
  cooldownMs?: number
  maxPerTrip?: number
  accFactor?: number
  dailyAutoCap?: number
}

export class AutoRerouteGuard {
  private hardM: number
  private holdMs: number
  private cooldownMs: number
  private maxPerTrip: number
  private accFactor: number
  private dailyAutoCap: number
  private tripEpoch = -1
  private hardSince: number | null = null
  private attempts = 0
  private lastAttemptAt: number | null = null

  constructor(opts: AutoRerouteGuardOpts = {}) {
    this.hardM = opts.hardDistanceM ?? ROUTE_AUTO_OFFROUTE_M
    this.holdMs = opts.hardHoldMs ?? ROUTE_AUTO_OFFROUTE_HOLD_MS
    this.cooldownMs = opts.cooldownMs ?? ROUTE_AUTO_COOLDOWN_MS
    this.maxPerTrip = Math.max(1, opts.maxPerTrip ?? ROUTE_AUTO_MAX_PER_TRIP)
    this.accFactor = opts.accFactor ?? ROUTE_AUTO_ACC_FACTOR
    this.dailyAutoCap = opts.dailyAutoCap ?? ROUTE_AUTO_DAILY_CAP
  }

  /** 이번 이동(tripEpoch)에서 자동 재탐색을 시도한 횟수 */
  get autoCount(): number {
    return this.attempts
  }

  get lastAttempt(): number | null {
    return this.lastAttemptAt
  }

  /** 이동당 상한 도달 — 자동 호출을 멈추고 반자동 배너(`자동 재탐색 3회 완료 · 탭=재탐색`)로 강등 */
  get limitReached(): boolean {
    return this.attempts >= this.maxPerTrip
  }

  /** v1.0.0 — 정확도 보정 거리 게이트: max(35m, 2×accuracy) */
  distanceGateM(accuracyM?: number | null): number {
    const acc = typeof accuracyM === 'number' && Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 0
    return Math.max(this.hardM, this.accFactor * acc)
  }

  /** 새 이동(tripEpoch 변경) — 자동 횟수·연속 타이머 초기화. 쿨다운 기준 시각은 유지한다 */
  syncTrip(tripEpoch: number): void {
    if (tripEpoch === this.tripEpoch) return
    this.tripEpoch = tripEpoch
    this.attempts = 0
    this.hardSince = null
  }

  evaluate(inp: AutoRerouteGuardInput): AutoRerouteVerdict {
    this.syncTrip(inp.tripEpoch)
    if (!inp.enabled || !inp.routeActive || inp.arrived) {
      this.hardSince = null
      return 'disabled'
    }
    const gateM = this.distanceGateM(inp.accuracyM)
    const hardOff = inp.offRoute && Number.isFinite(inp.offRouteDistanceM) && inp.offRouteDistanceM >= gateM
    if (!hardOff || !inp.trustedFix || inp.paused || inp.locating) {
      this.hardSince = null
      return 'idle'
    }
    // v1.0.0 — 방향 HOLD 중에는 자동 재탐색 금지
    if (inp.headingHold === true) {
      this.hardSince = null
      return 'heading_hold'
    }
    // v1.0.0 — 동시 1건 제한
    if (inp.inFlight === true) return 'in_flight'
    if (this.limitReached) {
      this.hardSince = null
      return 'limit'
    }
    // v1.0.0 — 일일 한도 예약: 명시 요청 몫 10회를 남기고 자동은 40회에서 멈춘다
    const dailyCap = inp.dailyCap ?? ROUTE_DAILY_CAP
    const autoCap = Math.min(inp.dailyAutoCap ?? this.dailyAutoCap, dailyCap)
    if (typeof inp.dailyCount === 'number' && inp.dailyCount >= autoCap) {
      this.hardSince = null
      return 'daily_limit'
    }
    if (this.hardSince == null) this.hardSince = inp.nowMs
    if (inp.nowMs - this.hardSince < this.holdMs) return 'hold'
    if (inp.managerCooldown === true) return 'cooldown'
    if (this.lastAttemptAt != null && inp.nowMs - this.lastAttemptAt < this.cooldownMs) return 'cooldown'
    return 'eligible'
  }

  /** 실제 자동 요청을 보낸 직후 호출 — 횟수 +1 · 쿨다운 기준 시각 · 연속 타이머 초기화 */
  noteAttempt(nowMs: number): void {
    this.attempts++
    this.lastAttemptAt = nowMs
    this.hardSince = null
  }

  /** 테스트·이동 종료용 초기화 */
  reset(): void {
    this.hardSince = null
    this.attempts = 0
    this.lastAttemptAt = null
    this.tripEpoch = -1
  }
}
