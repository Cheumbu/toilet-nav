/**
 * TMAP 보행자 어댑터 — 한국 2순위 선택형 도보 경로 BYOK.
 *
 * - `https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1` · 키는 `appKey` 헤더로만.
 * - 응답은 GeoJSON FeatureCollection: Point feature 가 회전 지점(turnType), LineString feature 가 구간 형상.
 *   Point 와 LineString 을 단순 배열 순서가 아니라 **누적 거리 + 좌표 근접**으로 정합한다.
 *   첫 Point(SP) feature properties 에 totalDistance / totalTime(초)이 들어 있다.
 * - 알려진 turnType 만 매핑하고 나머지는 `unknown`(직진으로 뭉개지 않는다).
 */
import { haversineM } from '../geo.ts'
import {
  RoutingError,
  validCoord,
  type Coord,
  type ManeuverType,
  type RouteRequest,
  type RouteResult,
  type RouteStep,
  type RoutingProvider,
} from './types.ts'
import { instructionFor } from './maneuver.ts'

export const TMAP_ENDPOINT = 'https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1'
export const TMAP_ATTRIBUTION = 'TMAP 보행자'

/**
 * TMAP 보행자 turnType → 공통 maneuver (공식 보행자 경로안내 문서).
 * 200 출발지 · 201 목적지 · 203 목적지건너편 · 182/183 좌/우 도착안내
 * 11 직진 · 12 좌회전 · 13 우회전 · 14 U-turn · 15 P턴 · 16 8시 좌회전 · 17 10시 좌회전 · 18 2시 우회전 · 19 4시 우회전
 * 43 오른쪽 · 44 왼쪽 · 51 직진 방향 · 52 왼쪽 차선 · 53 오른쪽 차선
 * 125 육교 · 126 지하보도 · 127 계단 진입 · 128 경사로 · 129 계단+경사로 · 218 엘리베이터
 * 211~217 횡단보도(좌측·우측·방향별) · 233 직진 임시 · 1~7 안내 없음 · 184~189 경유지
 * 모르는 값(1~7, 15, 128, 129, 218, 184~189 등)은 `unknown`.
 */
export function tmapManeuverFromTurnType(turnType: unknown): ManeuverType {
  switch (Number(turnType)) {
    case 200:
      return 'depart'
    case 201:
    case 203:
    case 182:
    case 183:
      return 'arrive'
    case 11:
    case 51:
    case 233:
      return 'straight'
    case 12:
    case 44:
      return 'left'
    case 13:
    case 43:
      return 'right'
    case 14:
      return 'uturn'
    case 16:
      return 'sharp_left'
    case 17:
      return 'slight_left'
    case 18:
      return 'slight_right'
    case 19:
      return 'sharp_right'
    case 52:
      return 'slight_left'
    case 53:
      return 'slight_right'
    case 125:
    case 126:
    case 127:
      return 'stairs'
    case 211:
    case 212:
    case 213:
    case 214:
    case 215:
    case 216:
    case 217:
      return 'crossing'
    default:
      return 'unknown'
  }
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function toCoord(raw: unknown): Coord | null {
  if (!validCoord(raw)) return null
  return [Number((raw as number[])[0]), Number((raw as number[])[1])]
}

interface RawFeature {
  geometry?: { type?: string; coordinates?: unknown }
  properties?: Record<string, unknown>
}

interface LinePart {
  featureIndex: number
  coords: Coord[]
  distance: number
  time: number
  name?: string
}

interface PointPart {
  featureIndex: number
  coord: Coord
  props: Record<string, unknown>
  /** 이 지점 이전 LineString 구간들의 누적 거리/시간 */
  lineDistanceBefore: number
  lineTimeBefore: number
}

/** TMAP GeoJSON 응답 → 공통 RouteResult. 구조가 맞지 않으면 `bad_response`. */
export function normalizeTmapRoute(json: unknown, req: RouteRequest, now: Date = new Date()): RouteResult {
  const fc = json as { type?: string; features?: unknown[] } | null
  if (!fc || !Array.isArray(fc.features)) throw new RoutingError('bad_response', 'TMAP 응답에 features 가 없습니다')
  const features = fc.features as RawFeature[]
  const lines: LinePart[] = []
  const points: PointPart[] = []
  let totalDistanceRaw: number | null = null
  let totalTimeRaw: number | null = null

  let runningDist = 0
  let runningTime = 0
  for (let i = 0; i < features.length; i++) {
    const f = features[i]
    const g = f?.geometry
    const props = f?.properties ?? {}
    if (totalDistanceRaw == null && Number.isFinite(Number(props.totalDistance))) totalDistanceRaw = Number(props.totalDistance)
    if (totalTimeRaw == null && Number.isFinite(Number(props.totalTime))) totalTimeRaw = Number(props.totalTime)
    if (g?.type === 'LineString' && Array.isArray(g.coordinates)) {
      const coords: Coord[] = []
      for (const c of g.coordinates) {
        const coord = toCoord(c)
        if (coord) coords.push(coord)
      }
      if (coords.length === 0) continue
      const distance = Math.max(0, num(props.distance))
      const time = Math.max(0, num(props.time))
      const name = typeof props.name === 'string' && props.name.trim() ? props.name.trim() : undefined
      lines.push({ featureIndex: i, coords, distance, time, ...(name ? { name } : {}) })
      runningDist += distance
      runningTime += time
    } else if (g?.type === 'Point' && validCoord(g.coordinates)) {
      points.push({
        featureIndex: i,
        coord: [Number((g.coordinates as number[])[0]), Number((g.coordinates as number[])[1])],
        props,
        lineDistanceBefore: runningDist,
        lineTimeBefore: runningTime,
      })
    }
  }

  // 폴리라인 — LineString 좌표를 순서대로 이어 붙이고 이어진 중복 꼭짓점을 뺀다.
  const polyline: Coord[] = []
  for (const ln of lines) {
    for (const c of ln.coords) {
      const prev = polyline[polyline.length - 1]
      if (prev && Math.abs(prev[0] - c[0]) < 1e-9 && Math.abs(prev[1] - c[1]) < 1e-9) continue
      polyline.push(c)
    }
  }
  if (polyline.length < 2 || points.length === 0) throw new RoutingError('bad_response', 'TMAP 경로 좌표가 부족합니다')

  // 폴리라인 누적 거리
  const cum: number[] = [0]
  for (let i = 1; i < polyline.length; i++) {
    cum.push(cum[i - 1] + haversineM(polyline[i - 1][1], polyline[i - 1][0], polyline[i][1], polyline[i][0]))
  }
  const polyTotal = cum[cum.length - 1]

  // Point ↔ LineString 정합: 누적 거리(기대값) + 좌표 근접 점수로 꼭짓점을 고른다.
  const anchors: number[] = []
  const geomIdx: number[] = []
  for (const pt of points) {
    let best = 0
    let bestScore = Infinity
    for (let i = 0; i < polyline.length; i++) {
      const along = cum[i]
      const coordDist = haversineM(pt.coord[1], pt.coord[0], polyline[i][1], polyline[i][0])
      // 기대 누적 거리와 가까울수록, 좌표가 가까울수록 좋다. 거리 오차 1m = 점수 1, 좌표 오차 1m = 점수 2.
      const score = Math.abs(along - pt.lineDistanceBefore) + coordDist * 2
      if (score < bestScore) {
        bestScore = score
        best = i
      }
    }
    anchors.push(cum[best])
    geomIdx.push(best)
  }
  // 단조 증가 보정(정합이 뒤로 돌아가면 이전 앵커로 고정)
  for (let i = 1; i < anchors.length; i++) {
    if (anchors[i] < anchors[i - 1]) {
      anchors[i] = anchors[i - 1]
      geomIdx[i] = Math.max(geomIdx[i], geomIdx[i - 1])
    }
  }

  const steps: RouteStep[] = []
  for (let i = 0; i < points.length; i++) {
    const pt = points[i]
    let maneuverType = tmapManeuverFromTurnType(pt.props.turnType)
    const pointType = String(pt.props.pointType ?? '')
    if (pointType === 'SP' && (maneuverType === 'unknown' || maneuverType === 'depart')) maneuverType = 'depart'
    if (pointType === 'EP' && maneuverType === 'unknown') maneuverType = 'arrive'
    const nextAnchor = i + 1 < anchors.length ? anchors[i + 1] : anchors[i]
    const nextTime = i + 1 < points.length ? points[i + 1].lineTimeBefore : pt.lineTimeBefore
    const distance = Math.max(0, (i + 1 < anchors.length ? nextAnchor - anchors[i] : 0))
    const duration = Math.max(0, nextTime - pt.lineTimeBefore)
    // 이 지점 다음에 오는 첫 LineString 의 도로명
    let roadName: string | undefined
    for (const ln of lines) {
      if (ln.featureIndex > pt.featureIndex) {
        roadName = ln.name
        break
      }
    }
    const idx = geomIdx[i]
    steps.push({
      distance,
      duration,
      maneuverType,
      instruction: instructionFor(maneuverType, distance),
      ...(roadName ? { roadName } : {}),
      geometryIndex: idx,
      location: polyline[idx],
    })
  }

  const totalDistance = totalDistanceRaw != null && totalDistanceRaw > 0 ? totalDistanceRaw : polyTotal
  const stepDistance = steps.reduce((a, s) => a + s.distance, 0)
  const distance = totalDistance > 0 ? totalDistance : stepDistance
  let duration = totalTimeRaw != null && totalTimeRaw > 0 ? totalTimeRaw : steps.reduce((a, s) => a + s.duration, 0)
  if (!(duration > 0) && distance > 0) duration = distance / 1.2 // 도보 ≈ 1.2m/s 보정
  return {
    provider: 'tmap',
    distance,
    duration,
    polyline,
    steps,
    fetchedAt: now.getTime(),
    origin: req.origin,
    destination: req.destination,
    attribution: TMAP_ATTRIBUTION,
  }
}

export function tmapHttpError(status: number, body?: unknown): RoutingError {
  const code = (body as { error?: { code?: string } } | null)?.error?.code
  if (status === 401) return new RoutingError('unauthorized', 'TMAP 키가 거부되었습니다', status)
  if (status === 403) {
    if (code === 'INVALID_API_KEY' || code === 'UNAUTHORIZED') return new RoutingError('unauthorized', 'TMAP 키가 맞지 않습니다', status)
    return new RoutingError('forbidden', 'TMAP 경로 이용 불가(한도 또는 권한)', status)
  }
  if (status === 429) return new RoutingError('rate_limited', 'TMAP 호출 제한', status)
  if (status >= 500) return new RoutingError('network_error', `TMAP 서버 오류 ${status}`, status)
  return new RoutingError('bad_response', `TMAP 요청 거부 ${status}`, status)
}

export interface FetchOpts {
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  now?: () => Date
}

/** TMAP 보행자 경로 1회 요청(키는 appKey 헤더). 실패는 RoutingError 로 통일한다. */
export async function fetchTmapRoute(req: RouteRequest, key: string, opts: FetchOpts = {}): Promise<RouteResult> {
  const f = opts.fetchImpl ?? fetch
  const body = {
    startX: req.origin[0],
    startY: req.origin[1],
    endX: req.destination[0],
    endY: req.destination[1],
    startName: 'start',
    endName: 'destination',
    reqCoordType: 'WGS84GEO',
    resCoordType: 'WGS84GEO',
    searchOption: '0',
    sort: 'index',
    angle: 0,
    speed: 0,
  }
  let res: Response
  try {
    res = await f(TMAP_ENDPOINT, {
      method: 'POST',
      headers: {
        appKey: key,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: opts.signal,
    })
  } catch (e) {
    if (opts.signal?.aborted) throw e
    throw new RoutingError('network_error', 'TMAP 연결 실패')
  }
  let parsed: unknown = null
  try {
    parsed = await res.json()
  } catch {
    parsed = null
  }
  if (!res.ok) throw tmapHttpError(res.status, parsed)
  if (!parsed) throw new RoutingError('bad_response', 'TMAP 응답을 읽을 수 없습니다')
  return normalizeTmapRoute(parsed, req, opts.now?.() ?? new Date())
}

export const tmapProvider: RoutingProvider = {
  id: 'tmap',
  attribution: TMAP_ATTRIBUTION,
  fetchRoute: (req, signal, key) => fetchTmapRoute(req, key, { signal }),
}
