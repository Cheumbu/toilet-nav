/**
 * v0.5.0 글로벌 개방 실측 통합 검증 — `site/odbl` 실제 배포 팩 + 실제 geoindex 로
 * 전 세계 도시 15곳+ 를 조회한다(브라우저 없이 Node 에서 fake fetch 로 파일을 읽는다).
 *
 *  - 도시별: 시설 수 > 0 · 최단거리 ≤ 1.5km · errors 0 · 해외는 odbl 레이어만(서울 레이어·roads 요청 0)
 *  - 국경: 스트라스부르(FR+DE)·브라티슬라바(SK+AT)·디트로이트(US+CA)·티후아나(MX+US) — 두 나라 팩을 함께
 *  - 홍콩·마카오: 별도 hk/mo 지역 코드는 없고 cn 팩에 들어 있음 — 그래도 정확히 찾는다
 *  - 대양/사막: 반경 안 팩 없음 → 오류 없이 빈 목록(장거리 자동 추천 없음)
 *  - 감사에서 오판정됐던 도시 표본: 이제 자기 나라 지역이 후보에 포함된다
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { DataSource } from '../src/config.ts'
import { haversineM } from '../src/core/geo.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'

const DIST = fileURLToPath(new URL('../../site/', import.meta.url))
const hasDist = existsSync(`${DIST}odbl/manifest.json`) && existsSync(`${DIST}roads/kr/manifest.json`)
const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]

function localFetch(sent: string[]): typeof fetch {
  return (async (url: string) => {
    const u = new URL(url)
    const rel = u.pathname.replace(/^\/toilet-nav\//, '')
    sent.push(rel)
    const p = `${DIST}${rel}`
    if (!existsSync(p)) return new Response('not found', { status: 404 })
    return new Response(new Uint8Array(readFileSync(p)), { status: 200 })
  }) as unknown as typeof fetch
}

interface City {
  name: string
  cc: string
  lat: number
  lon: number
}

/** 글로벌 실측 도시 15곳+ (한국 포함). cc 는 기대 지역 코드 — 홍콩·마카오는 cn 팩에 들어 있다. */
const CITIES: City[] = [
  { name: '서울', cc: 'kr', lat: 37.5665, lon: 126.978 },
  { name: '부산', cc: 'kr', lat: 35.1152, lon: 129.0422 },
  { name: '도쿄', cc: 'jp', lat: 35.6812, lon: 139.7671 },
  { name: '오사카', cc: 'jp', lat: 34.6937, lon: 135.5023 },
  { name: '교토', cc: 'jp', lat: 35.0116, lon: 135.7681 },
  { name: '타이베이', cc: 'tw', lat: 25.033, lon: 121.5654 },
  { name: '홍콩', cc: 'cn', lat: 22.2783, lon: 114.1747 },
  { name: '마카오', cc: 'cn', lat: 22.1987, lon: 113.5439 },
  { name: '싱가포르', cc: 'sg', lat: 1.3521, lon: 103.8198 },
  { name: '방콕', cc: 'th', lat: 13.7563, lon: 100.5018 },
  { name: '베를린', cc: 'de', lat: 52.52, lon: 13.405 },
  { name: '런던', cc: 'gb', lat: 51.5074, lon: -0.1278 },
  { name: '파리', cc: 'fr', lat: 48.8566, lon: 2.3522 },
  { name: '뉴욕', cc: 'us', lat: 40.7128, lon: -74.006 },
  { name: '시드니', cc: 'au', lat: -33.8688, lon: 151.2093 },
  // 추가 표본(다양한 대륙·고위도·남반구)
  { name: '마드리드', cc: 'es', lat: 40.4168, lon: -3.7038 },
  { name: '로마', cc: 'it', lat: 41.9028, lon: 12.4964 },
  { name: '서울(강남)', cc: 'kr', lat: 37.4979, lon: 127.0276 },
  { name: '상파울루', cc: 'br', lat: -23.5505, lon: -46.6333 },
  { name: '케이프타운', cc: 'za', lat: -33.9249, lon: 18.4241 },
  { name: '헬싱키', cc: 'fi', lat: 60.1699, lon: 24.9384 },
]

describe.skipIf(!hasDist)('v0.5.0 글로벌 실측 — 실제 site/odbl (geoindex + 212개 지역 팩)', () => {
  it('도시 15곳+ — 시설 > 0 · 최단거리 ≤ 1.5km · errors 0 · 해외는 odbl 만(서울·roads 요청 0)', async () => {
    for (const c of CITIES) {
      const sent: string[] = []
      const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch(sent) })
      const res = await loader.loadFacilitiesAround(c.lat, c.lon, { radiusM: 1500 })
      expect(res.errors, c.name).toEqual([])
      expect(res.facilities.length, c.name).toBeGreaterThan(0)
      expect(res.region, c.name).toBe(c.cc)
      expect(res.regions, c.name).toContain(c.cc)
      const nearest = Math.min(...res.facilities.map((f) => haversineM(c.lat, c.lon, f.lat, f.lon)))
      expect(nearest, c.name).toBeLessThanOrEqual(1500)
      const nearInList = res.facilities.filter((f) => haversineM(c.lat, c.lon, f.lat, f.lon) <= 1500)
      expect(nearInList.length, c.name).toBeGreaterThan(0)
      const roadsLines = await loader.loadRoadLinesAround(c.lat, c.lon)
      if (c.cc === 'kr') {
        expect(res.layersLoaded, c.name).toContain('odbl')
        expect(roadsLines === null || Array.isArray(roadsLines), c.name).toBe(true)
      } else {
        // 해외 — 서울 레이어·roads/kr 요청 0회, 점 약도 fallback(null)
        expect(res.layersLoaded, c.name).toEqual(['odbl'])
        expect(sent.some((p) => p.startsWith('public-seoul/')), `${c.name} public-seoul 요청`).toBe(false)
        // v0.5.2 — 해외 roads/kr 요청 0회. 지역 카탈로그(roads/regions/manifest.json)는 시도한다.
        expect(sent.some((p) => p.startsWith('roads/kr/')), `${c.name} roads/kr 요청`).toBe(false)
        expect(res.facilities.every((f) => f.layer === 'odbl'), c.name).toBe(true)
      }
      // geoindex 는 이번 로드에서 한 번만 받는다(같은 loader 재조회는 캐시/메모리)
      expect(sent.filter((p) => p.includes('geoindex')).length, c.name).toBe(1)
    }
  })

  it('국경 도시 — 두 나라 팩을 함께 불러온다', async () => {
    const cases: Array<{ name: string; lat: number; lon: number; want: string[] }> = [
      { name: '스트라스부르(FR/DE)', lat: 48.5734, lon: 7.7521, want: ['de', 'fr'] },
      { name: '브라티슬라바(SK/AT)', lat: 48.1486, lon: 17.1077, want: ['at', 'sk'] },
      { name: '디트로이트(US/CA)', lat: 42.3314, lon: -83.0458, want: ['ca', 'us'] },
      { name: '티후아나(MX/US)', lat: 32.5149, lon: -117.0382, want: ['mx', 'us'] },
    ]
    for (const c of cases) {
      const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch([]) })
      const res = await loader.loadFacilitiesAround(c.lat, c.lon, { radiusM: 1500 })
      expect(res.errors, c.name).toEqual([])
      expect(res.regions.slice().sort(), c.name).toEqual(c.want)
      expect(res.layersLoaded, c.name).toEqual(['odbl'])
      expect(res.facilities.length, c.name).toBeGreaterThan(0)
    }
  })

  it('홍콩·마카오 — 별도 hk/mo 지역 코드 없이 cn 팩으로 커버(시설·시설 수 실측)', async () => {
    const hk = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch([]) })
    const hkRes = await hk.loadFacilitiesAround(22.2783, 114.1747, { radiusM: 1500 })
    expect(hkRes.region).toBe('cn')
    expect(hkRes.errors).toEqual([])
    expect(hkRes.facilities.length).toBeGreaterThan(20)

    const mo = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch([]) })
    const moRes = await mo.loadFacilitiesAround(22.1987, 113.5439, { radiusM: 1500 })
    expect(moRes.region).toBe('cn')
    expect(moRes.errors).toEqual([])
    expect(moRes.facilities.length).toBeGreaterThan(10)
  })

  it('대양·사막 — 반경 안 팩 없음 → 오류 없이 빈 목록 (장거리 자동 추천 없음)', async () => {
    for (const [lat, lon] of [[0, -150], [30, -140], [-30, -130], [25, 5]] as const) {
      const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch([]) })
      const res = await loader.loadFacilitiesAround(lat, lon, { radiusM: 1500 })
      expect(res.errors, `${lat},${lon}`).toEqual([])
      expect(res.facilities, `${lat},${lon}`).toEqual([])
      expect(res.regions, `${lat},${lon}`).toEqual([])
      expect(res.layersLoaded, `${lat},${lon}`).toEqual(['odbl'])
    }
  })

  it('감사에서 오판정됐던 도시 표본 — 이제 자기 나라 지역이 후보에 포함된다 (712곳 회귀)', async () => {
    // 공개 전 감사(2026-12-27)에서 옛 국가 bbox 판정이 잘못 골랐던 GeoNames 도시 중 표본 (도시명, 기대 cc, lat, lon)
    const SAMPLE: Array<[string, string, number, number]> = [
      ['Harbin', 'cn', 45.75, 126.65], ['Changchun', 'cn', 43.88, 125.32], ['Santiago', 'cl', -33.45, -70.67],
      ['Hanoi', 'vn', 21.0285, 105.8542], ['Kolkata', 'in', 22.5726, 88.3639], ['Urumqi', 'cn', 43.8256, 87.6168],
      ['Izmir', 'tr', 38.4237, 27.1428], ['Buenos Aires', 'ar', -34.6037, -58.3816], ['Toronto', 'ca', 43.6532, -79.3832],
      ['Dublin', 'ie', 53.3498, -6.2603], ['Lille', 'fr', 50.6292, 3.0573], ['Juneau', 'us', 58.3019, -134.4197],
      ['Bratislava', 'sk', 48.1486, 17.1077], ['Detroit', 'us', 42.3314, -83.0458], ['Gaziantep', 'tr', 37.0662, 37.3833],
      ['Quanzhou', 'cn', 24.8741, 118.6757], ['Johannesburg', 'za', -26.2041, 28.0473], ['Tijuana', 'mx', 32.5149, -117.0382],
      ['Strasbourg', 'fr', 48.5734, 7.7521], ['Osaka', 'jp', 34.6937, 135.5023], ['Kyoto', 'jp', 35.0116, 135.7681],
    ]
    for (const [name, cc, lat, lon] of SAMPLE) {
      const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: localFetch([]) })
      const res = await loader.loadFacilitiesAround(lat, lon, { radiusM: 1500 })
      expect(res.errors, name).toEqual([])
      expect(res.regions, name).toContain(cc)
    }
  })
})
