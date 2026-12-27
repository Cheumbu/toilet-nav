import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { DataSource } from '../src/config.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader, selectPacksForPoint } from '../src/data/loader.ts'
import { DataLoadError, fetchJsonWithFallback } from '../src/data/sources.ts'

const SRC: DataSource[] = [
  { id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' },
  { id: 'jsdelivr', baseUrl: 'https://cdn.jsdelivr.net/gh/example/toilet-nav@data' },
]

type Resp = { status?: number; body: Uint8Array | string }

function pathOf(url: string): string {
  const u = new URL(url)
  if (u.host === 'cdn.jsdelivr.net') return u.pathname.split('@data/')[1] ?? ''
  return u.pathname.replace(/^\/toilet-nav\//, '')
}

function makeFetch(routes: { pages?: Record<string, Resp>; jsdelivr?: Record<string, Resp> }, sent?: string[]) {
  return (async (url: string) => {
    const host = new URL(url).host
    const p = pathOf(url)
    sent?.push(p)
    const table = host === 'cdn.jsdelivr.net' ? routes.jsdelivr ?? {} : routes.pages ?? {}
    const r = table[p]
    if (!r) return new Response('not found', { status: 404 })
    const body = typeof r.body === 'string' ? new TextEncoder().encode(r.body) : r.body
    return new Response(body as unknown as BodyInit, { status: r.status ?? 200 })
  }) as unknown as typeof fetch
}

function packRow(id: string, lat: number, lon: number, name: string, refs: string[]): unknown[] {
  return [id, lat, lon, name, 'public', 'Mo-Su 06:00-22:00', 'Asia/Seoul', 'no', 'yes', 'yes', refs, '2026-01-01', 0.85]
}

function packGz(p: string, v: string, items: unknown[][]): Uint8Array {
  return new Uint8Array(gzipSync(Buffer.from(JSON.stringify({ p, v, cell: 0.01, tiles: ['t1'], items }))))
}

// 글로벌 공간 인덱스(v0.5.0) 픽스처 — 0.25° 셀 키는 row_col (row=floor((lat+90)/0.25), col=floor((lon+180)/0.25))
//   서울(37.5665,126.978) → 510_1227 · 파리(48.8566,2.3522) → 555_729 · 스트라스부르(48.5734,7.7521) → 554_751
const GEOINDEX_DOC = {
  dataset: 'toilet-nav-geoindex',
  schema_version: 1,
  version: '2026.12.27.3',
  grid_deg: 0.25,
  tile_deg: 0.05,
  packs: [
    ['kr', 'p1', 'packs/p1.aaaa.json.gz', 1, 1, [37.55, 126.96, 37.59, 127.0]],
    ['fr', 'pfr', 'packs/pfr.cccc.json.gz', 1, 1, [48.85, 2.34, 48.87, 2.36]],
    ['fr', 'pfr_border', 'packs/pfrb.dddd.json.gz', 1, 1, [48.57, 7.74, 48.58, 7.76]],
    ['de', 'pde_border', 'packs/pdeb.eeee.json.gz', 1, 1, [48.56, 7.75, 48.59, 7.78]],
  ],
  cells: {
    '510_1227': '0',
    '555_729': '1',
    '554_751': '2,3',
  },
}
const GEOINDEX_GZ = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(GEOINDEX_DOC))))

const ODBL_MANIFEST = JSON.stringify({
  layer: 'odbl', dataset: 'toilet-nav', license: 'ODbL-1.0', attribution: { osm: '© OpenStreetMap contributors (ODbL 1.0)' },
  version: '2026.12.27.3', regions: { kr: { index: 'regions/kr/index.json' } },
  geoindex: { schema_version: 1, file: 'geoindex.json.gz', grid_deg: 0.25, packs: 4, cells: 3 },
})
const ODBL_INDEX = JSON.stringify({ region: 'kr', data_version: 'kr-v1', count: 1, packs: [{ p: 'p1', f: 'packs/p1.aaaa.json.gz', b: 1, n: 1, bb: [37.55, 126.96, 37.59, 127.0] }] })
const SEOUL_MANIFEST = JSON.stringify({ layer: 'public-seoul', dataset: 'toilet-nav-seoul', license: 'KOGL-1.0-Attribution', attribution: { seoul_kogl: '서울특별시 공공누리 제1유형' }, version: 'v1', regions: { kr: { index: 'regions/kr/index.json' } } })
const SEOUL_INDEX = JSON.stringify({ region: 'kr', data_version: 'kr-v1', count: 1, packs: [{ p: 's1', f: 'packs/s1.bbbb.json.gz', b: 1, n: 1, bb: [37.55, 126.96, 37.59, 127.0] }] })

function standardRoutes(): { pages: Record<string, Resp>; jsdelivr: Record<string, Resp> } {
  const odblPack = packGz('p1', 'kr-v1', [packRow('osm:n1', 37.5665, 126.978, '광화문 공중화장실', ['osm:n1'])])
  const seoulPack = packGz('s1', 'kr-v1', [packRow('pub:seoul-ssm:r1', 37.56652, 126.97803, '광화문 화장실', ['pub:seoul-ssm:r1', 'moe:9'])])
  const parisPack = packGz('pfr', 'fr-v1', [packRow('osm:w9', 48.8566, 2.3522, 'Paris toilet', ['osm:w9'])])
  const frBorderPack = packGz('pfr_border', 'fr-v1', [packRow('osm:wfr1', 48.5735, 7.7523, 'Strasbourg toilet', ['osm:wfr1'])])
  const deBorderPack = packGz('pde_border', 'de-v1', [packRow('osm:wde1', 48.5736, 7.7535, 'Kehl toilet', ['osm:wde1'])])
  return {
    pages: {
      'odbl/manifest.json': { body: ODBL_MANIFEST },
      'odbl/geoindex.json.gz': { body: GEOINDEX_GZ },
      'odbl/regions/kr/index.json': { body: ODBL_INDEX },
      'odbl/regions/kr/packs/p1.aaaa.json.gz': { body: odblPack },
      'odbl/regions/fr/packs/pfr.cccc.json.gz': { body: parisPack },
      'odbl/regions/fr/packs/pfrb.dddd.json.gz': { body: frBorderPack },
      'odbl/regions/de/packs/pdeb.eeee.json.gz': { body: deBorderPack },
      'public-seoul/manifest.json': { body: SEOUL_MANIFEST },
      'public-seoul/regions/kr/index.json': { body: SEOUL_INDEX },
      'public-seoul/regions/kr/packs/s1.bbbb.json.gz': { body: seoulPack },
    },
    jsdelivr: {},
  }
}

describe('원천 폴백 (GitHub Pages → jsDelivr)', () => {
  it('Pages 실패 시 jsDelivr 로 폴백', async () => {
    const r = await fetchJsonWithFallback<{ ok: boolean }>('x.json', {
      sources: SRC,
      fetchImpl: makeFetch({ pages: { 'x.json': { status: 500, body: 'err' } }, jsdelivr: { 'x.json': { body: '{"ok":true}' } } }),
    })
    expect(r.data.ok).toBe(true)
    expect(r.source.id).toBe('jsdelivr')
    expect(r.attempts).toHaveLength(1)
    expect(r.attempts[0].source).toBe('github-pages')
  })

  it('둘 다 실패하면 DataLoadError (시도 내역 포함)', async () => {
    await expect(fetchJsonWithFallback('x.json', { sources: SRC, fetchImpl: makeFetch({}) })).rejects.toBeInstanceOf(DataLoadError)
    try {
      await fetchJsonWithFallback('x.json', { sources: SRC, fetchImpl: makeFetch({}) })
    } catch (e) {
      expect((e as DataLoadError).attempts.map((a) => a.source)).toEqual(['github-pages', 'jsdelivr'])
    }
  })
})

describe('ToiletDataLoader — 레이어 분리 로드·글로벌 공간 인덱스·런타임 표시 묶음·캐시', () => {
  it('odbl + public-seoul 별도 fetch → 메모리에서만 ≤30m·name_key 묶음 (글로벌 인덱스 경유)', async () => {
    const sent: string[] = []
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(standardRoutes(), sent) })
    const res = await loader.loadFacilitiesAround(37.5665, 126.978)
    expect(res.layersLoaded).toEqual(['odbl', 'public-seoul'])
    expect(res.sourcesUsed).toContain('github-pages')
    expect(res.region).toBe('kr')
    expect(res.regions).toEqual(['kr'])
    expect(res.facilities).toHaveLength(1)
    expect(res.facilities[0].id).toBe('pub:seoul-ssm:r1')
    expect(res.facilities[0].sourceBadge).toBe('seoul-detail')
    expect(res.facilities[0].alsoIn).toEqual(['odbl'])
    expect(res.facilities[0].layer).toBe('public-seoul')
    // v0.5.0 — 지역 인덱스(odbl/regions/kr/index.json) 대신 글로벌 공간 인덱스를 받는다
    expect(sent).toContain('odbl/geoindex.json.gz')
    expect(sent).not.toContain('odbl/regions/kr/index.json')
  })

  it('서울 레이어 실패해도 ODbL 레이어만으로 정상 동작', async () => {
    const routes = standardRoutes()
    delete routes.pages['public-seoul/manifest.json']
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(routes) })
    const res = await loader.loadFacilitiesAround(37.5665, 126.978)
    expect(res.layersLoaded).toEqual(['odbl'])
    expect(res.facilities).toHaveLength(1)
    expect(res.facilities[0].id).toBe('osm:n1')
    expect(res.errors.some((e) => e.startsWith('public-seoul'))).toBe(true)
  })

  it('한국 밖 위치(파리)에는 서울 레이어를 요청하지 않는다 — region fr, odbl 만', async () => {
    const sent: string[] = []
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(standardRoutes(), sent) })
    const res = await loader.loadFacilitiesAround(48.8566, 2.3522)
    expect(res.region).toBe('fr')
    expect(res.regions).toEqual(['fr'])
    expect(res.layersLoaded).toEqual(['odbl'])
    expect(res.facilities[0].id).toBe('osm:w9')
    expect(sent.some((p) => p.startsWith('public-seoul/'))).toBe(false)
    expect(sent).toContain('odbl/regions/fr/packs/pfr.cccc.json.gz')
  })

  it('국경(스트라스부르) — 0.25° 셀의 양쪽 나라 팩(FR·DE)을 함께 불러온다', async () => {
    const routes = standardRoutes()
    // 두 팩 모두 시설 1곳씩, 각각 반경 안
    routes.pages['odbl/regions/fr/packs/pfrb.dddd.json.gz'] = {
      body: packGz('pfr_border', 'fr-v1', [packRow('osm:wfr1', 48.5735, 7.7523, 'Strasbourg toilet', ['osm:wfr1'])]),
    }
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(routes) })
    const res = await loader.loadFacilitiesAround(48.5734, 7.7521)
    expect(res.layersLoaded).toEqual(['odbl'])
    expect(res.regions.slice().sort()).toEqual(['de', 'fr'])
    expect(res.facilities.map((f) => f.id).sort()).toEqual(['osm:wde1', 'osm:wfr1'])
    expect(res.errors).toEqual([])
  })

  it('바다 등 반경 안에 팩이 전혀 없으면 오류 없이 빈 목록 (자동 장거리 추천 없음)', async () => {
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(standardRoutes()) })
    const res = await loader.loadFacilitiesAround(0, -150)
    expect(res.facilities).toEqual([])
    expect(res.regions).toEqual([])
    expect(res.region).toBeNull()
    expect(res.layersLoaded).toEqual(['odbl'])
    expect(res.errors).toEqual([])
  })

  it('네트워크가 모두 끊겨도 캐시(IndexedDB 대체 메모리)로 로드', async () => {
    const cache = new MemoryLayerCache()
    const loader = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(standardRoutes()) })
    await loader.loadFacilitiesAround(37.5665, 126.978)
    const offline = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch({}) })
    const res = await offline.loadFacilitiesAround(37.5665, 126.978)
    expect(res.sourcesUsed).toContain('cache')
    expect(res.facilities).toHaveLength(1)
    expect(await cache.layerBytes('odbl')).toBeGreaterThan(0)
    expect(await cache.layerBytes('public-seoul')).toBeGreaterThan(0)
  })

  it('Pages 가 실패하면 모든 파일을 jsDelivr 로', async () => {
    const routes = standardRoutes()
    const loader = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(),
      fetchImpl: makeFetch({ pages: {}, jsdelivr: routes.pages }),
    })
    const res = await loader.loadFacilitiesAround(37.5665, 126.978)
    expect(res.sourcesUsed).toEqual(['jsdelivr'])
    expect(res.layersLoaded).toEqual(['odbl', 'public-seoul'])
  })

  it('잘못된 좌표는 오류(검색하지 않음)', async () => {
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(standardRoutes()) })
    await expect(loader.loadFacilitiesAround(95, 200)).rejects.toThrow()
    await expect(loader.loadFacilitiesAround(NaN, 0)).rejects.toThrow()
  })
})

describe('지역 인덱스 팩 선택 (서울 레이어 전용 selectPacksForPoint)', () => {
  it('selectPacksForPoint — bb 거리순, 반경 밖이면 가장 가까운 1개', () => {
    const idx = {
      region: 'kr', data_version: 'v', cell_deg: 0.01, tile_deg: 0.05, count: 2, columns: [],
      packs: [
        { p: 'far', f: 'packs/far.json.gz', b: 1, n: 1, bb: [33.0, 125.0, 33.5, 126.0] as [number, number, number, number] },
        { p: 'near', f: 'packs/near.json.gz', b: 1, n: 1, bb: [37.5, 126.9, 37.6, 127.0] as [number, number, number, number] },
      ],
    }
    expect(selectPacksForPoint(idx, 37.5665, 126.978, 1500).map((p) => p.p)).toEqual(['near'])
    // 반경 안에 없으면 자동 확장하지 않는다(장거리 자동 추천 금지) — fallbackNearest=true 일 때만 1개
    expect(selectPacksForPoint(idx, 35.1, 129.0, 1500, 6)).toHaveLength(0)
    expect(selectPacksForPoint(idx, 35.1, 129.0, 1500, 6, true)).toHaveLength(1)
  })
})

describe('roads 로더 — 번들 lazy fetch, 실패 시 null (점 약도)', () => {
  const TILE_LAT = 35.1152, TILE_LON = 129.0422
  const originLat = 2503 / 20 - 90 // 35.15
  const originLon = 6181 / 20 - 180 // 129.05
  const x0 = Math.round((35.12 - originLat) * 1e5)
  const y0 = Math.round((129.04 - originLon) * 1e5)
  const bundle = new Uint8Array(gzipSync(Buffer.from(JSON.stringify({ b: 'b250_618', td: 0.05, tiles: { t2503_6181: [[3, x0, y0, 100, 100]] } }))))
  const roadsManifest = JSON.stringify({ dataset: 'toilet-nav-roads', layer: 'roads', region: 'kr', version: 'v1', license: 'ODbL-1.0', attribution: { osm: '© OpenStreetMap contributors' }, tile_deg: 0.05, bundle_deg: 0.5, stats: {}, bundles: [{ b: 'b250_618', f: 'bundles/b250_618.xxxx.json.gz', bytes: bundle.byteLength, sha256: 'x', tiles: 1, lines: 1, points: 2, bb: [35.12, 129.04, 35.121, 129.041] }] })

  it('매니페스트 → 현재 타일 번들 1개 → 도로선 디코딩', async () => {
    const routes = { pages: { 'roads/kr/manifest.json': { body: roadsManifest }, 'roads/kr/bundles/b250_618.xxxx.json.gz': { body: bundle } }, jsdelivr: {} }
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch(routes) })
    const lines = await loader.loadRoadLinesAround(TILE_LAT, TILE_LON)
    expect(lines).not.toBeNull()
    expect(lines!.length).toBe(1)
    expect(lines![0].classCode).toBe(3)
    expect(lines![0].points[0][0]).toBeCloseTo(35.12, 4)
  })

  it('roads 요청 실패 시 null → 점 약도 fallback', async () => {
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch({}) })
    expect(await loader.loadRoadLinesAround(TILE_LAT, TILE_LON)).toBeNull()
  })

  it('한국 밖 — roads/kr 는 요청하지 않는다(0회). v0.5.2: 자동 받기 OFF·오프라인 팩 없음 → 실시간 요청 없이 null(점 약도)', async () => {
    const sent: string[] = []
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch({ pages: {}, jsdelivr: {} }, sent) })
    expect(await loader.loadRoadLinesAround(48.8566, 2.3522, { autoLive: false })).toBeNull()
    // 지역 카탈로그(roads/regions/manifest.json)만 두 소스에 시도 — roads/kr 요청 0회, 실시간 타일 0회
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.every((x) => x === 'roads/regions/manifest.json')).toBe(true)
    expect(sent.some((x) => x.startsWith('roads/kr'))).toBe(false)
  })

  it('도쿄·뉴욕·시드니 등 해외에서도 roads/kr 요청 0회 — 자동 받기 OFF 면 실시간(OpenFreeMap) 요청도 0회 → null', async () => {
    const sent: string[] = []
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl: makeFetch({ pages: {} }, sent) })
    for (const [lat, lon] of [[35.6812, 139.7671], [40.7128, -74.006], [-33.8688, 151.2093], [22.2783, 114.1747]] as const) {
      expect(await loader.loadRoadLinesAround(lat, lon, { autoLive: false })).toBeNull()
    }
    expect(sent.some((x) => x.startsWith('roads/kr'))).toBe(false)
    // 카탈로그 실패 뒤 60초 동안은 다시 요청하지 않는다 — 도시 4곳 모두 합쳐 카탈로그 시도 1회(소스 2개 = 2요청)
    expect(sent.filter((x) => x === 'roads/regions/manifest.json').length).toBeLessThanOrEqual(2)
    expect(sent.every((x) => x === 'roads/regions/manifest.json')).toBe(true)
  })
})

describe('v0.5.4 P0-9 — 손상된 gzip/JSON 캐시 복구 (해시 팩)', () => {
  /** 실제 sha256 앞 12자리를 파일명에 넣은 해시 팩 경로(캐시가 먼저 읽히는 경로) */
  function hashedRoutes() {
    const odblPack = packGz('p1', 'kr-v1', [packRow('osm:n1', 37.5665, 126.978, '광화문 공중화장실', ['osm:n1'])])
    const h = createHash('sha256').update(odblPack).digest('hex').slice(0, 12)
    const packF = `packs/p1.${h}.json.gz`
    const geo = { ...GEOINDEX_DOC, packs: [['kr', 'p1', packF, 1, 1, [37.55, 126.96, 37.59, 127.0]]], cells: { '510_1227': '0' } }
    const geoGz = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(geo))))
    const odblIndex = JSON.stringify({ region: 'kr', data_version: 'kr-v1', count: 1, packs: [{ p: 'p1', f: packF, b: 1, n: 1, bb: [37.55, 126.96, 37.59, 127.0] }] })
    const routes = standardRoutes()
    routes.pages['odbl/manifest.json'] = { body: ODBL_MANIFEST }
    routes.pages['odbl/geoindex.json.gz'] = { body: geoGz }
    routes.pages['odbl/regions/kr/index.json'] = { body: odblIndex }
    routes.pages[`odbl/regions/kr/${packF}`] = { body: odblPack }
    return { routes, packPath: `odbl/regions/kr/${packF}`, odblPack }
  }

  it('캐시된 해시 팩이 깨져 있으면 그 항목을 지우고 네트워크에서 1회 다시 받아 복구한다', async () => {
    const { routes, packPath } = hashedRoutes()
    const cache = new MemoryLayerCache()
    const sent1: string[] = []
    const loader1 = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(routes, sent1) })
    const r1 = await loader1.loadFacilitiesAround(37.5665, 126.978)
    expect(r1.facilities.length).toBeGreaterThan(0)
    expect(sent1).toContain(packPath)
    expect(await cache.get('odbl', packPath)).not.toBeNull()
    // 캐시 항목을 깨진 gzip 바이트로 덮어쓴다
    const corrupt = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef])
    await cache.put('odbl', packPath, corrupt)
    const sent2: string[] = []
    const loader2 = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(routes, sent2) })
    const r2 = await loader2.loadFacilitiesAround(37.5665, 126.978)
    expect(r2.facilities.length).toBe(r1.facilities.length)
    expect(sent2.filter((p) => p === packPath)).toHaveLength(1) // 깨진 캐시를 버리고 네트워크 1회
    const repaired = await cache.get('odbl', packPath)
    expect(repaired).not.toBeNull()
    expect(Array.from(repaired!.slice(0, 2))).toEqual([0x1f, 0x8b]) // 새 gzip 이 캐시에 다시 저장됐다
    // 이제는 캐시로 바로 성공한다(네트워크 요청 0)
    const sent3: string[] = []
    const loader3 = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(routes, sent3) })
    const r3 = await loader3.loadFacilitiesAround(37.5665, 126.978)
    expect(r3.facilities.length).toBe(r2.facilities.length)
    expect(sent3.filter((p) => p === packPath)).toHaveLength(0)
  })

  it('캐시의 geoindex 가 깨진 JSON 이어도 지우고 다시 받아 복구한다', async () => {
    const { routes } = hashedRoutes()
    const cache = new MemoryLayerCache()
    const loader1 = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(routes) })
    const r1 = await loader1.loadFacilitiesAround(37.5665, 126.978)
    expect(r1.facilities.length).toBeGreaterThan(0)
    const geoPath = 'odbl/geoindex.json.gz'
    // 캐시된 geoindex(gzip)를 깨진 바이트로 바꾼다 — 압축 해제 실패
    await cache.put('odbl', geoPath, new Uint8Array([0x1f, 0x8b, 0x00, 0x00, 0x00, 0x00]))
    const sent: string[] = []
    const loader2 = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(routes, sent) })
    const r2 = await loader2.loadFacilitiesAround(37.5665, 126.978)
    expect(r2.facilities.length).toBe(r1.facilities.length)
    expect(sent.filter((p) => p === geoPath)).toHaveLength(1) // 지우고 1회 다시 받음
    const repaired = await cache.get('odbl', geoPath)
    expect(repaired).not.toBeNull()
    expect(Array.from(repaired!.slice(0, 2))).toEqual([0x1f, 0x8b])
  })

  it('다시 받은 바이트도 깨져 있으면 무한 재시도 없이 오류로 끝난다', async () => {
    const { routes, packPath } = hashedRoutes()
    // 서버 응답 자체가 깨진 gzip → 해시 불일치/압축 해제 실패
    routes.pages[packPath] = { body: new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad]) }
    const sent: string[] = []
    const cache = new MemoryLayerCache()
    const loader = new ToiletDataLoader({ sources: SRC, cache, fetchImpl: makeFetch(routes, sent) })
    const r = await loader.loadFacilitiesAround(37.5665, 126.978)
    expect(r.facilities.some((f) => f.layer === 'odbl')).toBe(false) // 깨진 odbl 팩은 버린다
    expect(r.errors.length).toBeGreaterThan(0)
    expect(sent.filter((p) => p === packPath).length).toBeLessThanOrEqual(4) // 재시도 1회 제한
  })
})
