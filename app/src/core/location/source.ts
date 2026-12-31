/**
 * 위치 입력 관리자 (LocationInputManager) — v0.7.0 내비게이션 엔진 5단 분리 ①
 *
 * Even Hub 브리지의 위치 푸시(onAppLocationChanged)와 `getAppLocation` 을 **하나의 관리자**로 통합한다.
 *  - Push + 상태 머신 적응 폴링:
 *      PUSH_LIVE     (마지막 푸시 < 2.5s) → 폴링 0회
 *      PUSH_DEGRADED (3s 공백)            → 2s 간격 폴링(정지 추정 시 5~10s)
 *      PUSH_DEAD     (10s 공백 또는 타임아웃 3연속) → 3→6→12→15s 백오프 + 15s 마다 재구독
 *      푸시 2연속 신선하면 폴링 종료(LIVE 복귀)
 *  - `getAppLocation` **single-flight**: 시작·복귀·이동 진입·재탐색·백업 폴링이 모두 같은 요청을 공유한다.
 *  - 워치독 `timeoutMs + 200ms` + `pollEpoch`(늦은 응답 폐기), 고정 `setInterval` 폐지 — 완료 후 `setTimeout`.
 *  - `visibilitychange(hidden)` 만으로는 추적을 끊지 않는다(내비 세션 유지).
 *  - 이동 화면 이탈·플러그인 종료 시 타이머·구독·대기 요청을 모두 해제한다(누수 0).
 */
import {
  LOC_DEAD_BACKOFF_MS,
  LOC_DEAD_POLL_FAILURES,
  LOC_FRESH_PUSH_RECOVER,
  LOC_POLL_INTERVAL_MS,
  LOC_POLL_STATIONARY_MS,
  LOC_POLL_TIMEOUT_MS,
  LOC_POLL_WATCHDOG_MS,
  LOC_PUSH_DEAD_MS,
  LOC_PUSH_DEGRADED_GAP_MS,
  LOC_PUSH_LIVE_MS,
  LOC_RESUBSCRIBE_MS,
  LOCATION_DISTANCE_FILTER_M,
  LOCATION_UPDATE_INTERVAL_MS,
} from '../../config.ts'
import type { LocationFix } from './estimator.ts'

export type LocationPhase = 'idle' | 'push_live' | 'push_degraded' | 'push_dead'
export type FixReason = 'push' | 'poll' | 'start' | 'resume' | 'move-enter' | 'reroute' | 'manual'

export interface LocationSourceBridge {
  getAppLocation?: (options?: { timeoutMs?: number }) => Promise<LocationFix | null>
  startAppLocationUpdates?: (options?: { intervalMs?: number; distanceFilter?: number }) => Promise<boolean>
  stopAppLocationUpdates?: () => Promise<boolean>
}

export interface LocationSourceStats {
  phase: LocationPhase
  sessionActive: boolean
  polls: number
  lastPushReceivedAt: number
  lastPollReceivedAt: number
  pollInFlight: boolean
  pollFailures: number
  resubscribes: number
  sessionEpoch: number
  /** v0.7.1 F-04 — 현재 DEAD 백오프 간격(ms, DEAD 가 아니면 0) */
  backoffMs: number
  /** v0.7.1 F-18 — 푸시로 DEAD 에서 복귀한 획수 */
  deadRecoveries: number
  /** v1.1.0(locationFreshnessV1) — 화면 복귀 뒤 아직 새 유효 fix 가 오지 않았다(resume 가드) */
  resumePending: boolean
}

export interface LocationInputManagerOpts {
  bridge: LocationSourceBridge
  now?: () => number
  onFix?: (fix: LocationFix, meta: { reason: FixReason; poll: boolean }) => void
  onPhaseChange?: (phase: LocationPhase) => void
  /** 틱마다 현재 시각(now)으로 호출 — 플러그인이 위치 보정 중(stale) 표시를 판단한다 */
  onTick?: (nowMs: number) => void
  /** 실제 타이머 틱 간격(ms). 기본 = pollIntervalMs (2,000) — 테스트에서는 작게 준다 */
  tickMs?: number
  pollIntervalMs?: number
  pollTimeoutMs?: number
  watchdogMs?: number
  pushLiveMs?: number
  pushDegradedGapMs?: number
  pushDeadMs?: number
  backoffMs?: readonly number[]
  resubscribeMs?: number
  deadPollFailures?: number
  freshPushRecover?: number
  stationaryPollMs?: number
  /** 정지 추정이면 폴링 간격을 5~10초로 늘린다 */
  isStationary?: () => boolean
}

type TimerHandle = ReturnType<typeof setTimeout>

/** v0.9.4 — 직전 `getAppLocation` 요청의 오류(있었을 때만). 권한 오류 판별에 쓴다 */
export interface LocationRequestError {
  text: string
  at: number
}

function errorToText(err: unknown): string {
  if (err == null) return ''
  try {
    if (typeof err === 'string') return err
    if (err instanceof Error) return `${err.name} ${err.message}`
    if (typeof err === 'object') {
      const o = err as { code?: unknown; message?: unknown; name?: unknown }
      const parts = [o.name, o.message, o.code].filter((v) => v != null).map(String)
      return parts.length > 0 ? parts.join(' ') : JSON.stringify(err)
    }
    return String(err)
  } catch {
    return String(err)
  }
}

function validFix(loc: LocationFix | null | undefined): loc is LocationFix {
  return !!loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number' && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)
}

export class LocationInputManager {
  private bridge: LocationSourceBridge
  private now: () => number
  private onFix?: LocationInputManagerOpts['onFix']
  private onPhaseChange?: LocationInputManagerOpts['onPhaseChange']
  private onTick?: LocationInputManagerOpts['onTick']
  private tickMs: number
  private pollIntervalMs: number
  private pollTimeoutMs: number
  private watchdogMs: number
  private pushLiveMs: number
  private pushDegradedGapMs: number
  private pushDeadMs: number
  private backoffMs: readonly number[]
  private resubscribeMs: number
  private deadPollFailures: number
  private freshPushRecover: number
  private stationaryPollMs: number
  private isStationary?: () => boolean

  private _phase: LocationPhase = 'idle'
  private sessionActive = false
  private sessionEpoch = 0
  private pollEpoch = 0

  private timer: TimerHandle | null = null
  private disposed = false

  private lastPushAt = 0
  private lastPollReceivedAt = 0
  private lastPollAttemptAt = 0
  private lastResubscribeAt = 0
  private consecutiveFreshPushes = 0
  private pollFailures = 0
  private backoffIndex = 0
  private polls = 0
  private resubscribes = 0
  private deadRecoveries = 0

  private inFlight: { id: number; promise: Promise<LocationFix | null>; poll: boolean } | null = null
  private reqSeq = 0
  private currentReqId = 0
  private watchdog: TimerHandle | null = null
  /** v0.9.4 — 직전 요청이 던진 오류(권한 거부 등) — 성공하면 지운다 */
  private lastReqError: LocationRequestError | null = null
  /** v1.1.0 — resume 가드: 화면이 가려졌다 돌아온 뒤 새 유효 fix 가 아직 없다 */
  private resumePending = false
  private hiddenAt = 0
  private resumeAt = 0

  constructor(opts: LocationInputManagerOpts) {
    this.bridge = opts.bridge
    this.now = opts.now ?? (() => Date.now())
    this.onFix = opts.onFix
    this.onPhaseChange = opts.onPhaseChange
    this.onTick = opts.onTick
    this.pollIntervalMs = opts.pollIntervalMs ?? LOC_POLL_INTERVAL_MS
    this.tickMs = opts.tickMs ?? this.pollIntervalMs
    this.pollTimeoutMs = opts.pollTimeoutMs ?? LOC_POLL_TIMEOUT_MS
    this.watchdogMs = opts.watchdogMs ?? LOC_POLL_WATCHDOG_MS
    this.pushLiveMs = opts.pushLiveMs ?? LOC_PUSH_LIVE_MS
    this.pushDegradedGapMs = opts.pushDegradedGapMs ?? LOC_PUSH_DEGRADED_GAP_MS
    this.pushDeadMs = opts.pushDeadMs ?? LOC_PUSH_DEAD_MS
    this.backoffMs = opts.backoffMs ?? LOC_DEAD_BACKOFF_MS
    this.resubscribeMs = opts.resubscribeMs ?? LOC_RESUBSCRIBE_MS
    this.deadPollFailures = opts.deadPollFailures ?? LOC_DEAD_POLL_FAILURES
    this.freshPushRecover = opts.freshPushRecover ?? LOC_FRESH_PUSH_RECOVER
    this.stationaryPollMs = opts.stationaryPollMs ?? LOC_POLL_STATIONARY_MS
    this.isStationary = opts.isStationary
  }

  get phase(): LocationPhase {
    return this._phase
  }

  /** v0.9.4 — 직전 `getAppLocation` 요청의 오류 텍스트(성공하면 null) — 권한 오류 판별용 */
  lastError(): LocationRequestError | null {
    return this.lastReqError
  }

  isSessionActive(): boolean {
    return this.sessionActive
  }

  stats(): LocationSourceStats {
    const backoff = this.backoffMs[Math.min(this.backoffIndex, this.backoffMs.length - 1)] ?? this.pollIntervalMs
    return {
      phase: this._phase,
      sessionActive: this.sessionActive,
      polls: this.polls,
      lastPushReceivedAt: this.lastPushAt,
      lastPollReceivedAt: this.lastPollReceivedAt,
      pollInFlight: this.inFlight != null,
      pollFailures: this.pollFailures,
      resubscribes: this.resubscribes,
      sessionEpoch: this.sessionEpoch,
      backoffMs: this._phase === 'push_dead' ? backoff : 0,
      deadRecoveries: this.deadRecoveries,
      resumePending: this.resumePending,
    }
  }

  /** v1.1.0 — 화면이 가려진 뒤 복귀 했는데 아직 새 유효 fix 가 없는가(resume 가드) */
  isResuming(): boolean {
    return this.resumePending && this.sessionActive
  }

  /**
   * v1.1.0(locationFreshnessV1) — 화면이 가려졌다(hidden). 추적을 끊지 않고 활성 세션이면 resume 대기를 표시한다.
   * 실제 센서 유지·유예·해제는 컴패니언 정책(main.ts · compass-sensor.ts)이 결정한다.
   */
  noteHidden(nowMs: number = this.now()): void {
    this.hiddenAt = nowMs
    if (this.sessionActive && !this.disposed) this.resumePending = true
  }

  /**
   * v1.1.0 — 화면 복귀(visible) resume 가드: 활성 세션이면 대기 요청을 버리고 재구독·폴링을 즉시 깨운다.
   * `resumePending` 은 새 유효 fix 가 들어올 때까지 유지된다(그동안 오래된 거리·화살표를 정상 안내처럼 쓰지 않는다).
   */
  noteVisible(nowMs: number = this.now()): boolean {
    if (this.disposed || !this.sessionActive) return false
    this.resumePending = true
    this.resumeAt = nowMs
    this.invalidateInFlight()
    this.pollFailures = 0
    this.backoffIndex = 0
    this.lastPollAttemptAt = 0
    // 푸시 공백이 이미 지난 것처럼 만들어 백업 폴링을 즉시 시작한다(다음 유효 fix 가 오면 해제)
    if (this.lastPushAt > 0) this.lastPushAt = Math.min(this.lastPushAt, nowMs - this.pushDegradedGapMs)
    this.lastResubscribeAt = nowMs
    this.consecutiveFreshPushes = 0
    void this.subscribe()
    this.evaluate()
    return true
  }

  /** v1.1.0 — resume 대기 시작 시각(ms) — 진단·테스트용 */
  get resumedAt(): number {
    return this.resumeAt
  }

  private setPhase(p: LocationPhase): void {
    if (this._phase === p) return
    this._phase = p
    try {
      this.onPhaseChange?.(p)
    } catch {
      /* 진단 알림 실패는 무시 */
    }
  }

  /** 시작·초기 위치처럼 이미 받은 fix 를 푸시 시각의 기준으로 잡는다(폴링 즉시 진입 방지) */
  seedFixAt(atMs?: number): void {
    const t = atMs ?? this.now()
    if (t > this.lastPushAt) this.lastPushAt = t
    this.consecutiveFreshPushes = 1
  }

  /** 브리지 위치 푸시(onAppLocationChanged) 수신 */
  notifyPush(loc: LocationFix | null | undefined): boolean {
    if (!validFix(loc)) return false
    const t = this.now()
    const gap = this.lastPushAt > 0 ? t - this.lastPushAt : Infinity
    this.resumePending = false
    this.lastPushAt = t
    if (gap < this.pushLiveMs) this.consecutiveFreshPushes++
    else this.consecutiveFreshPushes = 1
    // v0.7.1 F-18 — 첫 신선한 푸시가 오면 DEAD 백오프·대기 중인 폴링을 즉시 정리한다(복귀 지연 제거).
    //   스트림 LIVE 복귀는 기존처럼 2연속 신선 푸시를 확인한다.
    if (this.sessionActive && (this._phase === 'push_dead' || this._phase === 'push_degraded')) {
      if (this._phase === 'push_dead') this.deadRecoveries++
      this.pollFailures = 0
      this.backoffIndex = 0
      this.lastPollAttemptAt = t
      this.lastResubscribeAt = t
      if (this.inFlight && this.inFlight.poll) this.invalidateInFlight()
      if (this.consecutiveFreshPushes >= this.freshPushRecover) this.setPhase('push_live')
      else this.setPhase('push_degraded')
    }
    this.onFix?.(loc, { reason: 'push', poll: false })
    return true
  }

  /** 이동 화면 진입 — 적응 폴링 세션 시작 */
  startSession(): void {
    if (this.disposed) return
    this.sessionActive = true
    this.sessionEpoch++
    if (this.lastPushAt === 0) this.seedFixAt()
    this.lastResubscribeAt = this.now()
    this.backoffIndex = 0
    this.pollFailures = 0
    this.evaluate()
  }

  /** 이동 화면 이탈 — 타이머·대기 요청 정리(위치 스트림 구독 자체는 플러그인이 관리) */
  stopSession(): void {
    this.sessionActive = false
    this.sessionEpoch++
    this.resumePending = false
    this.clearTimer()
    this.invalidateInFlight()
    this.setPhase('idle')
  }

  /** 플러그인 종료 — 타이머·워치독·브리지 구독 해제 */
  dispose(): void {
    this.disposed = true
    this.sessionActive = false
    this.sessionEpoch++
    this.clearTimer()
    this.invalidateInFlight()
    this.setPhase('idle')
    const stop = this.bridge.stopAppLocationUpdates
    if (typeof stop === 'function') {
      try {
        void Promise.resolve(stop.call(this.bridge)).catch(() => false)
      } catch {
        /* ignore */
      }
    }
  }

  /** startAppLocationUpdates 구독(실패해도 던지지 않는다) */
  async subscribe(opts?: { intervalMs?: number; distanceFilter?: number }): Promise<boolean> {
    const fn = this.bridge.startAppLocationUpdates
    if (typeof fn !== 'function') return false
    try {
      const ok = await fn.call(this.bridge, {
        intervalMs: opts?.intervalMs ?? LOCATION_UPDATE_INTERVAL_MS,
        distanceFilter: opts?.distanceFilter ?? LOCATION_DISTANCE_FILTER_M,
      })
      return ok !== false
    } catch {
      return false
    }
  }

  /** 포그라운드 복귀 — 재구독 + 최신 위치 1회(single-flight 공유) */
  async onResume(timeoutMs: number = LOC_POLL_TIMEOUT_MS): Promise<LocationFix | null> {
    if (this.disposed) return null
    void this.subscribe()
    this.lastResubscribeAt = this.now()
    const loc = await this.requestOnce('resume', timeoutMs)
    if (this.sessionActive) this.scheduleTick()
    return loc
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private scheduleTick(delayMs: number = this.tickMs): void {
    if (!this.sessionActive || this.disposed || this.timer) return
    const h = setTimeout(() => {
      this.timer = null
      this.evaluate()
    }, Math.max(1, delayMs))
    ;(h as unknown as { unref?: () => void }).unref?.()
    this.timer = h
  }

  private evaluate(): void {
    if (!this.sessionActive || this.disposed) return
    const now = this.now()
    try {
      this.onTick?.(now)
    } catch {
      /* 틱 알림 실패는 무시 */
    }
    const gap = this.lastPushAt > 0 ? now - this.lastPushAt : Infinity

    if (gap < this.pushDegradedGapMs) {
      // PUSH_LIVE — 폴링 0회
      this.setPhase('push_live')
      this.scheduleTick(this.tickMs)
      return
    }

    // 폴링이 최근에 성공했으면 푸시 공백이 10초를 넘어도 DEGRADED(폴링) 를 유지한다
    const recentlyPolled =
      this.lastPollReceivedAt > 0 && now - this.lastPollReceivedAt <= Math.max(this.pollIntervalMs * 2 + 1000, 4000)
    if ((gap < this.pushDeadMs || recentlyPolled) && this._phase !== 'push_dead') {
      this.setPhase('push_degraded')
      const interval = this.isStationary?.() ? Math.max(this.pollIntervalMs, this.stationaryPollMs) : this.pollIntervalMs
      if (!this.inFlight && now - this.lastPollAttemptAt >= interval) void this.pollOnce()
      this.scheduleTick(this.tickMs)
      return
    }

    // PUSH_DEAD — 백오프 + 15초마다 재구독
    this.setPhase('push_dead')
    if (now - this.lastResubscribeAt >= this.resubscribeMs) {
      this.lastResubscribeAt = now
      this.resubscribes++
      void this.subscribe()
    }
    const backoff = this.backoffMs[Math.min(this.backoffIndex, this.backoffMs.length - 1)] ?? this.pollIntervalMs
    if (!this.inFlight && now - this.lastPollAttemptAt >= backoff) void this.pollOnce()
    this.scheduleTick(this.tickMs)
  }

  private pollOnce(): void {
    void this.requestOnce('poll', this.pollTimeoutMs)
  }

  private clearWatchdog(): void {
    if (this.watchdog) clearTimeout(this.watchdog)
    this.watchdog = null
  }

  private invalidateInFlight(): void {
    this.pollEpoch++
    this.currentReqId = ++this.reqSeq
    this.clearWatchdog()
    this.inFlight = null
  }

  /**
   * single-flight `getAppLocation` — 여러 경로(시작·복귀·이동 진입·재탐색·백업 폴링)가 같은 요청을 공유한다.
   * 워치독이 먼저 만료되면 pollEpoch 를 올려 늦게 온 응답을 버리고, 실패로 기록한다.
   */
  requestOnce(reason: FixReason, timeoutMs: number = this.pollTimeoutMs): Promise<LocationFix | null> {
    if (this.disposed) return Promise.resolve(null)
    const fn = this.bridge.getAppLocation
    if (typeof fn !== 'function') return Promise.resolve(null)
    if (this.inFlight) return this.inFlight.promise

    const id = ++this.reqSeq
    this.currentReqId = id
    this.lastReqError = null
    const epoch = this.pollEpoch
    const sessionEpoch = this.sessionEpoch
    const isPoll = reason === 'poll'
    const startedAt = this.now()
    this.lastPollAttemptAt = startedAt
    if (isPoll) this.polls++

    let settled = false
    const onPollFailure = (): void => {
      this.pollFailures++
      if (this.pollFailures >= this.deadPollFailures) {
        this.backoffIndex = 0
        if (this.sessionActive) this.setPhase('push_dead')
      } else if (this._phase === 'push_dead') {
        this.backoffIndex = Math.min(this.backoffIndex + 1, this.backoffMs.length - 1)
      }
    }
    const finishFailure = (): void => {
      if (isPoll) onPollFailure()
    }

    const promise = new Promise<LocationFix | null>((resolve) => {
      // 워치독 — timeoutMs + 200ms 안에 응답이 없으면 늦은 Promise 결과를 pollEpoch 로 폐기
      const wd = setTimeout(() => {
        if (settled) return
        settled = true
        this.watchdog = null
        this.pollEpoch++
        if (this.currentReqId === id) this.currentReqId = ++this.reqSeq
        if (this.inFlight && this.inFlight.id === id) this.inFlight = null
        finishFailure()
        resolve(null)
        if (this.sessionActive) this.scheduleTick(this.tickMs)
      }, Math.max(1, timeoutMs + this.watchdogMs))
      ;(wd as unknown as { unref?: () => void }).unref?.()
      this.watchdog = wd

      let p: Promise<LocationFix | null>
      try {
        p = Promise.resolve(fn.call(this.bridge, { timeoutMs }))
      } catch (e) {
        this.lastReqError = { text: errorToText(e), at: this.now() }
        p = Promise.resolve(null)
      }
      p.then(
        (loc) => {
          if (settled) return
          settled = true
          this.clearWatchdog()
          const stale = epoch !== this.pollEpoch || sessionEpoch !== this.sessionEpoch
          if (this.inFlight && this.inFlight.id === id) this.inFlight = null
          if (stale) {
            resolve(null)
            return
          }
          if (validFix(loc)) {
            this.lastReqError = null
            this.resumePending = false
            if (isPoll) {
              this.lastPollReceivedAt = this.now()
              this.pollFailures = 0
              this.backoffIndex = 0
              if (this._phase === 'push_dead') this.setPhase('push_degraded')
            }
            // 푸시는 notifyPush 가, 백업 폴링은 여기서만 fix 를 내보낸다.
            // 수동 요청(resume·move-enter·reroute 등)은 호출자가 반환값을 직접 처리한다(중복 처리 방지).
            if (isPoll) this.onFix?.(loc, { reason, poll: true })
            resolve(loc)
          } else {
            finishFailure()
            resolve(null)
          }
          if (this.sessionActive) this.scheduleTick(this.tickMs)
        },
        (err) => {
          if (settled) return
          settled = true
          this.clearWatchdog()
          this.lastReqError = { text: errorToText(err), at: this.now() }
          if (this.inFlight && this.inFlight.id === id) this.inFlight = null
          finishFailure()
          resolve(null)
          if (this.sessionActive) this.scheduleTick(this.tickMs)
        },
      )
    })

    this.inFlight = { id, promise, poll: isPoll }
    return promise
  }
}
