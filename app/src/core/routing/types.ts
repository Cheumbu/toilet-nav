/**
 * BYOK 도보 경로 안내(v0.4.0) — 공통 라우팅 타입.
 *
 * - provider 는 사용자가 폰 설정에서 고른 두 곳뿐이다: `ors`(HeiGIT, 전 세계) · `tmap`(SK open API, 한국).
 * - 좌표는 GeoJSON 순서 `[lon, lat]`(Coord)로 통일한다. 안경·지도 코드의 `{lat, lon}` 과 섞지 않는다.
 * - 키는 이 계층 밖으로 나오지 않는다: provider 요청 헤더로만 쓰이고, 오류·진단 문자열은 redact 를 거친다.
 */

export type ProviderId = 'ors' | 'tmap'

/** [lon, lat] — GeoJSON 좌표 순서 */
export type Coord = [number, number]

export type ManeuverType =
  | 'depart'
  | 'straight'
  | 'left'
  | 'right'
  | 'slight_left'
  | 'slight_right'
  | 'sharp_left'
  | 'sharp_right'
  | 'uturn'
  | 'roundabout'
  | 'stairs'
  | 'crossing'
  | 'arrive'
  | 'unknown'

export interface LocalizedText {
  ko: string
  en: string
  ja: string
  /** v0.6.1 — 중국어 간체 */
  'zh-Hans': string
  /** v0.6.1 — 중국어 번체 */
  'zh-Hant': string
}

export interface RouteStep {
  /** 이 지침이 적용되는 구간 길이(m) */
  distance: number
  /** 구간 소요 시간(초) */
  duration: number
  maneuverType: ManeuverType
  instruction: LocalizedText
  roadName?: string
  /** 폴리라인 꼭짓점 인덱스(회전 지점) — 다음 회전까지 거리 계산에 쓴다 */
  geometryIndex?: number
  location?: Coord
}

export interface RouteResult {
  provider: ProviderId
  distance: number
  duration: number
  polyline: Coord[]
  steps: RouteStep[]
  fetchedAt: number
  origin: Coord
  destination: Coord
  /** 안경 하단에 축약해 표기하는 출처 라벨 */
  attribution: string
}

/** 폴백 상태기계의 실패 종류(회의록 B-7) */
export type RoutingErrorKind =
  | 'no_key'
  | 'offline'
  | 'timeout'
  | 'rate_limited'
  | 'forbidden'
  | 'unauthorized'
  | 'network_error'
  | 'bad_response'
  | 'off_route'
  | 'daily_cap'

export class RoutingError extends Error {
  kind: RoutingErrorKind
  status?: number

  constructor(kind: RoutingErrorKind, message?: string, status?: number) {
    super(message ?? kind)
    this.name = 'RoutingError'
    this.kind = kind
    this.status = status
  }
}

export interface RouteRequest {
  origin: Coord
  destination: Coord
}

export interface RoutingProvider {
  id: ProviderId
  attribution: string
  fetchRoute(request: RouteRequest, signal: AbortSignal, key: string): Promise<RouteResult>
}

export function coordToLatLon(c: Coord): { lat: number; lon: number } {
  return { lat: c[1], lon: c[0] }
}

export function latLonToCoord(p: { lat: number; lon: number }): Coord {
  return [p.lon, p.lat]
}

export function validCoord(c: unknown): c is Coord {
  if (!Array.isArray(c) || c.length < 2) return false
  const lon = Number(c[0])
  const lat = Number(c[1])
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false
  return true
}
