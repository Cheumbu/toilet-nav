/** 지오 유틸 — 거리·방위·도착 판정·거리 표기 (Python `toiletnav.geo` 와 같은 공식). */
import {
  APPROX_DISTANCE_ACCURACY_M,
  ARROW_HYSTERESIS_DEG,
  HEADING_EMA_ALPHA,
  HEADING_MAX_AGE_MS,
  LIST_DIST_MID_M,
  LIST_DIST_NEAR_M,
  LIST_DIST_ZONE_HYST_M,
} from '../config.ts'

export const EARTH_R_M = 6371008.8

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180
  const p1 = lat1 * toRad
  const p2 = lat2 * toRad
  const dp = p2 - p1
  const dl = (lon2 - lon1) * toRad
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  return 2 * EARTH_R_M * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** 출발점→도착점 초기 방위(0=북, 90=동) */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180
  const p1 = lat1 * toRad
  const p2 = lat2 * toRad
  const dl = (lon2 - lon1) * toRad
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export const CARDINAL_KEYS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const
export type CardinalKey = (typeof CARDINAL_KEYS)[number]

export function cardinalIndex(deg: number): number {
  return Math.floor((((deg % 360) + 360) % 360 + 22.5) % 360 / 45)
}

export function cardinalKey(deg: number): CardinalKey {
  return CARDINAL_KEYS[cardinalIndex(deg)]
}

/** 화면(북쪽 고정) 기준 8방향 화살표 */
export const ARROWS_8 = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'] as const

/** 방위(0=북) → 8방향 화살표. heading 이 있으면 heading 기준 상대 방위로. */
export function directionArrow(targetBearingDeg: number, headingDeg?: number | null): string {
  const rel = headingDeg == null || !Number.isFinite(headingDeg) ? targetBearingDeg : targetBearingDeg - headingDeg
  return ARROWS_8[cardinalIndex(rel)]
}

/** 0..360 상대 각도(도) — 0=정면 */
export function relativeAngle(targetBearingDeg: number, headingDeg: number): number {
  return (((targetBearingDeg - headingDeg) % 360) + 360) % 360
}

export type ArrivalState = 'approach' | 'near' | 'arrived'

/**
 * 도착 판정 — 입구에 정확히 도착했다고 단정하지 않는다.
 *  - d ≤ 20m, 정확도 양호(≤ 60m) → 'arrived' ("도착 · 주변 확인")
 *  - d ≤ 30m → 'near'
 *  - d − accuracy ≤ 20m → 'near' 는 정확도가 양호(≤ 15m)일 때만 인정한다(v0.7.1 F-02 — acc 50m·d 65m 가 near 가 되던 역설 제거)
 *  - 그 밖 → 'approach'
 */
export function arrivalState(distanceM: number, accuracyM = 0): ArrivalState {
  if (!Number.isFinite(distanceM)) return 'approach'
  const acc = Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 0
  if (distanceM <= 20) return acc > 60 ? 'near' : 'arrived'
  if (distanceM <= 30) return 'near'
  if (acc > 0 && acc <= 15 && distanceM - acc <= 20) return 'near'
  return 'approach'
}

/**
 * heading 신선도 검사 — 오래된 heading(> 30초)이나 없는 heading 은 절대 방위(북쪽 고정)로
 * 떨어지므로 true 를 돌려주지 않는다. 위치 객체에 heading 이 없으면 false.
 */
export function headingIsFresh(
  loc: { heading?: number | null; timestamp?: number | string | null } | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!loc || loc.heading == null || !Number.isFinite(Number(loc.heading))) return false
  const raw = loc.timestamp
  if (raw == null) return true
  let ts: number
  if (typeof raw === 'number') ts = raw < 1e12 ? raw * 1000 : raw
  else ts = Date.parse(String(raw))
  if (!Number.isFinite(ts)) return true
  return Math.abs(nowMs - ts) <= HEADING_MAX_AGE_MS
}

/** en-US 만 ft/mi, 나머지는 m/km */
export function prefersImperial(localeTag?: string | null): boolean {
  if (!localeTag) return false
  return /^en[-_]us\b/i.test(localeTag)
}

export function formatDistance(meters: number, opts: { imperial?: boolean; accuracyM?: number } = {}): string {
  const m = Math.max(0, meters)
  const approx = (opts.accuracyM ?? 0) >= APPROX_DISTANCE_ACCURACY_M ? '~' : ''
  if (opts.imperial) {
    const feet = m * 3.28084
    if (feet < 1000) return `${approx}${Math.round(feet / 10) * 10} ft`
    const miles = m / 1609.344
    return `${approx}${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`
  }
  if (m < 1000) return `${approx}${Math.round(m)}m`
  const km = m / 1000
  return `${approx}${km < 10 ? km.toFixed(1) : Math.round(km)} km`
}

export interface LatLon {
  lat: number
  lon: number
}

/**
 * v1.4.2(listStabilityV1) — 목록 거리 표시 양자화(표시 문자열 전용 · 실거리 계산·경로 탐색은 반올림 전 원수치).
 *  · 30m 이내 1m(도착 판단용) · 30~100m 미만 5m · 100~1,000m 미만 10m · 1,000m 이상은 km 표기 그대로.
 *  · 구간 경계(30m·100m)와 같은 구간 안의 눈금 경계 모두에 히스테리시스를 둔다 — ±14m 흔들림으로 100↔110m 가 반복되지 않는다.
 *  · 같은 시설 id 로 이전 표시값을 기억한다(세션 메모리 · 저장 0).
 */
export class ListDistanceQuantizer {
  private prev = new Map<string, { value: number; zone: 1 | 5 | 10 }>()

  quantize(id: string, rawM: number): number {
    const m = Number.isFinite(rawM) ? Math.max(0, rawM) : 0
    if (m >= 1000) {
      this.prev.delete(id)
      return m
    }
    const p = this.prev.get(id)
    const H = LIST_DIST_ZONE_HYST_M
    let zone: 1 | 5 | 10
    if (!p) zone = m < LIST_DIST_NEAR_M ? 1 : m < LIST_DIST_MID_M ? 5 : 10
    else if (p.zone === 1) zone = m >= LIST_DIST_MID_M + H ? 10 : m >= LIST_DIST_NEAR_M + H ? 5 : 1
    else if (p.zone === 5) zone = m >= LIST_DIST_MID_M + H ? 10 : m < LIST_DIST_NEAR_M - H ? 1 : 5
    else zone = m < LIST_DIST_NEAR_M - H ? 1 : m < LIST_DIST_MID_M - H ? 5 : 10
    const step = zone === 1 ? 1 : zone === 5 ? 5 : 10
    let value = Math.round(m / step) * step
    if (p && p.zone === zone) {
      // 같은 구간 — 눈금 절반 + 여유 안에서는 이전 표시값을 유지한다(경계 왕복 방지)
      const band = step / 2 + (zone === 1 ? 0.4 : zone === 5 ? 1.2 : 2.5)
      if (Math.abs(m - p.value) <= band) value = p.value
    }
    this.prev.set(id, { value, zone })
    return value
  }

  /** 현재 목록에 없는 시설의 기억을 지운다(메모리 상한 30여 개 유지) */
  prune(keepIds: Iterable<string>): void {
    const keep = new Set(keepIds)
    for (const id of [...this.prev.keys()]) if (!keep.has(id)) this.prev.delete(id)
  }

  reset(): void {
    this.prev.clear()
  }
}

export function validLatLon(lat: unknown, lon: unknown): boolean {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false
  if (Math.abs(lat) < 1e-9 && Math.abs(lon) < 1e-9) return false
  return true
}

// ------------------------------------------------------------------ v0.3.0 방향 안정화·어휘

/** 0..360 정규화 */
export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360
}

/** 두 각도의 부호 있는 최소 차이(-180..180) — a 에서 b 까지(양수=시계 방향) */
export function angularDiffDeg(a: number, b: number): number {
  let d = normalizeDeg(b - a)
  if (d > 180) d -= 360
  return d
}

/**
 * 원형 EMA heading 평활 — **v0.8.1 최단각 선형 보간** θ' = wrap360(θ + α·δ), δ ∈ [-180, 180).
 * prev 가 없으면 next 를 그대로 쓴다. alpha=0.3(새 값 가중치).
 *
 * v0.8.0 까지의 sin/cos 성분 평균(atan2)은 α<0.5 에서 정확히 180° 반대 방향일 때
 * 벡터 합이 0 에 가까워져 이전 각도에 고착했다(α=0.3 · 0°→180° 영구 고착).
 * 최단각 보간은 180° 모호성만 turn-detector(core/heading)가 2-fix 확인으로 처리한다.
 */
export function smoothHeading(prev: number | null | undefined, next: number, alpha: number = HEADING_EMA_ALPHA): number {
  if (!Number.isFinite(next)) return prev != null && Number.isFinite(prev) ? normalizeDeg(prev) : 0
  const n = normalizeDeg(next)
  if (prev == null || !Number.isFinite(prev)) return n
  const a = normalizeDeg(prev)
  const delta = (((n - a + 540) % 360) - 180)
  return normalizeDeg(a + alpha * delta)
}

/** 상대 방위 8구간 어휘 키 — 0=바로 앞, 시계 방향 45° 간격 */
export const RELATIVE_KEYS = ['ahead', 'aheadRight', 'right', 'behindRight', 'behind', 'behindLeft', 'left', 'aheadLeft'] as const
export type RelativeKey = (typeof RELATIVE_KEYS)[number]

/** 각도 → 가운데 정렬 구간 번호 [0, sectors) — 구간 k 는 k·step 중심 ±step/2, 시작 포함·끝 미포함 */
export function sectorIndex(deg: number, sectors: number): number {
  const step = 360 / sectors
  return Math.floor(((((deg + step / 2) % 360) + 360) % 360) / step) % sectors
}

/** 8구간 상대 방위 키 — heading 이 없으면 절대 8방위(CARDINAL_KEYS) */
export function relativeKey(targetBearingDeg: number, headingDeg: number | null | undefined): RelativeKey {
  if (headingDeg == null || !Number.isFinite(headingDeg)) return CARDINAL_KEYS[cardinalIndex(targetBearingDeg)] as unknown as RelativeKey
  return RELATIVE_KEYS[sectorIndex(normalizeDeg(targetBearingDeg - headingDeg), 8)]
}

/**
 * 히스테리시스 양자화 — 이전 구간(prevIndex)이 있으면 그 구간 중심에서
 * (step/2 + hysteresis) 를 넘어설 때만 새 구간으로 바꾼다. prevIndex 가 없으면 가장 가까운 구간.
 */
export function quantizeWithHysteresis(
  angleDeg: number,
  sectors: number,
  prevIndex: number | null | undefined,
  hysteresisDeg: number = ARROW_HYSTERESIS_DEG,
): number {
  const step = 360 / sectors
  const a = normalizeDeg(angleDeg)
  const candidate = sectorIndex(a, sectors)
  if (prevIndex == null || !Number.isInteger(prevIndex) || prevIndex < 0 || prevIndex >= sectors) return candidate
  const d = Math.abs(angularDiffDeg(prevIndex * step, a))
  if (d <= step / 2 + hysteresisDeg) return prevIndex
  return candidate
}

/** 16방향 화살표 구간(22.5°) — 히스테리시스 5° */
export function arrow16Index(relDeg: number, prevIndex?: number | null, hysteresisDeg: number = ARROW_HYSTERESIS_DEG): number {
  return quantizeWithHysteresis(relDeg, 16, prevIndex, hysteresisDeg)
}
