import { describe, expect, it } from 'vitest'
import {
  TMAP_ATTRIBUTION,
  TMAP_ENDPOINT,
  fetchTmapRoute,
  normalizeTmapRoute,
  tmapManeuverFromTurnType,
} from '../src/core/routing/tmap.ts'
import { RoutingError, type RouteRequest } from '../src/core/routing/types.ts'

const REQ: RouteRequest = { origin: [126.978, 37.5665], destination: [126.980447, 37.567016] }

// 실제 거리와 맞춘 좌표(부산 아님 — 테스트용 가상 경로)
const P0 = [126.978, 37.5665]
const M0 = [126.978453, 37.5665]
const P1 = [126.978906, 37.5665] // +80m east
const P2 = [126.978906, 37.566835] // +37m north
const P3 = [126.980447, 37.566835] // +136m east
const P4 = [126.980447, 37.567016] // +20m north

const TMAP_GEO = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: P0 },
      properties: { totalDistance: 273, totalTime: 227, index: 0, pointIndex: 0, name: '', description: '80m 이동', turnType: 200, pointType: 'SP' },
    },
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [P0, M0, P1] },
      properties: { index: 1, lineIndex: 0, name: '', description: ', 80m', distance: 80, time: 80, facilityType: '14' },
    },
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: P1 },
      properties: { index: 2, pointIndex: 1, name: '리본', description: '좌회전 후 37m', turnType: 12, pointType: 'GP', facilityType: '14' },
    },
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [P1, P2] },
      properties: { index: 3, lineIndex: 1, name: '양화로', description: '양화로, 37m', distance: 37, time: 36, facilityType: '11' },
    },
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: P2 },
      properties: { index: 4, pointIndex: 2, name: '홍대입구역 9번출구', description: '우회전 후 136m', turnType: 13, pointType: 'GP', facilityType: '11' },
    },
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [P2, P3] },
      properties: { index: 5, lineIndex: 2, name: '홍익로', description: '홍익로, 136m', distance: 136, time: 98, facilityType: '11' },
    },
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: P3 },
      properties: { index: 6, pointIndex: 3, name: '', description: '횡단보도 후 20m', turnType: 211, pointType: 'GP', facilityType: '15' },
    },
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [P3, P4] },
      properties: { index: 7, lineIndex: 3, name: '보행자도로', description: '보행자도로, 20m', distance: 20, time: 13, facilityType: '15' },
    },
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: P4 },
      properties: { index: 9, pointIndex: 4, name: '도착', description: '도착', turnType: 201, pointType: 'EP', facilityType: '' },
    },
  ],
}

describe('TMAP 보행자 어댑터 — 엔드포인트·turnType·정규화 (v0.4.0)', () => {
  it('보행자 엔드포인트와 출처 라벨', () => {
    expect(TMAP_ENDPOINT).toBe('https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1')
    expect(TMAP_ATTRIBUTION).toBe('TMAP 보행자')
  })

  it('turnType → maneuver — 공식 문서 코드만 매핑, 나머지는 unknown', () => {
    expect(tmapManeuverFromTurnType(200)).toBe('depart')
    expect(tmapManeuverFromTurnType(201)).toBe('arrive')
    expect(tmapManeuverFromTurnType(203)).toBe('arrive')
    expect(tmapManeuverFromTurnType(182)).toBe('arrive')
    expect(tmapManeuverFromTurnType(183)).toBe('arrive')
    expect(tmapManeuverFromTurnType(11)).toBe('straight')
    expect(tmapManeuverFromTurnType(233)).toBe('straight')
    expect(tmapManeuverFromTurnType(51)).toBe('straight')
    expect(tmapManeuverFromTurnType(12)).toBe('left')
    expect(tmapManeuverFromTurnType(44)).toBe('left')
    expect(tmapManeuverFromTurnType(13)).toBe('right')
    expect(tmapManeuverFromTurnType(43)).toBe('right')
    expect(tmapManeuverFromTurnType(14)).toBe('uturn')
    expect(tmapManeuverFromTurnType(16)).toBe('sharp_left')
    expect(tmapManeuverFromTurnType(17)).toBe('slight_left')
    expect(tmapManeuverFromTurnType(18)).toBe('slight_right')
    expect(tmapManeuverFromTurnType(19)).toBe('sharp_right')
    expect(tmapManeuverFromTurnType(52)).toBe('slight_left')
    expect(tmapManeuverFromTurnType(53)).toBe('slight_right')
    for (const c of [125, 126, 127]) expect(tmapManeuverFromTurnType(c)).toBe('stairs')
    for (const c of [211, 212, 213, 214, 215, 216, 217]) expect(tmapManeuverFromTurnType(c)).toBe('crossing')
    for (const c of [1, 2, 3, 4, 5, 6, 7, 15, 128, 129, 184, 185, 189, 218, 999]) {
      expect(tmapManeuverFromTurnType(c), String(c)).toBe('unknown')
    }
    expect(tmapManeuverFromTurnType(undefined)).toBe('unknown')
  })

  it('Point 와 LineString 을 누적 거리·좌표 근접으로 정합한다 — step·geometryIndex·도로명·거리', () => {
    const now = new Date('2026-12-27T15:55:00+09:00')
    const r = normalizeTmapRoute(TMAP_GEO, REQ, now)
    expect(r.provider).toBe('tmap')
    expect(r.distance).toBe(273) // 첫 Point(SP) properties.totalDistance
    expect(r.duration).toBe(227)
    expect(r.fetchedAt).toBe(now.getTime())
    expect(r.attribution).toBe('TMAP 보행자')
    expect(r.polyline).toHaveLength(6) // P0,M0,P1,P2,P3,P4 — 이어진 중복 꼭짓점 없음
    expect(r.polyline[0]).toEqual(P0)
    expect(r.polyline[5]).toEqual(P4)
    expect(r.steps).toHaveLength(5)

    expect(r.steps[0]).toMatchObject({ maneuverType: 'depart', geometryIndex: 0 })
    expect(r.steps[0].distance).toBeCloseTo(80, 0)
    expect(r.steps[0].location).toEqual(r.polyline[0])

    expect(r.steps[1]).toMatchObject({ maneuverType: 'left', geometryIndex: 2, roadName: '양화로' })
    expect(r.steps[1].distance).toBeCloseTo(37, 0)
    expect(r.steps[1].instruction.ko).toBe('40m 후 좌회전')
    expect(r.steps[1].location).toEqual(P1)

    expect(r.steps[2]).toMatchObject({ maneuverType: 'right', geometryIndex: 3, roadName: '홍익로' })
    expect(r.steps[2].distance).toBeCloseTo(136, 0)

    expect(r.steps[3]).toMatchObject({ maneuverType: 'crossing', geometryIndex: 4, roadName: '보행자도로' })
    expect(r.steps[3].distance).toBeCloseTo(20, 0)
    expect(r.steps[3].instruction.ko).toBe('횡단보도 20m')

    expect(r.steps[4]).toMatchObject({ maneuverType: 'arrive', geometryIndex: 5 })
    expect(r.steps[4].distance).toBe(0)
    expect(r.steps[4].instruction.ko).toBe('도착 · 주변 확인')
  })

  it('Point 좌표가 꼭짓점에서 살짝 어긋나도 누적 거리와 좌표 근접으로 올바른 꼭짓점에 붙는다', () => {
    const shifted = JSON.parse(JSON.stringify(TMAP_GEO))
    // 두 번째 Point(GP, 좌회전)를 P1 에서 ~4m 떨어뜨려 놓는다
    shifted.features[2].geometry.coordinates = [126.97895, 37.56653]
    const r = normalizeTmapRoute(shifted, REQ)
    expect(r.steps[1].geometryIndex).toBe(2)
    expect(r.steps[1].location).toEqual(P1) // 정합된 폴리라인 꼭짓점 좌표를 쓴다
  })

  it('turnType 이 모르는 코드면 unknown — 직진으로 뭉개지 않는다', () => {
    const odd = JSON.parse(JSON.stringify(TMAP_GEO))
    odd.features[2].properties.turnType = 15 // P턴 — 공통 enum 에 없음
    const r = normalizeTmapRoute(odd, REQ)
    expect(r.steps[1].maneuverType).toBe('unknown')
    expect(r.steps[1].instruction.ko).toBe('경로 확인')
  })

  it('구조가 무너진 응답은 bad_response', () => {
    for (const bad of [null, {}, { features: [] }, { features: [{ geometry: { type: 'Point', coordinates: P0 }, properties: {} }] }]) {
      try {
        normalizeTmapRoute(bad, REQ)
        throw new Error('should throw')
      } catch (e) {
        expect(e).toBeInstanceOf(RoutingError)
        expect((e as RoutingError).kind).toBe('bad_response')
      }
    }
  })

  it('요청 — POST · appKey 헤더(쿼리·본문에 키 없음) · WGS84GEO · startX/startY/endX/endY', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = []
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response(JSON.stringify(TMAP_GEO), { status: 200 })
    }) as unknown as typeof fetch
    const r = await fetchTmapRoute(REQ, 'tmap-secret-key', { fetchImpl: fakeFetch, now: () => new Date(1000) })
    expect(r.provider).toBe('tmap')
    expect(seen).toHaveLength(1)
    expect(seen[0].url).toBe(TMAP_ENDPOINT)
    expect(seen[0].url).not.toContain('tmap-secret-key')
    expect(seen[0].init.method).toBe('POST')
    const headers = seen[0].init.headers as Record<string, string>
    expect(headers.appKey).toBe('tmap-secret-key')
    // v0.4.1 — TMAP 보행자 경로는 JSON 응답이라 Accept: application/json 이 맞다(ORS /geojson 406 과 다른 케이스).
    expect(headers.Accept).toBe('application/json')
    expect(headers['Content-Type']).toBe('application/json')
    const bodyText = String(seen[0].init.body)
    expect(bodyText).not.toContain('tmap-secret-key')
    const body = JSON.parse(bodyText)
    expect(body).toMatchObject({
      startX: 126.978,
      startY: 37.5665,
      endX: 126.980447,
      endY: 37.567016,
      reqCoordType: 'WGS84GEO',
      resCoordType: 'WGS84GEO',
    })
    expect(r.fetchedAt).toBe(1000)
  })

  it('HTTP 오류 매핑 — 403 INVALID_API_KEY 는 unauthorized · 그 외 403 forbidden · 429 rate_limited', async () => {
    const mk = (status: number, body: unknown = {}) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
    const kindOf = async (f: typeof fetch) => {
      try {
        await fetchTmapRoute(REQ, 'k', { fetchImpl: f })
        return 'ok'
      } catch (e) {
        expect(e).toBeInstanceOf(RoutingError)
        return (e as RoutingError).kind
      }
    }
    expect(await kindOf(mk(403, { error: { id: '403', code: 'INVALID_API_KEY', message: 'Forbidden' } }))).toBe('unauthorized')
    expect(await kindOf(mk(403, { error: { code: 'OTHER' } }))).toBe('forbidden')
    expect(await kindOf(mk(401))).toBe('unauthorized')
    expect(await kindOf(mk(429))).toBe('rate_limited')
    expect(await kindOf(mk(502))).toBe('network_error')
    expect(await kindOf(mk(400))).toBe('bad_response')
    expect(await kindOf((async () => { throw new TypeError('offline') }) as unknown as typeof fetch)).toBe('network_error')
  })
})
