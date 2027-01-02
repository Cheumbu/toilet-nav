/**
 * 단일 렌더 스케줄러 정책 (RenderScheduler) — v0.7.0 내비게이션 엔진 5단 분리 ④
 *
 * 독립 실행기 3개를 두지 않고 **기존 drainSdkQueue 단일 직렬 실행기 안**에서 티어별 정책만 적용한다.
 *  - Fast 텍스트: 500~1,000ms · 2/5/10m(정확도 적응 — 표시값 자체는 엔진이 양자화)
 *  - Medium 다이얼: 1,500ms · 방향 22.5° — 표시 거리 숫자는 텍스트와 같은 스냅샷 값을 공유
 *  - Slow 약도: 5,000ms · 10~15m · 15~20° 회전 · 고정 축척 단계(300/500/750/1000m) + 15% 히스테리시스
 *  - **O-1**: 경로 약도 키에 원시 heading 1°·alongM 5m 토큰을 넣지 않는다(정책을 통과한 기준값만).
 *  - 도로 데이터는 `roadDataKey`(커버리지 기준, heading 제외)로 분리해 heading 변경만으로 재요청 0회.
 */
import {
  BLE_CRITICAL_STATUS_HOLD_MS,
  BLE_TURN_IMMINENT_TTC_SEC,
  BLE_TURN_SUPPRESS_HOLD_MS,
  DIAL_DIRECTION_STEP_DEG,
  DIAL_IMAGE_BYTES,
  HEARTBEAT_SKETCH_BUDGET,
  HEARTBEAT_SKETCH_BURST,
  LEGACY_SKETCH_HEARTBEAT_MS,
  RENDER_DIAL_MIN_MS,
  RENDER_FAST_MIN_MS,
  RENDER_SKETCH_MAX_WAIT_MS,
  RENDER_SKETCH_MIN_MS,
  RENDER_SKETCH_MOVE_M,
  RENDER_SKETCH_ROTATE_DEG,
  SHARED_IMAGE_BUDGET_PER_MIN_BYTES,
  SKETCH_ADAPTIVE_AFTER_STOP_MS,
  SKETCH_ADAPTIVE_FAST_MS,
  SKETCH_ADAPTIVE_FAST_MPS,
  SKETCH_ADAPTIVE_SLOW_MS,
  SKETCH_ADAPTIVE_SLOW_MPS,
  SKETCH_ADAPTIVE_STOP_MPS,
  SKETCH_ADAPTIVE_TTC_FAST_SEC,
  SKETCH_ADAPTIVE_WALK_MS,
  SKETCH_HEARTBEAT_MS,
  SKETCH_SCALE_HYSTERESIS,
  SKETCH_SCALE_STEPS_M,
  SKETCH_IMAGE_BYTES,
  SKETCH_SWITCH_BUDGET_CAPACITY_BYTES,
  SKETCH_SWITCH_BUDGET_PER_MIN_BYTES,
  SKETCH_SWITCH_MIN_MS,
  URGENT_BUDGET_CAPACITY_BYTES,
  URGENT_BUDGET_PER_MIN_BYTES,
  URGENT_DIAL_MIN_MS,
  URGENT_SKETCH_BUDGET,
  URGENT_SKETCH_BURST,
  URGENT_SKETCH_CONGESTED_INTERVAL_MS,
  URGENT_SKETCH_MIN_MS,
} from '../config.ts'
import { haversineM } from '../core/geo.ts'

/**
 * v0.8.1 — 긴급 다이얼 갱신 추가 예산(토큰 버킷): 분당 60KB 충전 · 버스트 32KB.
 *  - 급회전 스냅·다음 회전 변경·`곧→여기서`·TRACKING↔NORTH·이탈/재탐색 상태 변경에만 쓴다.
 *  - 약도는 긴급 갱신 없음(5초 유지) — 이 예산은 다이얼(9,504B) 전용이다.
 *  - 기존 1.5초 예약 전송이 이미 보내는 경우(긴급이 대체)는 소모하지 않는다.
 */
export class UrgentImageBudget {
  private tokens: number
  private lastRefillAt: number | null = null
  private readonly capacity: number
  private readonly refillPerMs: number
  private spentInWindow: Array<{ at: number; bytes: number }> = []

  constructor(capacityBytes: number = URGENT_BUDGET_CAPACITY_BYTES, refillPerMinBytes: number = URGENT_BUDGET_PER_MIN_BYTES) {
    this.capacity = Math.max(0, capacityBytes)
    this.refillPerMs = Math.max(0, refillPerMinBytes) / 60_000
    this.tokens = this.capacity
  }

  reset(): void {
    this.tokens = this.capacity
    this.lastRefillAt = null
    this.spentInWindow = []
  }

  private refill(nowMs: number): void {
    if (this.lastRefillAt == null) {
      this.lastRefillAt = nowMs
      return
    }
    const dt = Math.max(0, nowMs - this.lastRefillAt)
    if (dt > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + dt * this.refillPerMs)
      this.lastRefillAt = nowMs
    }
  }

  /** 지금 bytes 를 긴급 전송할 수 있는가(소모하지 않음) */
  canConsume(bytes: number, nowMs: number): boolean {
    this.refill(nowMs)
    return this.tokens >= bytes
  }

  /** 실제로 소모(전송 성공 시) */
  consume(bytes: number, nowMs: number): boolean {
    this.refill(nowMs)
    if (this.tokens < bytes) return false
    this.tokens -= bytes
    this.spentInWindow.push({ at: nowMs, bytes })
    while (this.spentInWindow.length > 0 && this.spentInWindow[0].at < nowMs - 60_000) this.spentInWindow.shift()
    return true
  }

  remaining(nowMs: number): number {
    this.refill(nowMs)
    return Math.max(0, Math.floor(this.tokens))
  }

  bytesLastMinute(nowMs: number): number {
    return this.spentInWindow.filter((e) => e.at >= nowMs - 60_000 && e.at <= nowMs).reduce((s, e) => s + e.bytes, 0)
  }
}

export interface RenderTierIntervals {
  fastMs: number
  dialMs: number
  sketchMs: number
  sketchMoveM: number
  sketchRotateDeg: number
  sketchMaxWaitMs: number
  /** v1.0.0(#2) — 긴급 약도 하한(ms). 기본 URGENT_SKETCH_MIN_MS(1,500) */
  urgentSketchMs?: number
  /** v1.0.0(#2) — BLE 적체 시 약도 폴백 간격(ms). 기본 URGENT_SKETCH_CONGESTED_INTERVAL_MS(5,000) */
  congestedSketchMs?: number
}

export const DEFAULT_RENDER_INTERVALS: RenderTierIntervals = {
  fastMs: RENDER_FAST_MIN_MS,
  dialMs: RENDER_DIAL_MIN_MS,
  sketchMs: RENDER_SKETCH_MIN_MS,
  sketchMoveM: RENDER_SKETCH_MOVE_M,
  sketchRotateDeg: RENDER_SKETCH_ROTATE_DEG,
  sketchMaxWaitMs: RENDER_SKETCH_MAX_WAIT_MS,
  urgentSketchMs: URGENT_SKETCH_MIN_MS,
  congestedSketchMs: URGENT_SKETCH_CONGESTED_INTERVAL_MS,
}

/**
 * v1.3.2(sketchStabilityV2) — 깜빡임 완화 P0 항목별 롤백 플래그(스케줄러가 쓰는 것만).
 *  기본값은 모두 false = v1.3.1 동작(직접 생성하는 단위 테스트·레거시 경로 보존).
 *  플러그인은 feature flag(마스터 sketchStabilityV2 + 개별 플래그)를 반영해 넘긴다.
 */
export interface SketchStabilityFlags {
  /** 마스터 — false 면 개별 플래그와 무관하게 전부 v1.3.1 동작 */
  master: boolean
  /** P0-2 하트비트 2초 → 4초(조건부) */
  heartbeatDecoupled: boolean
  /** P0-2 긴급 토큰버킷 보존 — 하트비트는 별도 heartbeatSketchBudget 사용 */
  urgentBudgetReserved: boolean
  /** P0-5 속도·상황 적응형 약도 간격(정지 생략 · 5s/4s/3s) + 재기준 5m */
  adaptiveSketchInterval: boolean
}

export const DEFAULT_SKETCH_STABILITY_FLAGS: SketchStabilityFlags = {
  master: false,
  heartbeatDecoupled: false,
  urgentBudgetReserved: false,
  adaptiveSketchInterval: false,
}

/** v1.3.2 — 약도 간격 페이스(정지 · 저속 · 일반 도보 · 빠른 걸음/회전 임박) */
export type SketchPace = 'stop' | 'slow' | 'walk' | 'fast'

export interface SketchAdaptiveContext {
  nowMs: number
  /** 추정기 stationary(paused) — 위치 변화 없음 */
  paused: boolean
  /** 신뢰 속도(m/s) — null 이면 속도 표본 없음 */
  speedMps: number | null
  speedReliable: boolean
  /** 다음 회전까지 남은 시간(초) — TTC ≤5초면 3,000ms */
  ttcSec: number | null
}

/**
 * v1.0.0(#3 unifiedScheduler) — 모든 이미지 전송(다이얼·약도·긴급·전환)을 합산하는 공통 예산(잠정 550KB/min).
 *  기능별로 예산을 따로 늘리지 않고, 상한을 넘으면 긴급 슬롯부터 멈춘다(예약 티어만 유지).
 *  최근 60초 창에 실제로 보낸 바이트를 기록해 판정한다.
 */
export class SharedImageBudget {
  private readonly capPerMin: number
  private sent: Array<{ at: number; bytes: number }> = []

  constructor(capPerMinBytes: number = SHARED_IMAGE_BUDGET_PER_MIN_BYTES) {
    this.capPerMin = Math.max(0, capPerMinBytes)
  }

  reset(): void {
    this.sent = []
  }

  private pruned(nowMs: number): Array<{ at: number; bytes: number }> {
    this.sent = this.sent.filter((e) => e.at > nowMs - 60_000 && e.at <= nowMs)
    return this.sent
  }

  bytesLastMinute(nowMs: number): number {
    return this.pruned(nowMs).reduce((s, e) => s + e.bytes, 0)
  }

  remaining(nowMs: number): number {
    return Math.max(0, this.capPerMin - this.bytesLastMinute(nowMs))
  }

  /** 지금 bytes 를 더 보내도 상한 안인가(소모하지 않음) */
  canSend(bytes: number, nowMs: number): boolean {
    return this.bytesLastMinute(nowMs) + bytes <= this.capPerMin
  }

  /** 실제 전송 성공 시 기록(상한을 넘겨도 기록은 한다 — 이후 전송이 멈춘다) */
  record(bytes: number, nowMs: number): void {
    this.pruned(nowMs)
    this.sent.push({ at: nowMs, bytes })
  }

  /** 지금 bytes 를 보낼 수 있게 될 때까지 기다릴 시간(ms) — 창에서 가장 오래된 기록이 빠지는 시각 기준 */
  waitMs(bytes: number, nowMs: number): number {
    let over = this.bytesLastMinute(nowMs) + bytes - this.capPerMin
    if (over <= 0) return 0
    const list = this.pruned(nowMs)
    let wait = 0
    for (const e of list) {
      over -= e.bytes
      wait = Math.max(wait, e.at + 60_000 - nowMs)
      if (over <= 0) break
    }
    return Math.max(0, wait)
  }
}

export interface SketchAnchor {
  lat: number
  lon: number
  headingDeg: number | null
  spanM: number
  modal: 'straight' | 'route'
  facilityId: string
  routeRevision: number
  nextStepIndex: number | null
  offRoute: boolean
  arrived: boolean
  roadTag: string
  /** v0.8.0 — 상단 반전 띠 배너 문구(없으면 미표시). 바뀌면 약도를 다시 기준한다 */
  bannerText?: string
  /**
   * v1.1.2 (E-70) — 카메라 앵커 단계(0 = 가운데 0.5 · 1 = 0.6 · 2 = 0.7). 없으면 0 과 같다(기존 키·기준 유지).
   * 단계가 바뀌면 약도를 다시 기준하고(needsReanchor), 약도 키에 단계를 붙여 다음 전송 기회에 새 프레임이 나가게 한다.
   */
  cameraStage?: number
}

// --------------------------------------------------------------------------- v1.1.0 P0-7 blePriorityV1 — BLE 우선순위(latest-wins) 큐
/**
 * BLE 전송 우선순위 — 낮은 숫자가 먼저:
 *  · critical : 임계 상태(BACKGROUND_RISK · RECOVERING · 경로 이탈)
 *  · turn     : 회전·화살표·TTC 글자 갱신
 *  · dial     : 다이얼 화살표 이미지(9,504B)
 *  · other    : 기타 이미지(로딩 아트 등)
 *  · sketch   : 약도 이미지(20,736B) — 가장 낮다
 */
export type BleTaskPriority = 'critical' | 'turn' | 'dial' | 'other' | 'sketch'
export const BLE_PRIORITY_RANK: Record<BleTaskPriority, number> = {
  critical: 0,
  turn: 1,
  dial: 2,
  other: 3,
  sketch: 4,
}

export interface BleQueueEntry<T> {
  key: string
  priority: BleTaskPriority
  atMs: number
  value: T
}

/**
 * latest-wins 우선순위 큐 — 같은 키(컨테이너·종류)의 작업은 쌓지 않고 최신 1개로 교체한다.
 *  - 꺼낼 때는 우선순위가 가장 높은(rank 최솟값), 같으면 먼저 들어온 것.
 *  - 낡은 약도 프레임이 여러 장 쌓여 BLE 를 막는 일이 없다.
 */
export class LatestWinsQueue<T> {
  private items = new Map<string, BleQueueEntry<T>>()

  get size(): number {
    return this.items.size
  }

  has(key: string): boolean {
    return this.items.has(key)
  }

  /** 같은 키는 최신으로 교체(쌓지 않는다). 새 항목이면 추가 */
  enqueue(key: string, priority: BleTaskPriority, value: T, nowMs: number): void {
    const prev = this.items.get(key)
    if (prev) {
      this.items.delete(key)
      this.items.set(key, { key, priority, value, atMs: nowMs })
    } else {
      this.items.set(key, { key, priority, value, atMs: nowMs })
    }
  }

  /** 가장 높은 우선순위 항목(꺼내지 않음) */
  peek(): BleQueueEntry<T> | null {
    let best: BleQueueEntry<T> | null = null
    for (const e of this.items.values()) {
      if (!best) {
        best = e
        continue
      }
      const r = BLE_PRIORITY_RANK[e.priority]
      const br = BLE_PRIORITY_RANK[best.priority]
      if (r < br || (r === br && e.atMs < best.atMs)) best = e
    }
    return best
  }

  dequeue(): BleQueueEntry<T> | null {
    const best = this.peek()
    if (!best) return null
    this.items.delete(best.key)
    return best
  }

  clear(): void {
    this.items.clear()
  }
}

/** 화면 상태 경고 종류 — 임계 우선순위를 받는다 */
export type CriticalStatusKind = 'BACKGROUND_RISK' | 'RECOVERING' | 'OFF_ROUTE'

export interface SketchAnchorCandidate extends SketchAnchor {}

export interface RoadCoverage {
  lat: number
  lon: number
  /** 도로를 요청할 때 쓴 화면 표시 폭(m) — 커버리지 판정 기준 */
  spanM: number
  /** 실제 bbox 로 요청한 폭(m) — 표시 폭의 1.5배(넉넉히 받아 재사용) */
  fetchSpanM: number
  key: string
  linesTag: string
}

function angleDelta(a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return 0
  const d = Math.abs((((b - a) % 360) + 360) % 360)
  return d > 180 ? 360 - d : d
}

/** heading 표시 기준이 바뀌었는가(north↔heading 전환만 — 각도 차이는 회전 기준으로 따로 본다) */
function headingBasisChanged(a: number | null | undefined, b: number | null | undefined): boolean {
  const an = a != null && Number.isFinite(a)
  const bn = b != null && Number.isFinite(b)
  return an !== bn
}

export class RenderScheduler {
  readonly intervals: RenderTierIntervals
  private lastFastAt = -Infinity
  private lastDialAt = -Infinity
  private lastSketchAt = -Infinity
  private sketchPendingSince: number | null = null
  private lastSentTier: 'dial' | 'sketch' | null = null
  private urgentBudget = new UrgentImageBudget()
  /** v0.9.3 — 탭 보기 전환 스케치 전용 예산(다이얼 긴급 예산과 분리). 다른 경로의 약도는 쓰지 않는다 */
  private sketchSwitchBudget = new UrgentImageBudget(SKETCH_SWITCH_BUDGET_CAPACITY_BYTES, SKETCH_SWITCH_BUDGET_PER_MIN_BYTES)
  /** v1.0.0(#2) — 긴급 약도 예산(버스트 20,736B = 1장 · 분당 41,472B = 2장). 전환 전용 예산과 분리 */
  private urgentSketchBudget = new UrgentImageBudget(URGENT_SKETCH_BURST, URGENT_SKETCH_BUDGET)
  /** v1.0.0(#3) — 공통 이미지 예산 상한(550KB/min). sharedBudget=false 면 판정하지 않는다 */
  private sharedBudget = new SharedImageBudget(SHARED_IMAGE_BUDGET_PER_MIN_BYTES)
  private sharedBudgetEnabled = true
  /** v1.0.0(#2) — BLE 적체 상태면 긴급 약도를 끄고 5초 간격으로 폴백한다 */
  private congested = false
  /** v1.1.0(blePriorityV1) — 회전 임박(TTC ≤ 3초) 이면 이 시각까지 약도 전송을 억제한다 */
  private sketchSuppressUntil = 0
  /** v1.1.0 — 임계 상태(BACKGROUND_RISK·RECOVERING·이탈) 우선 창 종료 시각 */
  private criticalUntil = 0
  private criticalStatus: CriticalStatusKind | null = null
  /** v1.3.0(continuousSketchV2) — OFF_ROUTE 를 약도 억제 대상에서 제외하고 최대 2초 하트비트를 보장한다 */
  private continuousSketch = false
  /** v1.3.2(sketchStabilityV2) — 항목별 롤백 플래그 */
  private stability: SketchStabilityFlags = { ...DEFAULT_SKETCH_STABILITY_FLAGS }
  /** v1.3.2(urgentBudgetReserved) — 하트비트 전용 예산(긴급 토큰버킷과 완전 분리) */
  private heartbeatBudget = new UrgentImageBudget(HEARTBEAT_SKETCH_BURST, HEARTBEAT_SKETCH_BUDGET)
  /** v1.3.2(adaptiveSketchInterval) — 적응형 간격 상태 */
  private pace: SketchPace = 'walk'
  private afterStopUntil = -Infinity
  private contentDirty = false

  constructor(
    opts: Partial<RenderTierIntervals> = {},
    flags: { sharedBudget?: boolean; continuousSketch?: boolean; stability?: Partial<SketchStabilityFlags> } = {},
  ) {
    this.intervals = { ...DEFAULT_RENDER_INTERVALS, ...opts }
    this.sharedBudgetEnabled = flags.sharedBudget !== false
    this.continuousSketch = flags.continuousSketch === true
    this.stability = { ...DEFAULT_SKETCH_STABILITY_FLAGS, ...(flags.stability ?? {}) }
  }

  /** v1.3.2 — 마스터 AND 개별 플래그 */
  private stableOn(key: 'heartbeatDecoupled' | 'urgentBudgetReserved' | 'adaptiveSketchInterval'): boolean {
    return this.stability.master === true && this.stability[key] === true
  }

  reset(): void {
    this.lastFastAt = -Infinity
    this.lastDialAt = -Infinity
    this.lastSketchAt = -Infinity
    this.sketchPendingSince = null
    this.urgentBudget.reset()
    this.sketchSwitchBudget.reset()
    this.urgentSketchBudget.reset()
    this.sharedBudget.reset()
    this.congested = false
    this.sketchSuppressUntil = 0
    this.criticalUntil = 0
    this.criticalStatus = null
    this.heartbeatBudget.reset()
    this.pace = 'walk'
    this.afterStopUntil = -Infinity
    this.contentDirty = false
  }

  // ------------------------------------------------------------------ v1.1.0(blePriorityV1) 우선순위 · 약도 억제
  /**
   * 회전 임박(TTC) 알림 — TTC ≤ 3초면 그 동안(최대 4초) 약도(20,736B) 전송을 억제해 화살표·글자(우선순위 높음)를
   * 먼저 보낸다. TTC 가 멀어지면(null 포함) 억제를 해제한다.
   */
  noteTurnImminent(ttcSec: number | null | undefined, nowMs: number): void {
    // v1.4.1(B10) — 0·음수·NaN·Infinity 방어 가드: 유효한 양수 TTC 일 때만 약도를 억제한다
    if (typeof ttcSec === 'number' && Number.isFinite(ttcSec) && ttcSec > 0 && ttcSec <= BLE_TURN_IMMINENT_TTC_SEC) {
      const hold = Math.min(BLE_TURN_SUPPRESS_HOLD_MS, Math.max(1000, ttcSec * 1000))
      this.sketchSuppressUntil = Math.max(this.sketchSuppressUntil, nowMs + hold)
      return
    }
    this.sketchSuppressUntil = 0
  }

  /** 임계 상태(BACKGROUND_RISK·RECOVERING·경로 이탈) 설정/해제 — 이 동안 약도를 미룬다 */
  setCriticalStatus(status: CriticalStatusKind | null, nowMs: number): void {
    this.criticalStatus = status
    this.criticalUntil = status ? nowMs + BLE_CRITICAL_STATUS_HOLD_MS : 0
  }

  getCriticalStatus(): CriticalStatusKind | null {
    return this.criticalStatus
  }

  criticalStatusActive(nowMs: number): boolean {
    return this.criticalStatus != null && nowMs < this.criticalUntil
  }

  /** v1.1.0 — 약도 전송을 지금 억제하는가(회전 임박 또는 임계 상태 우선 창) */
  sketchSuppressed(nowMs: number): boolean {
    if (nowMs < this.sketchSuppressUntil) return true
    if (!this.criticalStatusActive(nowMs)) return false
    // v1.3.0(continuousSketchV2) — OFF_ROUTE 는 억제 대상이 아니다(지도가 가장 필요한 순간)
    if (this.continuousSketch && this.criticalStatus === 'OFF_ROUTE') return false
    return true
  }

  /** 약도 억제가 풀리기까지 남은 시간(ms) */
  sketchSuppressWaitMs(nowMs: number): number {
    const criticalWait = this.criticalStatusActive(nowMs) && !(this.continuousSketch && this.criticalStatus === 'OFF_ROUTE')
      ? this.criticalUntil - nowMs
      : 0
    const until = Math.max(this.sketchSuppressUntil - nowMs, criticalWait)
    return Math.max(0, until)
  }

  /**
   * v1.3.0(continuousSketchV2) — 억제 상태(회전 임박·임계 상태)에서도 최대 하트비트 간격마다 1프레임은 보장하는 하트비트.
   * v1.3.2(heartbeatDecoupled) — 간격 2,000ms → 4,000ms. 롤백이면 LEGACY 2,000ms.
   */
  sketchHeartbeatIntervalMs(): number {
    return this.stableOn('heartbeatDecoupled') ? SKETCH_HEARTBEAT_MS : LEGACY_SKETCH_HEARTBEAT_MS
  }

  sketchHeartbeatDue(nowMs: number): boolean {
    return nowMs - this.lastSketchAt >= this.sketchHeartbeatIntervalMs()
  }

  /** v1.3.2(urgentBudgetReserved) — 하트비트가 긴급 토큰버킷과 분리돼 있는가 */
  heartbeatSeparate(): boolean {
    return this.stableOn('urgentBudgetReserved')
  }

  /**
   * v1.3.2 — 억제 상태 하트비트 전송 가능 판정.
   *  · urgentBudgetReserved ON  → 별도 heartbeatSketchBudget + 공통 이미지 예산 + 4,000ms 간격(긴급 버킷 소비 0회)
   *  · OFF(또는 마스터 OFF)     → v1.3.1 그대로 sketchUrgentReady(긴급 토큰버킷 경유)
   */
  sketchHeartbeatReady(nowMs: number): boolean {
    if (this.congested) return false
    if (!this.heartbeatSeparate()) return this.sketchUrgentReady(nowMs)
    if (!this.sketchHeartbeatDue(nowMs)) return false
    if (!this.heartbeatBudget.canConsume(SKETCH_IMAGE_BYTES, nowMs)) return false
    return this.sharedImageOk(SKETCH_IMAGE_BYTES, nowMs)
  }

  /** v1.3.2 — 하트비트 전용 예산으로 실제 나간 바이트(최근 60초) */
  heartbeatSketchBytesLastMinute(nowMs: number): number {
    return this.heartbeatBudget.bytesLastMinute(nowMs)
  }

  heartbeatSketchBudgetRemaining(nowMs: number): number {
    return this.heartbeatBudget.remaining(nowMs)
  }

  // ------------------------------------------------------------------ v1.3.2(adaptiveSketchInterval) 속도·상황 적응형 약도 간격
  /** 적응형 간격이 켜져 있는가(마스터 AND adaptiveSketchInterval) */
  adaptiveSketchOn(): boolean {
    return this.stableOn('adaptiveSketchInterval')
  }

  /**
   * v1.3.2 — fix 마다 속도·정지·TTC 를 반영해 약도 페이스를 정한다.
   *  · 정지(paused 또는 신뢰 속도 ≤0.35 m/s) → stop (위치 기반 재기준 생략)
   *  · 빠른 걸음 ≥1.9 m/s 또는 회전 임박 TTC ≤5초 → fast (3,000ms)
   *  · 저속 ≤0.8 m/s 또는 정지 후 5초 유예 → slow (5,000ms)
   *  · 그 밖 → walk (4,000ms)
   */
  setSketchAdaptiveContext(ctx: SketchAdaptiveContext): void {
    if (!this.adaptiveSketchOn()) return
    const now = Number.isFinite(ctx.nowMs) ? ctx.nowMs : 0
    const speed =
      ctx.speedReliable && typeof ctx.speedMps === 'number' && Number.isFinite(ctx.speedMps) ? ctx.speedMps : null
    const ttc = typeof ctx.ttcSec === 'number' && Number.isFinite(ctx.ttcSec) ? ctx.ttcSec : null
    let next: SketchPace
    if (ctx.paused === true || (speed != null && speed <= SKETCH_ADAPTIVE_STOP_MPS)) next = 'stop'
    else if ((ttc != null && ttc <= SKETCH_ADAPTIVE_TTC_FAST_SEC) || (speed != null && speed >= SKETCH_ADAPTIVE_FAST_MPS)) next = 'fast'
    else if ((speed != null && speed <= SKETCH_ADAPTIVE_SLOW_MPS) || now < this.afterStopUntil) next = 'slow'
    else next = 'walk'
    this.pace = next
  }

  sketchPace(): SketchPace {
    return this.adaptiveSketchOn() ? this.pace : 'walk'
  }

  /**
   * v1.3.2 — 출발 감지: 정지 뒤 움직임이 확인되면 첫 프레임을 즉시 보내고(간격 시계 초기화)
   * 정지 후 저속 간격(5,000ms) 유예 창을 연다.
   */
  noteSketchDeparture(nowMs: number): void {
    this.lastSketchAt = -Infinity
    this.afterStopUntil = nowMs + SKETCH_ADAPTIVE_AFTER_STOP_MS
    this.sketchPendingSince = null
  }

  /** v1.3.2 — 약도 기준점이 바뀌었다(내용 변화). 정지 중에도 실제 내용 변화 프레임은 보낼 수 있게 한다 */
  noteSketchAnchorChanged(): void {
    this.contentDirty = true
  }

  // ------------------------------------------------------------------ v1.0.0(#2 #3) 긴급 약도 · 적체 · 공통 예산
  /** BLE 적체 상태 설정 — true 면 긴급 약도를 멈추고 약도 간격을 5초로 폴백 */
  setCongested(on: boolean): void {
    this.congested = on === true
  }

  isCongested(): boolean {
    return this.congested
  }

  /** 현재 약도 예약 간격(ms) — 적체면 5초 폴백 · v1.3.2(adaptiveSketchInterval)면 페이스별 3/4/5초, 정지 시 생략(∞, 내용 변화만 5초) */
  sketchIntervalMs(): number {
    if (this.congested) {
      return Math.max(this.intervals.sketchMs, this.intervals.congestedSketchMs ?? URGENT_SKETCH_CONGESTED_INTERVAL_MS)
    }
    if (!this.adaptiveSketchOn()) return this.intervals.sketchMs
    if (this.pace === 'fast') return SKETCH_ADAPTIVE_FAST_MS
    if (this.pace === 'walk') return SKETCH_ADAPTIVE_WALK_MS
    if (this.pace === 'slow') return SKETCH_ADAPTIVE_SLOW_MS
    // stop — 위치 변화 없는 재기준은 needsReanchor 가 이미 막는다. 실제 내용 변화가 있을 때만 1장
    return this.contentDirty ? SKETCH_ADAPTIVE_SLOW_MS : Infinity
  }

  /** v1.3.2 — 긴급 전송이 예약 티어를 앞질렀는지 판정하는 기준 간격(정지여도 유한값) */
  private reservedSketchMs(): number {
    if (!this.adaptiveSketchOn()) return this.intervals.sketchMs
    if (this.pace === 'fast') return SKETCH_ADAPTIVE_FAST_MS
    if (this.pace === 'walk') return SKETCH_ADAPTIVE_WALK_MS
    return SKETCH_ADAPTIVE_SLOW_MS
  }

  /** v1.0.0(#2) — 긴급 약도 하한(1,500ms)이 지났는가 */
  sketchUrgentDue(nowMs: number): boolean {
    if (this.congested) return false
    return nowMs - this.lastSketchAt >= Math.min(this.intervals.sketchMs, this.intervals.urgentSketchMs ?? URGENT_SKETCH_MIN_MS)
  }

  sketchUrgentBudgetOk(nowMs: number): boolean {
    if (this.congested) return false
    return this.urgentSketchBudget.canConsume(SKETCH_IMAGE_BYTES, nowMs)
  }

  /** 공통 이미지 예산까지 통과해야 긴급 약도를 보낸다 */
  sketchUrgentReady(nowMs: number): boolean {
    if (!this.sketchUrgentDue(nowMs) || !this.sketchUrgentBudgetOk(nowMs)) return false
    return this.sharedImageOk(SKETCH_IMAGE_BYTES, nowMs)
  }

 /** 긴급 약도를 보내기까지 남은 하한 시간(ms) */
  sketchUrgentWaitMs(nowMs: number): number {
    const minMs = Math.min(this.intervals.sketchMs, this.intervals.urgentSketchMs ?? URGENT_SKETCH_MIN_MS)
    return Math.max(0, minMs - (nowMs - this.lastSketchAt))
  }

  sketchUrgentBudgetRemaining(nowMs: number): number {
    return this.urgentSketchBudget.remaining(nowMs)
  }

  sketchUrgentBytesLastMinute(nowMs: number): number {
    return this.urgentSketchBudget.bytesLastMinute(nowMs)
  }

  /** v1.0.0(#3) — 공통 이미지 예산에 bytes 를 더 보내도 되는가 */
  sharedImageOk(bytes: number, nowMs: number): boolean {
    if (!this.sharedBudgetEnabled) return true
    return this.sharedBudget.canSend(bytes, nowMs)
  }

  /** v1.0.0(#3) — 공통 이미지 예산 대기(ms) */
  sharedImageWaitMs(bytes: number, nowMs: number): number {
    if (!this.sharedBudgetEnabled) return 0
    return this.sharedBudget.waitMs(bytes, nowMs)
  }

  sharedImageBytesLastMinute(nowMs: number): number {
    return this.sharedBudget.bytesLastMinute(nowMs)
  }

  sharedImageRemaining(nowMs: number): number {
    return this.sharedBudget.remaining(nowMs)
  }

  fastDue(nowMs: number): boolean {
    return nowMs - this.lastFastAt >= this.intervals.fastMs
  }

  dialDue(nowMs: number): boolean {
    return nowMs - this.lastDialAt >= this.intervals.dialMs
  }

  /** v0.8.1 — 긴급 다이얼 간격(하한 1,000ms)이 지났는가 */
  dialUrgentDue(nowMs: number): boolean {
    return nowMs - this.lastDialAt >= Math.min(this.intervals.dialMs, URGENT_DIAL_MIN_MS)
  }

  /** v0.8.1 — 긴급 다이얼을 지금 보낼 수 있는가(간격 + 추가 예산). 약도 예산은 없다(5초 유지) */
  urgentDialReady(nowMs: number): boolean {
    return this.dialUrgentDue(nowMs) && this.urgentBudget.canConsume(DIAL_IMAGE_BYTES, nowMs)
  }

  /** 긴급 다이얼을 보내기까지 기다릴 시간(ms) — 간격 하한과 예산 충전 중 더 긴 쪽이 아니라 간격만 본다(예산 부족 시 예약 간격이 보낸다) */
  dialUrgentWaitMs(nowMs: number): number {
    const minMs = Math.min(this.intervals.dialMs, URGENT_DIAL_MIN_MS)
    const waitInterval = Math.max(0, minMs - (nowMs - this.lastDialAt))
    if (waitInterval > 0) return waitInterval
    const need = DIAL_IMAGE_BYTES - this.urgentBudget.remaining(nowMs)
    if (need <= 0) return 0
    const refillPerMs = URGENT_BUDGET_PER_MIN_BYTES / 60_000
    return Math.min(this.dialWaitMs(nowMs), refillPerMs > 0 ? Math.ceil(need / refillPerMs) : this.dialWaitMs(nowMs))
  }

  urgentBudgetRemaining(nowMs: number): number {
    return this.urgentBudget.remaining(nowMs)
  }

  urgentBytesLastMinute(nowMs: number): number {
    return this.urgentBudget.bytesLastMinute(nowMs)
  }

  sketchDue(nowMs: number): boolean {
    return nowMs - this.lastSketchAt >= this.sketchIntervalMs()
  }

  /**
   * v0.9.3 — 탭 보기 전환 스케치 긴급 전송.
   *  · 하한 SKETCH_SWITCH_MIN_MS(5000ms 티어보다 짧으면 그 간격)가 지났고
   *  · 전환 전용 예산(버스트 2회 · 10초에 2회 충전)이 남았을 때만 즉시 보낸다.
   * 예산이 없으면 호출부가 기존 sketchDue(5초) 티어로 폴백한다.
   */
  sketchSwitchDue(nowMs: number): boolean {
    return nowMs - this.lastSketchAt >= Math.min(this.intervals.sketchMs, SKETCH_SWITCH_MIN_MS)
  }

  sketchSwitchBudgetOk(nowMs: number): boolean {
    return this.sketchSwitchBudget.canConsume(SKETCH_IMAGE_BYTES, nowMs)
  }

  sketchSwitchReady(nowMs: number): boolean {
    return this.sketchSwitchDue(nowMs) && this.sketchSwitchBudgetOk(nowMs)
  }

  /** 긴급 스케치를 보내기까지 남은 하한 시간(ms) */
  sketchSwitchWaitMs(nowMs: number): number {
    return Math.max(0, Math.min(this.intervals.sketchMs, SKETCH_SWITCH_MIN_MS) - (nowMs - this.lastSketchAt))
  }

  sketchSwitchBudgetRemaining(nowMs: number): number {
    return this.sketchSwitchBudget.remaining(nowMs)
  }

  sketchSwitchBytesLastMinute(nowMs: number): number {
    return this.sketchSwitchBudget.bytesLastMinute(nowMs)
  }

  fastWaitMs(nowMs: number): number {
    return Math.max(0, this.intervals.fastMs - (nowMs - this.lastFastAt))
  }

  dialWaitMs(nowMs: number): number {
    return Math.max(0, this.intervals.dialMs - (nowMs - this.lastDialAt))
  }

  sketchWaitMs(nowMs: number): number {
    const iv = this.sketchIntervalMs()
    if (!Number.isFinite(iv)) return Infinity
    return Math.max(0, iv - (nowMs - this.lastSketchAt))
  }

  markFastSent(nowMs: number): void {
    this.lastFastAt = nowMs
  }

  /** 화면을 새로 구축(rebuild)한 직후 — 이미지 간격 시계를 초기화해 첫 다이얼·약도를 바로 보낸다 */
  resetImageTimers(): void {
    this.lastDialAt = -Infinity
    this.lastSketchAt = -Infinity
    this.sketchPendingSince = null
    this.lastSentTier = null
  }

  markDialSent(nowMs: number, urgent = false): void {
    // v0.8.1 — 긴급 다이얼이 기존 1.5초 예약 간격보다 먼저 나갔을 때만 추가 예산을 소모한다(대체 시 중복 계산 금지)
    if (urgent && nowMs - this.lastDialAt < this.intervals.dialMs) {
      this.urgentBudget.consume(DIAL_IMAGE_BYTES, nowMs)
    }
    this.sharedBudget.record(DIAL_IMAGE_BYTES, nowMs)
    this.lastDialAt = nowMs
    this.lastSentTier = 'dial'
  }

  /**
   * v0.9.3 — 약도 전송 기록. 긴급 전송은 종류별로 전용 예산을 소모한다:
   *  · kind 'switch'(기본) = 탭 보기 전환 전용 예산(v0.9.3)
   *  · kind 'urgent' = v1.0.0 긴급 약도 예산(큰 회전·임박·이탈·재탐색·목적지 변경)
   * 둘 다 예약 간격보다 먼저 나갔을 때만 소모한다(예약 전송은 대체이므로 중복 계산하지 않는다).
   */
  markSketchSent(nowMs: number, urgent = false, kind: 'switch' | 'urgent' | 'heartbeat' = 'switch'): void {
    if (urgent && nowMs - this.lastSketchAt < this.reservedSketchMs()) {
      if (kind === 'urgent') this.urgentSketchBudget.consume(SKETCH_IMAGE_BYTES, nowMs)
      else if (kind === 'heartbeat') this.heartbeatBudget.consume(SKETCH_IMAGE_BYTES, nowMs)
      else this.sketchSwitchBudget.consume(SKETCH_IMAGE_BYTES, nowMs)
    }
    this.sharedBudget.record(SKETCH_IMAGE_BYTES, nowMs)
    this.lastSketchAt = nowMs
    this.sketchPendingSince = null
    this.lastSentTier = 'sketch'
    this.contentDirty = false
  }

  noteSketchPending(nowMs: number): void {
    if (this.sketchPendingSince == null) this.sketchPendingSince = nowMs
  }

  /** 약도가 최대 대기(15초)를 넘겼는가 — 기아 방지용 우선순위 판단 */
  sketchStarved(nowMs: number): boolean {
    return this.sketchPendingSince != null && nowMs - this.sketchPendingSince >= this.intervals.sketchMaxWaitMs
  }

  /**
   * 약도 기준점(anchor)을 다시 잡아야 하는가 — Slow 정책(10m · 15° · 축척 경계)을 통과했을 때만.
   * 같은 프레임에서 alongM 이 2~5m 움직였다는 이유로는 절대 다시 잡지 않는다(O-1).
   */
  needsReanchor(prev: SketchAnchor | null, cur: SketchAnchorCandidate): boolean {
    if (!prev) return true
    if (prev.modal !== cur.modal || prev.facilityId !== cur.facilityId || prev.routeRevision !== cur.routeRevision) return true
    if (prev.spanM !== cur.spanM) return true
    if (prev.roadTag !== cur.roadTag) return true
    if (prev.arrived !== cur.arrived || prev.offRoute !== cur.offRoute) return true
    if ((prev.bannerText ?? '') !== (cur.bannerText ?? '')) return true
    if ((prev.cameraStage ?? 0) !== (cur.cameraStage ?? 0)) return true
    if (cur.modal === 'route' && prev.nextStepIndex !== cur.nextStepIndex) return true
    if (headingBasisChanged(prev.headingDeg, cur.headingDeg)) return true
    if (angleDelta(prev.headingDeg, cur.headingDeg) >= this.intervals.sketchRotateDeg) return true
    // v1.3.2(adaptiveSketchInterval) — 정지(위치 변화 없음) 중에는 위치 이동만으로 재기준하지 않는다(생략)
    if (this.adaptiveSketchOn() && this.pace === 'stop') return false
    if (haversineM(prev.lat, prev.lon, cur.lat, cur.lon) >= this.intervals.sketchMoveM) return true
    return false
  }

  /** 직선 약도 고정 축척 단계 — 300/500/750/1000m, 경계 15% 히스테리시스 */
  stableSpanForDistance(distanceM: number, prevSpan: number | null): number {
    const d = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
    const raw = Math.max(SKETCH_SCALE_STEPS_M[0], Math.min(SKETCH_SCALE_STEPS_M[SKETCH_SCALE_STEPS_M.length - 1], d * 4))
    if (prevSpan != null && Number.isFinite(prevSpan) && prevSpan > 0) {
      const margin = SKETCH_SCALE_HYSTERESIS * prevSpan
      if (raw >= prevSpan - margin && raw <= prevSpan + margin) return prevSpan
    }
    let best: number = SKETCH_SCALE_STEPS_M[0]
    let bestDiff = Infinity
    for (const step of SKETCH_SCALE_STEPS_M) {
      const diff = Math.abs(step - raw)
      if (diff < bestDiff - 1e-9) {
        best = step
        bestDiff = diff
      }
    }
    return best
  }

  /** 경로 약도 표시 폭의 15% 히스테리시스 — 경계에서 반복 재생성 방지 */
  spanWithHysteresis(nextSpan: number, prevSpan: number | null): number {
    if (prevSpan == null || !Number.isFinite(prevSpan) || prevSpan <= 0) return nextSpan
    const ratio = Math.abs(nextSpan - prevSpan) / prevSpan
    return ratio < SKETCH_SCALE_HYSTERESIS ? prevSpan : nextSpan
  }

  /** 약도 이미지 키 — O-1: 원시 1° heading·5m alongM 없이 정책을 통과한 기준값만으로 만든다 */
  buildSketchKey(anchor: SketchAnchor): string {
    const latCell = Math.round(anchor.lat * 1e4)
    const lonCell = Math.round(anchor.lon * 1e4)
    const step = this.intervals.sketchRotateDeg || RENDER_SKETCH_ROTATE_DEG
    const buckets = Math.max(1, Math.round(360 / step))
    const headingBucket = anchor.headingDeg == null || !Number.isFinite(anchor.headingDeg)
      ? 'N'
      : String((Math.round(anchor.headingDeg / step) % buckets + buckets) % buckets)
    return [
      anchor.modal,
      `${latCell}_${lonCell}`,
      anchor.facilityId,
      Math.round(anchor.spanM),
      headingBucket,
      anchor.routeRevision,
      anchor.nextStepIndex == null ? '' : anchor.nextStepIndex,
      anchor.offRoute ? 1 : 0,
      anchor.arrived ? 1 : 0,
      anchor.roadTag,
      // v0.8.0 — 배너 문구가 있을 때만 덱붙인다(기존 10토큰 키 유지)
      ...(anchor.bannerText ? [anchor.bannerText] : []),
      // v1.1.2 (E-70) — 카메라 앵커 단계가 0(가운데)일 때는 붙이지 않는다(기존 키 형태 유지). 0.6/0.7 일 때만 `c1`/`c2`
      ...((anchor.cameraStage ?? 0) > 0 ? [`c${anchor.cameraStage}`] : []),
    ].join('|')
  }

  /** 도로 데이터 요청 폭 — 화면 표시 폭의 1.5배(넉넉히 받아 이동 중 재사용) */
  roadFetchSpan(viewSpanM: number): number {
    return Math.max(300, Math.round((viewSpanM * 1.5) / 50) * 50)
  }

  /** 도로 데이터 키 — 데이터 출처·커버리지 셀·표시 폭. **heading 은 넣지 않는다**(회전으로 재요청 0회) */
  roadDataKey(lat: number, lon: number, viewSpanM: number, dataTag: string): string {
    const cell = Math.max(20, viewSpanM / 4)
    const ky = 110540
    const kx = Math.cos((lat * Math.PI) / 180) * 111320
    return `${dataTag}:${Math.round((lat * ky) / cell)}:${Math.round((lon * kx) / cell)}:${Math.round(viewSpanM)}`
  }

  /** 기존 도로 데이터가 새 화면 영역을 덮는가 — 커버리지 기준 재사용 판정(셀 경계 흔들림 없이 중심 거리로 판정) */
  roadCovers(loaded: RoadCoverage | null, lat: number, lon: number, viewSpanM: number, dataTag: string): boolean {
    if (!loaded) return false
    // v1.1.2 (E-70) — 넓은 폭(spanM)으로 이미 받아 둔 도로선은 더 좁아진 화면에도 그대로 재사용한다(앵커 단계 축척 변화 등).
    //  좁은 폭을 더 넓은 화면에 쓰는 것은 종전대로 불가(false).
    if (loaded.spanM < viewSpanM) return false
    if (!loaded.key.startsWith(`${dataTag}:`)) return false
    const reuseRadius = Math.max(0, (loaded.fetchSpanM - viewSpanM) / 2)
    return haversineM(loaded.lat, loaded.lon, lat, lon) <= reuseRadius
  }

  /**
   * 이미지 우선순위 — 다이얼(Medium) 우선, 단 ① 약도가 15초 넘게 밀렸으면 약도 먼저
   * ② 둘 다 준비됐고 직전에 다이얼을 보냈으면 약도를 번갈아 보낸다(약도 기아 방지·최신 1개 병합).
   */
  pickImageFirst(available: { dial: boolean; sketch: boolean }, nowMs: number): 'dial' | 'sketch' | null {
    if (!available.dial && !available.sketch) return null
    if (available.sketch && this.sketchStarved(nowMs)) return 'sketch'
    if (available.dial && available.sketch) return this.lastSentTier === 'dial' ? 'sketch' : 'dial'
    if (available.dial) return 'dial'
    if (available.sketch) return 'sketch'
    return null
  }
}

export { DIAL_DIRECTION_STEP_DEG }
