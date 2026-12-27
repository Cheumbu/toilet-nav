/** 지오 유틸 — 거리·방위·도착 판정·거리 표기 (Python `toiletnav.geo` 와 같은 공식). */
import { APPROX_DISTANCE_ACCURACY_M, HEADING_MAX_AGE_MS } from '../config.ts'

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
 *  - d ≤ 30m 또는 (d - accuracy ≤ 20m) 또는 정확도 나쁜 d ≤ 20m → 'near'
 *  - 그 밖 → 'approach'
 */
export function arrivalState(distanceM: number, accuracyM = 0): ArrivalState {
  if (!Number.isFinite(distanceM)) return 'approach'
  const acc = Number.isFinite(accuracyM) && accuracyM > 0 ? accuracyM : 0
  if (distanceM <= 20) return acc > 60 ? 'near' : 'arrived'
  if (distanceM <= 30) return 'near'
  if (acc > 0 && distanceM - acc <= 20) return 'near'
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

export function validLatLon(lat: unknown, lon: unknown): boolean {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false
  if (Math.abs(lat) < 1e-9 && Math.abs(lon) < 1e-9) return false
  return true
}
