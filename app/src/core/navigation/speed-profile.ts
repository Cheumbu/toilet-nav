/**
 * v1.1.0 P0-5 speedProfileV1 — 3단계 속도 프로필(WALK · FAST · RUN) 적응 전환 + TTC(시간 기준) 회전 단계.
 *
 *  - 속도(최근 이동 속도, m/s)로 **자동 전환**한다(사용자가 모드를 직접 고르지 않는다).
 *  - 경계에서 반복 전환하지 않도록 히스테리시스를 둔다:
 *      WALK→FAST  ≥1.7 m/s · 1.5s      FAST→RUN  ≥2.5 m/s · 1.0s      WALK→RUN  ≥2.5 m/s · 1.0s
 *      RUN→FAST   ≤2.2 m/s · 3.0s       FAST→WALK ≤1.4 m/s · 3.0s      정지 ≤0.3 m/s · 2.0s
 *  - **위치 신뢰도가 낮으면 전환을 보류(hold)** 한다 — 속도·정지 타이머를 진행하지 않고 현재 프로필을 유지.
 *  - 정지가 확인되면 프로필은 WALK 로 내려가고 다시 움직일 때 조건부터 재평가한다(빠르게 다시 달리면 WALK→RUN).
 *  - TTC(Time-To-Turn) = 다음 회전까지 경로 거리 / 유효 속도. 단계 임계값(곧/준비/즉시)은 프로필별로 다르다:
 *      WALK 12/5/2s · FAST 14/6/2.5s · RUN 15/6/3s.
 *  - **달리기 지원은 사용자의 속도에 적응하는 것이지 달리기를 권장하는 것이 아니다.**
 *  - GPS `coords.heading` 은 **이동 방향(direction of travel)** 이지 사용자의 시선(머리) 방향이 아니다 —
 *    이 모듈의 헤딩 가중치(P1 `speedHeadingFusionV1`, 기본 OFF)도 이동 방향 기준이다.
 *  - 위치 예측(P1 `positionPredictionV1`, 기본 OFF)은 **표시 전용** — 도착·회전 완료·이탈 판정에는 절대 쓰지 않는다.
 */
import {
  BLE_TURN_IMMINENT_TTC_SEC,
  EST_OUTLIER_SPEED_MPS,
  FRESH_FAST_CHECKING_MS,
  FRESH_FAST_DELAY_MS,
  FRESH_FAST_STALE_MS,
  FRESH_RUN_CHECKING_MS,
  FRESH_RUN_DELAY_MS,
  FRESH_RUN_STALE_MS,
  FRESH_WALK_CHECKING_MS,
  FRESH_WALK_DELAY_MS,
  FRESH_WALK_STALE_MS,
  SKETCH_PRERENDER_BLOCK_SEC,
  SKETCH_PRERENDER_SOON_SEC,
  SPEED_FAST_TO_RUN_HOLD_MS,
  SPEED_FAST_TO_RUN_MPS,
  SPEED_FAST_TO_WALK_HOLD_MS,
  SPEED_FAST_TO_WALK_MPS,
  SPEED_RUN_TO_FAST_HOLD_MS,
  SPEED_RUN_TO_FAST_MPS,
  SPEED_STOP_HOLD_MS,
  SPEED_STOP_MPS,
  SPEED_WALK_TO_FAST_HOLD_MS,
  SPEED_WALK_TO_FAST_MPS,
  TTC_FAST_NOW_SEC,
  TTC_FAST_PREPARE_SEC,
  TTC_FAST_SOON_SEC,
  TTC_LATCH_RELEASE_MARGIN,
  TTC_RUN_NOW_SEC,
  TTC_RUN_PREPARE_SEC,
  TTC_RUN_SOON_SEC,
  TTC_WALK_NOW_SEC,
  TTC_WALK_PREPARE_SEC,
  TTC_WALK_SOON_SEC,
} from '../../config.ts'
import { haversineM, normalizeDeg } from '../geo.ts'

export type SpeedProfileId = 'WALK' | 'FAST' | 'RUN'

export interface SpeedProfileParams {
  id: SpeedProfileId
  /** 대표 속도(m/s) — 표·시뮬레이션 기준 */
  representativeMps: number
  /** 위치 폴링 목표(ms) — 실측 전까지 참고값(플러그인은 v1.0.0 폴링 유지) */
  pollTargetMs: number
  /** 푸시 공백 판정(ms) */
  pushDegradedGapMs: number
  /** GOOD/FAIR 위치 EMA α (P1 adaptiveEmaV1 전까지는 참고값) */
  emaAlphaGood: number
  emaAlphaFair: number
  /** 표시 전용 lead-time 상한(초 · m) — P1 positionPredictionV1 */
  leadSec: number
  leadMeters: number
  /** 헤딩 EMA α 범위 */
  headingEmaMin: number
  headingEmaMax: number
  /** 헤딩 가중치(GPS : 나침반) — P1 speedHeadingFusionV1 */
  gpsHeadingWeight: number
  compassWeight: number
  /** TTC 단계 임계(초) */
  ttcSoonSec: number
  ttcPrepareSec: number
  ttcNowSec: number
  /** 약도 정책(참고값 — BLE 예산이 우선) */
  sketchMinMs: number
  sketchMoveM: number
  sketchMaxWaitMs: number
  /** 약도 전방 치우침 비율(0.60/0.70/0.80) — P1 sketchLookAheadV1 */
  lookAheadRatio: number
  /** 기본 화면 성격 — map: 약도+안내 · arrow: 화살표 중심(FAST) · run: 큰 화살표+남은 초(RUN) */
  ui: 'map' | 'arrow' | 'run'
  /** 위치 신선도 임계값(ms) — P0-4 locationFreshnessV1 */
  freshDelayMs: number
  freshCheckingMs: number
  freshStaleMs: number
}

export const SPEED_PROFILES: Record<SpeedProfileId, SpeedProfileParams> = {
  WALK: {
    id: 'WALK',
    representativeMps: 1.3,
    pollTargetMs: 1500,
    pushDegradedGapMs: 2000,
    emaAlphaGood: 0.72,
    emaAlphaFair: 0.5,
    leadSec: 0.5,
    leadMeters: 1,
    headingEmaMin: 0.3,
    headingEmaMax: 0.45,
    gpsHeadingWeight: 0.65,
    compassWeight: 0.35,
    ttcSoonSec: TTC_WALK_SOON_SEC,
    ttcPrepareSec: TTC_WALK_PREPARE_SEC,
    ttcNowSec: TTC_WALK_NOW_SEC,
    sketchMinMs: 3000,
    sketchMoveM: 3,
    sketchMaxWaitMs: 6000,
    lookAheadRatio: 0.6,
    ui: 'map',
    freshDelayMs: FRESH_WALK_DELAY_MS,
    freshCheckingMs: FRESH_WALK_CHECKING_MS,
    freshStaleMs: FRESH_WALK_STALE_MS,
  },
  FAST: {
    id: 'FAST',
    representativeMps: 2.1,
    pollTargetMs: 1000,
    pushDegradedGapMs: 1500,
    emaAlphaGood: 0.85,
    emaAlphaFair: 0.65,
    leadSec: 0.8,
    leadMeters: 2,
    headingEmaMin: 0.45,
    headingEmaMax: 0.65,
    gpsHeadingWeight: 0.85,
    compassWeight: 0.15,
    ttcSoonSec: TTC_FAST_SOON_SEC,
    ttcPrepareSec: TTC_FAST_PREPARE_SEC,
    ttcNowSec: TTC_FAST_NOW_SEC,
    sketchMinMs: 2500,
    sketchMoveM: 4,
    sketchMaxWaitMs: 4000,
    lookAheadRatio: 0.7,
    ui: 'arrow',
    freshDelayMs: FRESH_FAST_DELAY_MS,
    freshCheckingMs: FRESH_FAST_CHECKING_MS,
    freshStaleMs: FRESH_FAST_STALE_MS,
  },
  RUN: {
    id: 'RUN',
    representativeMps: 3.5,
    pollTargetMs: 750,
    pushDegradedGapMs: 1000,
    emaAlphaGood: 0.92,
    emaAlphaFair: 0.75,
    leadSec: 1.0,
    leadMeters: 4,
    headingEmaMin: 0.55,
    headingEmaMax: 0.8,
    gpsHeadingWeight: 0.95,
    compassWeight: 0.05,
    ttcSoonSec: TTC_RUN_SOON_SEC,
    ttcPrepareSec: TTC_RUN_PREPARE_SEC,
    ttcNowSec: TTC_RUN_NOW_SEC,
    sketchMinMs: 2000,
    sketchMoveM: 5,
    sketchMaxWaitMs: 3000,
    lookAheadRatio: 0.8,
    ui: 'run',
    freshDelayMs: FRESH_RUN_DELAY_MS,
    freshCheckingMs: FRESH_RUN_CHECKING_MS,
    freshStaleMs: FRESH_RUN_STALE_MS,
  },
}

export const SPEED_PROFILE_IDS: readonly SpeedProfileId[] = ['WALK', 'FAST', 'RUN'] as const

export function speedProfileOf(id: SpeedProfileId | null | undefined): SpeedProfileParams {
  return SPEED_PROFILES[id ?? 'WALK'] ?? SPEED_PROFILES.WALK
}

/** 속도 → 프로필(순수 함수 · 프로필 순서 0/1/2) */
export function speedProfileRank(id: SpeedProfileId): number {
  return id === 'RUN' ? 2 : id === 'FAST' ? 1 : 0
}

export interface SpeedProfileUpdate {
  profile: SpeedProfileId
  /** 프로필이 바뀌었는가 */
  changed: boolean
  /** 정지 확정(≤0.3 m/s · 2.0s) */
  stopped: boolean
  /** 이번 입력 속도(m/s) — 유효하지 않으면 null */
  speedMps: number | null
  /** 신뢰도 부족으로 전환을 보류했는가 */
  held: boolean
}

/**
 * 3단계 속도 프로필 자동 전환기 — 히스테리시스 + 저신뢰 보류.
 *  update(speedMps, confidenceOk, nowMs) 를 fix/틱마다 호출한다. 던지지 않는다.
 */
export class SpeedProfileTracker {
  private current: SpeedProfileId
  private stopped = false
  private stopSince: number | null = null
  private pendingTarget: SpeedProfileId | null = null
  private pendingSince = 0

  constructor(initial: SpeedProfileId = 'WALK') {
    this.current = initial
  }

  get profile(): SpeedProfileId {
    return this.current
  }

  get isStopped(): boolean {
    return this.stopped
  }

  reset(initial: SpeedProfileId = 'WALK'): void {
    this.current = initial
    this.stopped = false
    this.stopSince = null
    this.pendingTarget = null
    this.pendingSince = 0
  }

  private clearPending(): void {
    this.pendingTarget = null
    this.pendingSince = 0
  }

  private candidateFor(speedMps: number): { target: SpeedProfileId; holdMs: number } | null {
    switch (this.current) {
      case 'WALK':
        // WALK→RUN 직행 허용(빠르게 달리기 시작하면 1.0초에 RUN)
        if (speedMps >= SPEED_FAST_TO_RUN_MPS) return { target: 'RUN', holdMs: SPEED_FAST_TO_RUN_HOLD_MS }
        if (speedMps >= SPEED_WALK_TO_FAST_MPS) return { target: 'FAST', holdMs: SPEED_WALK_TO_FAST_HOLD_MS }
        return null
      case 'FAST':
        if (speedMps >= SPEED_FAST_TO_RUN_MPS) return { target: 'RUN', holdMs: SPEED_FAST_TO_RUN_HOLD_MS }
        if (speedMps <= SPEED_FAST_TO_WALK_MPS) return { target: 'WALK', holdMs: SPEED_FAST_TO_WALK_HOLD_MS }
        return null
      case 'RUN':
        if (speedMps <= SPEED_RUN_TO_FAST_MPS) return { target: 'FAST', holdMs: SPEED_RUN_TO_FAST_HOLD_MS }
        return null
    }
  }

  update(speedMps: number | null, confidenceOk: boolean, nowMs: number): SpeedProfileUpdate {
    const valid = typeof speedMps === 'number' && Number.isFinite(speedMps) && speedMps >= 0
    if (!valid || !confidenceOk) {
      // 저신뢰 보류 — 현재 프로필·정지 상태를 그대로 유지하고 전환 타이머를 진행하지 않는다
      return { profile: this.current, changed: false, stopped: this.stopped, speedMps: valid ? (speedMps as number) : null, held: true }
    }
    const speed = speedMps as number
    let changed = false

    // 정지 판정 — ≤0.3 m/s 가 2.0초
    if (speed < SPEED_STOP_MPS) {
      if (this.stopSince == null) this.stopSince = nowMs
      if (!this.stopped && nowMs - this.stopSince >= SPEED_STOP_HOLD_MS) {
        this.stopped = true
        this.clearPending()
        // 정지가 확인되면 프로필을 WALK 로 내린다(다시 움직일 때 조건부터 재평가 — WALK→RUN 직행 있음)
        if (this.current !== 'WALK') {
          this.current = 'WALK'
          changed = true
        }
      }
      return { profile: this.current, changed, stopped: this.stopped, speedMps: speed, held: false }
    }
    this.stopSince = null
    if (this.stopped) {
      this.stopped = false
      changed = true
    }

    const cand = this.candidateFor(speed)
    if (!cand) {
      this.clearPending()
      return { profile: this.current, changed: false, stopped: false, speedMps: speed, held: false }
    }
    if (this.pendingTarget !== cand.target) {
      this.pendingTarget = cand.target
      this.pendingSince = nowMs
    }
    if (nowMs - this.pendingSince >= cand.holdMs) {
      this.current = cand.target
      this.clearPending()
      changed = true
    }
    return { profile: this.current, changed, stopped: false, speedMps: speed, held: false }
  }
}

export interface SpeedSampleInput {
  lat: number
  lon: number
  atMs: number
  accuracyM?: number | null
  /** 브리지/GPS 가 직접 준 속도(m/s) — 있으면 우선 */
  gpsSpeedMps?: number | null
}

export interface SpeedSample {
  speedMps: number | null
  /** 이 표본을 프로필 전환에 써도 되는가(정확도·간격·범위) */
  reliable: boolean
}

/**
 * fix 위치 차이 + GPS speed 로 유효 이동 속도를 만든다(EMA 평활).
 *  - 정확도 > maxAccM(25m) 또는 unknown 은 보류.
 *  - dt 가 250ms 미만이거나 5초를 넘으면 거리 차분을 쓰지 않는다.
 *  - 12 m/s 초과(EST_OUTLIER_SPEED_MPS)는 이상치로 본다 — 4.0 m/s 달리기는 이상치가 아니다.
 */
export class SpeedSampler {
  private last: { lat: number; lon: number; atMs: number } | null = null
  private smoothed: number | null = null
  private alpha: number
  private maxAccM: number

  constructor(opts: { alpha?: number; maxAccM?: number } = {}) {
    this.alpha = opts.alpha ?? 0.5
    this.maxAccM = opts.maxAccM ?? 25
  }

  reset(): void {
    this.last = null
    this.smoothed = null
  }

  get value(): number | null {
    return this.smoothed
  }

  update(input: SpeedSampleInput): SpeedSample {
    if (!input || !Number.isFinite(input.lat) || !Number.isFinite(input.lon) || !Number.isFinite(input.atMs)) {
      return { speedMps: this.smoothed, reliable: false }
    }
    const acc = input.accuracyM
    const accOk = acc == null || !Number.isFinite(acc) || acc <= this.maxAccM
    let measured: number | null = null
    const gps = input.gpsSpeedMps
    if (typeof gps === 'number' && Number.isFinite(gps) && gps >= 0 && gps <= EST_OUTLIER_SPEED_MPS) measured = gps
    if (this.last) {
      const dt = input.atMs - this.last.atMs
      if (dt > 0) {
        const d = haversineM(this.last.lat, this.last.lon, input.lat, input.lon)
        const v = d / (dt / 1000)
        if (measured == null && dt >= 250 && dt <= 5000 && v <= EST_OUTLIER_SPEED_MPS) measured = v
      }
    }
    this.last = { lat: input.lat, lon: input.lon, atMs: input.atMs }
    if (measured == null || !accOk) return { speedMps: this.smoothed, reliable: false }
    this.smoothed = this.smoothed == null ? measured : this.smoothed + this.alpha * (measured - this.smoothed)
    if (this.smoothed < 0) this.smoothed = 0
    return { speedMps: this.smoothed, reliable: true }
  }
}

// --------------------------------------------------------------------------- TTC(Time-To-Turn) 회전 단계

/** TTC 회전 단계 — straight(평소 거리 안내) · soon(곧) · prepare(준비) · now(즉시 — '여기서' 글자는 거리·신뢰도 제한) · uncertain(신호 불확실 → 거리 기반 폴백) */
export type TtcStage = 'straight' | 'soon' | 'prepare' | 'now' | 'uncertain'

const TTC_RANK: Record<TtcStage, number> = { straight: 0, uncertain: 0, soon: 1, prepare: 2, now: 3 }

export interface TtcEvaluation {
  ttcSec: number | null
  stage: TtcStage
}

/** TTC → 단계(순수). 임계는 프로필별 */
export function ttcStageFor(ttcSec: number, profile: SpeedProfileParams): TtcStage {
  if (!Number.isFinite(ttcSec) || ttcSec < 0) return 'straight'
  if (ttcSec <= profile.ttcNowSec) return 'now'
  if (ttcSec <= profile.ttcPrepareSec) return 'prepare'
  if (ttcSec <= profile.ttcSoonSec) return 'soon'
  return 'straight'
}

/**
 * 다음 회전까지 거리(m)와 유효 속도(m/s) → TTC와 단계.
 * 속도가 없거나 정지(≤0.3 m/s)면 ttcSec=null · stage='straight' — 호출부는 거리 기반(v1.0.0)으로 폴백한다.
 */
export function evaluateTtc(distanceM: number, speedMps: number | null | undefined, profile: SpeedProfileParams): TtcEvaluation {
  if (typeof speedMps !== 'number' || !Number.isFinite(speedMps) || speedMps < SPEED_STOP_MPS) {
    return { ttcSec: null, stage: 'straight' }
  }
  if (!Number.isFinite(distanceM)) return { ttcSec: null, stage: 'straight' }
  const ttcSec = Math.max(0, distanceM) / speedMps
  return { ttcSec, stage: ttcStageFor(ttcSec, profile) }
}

/**
 * 회전 ID 단계 고정(latch) — 같은 회전 안에서 TTC 가 경계를 오가도 단계가 왕복하지 않게 한다.
 *  - 회전 키(routeRevision:nextStepIndex:maneuver)가 바뀌면(= 다른 회전·재탐색) 초기화.
 *  - 상향(soon→prepare→now)은 즉시.
 *  - 하향은 TTC 가 현재 단계 임계 × TTC_LATCH_RELEASE_MARGIN 을 넘어설 때만(실제 후퇴).
 */
export class TtcStageLatch {
  private key = ''
  private stage: TtcStage = 'straight'

  get current(): TtcStage {
    return this.stage
  }

  reset(): void {
    this.key = ''
    this.stage = 'straight'
  }

  update(args: { key: string; raw: TtcStage; ttcSec: number | null; profile: SpeedProfileParams }): TtcStage {
    if (args.key !== this.key) {
      this.key = args.key
      this.stage = args.raw
      return this.stage
    }
    if (TTC_RANK[args.raw] >= TTC_RANK[this.stage]) {
      this.stage = args.raw
      return this.stage
    }
    const limit =
      this.stage === 'now' ? args.profile.ttcNowSec : this.stage === 'prepare' ? args.profile.ttcPrepareSec : this.stage === 'soon' ? args.profile.ttcSoonSec : 0
    const ttc = args.ttcSec
    if (ttc == null || ttc > limit * TTC_LATCH_RELEASE_MARGIN) this.stage = args.raw
    return this.stage
  }
}

// --------------------------------------------------------------------------- P1 헬퍼(기본 OFF — 실기기 검증 후)

/** P1-3 speedHeadingFusionV1 — 프로필별 GPS:나침반 헤딩 가중치(포켓 모드면 GPS 100:0) */
export function speedHeadingWeights(profile: SpeedProfileId, pocketMode = false): { gps: number; compass: number } {
  if (pocketMode) return { gps: 1, compass: 0 }
  const p = speedProfileOf(profile)
  return { gps: p.gpsHeadingWeight, compass: p.compassWeight }
}

/** 원형 가중 평균(359°와 1°의 산술 평균 180° 오류 방지) — 합성 벡터가 너무 작으면(거의 반대) null */
export function circularWeightedMean(aDeg: number, wa: number, bDeg: number, wb: number): number | null {
  const a = normalizeDeg(aDeg)
  const b = normalizeDeg(bDeg)
  const x = wa * Math.cos((a * Math.PI) / 180) + wb * Math.cos((b * Math.PI) / 180)
  const y = wa * Math.sin((a * Math.PI) / 180) + wb * Math.sin((b * Math.PI) / 180)
  const r = Math.hypot(x, y)
  if (r < 1e-6) return null
  return normalizeDeg((Math.atan2(y, x) * 180) / Math.PI)
}

export interface PredictionInput {
  lat: number
  lon: number
  headingDeg: number | null
  speedMps: number | null
  locationFresh: boolean
  headingReliable: boolean
  speedReliable: boolean
  turning?: boolean
  nearManeuver?: boolean
  offRoute?: boolean
  /** 추정 지연(초) — 없으면 프로필 leadSec 를 쓴다 */
  estimatedLatencySec?: number
}

export interface PredictionResult {
  lat: number
  lon: number
  leadM: number
  applied: boolean
}

/**
 * P1-2 positionPredictionV1 — **표시 전용** 단기 예측 위치(기본 OFF).
 *  도착·회전 완료·경로 이탈 판정에는 절대 넘기지 않는다(호출부 계약). 조건이 안 맞으면 입력 위치 그대로.
 */
export function predictDisplayPosition(input: PredictionInput, profile: SpeedProfileId): PredictionResult {
  const p = speedProfileOf(profile)
  const base = { lat: input.lat, lon: input.lon, leadM: 0, applied: false }
  if (!input.locationFresh || !input.headingReliable || !input.speedReliable) return base
  if (input.headingDeg == null || !Number.isFinite(input.headingDeg)) return base
  if (input.speedMps == null || !Number.isFinite(input.speedMps) || input.speedMps < SPEED_STOP_MPS) return base
  if (input.turning || input.nearManeuver || input.offRoute) return base
  const latSec = typeof input.estimatedLatencySec === 'number' && Number.isFinite(input.estimatedLatencySec) ? Math.max(0, input.estimatedLatencySec) : p.leadSec
  const leadSec = Math.min(latSec, p.leadSec)
  const leadM = Math.min(input.speedMps * leadSec, p.leadMeters)
  if (!(leadM > 0)) return base
  const rad = (input.headingDeg * Math.PI) / 180
  const dLat = (leadM * Math.cos(rad)) / 110540
  const dLon = (leadM * Math.sin(rad)) / (Math.cos((input.lat * Math.PI) / 180) * 111320)
  return { lat: input.lat + dLat, lon: input.lon + dLon, leadM, applied: true }
}

/** P1-4 sketchLookAheadV1 — 약도 중심을 진행 방향 앞쪽으로 옮기는 거리(m): span×(ratio−0.5) */
export function lookAheadOffsetM(spanM: number, profile: SpeedProfileId): number {
  if (!Number.isFinite(spanM) || spanM <= 0) return 0
  const p = speedProfileOf(profile)
  return Math.round(spanM * (p.lookAheadRatio - 0.5) * 100) / 100
}

/** P1-5 sketchPreRenderV1 — 다음 회전 약도 선제 렌더 창(15초 전 ~ 3초 전) */
export function shouldPreRenderSketch(ttcSec: number | null | undefined): boolean {
  if (typeof ttcSec !== 'number' || !Number.isFinite(ttcSec)) return false
  return ttcSec <= SKETCH_PRERENDER_SOON_SEC && ttcSec > SKETCH_PRERENDER_BLOCK_SEC
}

/** P0-7 blePriorityV1 — 회전 임박(TTC ≤ 3초)이면 약도(20,736B) 전송을 억제한다 */
export function suppressSketchForTurn(ttcSec: number | null | undefined): boolean {
  if (typeof ttcSec !== 'number' || !Number.isFinite(ttcSec)) return false
  return ttcSec <= BLE_TURN_IMMINENT_TTC_SEC
}

/** P1-1 adaptiveEmaV1 — 프로필별 위치 EMA α(기본 OFF · 켤 때만 estimator 가 쓴다) */
export function profileEmaAlpha(quality: string, motion: string, profile: SpeedProfileId): number | null {
  if (motion === 'stationary') return null
  const p = speedProfileOf(profile)
  if (quality === 'good') return p.emaAlphaGood
  if (quality === 'fair') return p.emaAlphaFair
  return null
}
