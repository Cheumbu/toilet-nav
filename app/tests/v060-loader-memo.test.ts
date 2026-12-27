/**
 * v0.6.0 — 로더 메모리 캐시·경계 회귀 테스트.
 *
 *  - 한국 roads/kr 번들 디코드 LRU(기본 12개·8 MiB): 같은 번들 안을 걷는 동안 IndexedDB 재읽기·gzip 재해제 0
 *    (BUG-02), 같은 키 동시 요청은 하나로 합침, 상한 초과 시 오래된 번들부터 버림, clearMemo 무효화.
 *  - 한 번들 실패는 건너뛰고 나머지 번들로 약도를 그린다.
 *  - KR_BBOXES — 쓰시마·후쿠오카·시모노세키·히로시마·칭다오는 한국이 아니다(해외 경로로).
 *  - OpenFreeMap 타일 메모 LRU 상한(기본 48개) · TileJSON 실패 백오프(60 s 뒤 재시도).
 */
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  BUNDLE_MEMO_MAX_BYTES,
  BUNDLE_MEMO_MAX_ENTRIES,
  OFM_TILE_MEMO_MAX_ENTRIES,
  OFM_TILEJSON_RETRY_MS,
  type DataSource,
} from '../src/config.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader, estimateBundleBytes, isKorea } from '../src/data/loader.ts'
import { latLonToTile, ofmTileUrl } from '../src/data/ofm.ts'
import { gunzipJson } from '../src/core/pack.ts'
import { tileIndex, type RoadsBundle } from '../src/core/roads.ts'

const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

interface KrSite {
  fetchImpl: typeof fetch
  sent: string[]
  decompressCount: number
  bundlePaths: string[]
}

/** 테스트용 한국 roads/kr 사이트 — 주어진 중심점들의 3×3 타일을 덮는 번들을 만든다 */
function makeKrSite(centers: Array<[number, number]>, opts: { failBundle?: (bkey: string) => boolean } = {}): KrSite {
  const tileKeysByBundle = new Map<string, Set<string>>()
  for (const [lat, lon] of centers) {
    const [ta, tb] = tileIndex(lat, lon)
    for (let da = -1; da <= 1; da++) {
      for (let db = -1; db <= 1; db++) {
        const tk = `t${ta + da}_${tb + db}`
        const bk = `b${Math.floor((ta + da) / 10)}_${Math.floor((tb + db) / 10)}`
        if (!tileKeysByBundle.has(bk)) tileKeysByBundle.set(bk, new Set())
        tileKeysByBundle.get(bk)!.add(tk)
      }
    }
  }
  const files = new Map<string, Uint8Array>()
  const bundles: Array<Record<string, unknown>> = []
  for (const [bk, tks] of tileKeysByBundle) {
    const tiles: Record<string, number[][]> = {}
    for (const tk of tks) tiles[tk] = [[3, 20000, 20000, 300, 300], [4, 5000, 8000, 200, 0]]
    const json: RoadsBundle = { b: bk, td: 0.05, tiles }
    const gz = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(json))))
    const sha = sha256Hex(gz)
    const f = `bundles/${bk}.${sha.slice(0, 12)}.json.gz`
    files.set(`roads/kr/${f}`, gz)
    bundles.push({ b: bk, f, bytes: gz.byteLength, sha256: sha, tiles: tks.size, lines: tks.size * 2, points: tks.size * 6, bb: [33, 124, 39, 132] })
  }
  const manifest = JSON.stringify({
    dataset: 'toilet-nav-roads', layer: 'roads', region: 'kr', version: '2026.12.27.1', license: 'ODbL-1.0',
    attribution: {}, tile_deg: 0.05, bundle_deg: 0.5, stats: {}, bundles,
  })
  const site: KrSite = {
    sent: [],
    decompressCount: 0,
    bundlePaths: [...files.keys()],
    fetchImpl: (async (url: string | URL) => {
      const u = String(url)
      site.sent.push(u)
      const rel = new URL(u).pathname.replace(/^\/toilet-nav\//, '')
      if (rel === 'roads/kr/manifest.json') return new Response(new TextEncoder().encode(manifest), { status: 200 })
      const body = files.get(rel)
      if (!body) return new Response('not found', { status: 404 })
      const bk = rel.match(/bundles\/(b\d+_\d+)\./)?.[1] ?? ''
      if (opts.failBundle?.(bk)) return new Response('boom', { status: 404 })
      return new Response(body as unknown as BodyInit, { status: 200 })
    }) as unknown as typeof fetch,
  }
  return site
}

function makeLoader(site: KrSite, extra: Partial<ConstructorParameters<typeof ToiletDataLoader>[0]> = {}): ToiletDataLoader {
  return new ToiletDataLoader({
    sources: SRC,
    cache: new MemoryLayerCache(),
    fetchImpl: site.fetchImpl,
    decompress: async (bytes) => {
      site.decompressCount += 1
      return gunzipJson(bytes)
    },
    ...extra,
  })
}

// 서울 중심 — 3×3 타일이 모두 한 번들(b254_613) 안에 든다
const SEOUL_A: [number, number] = [37.4, 126.9]
// 다른 번들(b255_613) 안의 지점
const SEOUL_B: [number, number] = [37.65, 126.9]

describe('v0.6.0 한국 roads/kr 번들 디코드 LRU 메모 캐시 (BUG-02)', () => {
  it('기본 상한 — 12개 · 8 MiB, 번들 메모 추정 함수', () => {
    expect(BUNDLE_MEMO_MAX_ENTRIES).toBe(12)
    expect(BUNDLE_MEMO_MAX_BYTES).toBe(8 * 1024 * 1024)
    expect(estimateBundleBytes({ b: 'x', td: 0.05, tiles: { t1_1: [[3, 1, 2, 3, 4]] } })).toBe(5 * 8 + 512)
    expect(estimateBundleBytes({ b: 'x', td: 0.05, tiles: {} })).toBe(512)
  })

  it('같은 번들 안을 반복해서 그려도 IndexedDB 재읽기·gzip 재해제는 번들마다 1회뿐', async () => {
    const site = makeKrSite([SEOUL_A])
    const loader = makeLoader(site)
    const first = await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {})
    expect(first).not.toBeNull()
    expect(first!.length).toBeGreaterThan(0)
    const deCompressAfterFirst = site.decompressCount
    const bundleFetchAfterFirst = site.sent.filter((u) => u.includes('/bundles/')).length
    expect(bundleFetchAfterFirst).toBe(1) // 한 번들만 필요
    // 같은 타일 3×3 안 조금 이동 → 번들 재읽기 0
    const second = await loader.loadRoadLinesAround(SEOUL_A[0] + 0.001, SEOUL_A[1] + 0.001, {})
    expect(second).not.toBeNull()
    const third = await loader.loadRoadLinesAround(SEOUL_A[0] - 0.002, SEOUL_A[1] + 0.002, {})
    expect(third).not.toBeNull()
    expect(site.decompressCount).toBe(deCompressAfterFirst)
    expect(site.sent.filter((u) => u.includes('/bundles/')).length).toBe(bundleFetchAfterFirst)
    expect(factorySize(loader)).toBe(1)
    expect(factoryWeight(loader)).toBeLessThanOrEqual(BUNDLE_MEMO_MAX_BYTES)
  })

  it('항목 수 상한(LRU) — 가장 오래 안 쓴 번들부터 버리고 다시 만나면 재해제한다', async () => {
    const site = makeKrSite([SEOUL_A, SEOUL_B])
    const loader = makeLoader(site, { bundleMemoMaxEntries: 1 })
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {}) // b254_613 → 메모 [A]
    expect(site.decompressCount).toBe(1)
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {}) // 재사용
    expect(site.decompressCount).toBe(1)
    await loader.loadRoadLinesAround(SEOUL_B[0], SEOUL_B[1], {}) // b255_613 → A 밀려남
    expect(site.decompressCount).toBe(2)
    expect(factorySize(loader)).toBe(1)
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {}) // 다시 해제(A)
    expect(site.decompressCount).toBe(3)
  })

  it('바이트 상한 — 한 번들의 추정 메모리가 상한보다 크면 저장하지 않고 매번 해제한다(상한 보장)', async () => {
    const site = makeKrSite([SEOUL_A])
    const loader = makeLoader(site, { bundleMemoMaxBytes: 10 })
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {})
    expect(site.decompressCount).toBe(1)
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {})
    expect(site.decompressCount).toBe(2)
    expect(factorySize(loader)).toBe(0)
  })

  it('같은 번들 동시 요청은 in-flight 하나로 합친다', async () => {
    const site = makeKrSite([SEOUL_A])
    const loader = makeLoader(site)
    const [a, b] = await Promise.all([
      loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {}),
      loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {}),
    ])
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    expect(site.decompressCount).toBe(1) // 번들 하나를 두 요청이 공유
  })

  it('clearMemo — 번들 메모·매니페스트 메모를 비운다(다음 호출은 다시 읽는다)', async () => {
    const site = makeKrSite([SEOUL_A])
    const loader = makeLoader(site)
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {})
    expect(site.decompressCount).toBe(1)
    loader.clearMemo()
    expect(factorySize(loader)).toBe(0)
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], {})
    expect(site.decompressCount).toBe(2)
  })

  it('한 번들이 실패해도 나머지 번들로 약도를 그리고, 전부 실패하면 빈 배열 → v0.6.3 부터는 상위 폴백(null)', async () => {
    // 타일 3×3 이 두 번들(b254_613 · b255_613)에 걸치는 중심
    const edge: [number, number] = [37.475, 126.9]
    const partial = makeKrSite([edge], { failBundle: (bk) => bk === 'b255_613' })
    const partialLines = await makeLoader(partial).loadRoadLinesAround(edge[0], edge[1], {})
    expect(partialLines).not.toBeNull()
    expect(partialLines!.length).toBeGreaterThan(0) // 남은 번들(b254_613)로 그린다
    expect(partial.sent.filter((u) => u.includes('b255_613')).length).toBeGreaterThan(0) // 실패한 번들도 시도는 했다
    // 둘 다 실패 → 한국 팩은 빈 배열(계약 유지)이지만 loadRoadLinesAround 는 LP-02 로 상위 공급원(핀·실시간)에 폴백한다.
    // 여기서는 오프라인 팩·핀·실시간 타일이 모두 없으므로 최종 결과는 null(점 약도)이다.
    const failing = makeLoader(makeKrSite([SEOUL_A], { failBundle: () => true }))
    expect(await failing.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], { autoLive: false })).toBeNull()
  })
})

// 내부 LRU 상태 접근(테스트 전용)
function factorySize(loader: ToiletDataLoader): number {
  return (loader as unknown as { krBundleMemo: { size: number } }).krBundleMemo.size
}
function factoryWeight(loader: ToiletDataLoader): number {
  return (loader as unknown as { krBundleMemo: { weight: number } }).krBundleMemo.weight
}

describe('v0.6.0 KR_BBOXES — 한국 경계 보정 (쓰시마·규슈·칭다오 오판 제거)', () => {
  it('한국 안(제주·울릉도·독도·거제·백령도 포함)', () => {
    const inside: Array<[string, number, number]> = [
      ['서울', 37.5665, 126.978],
      ['부산', 35.1796, 129.0756],
      ['인천공항', 37.4602, 126.4407],
      ['속초', 38.2043, 128.5912],
      ['고성 DMZ', 38.6, 128.4],
      ['제주시', 33.4996, 126.5312],
      ['서귀포', 33.2541, 126.5601],
      ['마라도', 33.12, 126.27],
      ['거제', 34.88, 128.62],
      ['울릉도', 37.5, 130.9],
      ['독도', 37.2411, 131.8692],
      ['백령도', 37.96, 124.6],
    ]
    for (const [name, lat, lon] of inside) expect(isKorea(lat, lon), name).toBe(true)
  })

  it('한국 밖 — 쓰시마·후쿠오카·시모노세키·히로시마·나가사키·칭다오·웨이하이·오사카', () => {
    const outside: Array<[string, number, number]> = [
      ['쓰시마(from)', 34.4, 129.3],
      ['쓰시마(이즈하라)', 34.2, 129.3],
      ['쓰시마(북단)', 34.72, 129.45],
      ['후쿠오카', 33.59, 130.4],
      ['시모노세키', 33.95, 130.95],
      ['히로시마', 34.39, 132.45],
      ['나가사키', 32.75, 129.87],
      ['칭다오', 36.07, 120.38],
      ['웨이하이', 37.5, 122.1],
      ['단둥', 40.0, 124.4],
      ['블라디보스토크', 43.1, 131.9],
      ['오사카', 34.69, 135.5],
      ['대만 타이베이', 25.03, 121.56],
    ]
    for (const [name, lat, lon] of outside) expect(isKorea(lat, lon), name).toBe(false)
    // NaN·Infinity 는 한국이 아니다
    expect(isKorea(Number.NaN, 127)).toBe(false)
    expect(isKorea(37.5, Number.POSITIVE_INFINITY)).toBe(false)
  })

  it('경계 바로 밖: 옛 KR_BBOX 안이던 후쿠오카·쓰시마는 roads/kr 요청 0회 + 해외 경로(OFM)로 간다', async () => {
    for (const [name, lat, lon] of [['후쿠오카', 33.59, 130.4], ['쓰시마', 34.4, 129.3], ['시모노세키', 33.95, 130.95]] as const) {
      const sent: string[] = []
      const fetchImpl = (async (url: string | URL) => {
        sent.push(String(url))
        return new Response('not found', { status: 404 })
      }) as unknown as typeof fetch
      const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl, ofmFetchImpl: fetchImpl, ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet' })
      await loader.loadRoadLinesAround(lat, lon, { autoLive: true, spanM: 500 })
      expect(sent.some((u) => u.includes('roads/kr')), `${name} roads/kr 금지`).toBe(false)
      expect(sent.some((u) => u === 'https://tiles.openfreemap.org/planet'), `${name} OFM 경로`).toBe(true)
    }
  })

  it('한국(서울)은 roads/kr 만 쓰고 OpenFreeMap 을 요청하지 않는다', async () => {
    const site = makeKrSite([SEOUL_A])
    const loader = makeLoader(site)
    await loader.loadRoadLinesAround(SEOUL_A[0], SEOUL_A[1], { autoLive: true })
    expect(site.sent.some((u) => u.includes('tiles.openfreemap.org'))).toBe(false)
    expect(site.sent.some((u) => u.includes('roads/kr/manifest.json'))).toBe(true)
  })
})

// --------------------------------------------------------------------------- OFM 타일 메모 LRU · TileJSON 백오프

function varint(v: number): number[] {
  const out: number[] = []
  let n = v >>> 0
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80)
    n >>>= 7
  }
  out.push(n)
  return out
}
function tag(field: number, wire: number): number[] {
  return varint((field << 3) | wire)
}
function bytesField(field: number, data: number[]): number[] {
  return [...tag(field, 2), ...varint(data.length), ...data]
}
function varintField(field: number, v: number): number[] {
  return [...tag(field, 0), ...varint(v)]
}
function strField(field: number, s: string): number[] {
  return bytesField(field, [...new TextEncoder().encode(s)])
}
function packed(field: number, vals: number[]): number[] {
  return bytesField(field, vals.flatMap(varint))
}
function zigzag(v: number): number {
  return (v << 1) ^ (v >> 31)
}

/** 타일 중심 부근에 간선 1개를 그린 최소 MVT 타일 */
function mvtTileAround(lat: number, lon: number, z: number, tx: number, ty: number): Uint8Array {
  const n = 2 ** z
  const la = (lat * Math.PI) / 180
  const fx = ((lon + 180) / 360) * n - tx
  const fy = ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n - ty
  const px = Math.round(fx * 4096)
  const py = Math.round(fy * 4096)
  const line: Array<[number, number]> = [[px - 250, py], [px + 250, py]]
  const keys = ['class']
  const values: Array<string | number> = ['primary']
  const geom: number[] = []
  let prevX = 0
  let prevY = 0
  line.forEach((p, i) => {
    const dx = p[0] - prevX
    const dy = p[1] - prevY
    prevX = p[0]
    prevY = p[1]
    if (i === 0) {
      geom.push(9, zigzag(dx), zigzag(dy))
    } else {
      if (i === 1) geom.push((2 & 0x7) | ((line.length - 1) << 3))
      geom.push(zigzag(dx), zigzag(dy))
    }
  })
  const fm = [...packed(2, [0, 0]), ...varintField(3, 2), ...packed(4, geom)]
  const layer: number[] = [
    ...varintField(15, 2),
    ...strField(1, 'transportation'),
    ...bytesField(2, fm),
    ...keys.flatMap((k) => strField(3, k)),
    ...values.flatMap((v) => (typeof v === 'number' ? bytesField(4, varintField(4, v)) : bytesField(4, strField(1, v)))),
    ...varintField(5, 4096),
  ]
  return new Uint8Array(bytesField(3, layer))
}

const TEMPLATE = 'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'

describe('v0.6.0 OpenFreeMap 타일 메모 LRU 상한 · TileJSON 실패 백오프', () => {
  it('타일 메모 기본 상한 48개 · 상한을 넘으면 가장 오래 안 쓴 타일부터 버린다', async () => {
    expect(OFM_TILE_MEMO_MAX_ENTRIES).toBe(48)
    const sent: string[] = []
    const spots: Array<[number, number]> = [
      [35.6812, 139.7671], // 도쿄
      [-6.2, 106.8], // 자카르타
      [40.758, -73.9855], // 뉴욕
    ]
    const fetchImpl = (async (url: string | URL) => {
      const u = String(url)
      sent.push(u)
      if (u === 'https://tiles.openfreemap.org/planet') return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
      const m = u.match(/\/13\/(\d+)\/(\d+)\.pbf$/)
      if (!m) return new Response('not found', { status: 404 })
      const tx = Number(m[1])
      const ty = Number(m[2])
      // 어느 타일이든 타일 중심 부근 (lat/lon 은 대충 타일 중심을 역산하지 않고, 타일 안 아무 점이나 그린다)
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + 0.5)) / 8192))) * 180) / Math.PI
      const lon = ((tx + 0.5) / 8192) * 360 - 180
      return new Response(mvtTileAround(lat, lon, 13, tx, ty) as unknown as BodyInit, { status: 200 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl, ofmFetchImpl: fetchImpl,
      ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet', ofmTileMemoMax: 2,
    })
    for (const [lat, lon] of spots) {
      await loader.loadRoadLinesLiveOfm(lat, lon, { spanM: 500 })
    }
    const memo = (loader as unknown as { ofmTileMemo: { size: number } }).ofmTileMemo
    expect(memo.size).toBeLessThanOrEqual(2)
    expect(memo.size).toBeGreaterThan(0)
    // 최근 스팟은 메모에서 재사용 → 타일 요청 0
    const before = sent.filter((u) => u.endsWith('.pbf')).length
    await loader.loadRoadLinesLiveOfm(spots[2][0], spots[2][1], { spanM: 500 })
    expect(sent.filter((u) => u.endsWith('.pbf')).length).toBe(before)
  })

  it('TileJSON 실패 → 마지막 실측 템플릿으로 폴백하고 60초 동안은 재시도하지 않는다 · 60초 뒤 재시도해 새 템플릿을 쓴다', async () => {
    let now = 1_000_000
    const sent: string[] = []
    let tileJsonOk = false
    const lat = 35.6812
    const lon = 139.7671
    const fetchImpl = (async (url: string | URL) => {
      const u = String(url)
      sent.push(u)
      if (u === 'https://tiles.openfreemap.org/planet') {
        if (!tileJsonOk) return new Response('fail', { status: 503 })
        return new Response(JSON.stringify({ tiles: [TEMPLATE] }), { status: 200 })
      }
      const m = u.match(/\/13\/(\d+)\/(\d+)\.pbf$/)
      if (m && u.includes('/planet/test/')) {
        return new Response(mvtTileAround(lat, lon, 13, Number(m[1]), Number(m[2])) as unknown as BodyInit, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl, ofmFetchImpl: fetchImpl,
      ofmTileJsonUrl: 'https://tiles.openfreemap.org/planet', now: () => now,
    })
    expect(await loader.loadRoadLinesLiveOfm(lat, lon, { spanM: 500 })).toBeNull()
    expect(sent.filter((u) => u === 'https://tiles.openfreemap.org/planet').length).toBe(1)
    // 60초 안 — TileJSON 재요청 없음(백오프)
    now += OFM_TILEJSON_RETRY_MS - 1
    expect(await loader.loadRoadLinesLiveOfm(lat, lon, { spanM: 500 })).toBeNull()
    expect(sent.filter((u) => u === 'https://tiles.openfreemap.org/planet').length).toBe(1)
    // 60초 경과 — 재시도해 성공하면 새 템플릿(/planet/test/)으로 타일을 받는다
    tileJsonOk = true
    now += 2
    const lines = await loader.loadRoadLinesLiveOfm(lat, lon, { spanM: 500 })
    expect(lines).not.toBeNull()
    expect(lines!.length).toBeGreaterThan(0)
    expect(sent.filter((u) => u === 'https://tiles.openfreemap.org/planet').length).toBe(2)
    expect(sent.some((u) => u.includes('/planet/test/13/'))).toBe(true)
    // 성공한 템플릿은 메모 유지 — 다음 호출은 TileJSON 재요청 없음
    await loader.loadRoadLinesLiveOfm(lat, lon, { spanM: 500 })
    expect(sent.filter((u) => u === 'https://tiles.openfreemap.org/planet').length).toBe(2)
  })

  it('ofmTileUrl 템플릿 치환은 z13 고정 경로만 만든다', () => {
    expect(ofmTileUrl(TEMPLATE, 13, 7276, 3225)).toBe('https://tiles.openfreemap.org/planet/test/13/7276/3225.pbf')
    void latLonToTile
  })
})
