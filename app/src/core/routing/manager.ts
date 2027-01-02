/**
 * Routing Manager(v0.4.0) — 호출 정책·예산·캐시·늦은 응답 차단(회의록 B-5~B-7).
 *
 * 정책(앱 자체 상한):
 *  - 요청은 사용자가 `도보 경로`(안경 이동 화면 길게 누르기)를 명시적으로 눌렀을 때만 1회.
 *  - 진행 중 중복 차단 · 캐시 최대 5분(동일 시설·provider·출발지 25m 내 + 기존 경로에 60m 내 연결).
 *  - 최소 간격 30초 · 수동 재계산 여정당 최대 3회 · 앱 자체 일일 상한 50회 · 타임아웃 6초.
 *  - 실패 자동 재시도 없음 · 다른 provider 자동 전환 없음.
 *  - requestId·destinationId·AbortController 로 목적지를 바꾼 뒤 늦게 온 이전 응답을 버린다.
 *  - 좌표·키는 저장하지 않는다(설정 저장소에는 날짜·횟수만).
 */
import {
  ROUTE_AUTO_MAX_PER_TRIP,
  ROUTE_CACHE_ORIGIN_RADIUS_M,
  ROUTE_CACHE_TTL_MS,
  ROUTE_DAILY_CAP,
  ROUTE_MAX_MANUAL_REROUTES,
  ROUTE_MIN_INTERVAL_MS,
  ROUTE_TIMEOUT_MS,
  ROUTE_V2_COOLDOWN_MS,
  ROUTE_V2_DAILY_CAP,
} from '../../config.ts'
import { haversineM } from '../geo.ts'
import { fetchOrsRoute, orsProvider } from './ors.ts'
import { fetchTmapRoute, tmapProvider } from './tmap.ts'
import type { RoutingSettingsStore } from './settings.ts'
import { coordsToTrackPoints, cumulativeDistances, projectOnPolyline, type TrackPoint } from './tracker.ts'
import {
  RoutingError,
  type Coord,
  type ProviderId,
  type RouteResult,
  type RoutingErrorKind,
  type RoutingProvider,
} from './types.ts'
import { redactSecrets } from './redact.ts'

export type RouteRejectKind = 'busy' | 'cooldown' | 'manual_limit' | 'cancelled'
export type RouteFailureKind = RoutingErrorKind | RouteRejectKind

export type RouteOutcome =
  | { ok: true; result: RouteResult; cached: boolean; requestId: number }
  | { ok: false; kind: RouteFailureKind; requestId: number; status?: number; detail?: string; retryAfterMs?: number }

export interface RouteInput {
  origin: Coord
  destination: Coord
  destinationId: string
}

export interface RoutingManagerDeps {
  settings: RoutingSettingsStore
  providers?: Partial<Record<ProviderId, RoutingProvider>>
  fetchImpl?: typeof fetch
  now?: () => Date
  timeoutMs?: number
  dailyCap?: number
  minIntervalMs?: number
  maxManualReroutes?: number
  /** v0.8.0 — 옵트인 자동 재탐색 이동당 상한(기본 3). 수동 재탐색 예산과 별도로 센다 */
  maxAutoReroutes?: number
  cacheTtlMs?: number
  cacheOriginRadiusM?: number
  /** 오프라인 판정(기본 navigator.onLine === false) */
  online?: () => boolean
}

/** 키 테스트 전용 고정 좌표(서울시청 부근 약 130m) — 사용자 위치를 보내지 않는다. */
export const KEY_TEST_REQUEST = {
  origin: [126.978, 37.5665] as Coord,
  destination: [126.9788, 37.5675] as Coord,
}

/** 캐시된 경로에 이만큼(m) 안에서 연결되면 같은 경로로 본다 */
export const ROUTE_CACHE_CONNECT_M = 60

interface CacheEntry {
  result: RouteResult
  provider: ProviderId
  keyId: string
  destinationId: string
  destination: Coord
  origin: Coord
  fetchedAt: number
  points: TrackPoint[]
  cum: number[]
}

function keyIdOf(key: string | null): string {
  if (!key) return ''
  return `${key.length}:${key.slice(-4)}`
}

function defaultOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') return navigator.onLine
  return true
}

export class RoutingManager {
  private settings: RoutingSettingsStore
  private providers: Record<ProviderId, RoutingProvider>
  private now: () => Date
  private timeoutMs: number
  private dailyCap: number
  private minIntervalMs: number
  private maxManualReroutes: number
  private maxAutoReroutes: number
  private cacheTtlMs: number
  private cacheOriginRadiusM: number
  private onlineFn: () => boolean

  private lastRequestAt: number | null = null
  private activeRequestId = 0
  private activeController: AbortController | null = null
  private inFlight = false
  private cache: CacheEntry | null = null
  private tripDestinationId: string | null = null
  private manualReroutes = 0
  private autoReroutes = 0

  constructor(deps: RoutingManagerDeps) {
    this.settings = deps.settings
    const fetchImpl = deps.fetchImpl
    const now = deps.now ?? (() => new Date())
    this.providers = {
      ors:
        deps.providers?.ors ??
        (fetchImpl
          ? { ...orsProvider, fetchRoute: (req, signal, key) => fetchOrsRoute(req, key, { signal, fetchImpl, now }) }
          : orsProvider),
      tmap:
        deps.providers?.tmap ??
        (fetchImpl
          ? { ...tmapProvider, fetchRoute: (req, signal, key) => fetchTmapRoute(req, key, { signal, fetchImpl, now }) }
          : tmapProvider),
    }
    this.now = now
    this.timeoutMs = deps.timeoutMs ?? ROUTE_TIMEOUT_MS
    this.dailyCap = deps.dailyCap ?? ROUTE_DAILY_CAP
    this.minIntervalMs = deps.minIntervalMs ?? ROUTE_MIN_INTERVAL_MS
    this.maxManualReroutes = deps.maxManualReroutes ?? ROUTE_MAX_MANUAL_REROUTES
    this.maxAutoReroutes = deps.maxAutoReroutes ?? ROUTE_AUTO_MAX_PER_TRIP
    this.cacheTtlMs = deps.cacheTtlMs ?? ROUTE_CACHE_TTL_MS
    this.cacheOriginRadiusM = deps.cacheOriginRadiusM ?? ROUTE_CACHE_ORIGIN_RADIUS_M
    this.onlineFn = deps.online ?? defaultOnline
  }

  getDailyUsage(): { date: string; count: number; cap: number } {
    const u = this.settings.getDailyUsage()
    return { ...u, cap: this.dailyCap }
  }

  /**
   * v1.3.0(rerouteV2 · P0-1) — 회의 결론 정책을 manager 에 반영한다:
   *  · 이동당 자동 재탐색 3회 상한 폐지(단기 예산·디듀프는 AutoRerouteGuard v2 가 맡는다)
   *  · 최소 간격을 성공 후 쿨다운 10초로 낮춘다(연속 실패 백오프는 guard 가 따로 건다)
   *  · 일일 앱 상한을 단말 하드캡 800건/일로 올린다(TMAP Free 1,000/일의 80%) — 자동 200건 상한은 guard 담당
   */
  applyRerouteV2Policy(): void {
    this.maxAutoReroutes = Number.POSITIVE_INFINITY
    this.minIntervalMs = Math.min(this.minIntervalMs, ROUTE_V2_COOLDOWN_MS)
    this.dailyCap = Math.max(this.dailyCap, ROUTE_V2_DAILY_CAP)
  }

  isBusy(): boolean {
    return this.inFlight
  }

  /** v0.8.0 — 지금 요청하면 최소 간격(30초)에 걸리는가 — 남은 쿨다운(ms), 없으면 0 */
  cooldownRemainingMs(nowMs: number = this.now().getTime()): number {
    if (this.lastRequestAt == null) return 0
    return Math.max(0, this.minIntervalMs - (nowMs - this.lastRequestAt))
  }

  manualReroutesUsed(): number {
    return this.manualReroutes
  }

  /** v0.8.0 — 이번 이동에서 자동 재탐색으로 보낸 횟수(수동 예산과 별도) */
  autoReroutesUsed(): number {
    return this.autoReroutes
  }

  cachedRoute(): RouteResult | null {
    return this.cache?.result ?? null
  }

  /** 새 여정(같은 시설이면 유지) — 수동 재계산 횟수 초기화. */
  beginTrip(destinationId: string): void {
    if (this.tripDestinationId !== destinationId) {
      this.tripDestinationId = destinationId
      this.manualReroutes = 0
      this.autoReroutes = 0
    }
    this.cancelRoute()
  }

  endTrip(): void {
    this.tripDestinationId = null
    this.manualReroutes = 0
    this.autoReroutes = 0
    this.cancelRoute()
  }

  /** 진행 중인 요청 취소 — 늦게 온 응답은 requestId 불일치로 버린다. */
  cancelRoute(): void {
    this.activeRequestId++
    if (this.activeController) {
      try {
        this.activeController.abort()
      } catch {
        /* ignore */
      }
      this.activeController = null
    }
    this.inFlight = false
  }

  invalidateCache(): void {
    this.cache = null
  }

  private cacheMatches(input: RouteInput, provider: ProviderId, keyId: string): boolean {
    const c = this.cache
    if (!c) return false
    if (c.provider !== provider || c.keyId !== keyId || c.destinationId !== input.destinationId) return false
    const age = this.now().getTime() - c.fetchedAt
    if (age < 0 || age > this.cacheTtlMs) return false
    if (haversineM(c.destination[1], c.destination[0], input.destination[1], input.destination[0]) > 5) return false
    if (haversineM(c.origin[1], c.origin[0], input.origin[1], input.origin[0]) > this.cacheOriginRadiusM) return false
    // 기존 경로에 합리적으로 연결되는 위치인가(반대편 도로·건물 안 오인 방지)
    const proj = projectOnPolyline(c.points, c.cum, { lat: input.origin[1], lon: input.origin[0] })
    return proj.crossTrackM <= ROUTE_CACHE_CONNECT_M
  }

  /**
   * 도보 경로 1회 요청. 실패 자동 재시도·다른 provider 전환 없음.
   * 반환 kind 가 'busy' | 'cooldown' | 'manual_limit' | 'cancelled' 인 것은 호출 없이 거절한 경우다.
   */
  async requestRoute(input: RouteInput, opts: { reason?: 'initial' | 'reroute' | 'auto' } = {}): Promise<RouteOutcome> {
    const requestId = this.activeRequestId + 1
    if (this.inFlight) return { ok: false, kind: 'busy', requestId: this.activeRequestId }
    const reason = opts.reason ?? 'initial'

    if (this.tripDestinationId !== input.destinationId) {
      this.tripDestinationId = input.destinationId
      this.manualReroutes = 0
      this.autoReroutes = 0
    }
    // v0.5.4 BUG-06 — 수동 재탐색 횟수는 **실제 API 요청을 보낼 때만** 차감한다(사전 검사만 먼저)
    if (reason === 'reroute' && this.manualReroutes >= this.maxManualReroutes) {
      return { ok: false, kind: 'manual_limit', requestId: this.activeRequestId }
    }
    // v0.8.0 — 자동 재탐색은 수동 예산을 쓰지 않는다(별도 상한). 상한 도달 시 안전하게 거절만 한다
    if (reason === 'auto' && this.autoReroutes >= this.maxAutoReroutes) {
      return { ok: false, kind: 'manual_limit', requestId: this.activeRequestId }
    }

    const provider = this.settings.provider
    const key = this.settings.getKey(provider)
    if (!key) return { ok: false, kind: 'no_key', requestId: this.activeRequestId }
    if (this.onlineFn() === false) return { ok: false, kind: 'offline', requestId: this.activeRequestId }

    const usage = this.settings.getDailyUsage()
    if (usage.count >= this.dailyCap) return { ok: false, kind: 'daily_cap', requestId: this.activeRequestId }

    const keyId = keyIdOf(key)
    if (this.cacheMatches(input, provider, keyId)) {
      return { ok: true, result: this.cache!.result, cached: true, requestId: this.activeRequestId }
    }

    const nowMs = this.now().getTime()
    if (this.lastRequestAt != null && nowMs - this.lastRequestAt < this.minIntervalMs) {
      const retryAfterMs = Math.max(1, this.minIntervalMs - (nowMs - this.lastRequestAt))
      return { ok: false, kind: 'cooldown', requestId: this.activeRequestId, retryAfterMs }
    }

    // 여기서부터는 실제 요청 — 수동 재탐색이면 수동 예산, 자동이면 자동 예산을 1회 차감한다
    if (reason === 'reroute') this.manualReroutes++
    if (reason === 'auto') this.autoReroutes++
    this.inFlight = true
    const rid = ++this.activeRequestId
    this.lastRequestAt = nowMs
    await this.settings.incrementDaily()

    const ctrl = new AbortController()
    this.activeController = ctrl
    let timedOut = false
    // v0.7.1 F-05 — 타임아웃은 실제로 경합(Promise.race)으로 확정한다: provider 가 abort 를 무시하고
    // 늦게 응답해도 화면·캐시를 덮지 않는다. 타임아웃 시 활성 요청 세대를 올려 늦은 결과를 폐기한다.
    let resolveTimeout!: (v: 'timeout') => void
    const timeoutPromise = new Promise<'timeout'>((resolve) => { resolveTimeout = resolve })
    const timer = setTimeout(() => {
      timedOut = true
      try {
        ctrl.abort()
      } catch {
        /* ignore */
      }
      resolveTimeout('timeout')
    }, this.timeoutMs)
    try {
      const fetchPromise = this.providers[provider]
        .fetchRoute({ origin: input.origin, destination: input.destination }, ctrl.signal, key)
        .then(
          (result) => ({ kind: 'result' as const, result }),
          (error) => ({ kind: 'error' as const, error }),
        )
      const raced = await Promise.race([fetchPromise, timeoutPromise])
      if (raced === 'timeout' || timedOut) {
        this.activeRequestId++
        this.inFlight = false
        if (this.activeController === ctrl) this.activeController = null
        return { ok: false, kind: 'timeout', requestId: rid, detail: `timeout ${this.timeoutMs}ms` }
      }
      if (rid !== this.activeRequestId) return { ok: false, kind: 'cancelled', requestId: rid }
      if (raced.kind === 'error') {
        const e = raced.error
        const detail = redactSecrets(e instanceof Error ? e.message || e.name : String(e), [key])
        if (e instanceof RoutingError) return { ok: false, kind: e.kind, requestId: rid, status: e.status, detail }
        const name = (e as { name?: string } | null)?.name
        if (name === 'AbortError') return { ok: false, kind: 'cancelled', requestId: rid }
        return { ok: false, kind: 'network_error', requestId: rid, detail }
      }
      const result = raced.result
      if (!result || !Array.isArray(result.polyline) || result.polyline.length < 2) {
        return { ok: false, kind: 'bad_response', requestId: rid }
      }
      const points = coordsToTrackPoints(result.polyline)
      this.cache = {
        result,
        provider,
        keyId,
        destinationId: input.destinationId,
        destination: input.destination,
        origin: input.origin,
        fetchedAt: this.now().getTime(),
        points,
        cum: cumulativeDistances(points),
      }
      return { ok: true, result, cached: false, requestId: rid }
    } finally {
      clearTimeout(timer)
      if (this.activeController === ctrl) this.activeController = null
      // v0.5.4 BUG-15·NEW-03 — 취소 후 시작된 새 요청의 inFlight 를 늦은 finally 가 풀지 않게 한다
      if (rid === this.activeRequestId) this.inFlight = false
    }
  }

  /**
   * `키 테스트` — 명시적 탭 1회. 고정 좌표로만 요청하고(사용자 위치 미전송) 호출 예산(일일 50)에 포함한다.
   * 캐시·최소 간격과 분리, 진행 중 요청이 있으면 busy.
   */
  async testKey(provider: ProviderId, rawKey: string): Promise<RouteOutcome> {
    const key = String(rawKey ?? '').trim()
    if (!key) return { ok: false, kind: 'no_key', requestId: this.activeRequestId }
    if (this.inFlight) return { ok: false, kind: 'busy', requestId: this.activeRequestId }
    if (this.onlineFn() === false) return { ok: false, kind: 'offline', requestId: this.activeRequestId }
    if (this.settings.getDailyUsage().count >= this.dailyCap) return { ok: false, kind: 'daily_cap', requestId: this.activeRequestId }

    this.inFlight = true
    const rid = ++this.activeRequestId
    await this.settings.incrementDaily()
    const ctrl = new AbortController()
    this.activeController = ctrl
    let timedOut = false
    let resolveTimeout!: (v: 'timeout') => void
    const timeoutPromise = new Promise<'timeout'>((resolve) => { resolveTimeout = resolve })
    const timer = setTimeout(() => {
      timedOut = true
      try {
        ctrl.abort()
      } catch {
        /* ignore */
      }
      resolveTimeout('timeout')
    }, this.timeoutMs)
    try {
      const fetchPromise = this.providers[provider]
        .fetchRoute({ origin: KEY_TEST_REQUEST.origin, destination: KEY_TEST_REQUEST.destination }, ctrl.signal, key)
        .then(
          (result) => ({ kind: 'result' as const, result }),
          (error) => ({ kind: 'error' as const, error }),
        )
      const raced = await Promise.race([fetchPromise, timeoutPromise])
      if (raced === 'timeout' || timedOut) {
        this.activeRequestId++
        this.inFlight = false
        if (this.activeController === ctrl) this.activeController = null
        return { ok: false, kind: 'timeout', requestId: rid, detail: `timeout ${this.timeoutMs}ms` }
      }
      if (rid !== this.activeRequestId) return { ok: false, kind: 'cancelled', requestId: rid }
      if (raced.kind === 'error') {
        const e = raced.error
        const detail = redactSecrets(e instanceof Error ? e.message || e.name : String(e), [key])
        if (e instanceof RoutingError) return { ok: false, kind: e.kind, requestId: rid, status: e.status, detail }
        const name = (e as { name?: string } | null)?.name
        if (name === 'AbortError') return { ok: false, kind: 'cancelled', requestId: rid }
        return { ok: false, kind: 'network_error', requestId: rid, detail }
      }
      return { ok: true, result: raced.result, cached: false, requestId: rid }
    } finally {
      clearTimeout(timer)
      if (this.activeController === ctrl) this.activeController = null
      if (rid === this.activeRequestId) this.inFlight = false
    }
  }
}
