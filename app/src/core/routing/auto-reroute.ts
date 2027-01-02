/**
 * 옵트인 자동 재탐색 안전장치 — v0.8.0(v1) · v1.3.0(v2, `rerouteV2`).
 *
 * v1(기본값 · 롤백 경로): 35m·10초 · 30초 쿨다운 · 이동당 최대 3회(영구 강등) · 일일 자동 40/예약 10.
 * v2(2027-01-02 4인 회의 P0-1 결론 · `v2: true`):
 *   ① 이탈 감지: offRoute 20m 이상 · 5초 연속(정확도 보정 max(20m, 1.5×acc) · trustedFix 유지)
 *   ② headingHold 분리 — 방향 HOLD 중에도 위치 기반 자동 재탐색을 막지 않는다
 *   ③ 쿨다운 10초 + 연속 실패 백오프 10→20→40→60초 · 429(rate_limited) 시 쿼터 초기화(다음 00:00 KST)까지 'quota'
 *   ④ 이동당 3회 영구 강등 폐지 → 단기 예산 최근 60초 3회 · 최근 10분 6회 + 같은 목적지·15m 반경·같은 방위(±45°) 디듀프
 *   ⑤ 일일 자동 상한 200건(+명시 예약 50건 · 단말 하드캡 800건/일은 manager 정책)
 *   ⑥ 동시 1건(in_flight) 유지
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
  ROUTE_V2_ACC_FACTOR,
  ROUTE_V2_BACKOFF_MS,
  ROUTE_V2_COOLDOWN_MS,
  ROUTE_V2_DAILY_AUTO_CAP,
  ROUTE_V2_DAILY_CAP,
  ROUTE_V2_DAILY_RESERVE,
  ROUTE_V2_DEDUPE_HEADING_DEG,
  ROUTE_V2_DEDUPE_RADIUS_M,
  ROUTE_V2_DEDUPE_WINDOW_MS,
  ROUTE_V2_DEVIATION_HOLD_MS,
  ROUTE_V2_DEVIATION_M,
  ROUTE_V2_LONG_WINDOW_MAX,
  ROUTE_V2_LONG_WINDOW_MS,
  ROUTE_V2_OBVIOUS_M,
  ROUTE_V2_QUOTA_TZ_OFFSET_MIN,
  ROUTE_V2_SHORT_WINDOW_MAX,
  ROUTE_V2_SHORT_WINDOW_MS,
} from '../../config.ts'
import { haversineM } from '../geo.ts'

export type AutoRerouteVerdict =
  /** 설정 OFF 또는 BYOK 키·동의·경로 모드가 아님 — 자동 호출 절대 금지 */
  | 'disabled'
  /** 자동 조건이 아님(이탈 아님 · 거리 게이트 미만 · 정지/실내/위치 보정 중 · 신뢰 fix 아님) */
  | 'idle'
  /** 이탈이 시작됐지만 연속 유지 시간을 채우지 못함 */
  | 'hold'
  /** v1.0.0 — 방향 HOLD 중(v1 전용 · v2 는 위치 기반 재탐색을 막지 않는다) */
  | 'heading_hold'
  /** 이미 재탐색 요청이 진행 중(동시 1건) */
  | 'in_flight'
  /** 직전 시도로부터 쿨다운(또는 연속 실패 백오프) 중 */
  | 'cooldown'
  /** v1 전용 — 이동당 3회 상한 도달(반자동 배너로 강등) */
  | 'limit'
  /** 일일 자동 상한 도달(명시 요청 몫은 예약) */
  | 'daily_limit'
  /** v1.3.0(v2) — 단기 예산 소진(최근 60초 3회 또는 최근 10분 6회) */
  | 'budget'
  /** v1.3.0(v2) — 같은 목적지·15m 반경·같은 방위의 중복 요청(디듀프 캐시) */
  | 'duplicate'
  /** v1.3.0(v2) — 제공자 429(rate_limited) — 쿼터 초기화 시점까지 자동 재탐색 중단 */
  | 'quota'
  /** 지금 자동 재탐색 1회를 보내도 된다 */
  | 'eligible'

export interface AutoRerouteAttemptInfo {
  lat?: number | null
  lon?: number | null
  headingDeg?: number | null
  destinationId?: string | null
}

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
  /** v0.8.0 — 라우팅 관리자의 최소 간격 쿨다운이 아직 남아 있음 — 자동 시도를 낭비하지 않는다 */
  managerCooldown?: boolean
  /** 현재 fix 정확도(m) — 게이트는 max(기준m, accFactor×accuracy) */
  accuracyM?: number | null
  /** 방향 엔진이 HOLD 상태 — v1 에서만 금지(v2 는 분리) */
  headingHold?: boolean
  /** 재탐색 요청이 이미 진행 중(동시 1건 제한) */
  inFlight?: boolean
  /** 오늘 사용한 일일 호출 수(명시 요청 포함)와 상한 */
  dailyCount?: number
  dailyCap?: number
  /** 자동 재탐색이 쓸 수 있는 일일 상한 */
  dailyAutoCap?: number
  /** v1.3.0(v2) — 디듀프 캐시용 현재 위치·방위·목적지 */
  lat?: number | null
  lon?: number | null
  headingDeg?: number | null
  destinationId?: string | null
}

export interface AutoRerouteGuardOpts {
  hardDistanceM?: number
  hardHoldMs?: number
  cooldownMs?: number
  maxPerTrip?: number
  accFactor?: number
  dailyAutoCap?: number
  /** v1.3.0 — P0-1 게이트 v2(기본 false = v1 동작 유지 · 플러그인은 flags.rerouteV2) */
  v2?: boolean
  backoffMs?: readonly number[]
  shortWindowMs?: number
  shortWindowMax?: number
  longWindowMs?: number
  longWindowMax?: number
  dedupeRadiusM?: number
  dedupeWindowMs?: number
  dedupeHeadingDeg?: number
}

interface DedupeEntry extends AutoRerouteAttemptInfo {
  atMs: number
}

/** 429 쿼터 초기화 시점 — 다음 00:00(KST 기본 · 제공자 일일 한도 리셋) */
export function nextQuotaResetMs(nowMs: number, tzOffsetMin: number = ROUTE_V2_QUOTA_TZ_OFFSET_MIN): number {
  const dayMs = 86_400_000
  const local = nowMs + tzOffsetMin * 60_000
  const nextLocalMidnight = Math.floor(local / dayMs) * dayMs + dayMs
  return nextLocalMidnight - tzOffsetMin * 60_000
}

function circularDiffDeg(a: number, b: number): number {
  const d = Math.abs((((b - a) % 360) + 360) % 360)
  return d > 180 ? 360 - d : d
}

export class AutoRerouteGuard {
  private v2: boolean
  private hardM: number
  private holdMs: number
  private cooldownMs: number
  private maxPerTrip: number
  private accFactor: number
  private dailyAutoCap: number
  private backoffMs: readonly number[]
  private shortWindowMs: number
  private shortWindowMax: number
  private longWindowMs: number
  private longWindowMax: number
  private dedupeRadiusM: number
  private dedupeWindowMs: number
  private dedupeHeadingDeg: number
  private tripEpoch = -1
  private hardSince: number | null = null
  private attempts = 0
  private lastAttemptAt: number | null = null
  /** v1.3.0(v2) — 연속 실패 횟수(성공 시 0) */
  private failureStreak = 0
  /** v1.3.0(v2) — 429 이후 자동 중단 종료 시각(ms) */
  private quotaUntil: number | null = null
  /** v1.3.0(v2) — 최근 시도 시각(단기·장기 슬라이딩 예산) */
  private attemptTimes: number[] = []
  /** v1.3.0(v2) — 디듀프 캐시 */
  private dedupeLog: DedupeEntry[] = []
  private lastVerdict: AutoRerouteVerdict = 'disabled'

  constructor(opts: AutoRerouteGuardOpts = {}) {
    this.v2 = opts.v2 === true
    this.hardM = opts.hardDistanceM ?? (this.v2 ? ROUTE_V2_DEVIATION_M : ROUTE_AUTO_OFFROUTE_M)
    this.holdMs = opts.hardHoldMs ?? (this.v2 ? ROUTE_V2_DEVIATION_HOLD_MS : ROUTE_AUTO_OFFROUTE_HOLD_MS)
    this.cooldownMs = opts.cooldownMs ?? (this.v2 ? ROUTE_V2_COOLDOWN_MS : ROUTE_AUTO_COOLDOWN_MS)
    this.maxPerTrip = Math.max(1, opts.maxPerTrip ?? ROUTE_AUTO_MAX_PER_TRIP)
    this.accFactor = opts.accFactor ?? (this.v2 ? ROUTE_V2_ACC_FACTOR : ROUTE_AUTO_ACC_FACTOR)
    this.dailyAutoCap = opts.dailyAutoCap ?? (this.v2 ? ROUTE_V2_DAILY_AUTO_CAP : ROUTE_AUTO_DAILY_CAP)
    this.backoffMs = opts.backoffMs ?? ROUTE_V2_BACKOFF_MS
    this.shortWindowMs = opts.shortWindowMs ?? ROUTE_V2_SHORT_WINDOW_MS
    this.shortWindowMax = Math.max(1, opts.shortWindowMax ?? ROUTE_V2_SHORT_WINDOW_MAX)
    this.longWindowMs = opts.longWindowMs ?? ROUTE_V2_LONG_WINDOW_MS
    this.longWindowMax = Math.max(1, opts.longWindowMax ?? ROUTE_V2_LONG_WINDOW_MAX)
    this.dedupeRadiusM = opts.dedupeRadiusM ?? ROUTE_V2_DEDUPE_RADIUS_M
    this.dedupeWindowMs = opts.dedupeWindowMs ?? ROUTE_V2_DEDUPE_WINDOW_MS
    this.dedupeHeadingDeg = opts.dedupeHeadingDeg ?? ROUTE_V2_DEDUPE_HEADING_DEG
  }

  /** v1.3.0 — v2 게이트로 동작하는가 */
  get isV2(): boolean {
    return this.v2
  }

  /** 이번 이동(tripEpoch)에서 자동 재탐색을 시도한 횟수 */
  get autoCount(): number {
    return this.attempts
  }

  get lastAttempt(): number | null {
    return this.lastAttemptAt
  }

  /** v1 전용 — 이동당 상한 도달(반자동 배너로 강등). v2 는 영구 강등하지 않는다 */
  get limitReached(): boolean {
    return !this.v2 && this.attempts >= this.maxPerTrip
  }

  /** v1.3.0(v2) — 연속 실패 횟수 · 429 자동 중단 종료 시각 · 마지막 판정 */
  get failureCount(): number {
    return this.failureStreak
  }

  get quotaResetAt(): number | null {
    return this.quotaUntil
  }

  get verdict(): AutoRerouteVerdict {
    return this.lastVerdict
  }

  /** 지금 적용 중인 쿨다운(ms) — v2 는 연속 실패 시 지수 백오프 */
  cooldownMsNow(): number {
    if (!this.v2) return this.cooldownMs
    if (this.failureStreak <= 0) return this.cooldownMs
    const i = Math.min(this.failureStreak - 1, this.backoffMs.length - 1)
    return this.backoffMs[i]
  }

  /** 정확도 보정 거리 게이트 — v1 max(35m, 2×acc) · v2 max(20m, 1.5×acc) */
  distanceGateM(accuracyM?: number | null): number {
    const acc = typeof accuracyM === 'number' && Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 0
    return Math.max(this.hardM, this.accFactor * acc)
  }

  /** 최근 창 안의 시도 횟수(테스트·진단용) */
  recentCount(nowMs: number, windowMs: number): number {
    const from = nowMs - windowMs
    return this.attemptTimes.filter((t) => t > from && t <= nowMs).length
  }

  /** 새 이동(tripEpoch 변경) — 자동 횟수·연속 타이머 초기화. 쿨다운 기준 시각은 유지한다 */
  syncTrip(tripEpoch: number): void {
    if (tripEpoch === this.tripEpoch) return
    this.tripEpoch = tripEpoch
    this.attempts = 0
    this.hardSince = null
  }

  private prune(nowMs: number): void {
    const longFrom = nowMs - this.longWindowMs
    this.attemptTimes = this.attemptTimes.filter((t) => t > longFrom && t <= nowMs)
    const dedupeFrom = nowMs - this.dedupeWindowMs
    this.dedupeLog = this.dedupeLog.filter((e) => e.atMs > dedupeFrom && e.atMs <= nowMs)
  }

  private isDuplicate(inp: AutoRerouteGuardInput): boolean {
    const lat = inp.lat
    const lon = inp.lon
    if (typeof lat !== 'number' || !Number.isFinite(lat) || typeof lon !== 'number' || !Number.isFinite(lon)) return false
    const dest = inp.destinationId ?? null
    if (!dest) return false
    const heading = typeof inp.headingDeg === 'number' && Number.isFinite(inp.headingDeg) ? inp.headingDeg : null
    for (const e of this.dedupeLog) {
      if ((e.destinationId ?? null) !== dest) continue
      if (typeof e.lat !== 'number' || typeof e.lon !== 'number') continue
      if (haversineM(e.lat, e.lon, lat, lon) > this.dedupeRadiusM) continue
      const eh = typeof e.headingDeg === 'number' && Number.isFinite(e.headingDeg) ? e.headingDeg : null
      if (heading != null && eh != null && circularDiffDeg(eh, heading) > this.dedupeHeadingDeg) continue
      return true
    }
    return false
  }

  evaluate(inp: AutoRerouteGuardInput): AutoRerouteVerdict {
    this.syncTrip(inp.tripEpoch)
    const done = (v: AutoRerouteVerdict): AutoRerouteVerdict => {
      this.lastVerdict = v
      return v
    }
    if (!inp.enabled || !inp.routeActive || inp.arrived) {
      this.hardSince = null
      return done('disabled')
    }
    const gateM = this.distanceGateM(inp.accuracyM)
    const hardOff = inp.offRoute && Number.isFinite(inp.offRouteDistanceM) && inp.offRouteDistanceM >= gateM
    if (!hardOff || !inp.trustedFix || inp.paused || inp.locating) {
      this.hardSince = null
      return done('idle')
    }
    if (!this.v2) {
      // ---- v1 (롤백 경로) — v1.2.0 그대로 ----
      if (inp.headingHold === true) {
        this.hardSince = null
        return done('heading_hold')
      }
      if (inp.inFlight === true) return done('in_flight')
      if (this.limitReached) {
        this.hardSince = null
        return done('limit')
      }
      const dailyCap = inp.dailyCap ?? ROUTE_DAILY_CAP
      const autoCap = Math.min(inp.dailyAutoCap ?? this.dailyAutoCap, dailyCap)
      if (typeof inp.dailyCount === 'number' && inp.dailyCount >= autoCap) {
        this.hardSince = null
        return done('daily_limit')
      }
      if (this.hardSince == null) this.hardSince = inp.nowMs
      if (inp.nowMs - this.hardSince < this.holdMs) return done('hold')
      if (inp.managerCooldown === true) return done('cooldown')
      if (this.lastAttemptAt != null && inp.nowMs - this.lastAttemptAt < this.cooldownMs) return done('cooldown')
      return done('eligible')
    }

    // ---- v2 (v1.3.0 P0-1) ----
    // headingHold 는 방향 표시 신뢰도 문제 — 위치 기반 자동 재탐색을 막지 않는다(분리)
    if (inp.inFlight === true) return done('in_flight')
    if (this.quotaUntil != null && inp.nowMs < this.quotaUntil) {
      this.hardSince = null
      return done('quota')
    }
    if (this.quotaUntil != null) this.quotaUntil = null // 초기화 시점 경과 → 자동 재개
    const dailyCap = inp.dailyCap ?? ROUTE_V2_DAILY_CAP
    const autoCap = Math.max(1, Math.min(inp.dailyAutoCap ?? this.dailyAutoCap, dailyCap - ROUTE_V2_DAILY_RESERVE))
    if (typeof inp.dailyCount === 'number' && inp.dailyCount >= autoCap) {
      this.hardSince = null
      return done('daily_limit')
    }
    this.prune(inp.nowMs)
    const shortFrom = inp.nowMs - this.shortWindowMs
    const shortCount = this.attemptTimes.filter((t) => t > shortFrom).length
    const longCount = this.attemptTimes.length
    if (shortCount >= this.shortWindowMax || longCount >= this.longWindowMax) {
      this.hardSince = null
      return done('budget')
    }
    if (this.isDuplicate(inp)) {
      this.hardSince = null
      return done('duplicate')
    }
    if (this.hardSince == null) this.hardSince = inp.nowMs
    // 명백한 이탈(40m 이상 · 신뢰 fix — tracker 가 2fix 로 확정)은 5초를 기다리지 않고 바로 허용
    const obviousOff = inp.offRouteDistanceM >= ROUTE_V2_OBVIOUS_M
    if (!obviousOff && inp.nowMs - this.hardSince < this.holdMs) return done('hold')
    if (inp.managerCooldown === true) return done('cooldown')
    if (this.lastAttemptAt != null && inp.nowMs - this.lastAttemptAt < this.cooldownMsNow()) return done('cooldown')
    return done('eligible')
  }

  /** 실제 자동 요청을 보낸 직후 호출 — 횟수 +1 · 쿨다운 기준 시각 · 연속 타이머 초기화 · 단기/장기 예산·디듀프 기록 */
  noteAttempt(nowMs: number, info?: AutoRerouteAttemptInfo): void {
    this.attempts++
    this.lastAttemptAt = nowMs
    this.hardSince = null
    if (this.v2) {
      this.prune(nowMs)
      this.attemptTimes.push(nowMs)
      if (info) {
        this.dedupeLog.push({
          atMs: nowMs,
          lat: info.lat ?? null,
          lon: info.lon ?? null,
          headingDeg: info.headingDeg ?? null,
          destinationId: info.destinationId ?? null,
        })
      }
    }
  }

  /**
   * v1.3.0(v2) — 요청 결과 반영.
   *  · 성공 → 연속 실패 0(쿨다운 10초로 복귀)
   *  · rate_limited(429) → 쿼터 초기화 시점(다음 00:00 KST)까지 'quota' 로 자동 중단
   *  · cancelled/busy → 시도가 실제로 실패한 것이 아니므로 그대로 둔다
   *  · 그 밖의 실패 → 연속 실패 +1 (백오프 10→20→40→60초)
   */
  noteOutcome(ok: boolean, kind: string | null | undefined, nowMs: number): void {
    if (ok) {
      this.failureStreak = 0
      return
    }
    if (kind === 'rate_limited') {
      this.quotaUntil = nextQuotaResetMs(nowMs)
      return
    }
    if (kind === 'cancelled' || kind === 'busy') return
    this.failureStreak = Math.min(this.failureStreak + 1, 8)
  }

  /** 테스트·이동 종료용 초기화 */
  reset(): void {
    this.hardSince = null
    this.attempts = 0
    this.lastAttemptAt = null
    this.tripEpoch = -1
    this.failureStreak = 0
    this.quotaUntil = null
    this.attemptTimes = []
    this.dedupeLog = []
    this.lastVerdict = 'disabled'
  }
}
