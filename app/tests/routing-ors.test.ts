import { describe, expect, it } from 'vitest'
import {
  ORS_ATTRIBUTION,
  ORS_ENDPOINT,
  fetchOrsRoute,
  normalizeOrsRoute,
  orsManeuverFromType,
} from '../src/core/routing/ors.ts'
import { RoutingError, type RouteRequest } from '../src/core/routing/types.ts'

const REQ: RouteRequest = { origin: [126.978, 37.5665], destination: [126.979, 37.567] }

const GEO = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [126.978, 37.5665],
          [126.9785, 37.5665],
          [126.9785, 37.567],
          [126.979, 37.567],
        ],
      },
      properties: {
        summary: { distance: 120, duration: 90 },
        segments: [
          {
            distance: 120,
            duration: 90,
            steps: [
              { distance: 50, duration: 38, type: 11, instruction: 'Head east', name: '길 A', way_points: [0, 1] },
              { distance: 60, duration: 42, type: 1, instruction: 'Turn right', name: '길 B', way_points: [1, 2] },
              { distance: 10, duration: 10, type: 10, instruction: 'Arrive', name: '-', way_points: [3, 3] },
            ],
          },
        ],
      },
    },
  ],
}

describe('ORS 어댑터 — 엔드포인트·매핑·정규화 (v0.4.0)', () => {
  it('신규 HeiGIT 엔드포인트만 쓴다(구 api.openrouteservice.org 금지)', () => {
    expect(ORS_ENDPOINT).toBe('https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson')
    expect(ORS_ENDPOINT).not.toContain('api.openrouteservice.org')
    expect(ORS_ATTRIBUTION).toBe('ORS · OSM 도보경로')
  })

  it('ORS instruction type → 공통 maneuver (0~13) · 모르는 코드는 unknown', () => {
    expect(orsManeuverFromType(0)).toBe('left')
    expect(orsManeuverFromType(1)).toBe('right')
    expect(orsManeuverFromType(2)).toBe('sharp_left')
    expect(orsManeuverFromType(3)).toBe('sharp_right')
    expect(orsManeuverFromType(4)).toBe('slight_left')
    expect(orsManeuverFromType(5)).toBe('slight_right')
    expect(orsManeuverFromType(6)).toBe('straight')
    expect(orsManeuverFromType(7)).toBe('roundabout')
    expect(orsManeuverFromType(8)).toBe('roundabout')
    expect(orsManeuverFromType(9)).toBe('uturn')
    expect(orsManeuverFromType(10)).toBe('arrive')
    expect(orsManeuverFromType(11)).toBe('depart')
    expect(orsManeuverFromType(12)).toBe('slight_left')
    expect(orsManeuverFromType(13)).toBe('slight_right')
    expect(orsManeuverFromType(99)).toBe('unknown')
    expect(orsManeuverFromType('nope')).toBe('unknown')
    expect(orsManeuverFromType(undefined)).toBe('unknown')
  })

  it('GeoJSON segments 응답 정규화 — polyline·step·way_points[0]→geometryIndex·자체 지침', () => {
    const now = new Date('2026-12-27T15:50:00+09:00')
    const r = normalizeOrsRoute(GEO, REQ, now)
    expect(r.provider).toBe('ors')
    expect(r.distance).toBe(120)
    expect(r.duration).toBe(90)
    expect(r.polyline).toEqual([
      [126.978, 37.5665],
      [126.9785, 37.5665],
      [126.9785, 37.567],
      [126.979, 37.567],
    ])
    expect(r.fetchedAt).toBe(now.getTime())
    expect(r.origin).toEqual(REQ.origin)
    expect(r.destination).toEqual(REQ.destination)
    expect(r.attribution).toBe('ORS · OSM 도보경로')
    expect(r.steps).toHaveLength(3)
    expect(r.steps[0]).toMatchObject({ maneuverType: 'depart', geometryIndex: 0, roadName: '길 A', distance: 50 })
    expect(r.steps[1]).toMatchObject({ maneuverType: 'right', geometryIndex: 1, roadName: '길 B', distance: 60 })
    expect(r.steps[1].location).toEqual(r.polyline[1])
    expect(r.steps[1].instruction.ko).toBe('60m 후 우회전')
    expect(r.steps[1].instruction.en).toBe('Turn right in 60m')
    expect(r.steps[1].instruction.ja).toBe('60m先を右折')
    expect(r.steps[2].maneuverType).toBe('arrive')
    expect(r.steps[2].geometryIndex).toBe(3)
    expect(r.steps[2].roadName).toBeUndefined() // '-' 는 도로명 아님
    expect(r.steps[2].instruction.ko).toBe('도착 · 주변 확인')
  })

  it('Point feature 형식(호환)도 정규화한다 — 모르는 type 은 unknown 유지', () => {
    const geo = {
      type: 'FeatureCollection',
      features: [
        { geometry: { type: 'LineString', coordinates: [[126.978, 37.5665], [126.9785, 37.5666]] }, properties: {} },
        { geometry: { type: 'Point', coordinates: [126.978, 37.5665] }, properties: { type: 11, distance: 40, duration: 30, name: '-', way_points: [0, 1] } },
        { geometry: { type: 'Point', coordinates: [126.9785, 37.5666] }, properties: { type: 77, distance: 0, duration: 0, name: '-', way_points: [1, 1] } },
      ],
    }
    const r = normalizeOrsRoute(geo, REQ)
    expect(r.steps).toHaveLength(2)
    expect(r.steps[1].maneuverType).toBe('unknown')
    expect(r.steps[1].instruction.ko).toBe('경로 확인')
    expect(r.distance).toBe(40)
    expect(r.duration).toBe(30)
  })

  it('구조가 무너진 응답은 bad_response', () => {
    for (const bad of [null, {}, { features: [] }, { features: [{ geometry: { type: 'LineString', coordinates: [[126.978, 37.5665]] } }] }]) {
      try {
        normalizeOrsRoute(bad, REQ)
        throw new Error('should throw')
      } catch (e) {
        expect(e).toBeInstanceOf(RoutingError)
        expect((e as RoutingError).kind).toBe('bad_response')
      }
    }
  })

  it('요청 — POST · Authorization 헤더(키가 URL·본문에 없다) · [lon,lat] · instructions true', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = []
    const fakeFetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response(JSON.stringify(GEO), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const now = new Date('2026-12-27T06:50:00Z')
    const r = await fetchOrsRoute(REQ, 'super-secret-key', { fetchImpl: fakeFetch, now: () => now })
    expect(r.provider).toBe('ors')
    expect(seen).toHaveLength(1)
    expect(seen[0].url).toBe(ORS_ENDPOINT)
    expect(seen[0].url).not.toContain('super-secret-key')
    expect(seen[0].init.method).toBe('POST')
    const headers = seen[0].init.headers as Record<string, string>
    expect(headers.Authorization).toBe('super-secret-key')
    expect(headers.Authorization.toLowerCase()).not.toContain('bearer')
    // v0.4.1 — 실기기 406(Not Acceptable) 회귀: /geojson 엔드포인트는 application/geo+json 을 요구한다.
    expect(headers.Accept).toContain('application/geo+json')
    expect(headers.Accept).toContain('application/json')
    expect(headers['Content-Type']).toBe('application/json')
    const bodyText = String(seen[0].init.body)
    expect(bodyText).not.toContain('super-secret-key')
    const body = JSON.parse(bodyText)
    expect(body.coordinates).toEqual([[126.978, 37.5665], [126.979, 37.567]])
    expect(body.instructions).toBe(true)
    expect(r.fetchedAt).toBe(now.getTime())
  })

  it('HTTP 오류 매핑 — 401 unauthorized · 403 forbidden(ORS 일일 초과 포함) · 429 rate_limited · 5xx network · 이상한 응답 bad_response', async () => {
    const mk = (status: number, body = '{}') =>
      (async () => new Response(body, { status })) as unknown as typeof fetch
    const kindOf = async (f: typeof fetch) => {
      try {
        await fetchOrsRoute(REQ, 'k', { fetchImpl: f })
        return 'ok'
      } catch (e) {
        expect(e).toBeInstanceOf(RoutingError)
        return (e as RoutingError).kind
      }
    }
    expect(await kindOf(mk(401))).toBe('unauthorized')
    expect(await kindOf(mk(403, '{"error":"Access to this API has been disallowed"}'))).toBe('forbidden')
    expect(await kindOf(mk(429))).toBe('rate_limited')
    expect(await kindOf(mk(500))).toBe('network_error')
    expect(await kindOf(mk(400))).toBe('bad_response')
    expect(await kindOf(mk(200, 'not json'))).toBe('bad_response')
    expect(await kindOf((async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch)).toBe('network_error')
  })

  it('취소(AbortSignal)는 RoutingError 로 감싸지 않고 그대로 전파한다(매니저가 cancelled 로 판정)', async () => {
    const ctrl = new AbortController()
    const f = ((_url: string, init: RequestInit) =>
      new Promise((_res, rej) => {
        init.signal?.addEventListener('abort', () => {
          const e = new Error('aborted')
          e.name = 'AbortError'
          rej(e)
        })
      })) as unknown as typeof fetch
    const p = fetchOrsRoute(REQ, 'k', { fetchImpl: f, signal: ctrl.signal })
    ctrl.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
  })
})
