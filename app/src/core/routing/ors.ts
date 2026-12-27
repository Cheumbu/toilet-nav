/**
 * ORS / HeiGIT 어댑터 — 글로벌 1순위 도보 경로(foot-walking) BYOK.
 *
 * - 신규 엔드포인트만 쓴다: `https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson`
 *   (구 `api.openrouteservice.org` 는 410 폐기 — 절대 사용하지 않는다.)
 * - 키는 `Authorization` 헤더로만 전달한다(URL 쿼리 금지).
 * - GeoJSON `LineString` + `steps[].type` 정규화, `way_points[0]` → `geometryIndex`.
 * - 지침 문장은 provider 자연어가 아니라 maneuver 코드에서 자체 생성한다.
 */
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

export const ORS_ENDPOINT = 'https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson'
export const ORS_ATTRIBUTION = 'ORS · OSM 도보경로'

/**
 * ORS instruction type → 공통 maneuver.
 * 공식 Instruction Types(2025-10 문서):
 * 0 Left · 1 Right · 2 Sharp left · 3 Sharp right · 4 Slight left · 5 Slight right · 6 Straight ·
 * 7 Enter roundabout · 8 Exit roundabout · 9 U-turn · 10 Goal · 11 Depart · 12 Keep left · 13 Keep right.
 * 모르는 코드는 `unknown` — 직진으로 뭉개지 않는다.
 */
export function orsManeuverFromType(type: unknown): ManeuverType {
  switch (Number(type)) {
    case 0:
      return 'left'
    case 1:
      return 'right'
    case 2:
      return 'sharp_left'
    case 3:
      return 'sharp_right'
    case 4:
      return 'slight_left'
    case 5:
      return 'slight_right'
    case 6:
      return 'straight'
    case 7:
    case 8:
      return 'roundabout'
    case 9:
      return 'uturn'
    case 10:
      return 'arrive'
    case 11:
      return 'depart'
    case 12:
      return 'slight_left'
    case 13:
      return 'slight_right'
    default:
      return 'unknown'
  }
}

function toCoord(raw: unknown): Coord | null {
  if (!validCoord(raw)) return null
  return [Number((raw as number[])[0]), Number((raw as number[])[1])]
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

interface RawOrsStep {
  distance?: unknown
  duration?: unknown
  type?: unknown
  instruction?: unknown
  name?: unknown
  way_points?: unknown
}

function buildStep(raw: RawOrsStep, polyline: Coord[]): RouteStep {
  const maneuverType = orsManeuverFromType(raw.type)
  const distance = Math.max(0, num(raw.distance))
  const duration = Math.max(0, num(raw.duration))
  let geometryIndex: number | undefined
  if (Array.isArray(raw.way_points) && raw.way_points.length > 0) {
    const idx = Number(raw.way_points[0])
    if (Number.isInteger(idx) && idx >= 0 && idx < polyline.length) geometryIndex = idx
  }
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : ''
  const roadName = rawName && rawName !== '-' ? rawName : undefined
  return {
    distance,
    duration,
    maneuverType,
    instruction: instructionFor(maneuverType, distance),
    ...(roadName ? { roadName } : {}),
    ...(geometryIndex != null ? { geometryIndex, location: polyline[geometryIndex] } : {}),
  }
}

/** ORS GeoJSON 응답 → 공통 RouteResult. 구조가 맞지 않으면 `bad_response`. */
export function normalizeOrsRoute(json: unknown, req: RouteRequest, now: Date = new Date()): RouteResult {
  const fc = json as { type?: string; features?: unknown[] } | null
  const features = fc && Array.isArray(fc.features) ? fc.features : null
  if (!features) throw new RoutingError('bad_response', 'ORS 응답에 features 가 없습니다')
  const lineFeature = features.find(
    (f) => (f as { geometry?: { type?: string } })?.geometry?.type === 'LineString',
  ) as { geometry?: { coordinates?: unknown }; properties?: Record<string, unknown> } | undefined
  const rawCoords = lineFeature?.geometry?.coordinates
  if (!Array.isArray(rawCoords)) throw new RoutingError('bad_response', 'ORS 응답에 LineString 이 없습니다')
  const polyline: Coord[] = []
  for (const c of rawCoords) {
    const coord = toCoord(c)
    if (coord) polyline.push(coord)
  }
  if (polyline.length < 2) throw new RoutingError('bad_response', 'ORS 경로 좌표가 부족합니다')

  const props = lineFeature?.properties ?? {}
  const steps: RouteStep[] = []
  const segments = Array.isArray(props.segments) ? (props.segments as Array<{ steps?: RawOrsStep[] }>) : []
  for (const seg of segments) {
    if (Array.isArray(seg?.steps)) {
      for (const raw of seg.steps) steps.push(buildStep(raw, polyline))
    }
  }
  // 일부 GeoJSON 응답은 LineString 뒤에 Point feature 로 step 을 붙인다(구형/호환) — 둘 다 받는다.
  if (steps.length === 0) {
    for (const f of features) {
      const feat = f as { geometry?: { type?: string }; properties?: RawOrsStep }
      if (feat?.geometry?.type === 'Point' && feat.properties) steps.push(buildStep(feat.properties, polyline))
    }
  }

  const summary = props.summary as { distance?: unknown; duration?: unknown } | undefined
  const stepDistance = steps.reduce((a, s) => a + s.distance, 0)
  const stepDuration = steps.reduce((a, s) => a + s.duration, 0)
  let distance = num(summary?.distance, stepDistance)
  if (!(distance > 0)) distance = stepDistance
  let duration = num(summary?.duration, stepDuration)
  if (!(duration > 0)) duration = stepDuration
  if (!steps.length) {
    steps.push(
      { distance, duration, maneuverType: 'depart', instruction: instructionFor('depart', distance), geometryIndex: 0, location: polyline[0] },
      { distance: 0, duration: 0, maneuverType: 'arrive', instruction: instructionFor('arrive', 0), geometryIndex: polyline.length - 1, location: polyline[polyline.length - 1] },
    )
  }
  return {
    provider: 'ors',
    distance,
    duration,
    polyline,
    steps,
    fetchedAt: now.getTime(),
    origin: req.origin,
    destination: req.destination,
    attribution: ORS_ATTRIBUTION,
  }
}

export function orsHttpError(status: number): RoutingError {
  if (status === 401) return new RoutingError('unauthorized', 'ORS 키가 거부되었습니다', status)
  // ORS 는 잘못된 키와 일일 한도 초과 모두 403(Access disallowed)으로 응답한다.
  if (status === 403) return new RoutingError('forbidden', 'ORS 경로 이용 불가(키 권한 또는 일일 한도)', status)
  if (status === 429) return new RoutingError('rate_limited', 'ORS 분당 호출 제한', status)
  if (status >= 500) return new RoutingError('network_error', `ORS 서버 오류 ${status}`, status)
  return new RoutingError('bad_response', `ORS 요청 거부 ${status}`, status)
}

export interface FetchOpts {
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  now?: () => Date
}

/** ORS 도보 경로 1회 요청(키는 Authorization 헤더). 실패는 RoutingError 로 통일한다. */
export async function fetchOrsRoute(req: RouteRequest, key: string, opts: FetchOpts = {}): Promise<RouteResult> {
  const f = opts.fetchImpl ?? fetch
  const body = {
    coordinates: [
      [req.origin[0], req.origin[1]],
      [req.destination[0], req.destination[1]],
    ],
    instructions: true,
  }
  let res: Response
  try {
    res = await f(ORS_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: key,
        'Content-Type': 'application/json',
        // v0.4.1 — /geojson 엔드포인트에 `Accept: application/json` 만 보내면 실기기에서 406 Not Acceptable
        // 이 떨어졌다(ORS 는 이 경로에서 GeoJSON 미디어 타입을 요구한다). geo+json 을 먼저, json 을 대체 형으로.
        Accept: 'application/geo+json, application/json; charset=utf-8',
      },
      body: JSON.stringify(body),
      signal: opts.signal,
    })
  } catch (e) {
    if (opts.signal?.aborted) throw e
    throw new RoutingError('network_error', 'ORS 연결 실패')
  }
  if (!res.ok) throw orsHttpError(res.status)
  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new RoutingError('bad_response', 'ORS 응답을 읽을 수 없습니다')
  }
  return normalizeOrsRoute(json, req, opts.now?.() ?? new Date())
}

export const orsProvider: RoutingProvider = {
  id: 'ors',
  attribution: ORS_ATTRIBUTION,
  fetchRoute: (req, signal, key) => fetchOrsRoute(req, key, { signal }),
}
