/**
 * 위치 추정기 (LocationEstimator) — v0.7.0 내비게이션 엔진 5단 분리 ②
 *
 * 원시 fix(rawFix)를 받아 정확도 게이트·적응형 EMA·이상치 격리·이동/정지 판별을 거친
 * **추정 위치(Estimate)** 를 돌려준다. 순수 로직(SDK·타이머 무관).
 *
 *  - accuracy 게이트: >25m 보류(quality poor, `~` 표시) · >50m 실내 고정(hold, `~` 표시).
 *    미제공(undefined/null)은 0m 로 가정하지 않는다(quality unknown — 보수적 α, 게이트 없음).
 *  - 데드존: moved < 1.5m && acc > 15m 이면 무시.
 *  - 이상치 격리: v > 12 m/s && acc > 20m 이면 1회 보류 → 후속 2~3 fix 가 같은 곳을 지지하면 채택.
 *  - 적응형 EMA α: 정확·이동 0.72 / 보통 0.50 / 낮음 0.30 / 정지 0.15 / 재초기화 1.00.
 *  - 이동/정지: 6초 무이동 → stationary, 2연속 이동 확인 → moving.
 */
import {
  EST_ACC_FAIR_M,
  EST_ACC_GOOD_M,
  EST_ACC_HOLD_M,
  EST_ACC_POOR_M,
  EST_DEADZONE_ACC_M,
  EST_DEADZONE_M,
  EST_EMA_ALPHA_FAIR_MOVING,
  EST_EMA_ALPHA_GOOD_MOVING,
  EST_EMA_ALPHA_LOW,
  EST_EMA_ALPHA_REINIT,
  EST_EMA_ALPHA_SOFT_HOLD,
  EST_EMA_ALPHA_SOFT_POOR,
  EST_EMA_ALPHA_STATIONARY,
  EST_EMA_ALPHA_UNKNOWN,
  EST_OUTLIER_ACC_M,
  EST_OUTLIER_CONFIRM_FIXES,
  EST_OUTLIER_SPEED_MPS,
  EST_POOR_REINIT_FIXES,
  EST_REINIT_GAP_MS,
  EST_SNAP_MOVE_M,
  EST_SOFT_HOLD_CONFIRM_FIXES,
  EST_SOFT_HOLD_HEADING_DEG,
  EST_SOFT_HOLD_MAX_SPEED_MPS,
  EST_SOFT_POOR_FIXES,
  EST_STATIONARY_CONFIRM_FIXES,
  EST_STATIONARY_MOVE_M,
  EST_STATIONARY_MS,
} from '../../config.ts'
import { haversineM } from '../geo.ts'
import { profileEmaAlpha, type SpeedProfileId } from '../navigation/speed-profile.ts'

export type FixQuality = 'good' | 'fair' | 'low' | 'poor' | 'hold' | 'unknown'
export type MotionState = 'unknown' | 'moving' | 'stationary'

export interface LocationFix {
  latitude: number
  longitude: number
  accuracy?: number | null
  heading?: number | null
  speed?: number | null
  timestamp?: number | string | null
}

export interface Estimate {
  readonly lat: number
  readonly lon: number
  /** fix 의 accuracy(m). 미제공이면 null (0m 로 가정하지 않는다) */
  readonly accuracy: number | null
  readonly quality: FixQuality
  readonly motion: MotionState
  /** 추정기를 통과한 fix 순번 */
  readonly seq: number
  /** 이번 fix 가 추정 위치를 실제로 갱신했는가(보류·데드존·격리·중복이면 false) */
  readonly accepted: boolean
  /** 표시 거리에 `~` 접두를 붙이고 `위치 약함` 상태를 켜는가(정확도 게이트: >25m, 또는 미제공 unknown) */
  readonly approx: boolean
  /** v0.7.1 F-03 — >25m poor 3연속 재초기화로 새 평균 위치를 채택한 fix 인가(1회 한정 표시 갱신 플래그) */
  readonly reinitializedFromPoor?: boolean
  /** 이상치로 격리된 fix 인가 */
  readonly outlierRejected: boolean
  /** 이번 fix 에 적용한 EMA α(0 = 위치 미갱신) */
  readonly alpha: number
  /** 직전 추정 위치에서 이번 fix 까지의 거리(m) */
  readonly movedM: number
  /** v1.3.0(estimatorSoftHold) — poor 2연속 감쇠 EMA 또는 >50m hold 일관성 확인 제한 반영으로 갱신됨 */
  readonly softHold?: boolean
}

/** source timestamp 정규화(ms) — 초 단위 숫자·ISO 문자열 허용. 없으면 null */
export function parseFixTimestamp(raw: unknown): number | null {
  if (raw == null) return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null
    return raw < 1e12 ? raw * 1000 : raw
  }
  const ms = Date.parse(String(raw))
  return Number.isFinite(ms) ? ms : null
}

/** 정확도 → 품질 구간. accuracy 미제공(null)은 unknown (0m 로 가정 금지) */
export function qualityForAccuracy(accuracy: number | null | undefined): FixQuality {
  if (accuracy == null || !Number.isFinite(accuracy) || accuracy <= 0) return 'unknown'
  if (accuracy <= EST_ACC_GOOD_M) return 'good'
  if (accuracy <= EST_ACC_FAIR_M) return 'fair'
  if (accuracy <= EST_ACC_POOR_M) return 'low'
  if (accuracy <= EST_ACC_HOLD_M) return 'poor'
  return 'hold'
}

/** 품질 구간 → 거리 표시 단계(m). poor/hold 는 표시 유지(0) */
export function displayStepForQuality(quality: FixQuality, distanceM: number): number {
  switch (quality) {
    case 'good':
      return distanceM < 100 ? 2 : 5
    case 'fair':
      return 5
    case 'low':
      return 10
    case 'unknown':
      // accuracy 미제공 — 0m 로 가정하지 않고 게이트는 열되 표시 단계는 정확도 적응(100m 미만 2m)을 쓴다
      return distanceM < 100 ? 2 : 5
    default:
      return 0
  }
}

export function alphaForQuality(quality: FixQuality, motion: MotionState): number {
  if (motion === 'stationary') return EST_EMA_ALPHA_STATIONARY
  switch (quality) {
    case 'good':
      return EST_EMA_ALPHA_GOOD_MOVING
    case 'fair':
      return EST_EMA_ALPHA_FAIR_MOVING
    case 'low':
      return EST_EMA_ALPHA_LOW
    case 'unknown':
      return EST_EMA_ALPHA_UNKNOWN
    default:
      return EST_EMA_ALPHA_LOW
  }
}

interface PendingOutlier {
  lat: number
  lon: number
  acc: number | null
  count: number
}

interface PoorCandidate {
  lat: number
  lon: number
  acc: number | null
}

interface HoldCandidate {
  lat: number
  lon: number
  acc: number | null
  speed: number | null
  heading: number | null
  atMs: number
}

function headingDiffDeg(a: number, b: number): number {
  const d = Math.abs((((b - a) % 360) + 360) % 360)
  return d > 180 ? 360 - d : d
}

export class LocationEstimator {
  private est: Estimate | null = null
  /** v1.1.0 P1(adaptiveEmaV1) — 기본 OFF. 켜면 GOOD/FAIR 이동 중 α 를 프로필 값으로 덮어쓴다 */
  private adaptiveEma = false
  private speedProfile: SpeedProfileId = 'WALK'
  /** v1.3.0(estimatorSoftHold) — poor 2연속 감쇠 EMA · >50m hold 일관성 확인 제한 반영(soft-hold) */
  private softHold = false
  private holdRun: HoldCandidate[] = []

  constructor(opts: { adaptiveEma?: boolean; softHold?: boolean } = {}) {
    this.adaptiveEma = opts.adaptiveEma === true
    this.softHold = opts.softHold === true
  }

  /** v1.1.0 — 현재 속도 프로필(adaptiveEmaV1 이 켜져 있을 때만 α 에 쓰인다) */
  setSpeedProfile(profile: SpeedProfileId): void {
    this.speedProfile = profile
  }
  private lastSeenAt = 0
  private lastAcceptedAt = 0
  private lastSourceTs: number | null = null
  private lastRawKey = ''
  private seq = 0
  private lastMoveAt = 0
  private movingRun = 0
  private stationaryRun = 0
  private pendingOutlier: PendingOutlier | null = null
  private poorRun: PoorCandidate[] = []

  reset(): void {
    this.est = null
    this.lastSeenAt = 0
    this.lastAcceptedAt = 0
    this.lastSourceTs = null
    this.lastRawKey = ''
    this.seq = 0
    this.lastMoveAt = 0
    this.movingRun = 0
    this.stationaryRun = 0
    this.pendingOutlier = null
    this.poorRun = []
    this.holdRun = []
  }

  get current(): Estimate | null {
    return this.est
  }

  get lastSeenMs(): number {
    return this.lastSeenAt
  }

  /**
   * 원시 fix 1개를 추정기로 들여보낸다. 잘못된 좌표면 null(또는 마지막 추정).
   * 절대 던지지 않는다.
   */
  ingest(fix: LocationFix, nowMs: number): Estimate | null {
    if (!fix || typeof fix.latitude !== 'number' || typeof fix.longitude !== 'number') return this.est
    const lat = fix.latitude
    const lon = fix.longitude
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return this.est

    const srcTs = parseFixTimestamp(fix.timestamp)
    // 역순(더 오래된 source timestamp) fix 는 버린다
    if (srcTs != null && this.lastSourceTs != null && srcTs < this.lastSourceTs) {
      return this.est ? { ...this.est, accepted: false, alpha: 0, outlierRejected: false } : null
    }
    if (srcTs != null) this.lastSourceTs = srcTs

    const acc = typeof fix.accuracy === 'number' && Number.isFinite(fix.accuracy) && fix.accuracy > 0 ? fix.accuracy : null
    const speed = typeof fix.speed === 'number' && Number.isFinite(fix.speed) ? fix.speed : null
    const quality = qualityForAccuracy(acc)
    // v0.7.1 F-02 — accuracy 미제공(unknown)은 0m 로 가정하지 않는다. poor 처럼 낮은 신뢰도로 다루어
    // `~`·`위치 약함` 이 무력화되지 않게 한다(게이트는 이상치·데드존·도착 추가 확인으로 적용).
    const approx = quality === 'poor' || quality === 'hold' || quality === 'unknown'

    // 완전히 같은 fix(같은 좌표·같은 source timestamp 가 있는 경우)는 중복으로 본다.
    // timestamp 가 없는 fix(테스트·브리지 미제공)는 중복 판정하지 않는다 — 정지 중 반복 fix 를 실제 fix 로 센다.
    const rawKey = `${lat.toFixed(7)},${lon.toFixed(7)},${srcTs ?? 'x'}`
    const duplicate = srcTs != null && this.lastRawKey === rawKey
    if (srcTs != null) this.lastRawKey = rawKey

    this.lastSeenAt = nowMs

    // 최초 fix — 품질과 무관하게 추정기 초기화
    if (!this.est) {
      this.seq++
      this.est = {
        lat, lon, accuracy: acc, quality, motion: speed != null && speed > 0.5 ? 'moving' : 'unknown',
        seq: this.seq, accepted: true, approx, outlierRejected: false, alpha: EST_EMA_ALPHA_REINIT, movedM: 0,
      }
      this.lastAcceptedAt = nowMs
      this.lastMoveAt = nowMs
      return this.est
    }

    const prev = this.est
    const moved = haversineM(prev.lat, prev.lon, lat, lon)
    const significant = moved >= EST_STATIONARY_MOVE_M || (speed != null && speed > 0.5)
    const motion = this.updateMotion(prev.motion, significant, nowMs, moved)

    // 1) 정확도 게이트 — >50m 실내 고정(hold). v1.3.0 softHold 면 일관된 이동만 제한 반영(α 0.15)
    if (quality === 'hold') {
      this.poorRun = []
      if (!this.softHold) {
        this.holdRun = []
        return this.holdEstimate(prev, acc, quality, motion, moved)
      }
      if (duplicate) {
        this.holdRun = []
        return this.holdEstimate(prev, acc, quality, motion, moved)
      }
      const heading = typeof fix.heading === 'number' && Number.isFinite(fix.heading) ? fix.heading : null
      const lastCand = this.holdRun.length > 0 ? this.holdRun[this.holdRun.length - 1] : null
      let consistent = true
      if (lastCand) {
        const d = haversineM(lastCand.lat, lastCand.lon, lat, lon)
        if (d > Math.max(60, acc ?? 0)) consistent = false
        const dtC = Math.max(0.1, (nowMs - lastCand.atMs) / 1000)
        if (d / dtC > EST_SOFT_HOLD_MAX_SPEED_MPS) consistent = false
        if (lastCand.heading != null && heading != null && headingDiffDeg(lastCand.heading, heading) > EST_SOFT_HOLD_HEADING_DEG) consistent = false
      }
      if (!consistent) this.holdRun = []
      const prevCand = this.holdRun.length > 0 ? this.holdRun[this.holdRun.length - 1] : null
      this.holdRun.push({ lat, lon, acc, speed, heading, atMs: nowMs })
      if (this.holdRun.length > 4) this.holdRun.shift()
      // 2연속 일관된 hold fix + 속도·헤딩 일관성 확인 시에만 제한 반영(저신뢰 위치 단독 자동 재탐색 금지 — quality 는 hold 유지)
      if (prevCand && this.holdRun.length >= EST_SOFT_HOLD_CONFIRM_FIXES) {
        const dtFromEst = Math.max(0.1, (nowMs - this.lastAcceptedAt) / 1000)
        if (moved / dtFromEst <= EST_SOFT_HOLD_MAX_SPEED_MPS) {
          const alpha = EST_EMA_ALPHA_SOFT_HOLD
          const ky = 110540
          const kx = Math.cos((prev.lat * Math.PI) / 180) * 111320
          const dy = (lat - prev.lat) * ky
          const dx = (lon - prev.lon) * kx
          const nLat = prev.lat + dy * alpha / ky
          const nLon = prev.lon + dx * alpha / kx
          this.seq++
          const accepted = moved >= 0.05
          this.est = {
            lat: nLat, lon: nLon, accuracy: acc, quality: 'hold', motion,
            seq: this.seq, accepted, approx: true, outlierRejected: false, alpha, movedM: moved, softHold: true,
          }
          if (accepted) this.lastAcceptedAt = nowMs
          if (motion === 'moving' && significant) this.lastMoveAt = nowMs
          return this.est
        }
      }
      return this.holdEstimate(prev, acc, quality, motion, moved)
    }
    this.holdRun = []

    // 2) >25m 보류(poor): 일관된 3 fix → 제한적 재초기화 · v1.3.0 softHold 면 2 fix 부터 감쇠 EMA(α 0.35)로 반영
    if (quality === 'poor') {
      if (duplicate) return this.holdEstimate(prev, acc, quality, motion, moved)
      this.poorRun.push({ lat, lon, acc })
      const consistentFor = (n: number): boolean =>
        this.poorRun.length >= n &&
        this.poorRun
          .slice(-n)
          .every((c) => haversineM(c.lat, c.lon, lat, lon) <= Math.max(EST_ACC_POOR_M, acc ?? 0))
      const consistent = consistentFor(EST_POOR_REINIT_FIXES)
      if (!consistent) {
        if (this.softHold && consistentFor(EST_SOFT_POOR_FIXES)) {
          const alpha = EST_EMA_ALPHA_SOFT_POOR
          const ky = 110540
          const kx = Math.cos((prev.lat * Math.PI) / 180) * 111320
          const dy = (lat - prev.lat) * ky
          const dx = (lon - prev.lon) * kx
          const nLat = prev.lat + dy * alpha / ky
          const nLon = prev.lon + dx * alpha / kx
          this.seq++
          const accepted = moved >= 0.05
          this.est = {
            lat: nLat, lon: nLon, accuracy: acc, quality: 'poor', motion,
            seq: this.seq, accepted, approx: true, outlierRejected: false, alpha, movedM: moved, softHold: true,
          }
          if (accepted) this.lastAcceptedAt = nowMs
          if (motion === 'moving' && significant) this.lastMoveAt = nowMs
          return this.est
        }
        return this.holdEstimate(prev, acc, quality, motion, moved)
      }
      let sumLat = 0
      let sumLon = 0
      const used = this.poorRun.slice(-EST_POOR_REINIT_FIXES)
      for (const c of used) {
        sumLat += c.lat
        sumLon += c.lon
      }
      const cLat = sumLat / used.length
      const cLon = sumLon / used.length
      this.poorRun = []
      this.pendingOutlier = null
      this.seq++
      this.est = {
        lat: cLat, lon: cLon, accuracy: acc, quality: 'poor', motion,
        seq: this.seq, accepted: true, approx: true, outlierRejected: false, alpha: EST_EMA_ALPHA_REINIT, movedM: moved,
        reinitializedFromPoor: true,
      }
      this.lastAcceptedAt = nowMs
      if (significant) this.lastMoveAt = nowMs
      return this.est
    }

    // 이 지점부터 good / fair / low / unknown — poor 후보 초기화
    this.poorRun = []

    // 3) 중복·데드존 — 위치는 그대로 (unknown 은 acc 를 모르므로 보수적으로 acc>15m 와 같이 취급)
    if (duplicate) return this.holdEstimate(prev, acc, quality, motion, moved)
    if ((acc == null || acc > EST_DEADZONE_ACC_M) && moved < EST_DEADZONE_M) {
      return this.holdEstimate(prev, acc, quality, motion, moved)
    }

    // 4) 이상치 격리 — v > 12 m/s && (acc > 20m 또는 accuracy 미제공 unknown)
    const dtSec = Math.max(0.1, (nowMs - this.lastAcceptedAt) / 1000)
    const v = moved / dtSec
    if (v > EST_OUTLIER_SPEED_MPS && (acc == null || acc > EST_OUTLIER_ACC_M)) {
      const po = this.pendingOutlier
      if (po && haversineM(po.lat, po.lon, lat, lon) <= Math.max(EST_ACC_POOR_M, acc ?? 0)) {
        po.count++
        po.lat = (po.lat * (po.count - 1) + lat) / po.count
        po.lon = (po.lon * (po.count - 1) + lon) / po.count
      } else {
        this.pendingOutlier = { lat, lon, acc, count: 1 }
      }
      const cur = this.pendingOutlier
      if (cur && cur.count >= EST_OUTLIER_CONFIRM_FIXES) {
        this.pendingOutlier = null
        this.seq++
        this.est = {
          lat: cur.lat, lon: cur.lon, accuracy: acc, quality, motion,
          seq: this.seq, accepted: true, approx, outlierRejected: false, alpha: EST_EMA_ALPHA_REINIT, movedM: moved,
        }
        this.lastAcceptedAt = nowMs
        this.lastMoveAt = nowMs
        return this.est
      }
      return {
        ...prev, accuracy: acc, quality, motion, accepted: false, approx,
        outlierRejected: true, alpha: 0, movedM: moved,
      }
    }
    this.pendingOutlier = null

    // 5) 적응형 EMA — 재초기화 조건(장시간 공백 · 명확한 큰 이동)
    const gap = nowMs - this.lastAcceptedAt
    let alpha: number
    if (gap >= EST_REINIT_GAP_MS || moved >= EST_SNAP_MOVE_M) alpha = EST_EMA_ALPHA_REINIT
    else {
      // v1.1.0 P1(adaptiveEmaV1 · 기본 OFF) — 켜졌을 때만 프로필별 GOOD/FAIR α
      const profAlpha = this.adaptiveEma ? profileEmaAlpha(quality, motion, this.speedProfile) : null
      alpha = profAlpha != null ? profAlpha : alphaForQuality(quality, motion)
    }

    const ky = 110540
    const kx = Math.cos((prev.lat * Math.PI) / 180) * 111320
    const dx = (lon - prev.lon) * kx
    const dy = (lat - prev.lat) * ky
    const nLat = alpha >= 1 ? lat : prev.lat + (dy * alpha) / ky
    const nLon = alpha >= 1 ? lon : prev.lon + (dx * alpha) / kx

    this.seq++
    const accepted = alpha >= 1 || moved >= 0.05
    this.est = {
      lat: nLat, lon: nLon, accuracy: acc, quality, motion,
      seq: this.seq, accepted, approx, outlierRejected: false, alpha, movedM: moved,
    }
    if (accepted) this.lastAcceptedAt = nowMs
    if (motion === 'moving' && significant) this.lastMoveAt = nowMs
    return this.est
  }

  /** 위치를 유지한 채 품질·정지 상태만 갱신한다 */
  private holdEstimate(prev: Estimate, acc: number | null, quality: FixQuality, motion: MotionState, moved: number): Estimate {
    return { ...prev, accuracy: acc, quality, motion, accepted: false, approx: quality === 'poor' || quality === 'hold' || quality === 'unknown', outlierRejected: false, alpha: 0, movedM: moved, reinitializedFromPoor: false }
  }

  private updateMotion(cur: MotionState, significant: boolean, nowMs: number, moved: number): MotionState {
    if (significant && moved >= EST_STATIONARY_MOVE_M) {
      this.movingRun++
      this.stationaryRun = 0
      this.lastMoveAt = nowMs
    } else {
      this.stationaryRun++
      this.movingRun = 0
    }
    if (cur === 'stationary') {
      return this.movingRun >= EST_STATIONARY_CONFIRM_FIXES ? 'moving' : 'stationary'
    }
    if (cur === 'moving') {
      if (nowMs - this.lastMoveAt >= EST_STATIONARY_MS) return 'stationary'
      return 'moving'
    }
    // unknown
    if (significant) {
      this.lastMoveAt = nowMs
      return 'moving'
    }
    return 'unknown'
  }
}
