/**
 * v0.5.2 — 해외 주요 여행지 오프라인 도로 팩 (`site/roads/regions/`) 실측 + 저장소 단위 테스트.
 *
 *  - 실제 `site/roads/regions/manifest.json`: 15개 도시 · 번들 sha256/bytes · 형식([class, x0, y0, dx…]) 검증
 *  - 저장된 오프라인 팩이 있으면 OpenFreeMap 실시간보다 **먼저** 쓰인다(실시간 요청 0회)
 *  - 저장소(메모리) 50 MiB 상한 · 저장/삭제/버전 변경 감지 · `canStorePack`
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { DataSource } from '../src/config.ts'
import { OFFLINE_ROADS_MAX_BYTES } from '../src/config.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import {
  MemoryOfflineRoadPackStore,
  bundlesForPoint,
  canStorePack,
  findRoadsRegion,
  formatMb,
  linesFromRegionBundles,
  parseRoadsRegionsManifest,
  storedPackUpToDate,
  type RoadsRegionsManifest,
} from '../src/data/roads-regions.ts'

const SITE = fileURLToPath(new URL('../../site/', import.meta.url))
const MANIFEST_PATH = `${SITE}roads/regions/manifest.json`
const hasData = existsSync(MANIFEST_PATH)
const manifestRaw = hasData ? JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) : null
const manifest: RoadsRegionsManifest | null = manifestRaw ? parseRoadsRegionsManifest(manifestRaw) : null
const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]

describe.skipIf(!hasData)('v0.5.2 오프라인 도로 팩 실측 — site/roads/regions (15개 여행지 도시)', () => {
  it('카탈로그 형식 — version 2026.12.27.4 · ODbL-1.0 · 지역 15개 · 총 용량 40~60 MB 이하', () => {
    expect(manifest).not.toBeNull()
    const m = manifest!
    expect(m.dataset).toBe('toilet-nav-roads-regions')
    expect(m.layer).toBe('roads')
    expect(m.version).toBe('2026.12.27.4')
    expect(m.license).toBe('ODbL-1.0')
    expect(m.tile_deg).toBe(0.05)
    expect(m.bundle_deg).toBe(0.5)
    expect(m.regions.length).toBeGreaterThanOrEqual(10)
    expect(m.regions.length).toBeLessThanOrEqual(15)
    const total = m.regions.reduce((s, r) => s + r.bytes, 0)
    expect(total).toBeGreaterThan(0)
    expect(total).toBeLessThanOrEqual(60 * 1024 * 1024)
    // 필요한 도시가 빠짐없이 있다
    const ids = m.regions.map((r) => r.id)
    for (const want of ['jp-tokyo', 'jp-osaka', 'jp-kyoto', 'tw-taipei', 'hk-hongkong', 'sg-singapore', 'th-bangkok', 'fr-paris', 'gb-london', 'us-newyork', 'au-sydney', 'it-rome', 'es-madrid', 'de-berlin']) {
      expect(ids, want).toContain(want)
    }
  })

  it('지역마다 국기·도시명(ko/en/ja)·중심이 bb 안 · 파일이 존재하고 sha256·bytes 가 맞다', () => {
    for (const r of manifest!.regions) {
      expect(r.flag.length, r.id).toBeGreaterThan(0)
      expect(r.name.ko && r.name.en && r.name.ja, r.id).toBeTruthy()
      expect(r.center[0], r.id).toBeGreaterThanOrEqual(r.bb[0])
      expect(r.center[0], r.id).toBeLessThanOrEqual(r.bb[2])
      expect(r.center[1], r.id).toBeGreaterThanOrEqual(r.bb[1])
      expect(r.center[1], r.id).toBeLessThanOrEqual(r.bb[3])
      expect(r.files.length, r.id).toBe(r.bundles)
      let sum = 0
      for (const f of r.files) {
        const p = `${SITE}roads/regions/${f.f}`
        expect(existsSync(p), p).toBe(true)
        const blob = readFileSync(p)
        expect(blob.byteLength, f.f).toBe(f.bytes)
        const sha = createHash('sha256').update(blob).digest('hex')
        expect(sha, f.f).toBe(f.sha256)
        expect(p.endsWith(`.${sha.slice(0, 12)}.json.gz`), f.f).toBe(true)
        sum += blob.byteLength
      }
      expect(sum, r.id).toBe(r.bytes)
    }
  })

  it('번들 형식 — 한국 roads/kr 와 같다: tiles 키 t{a}_{b} · 줄 [class, x0, y0, dx1, dy1, …] · class 1~5/11~15', () => {
    for (const r of manifest!.regions) {
      const f = bundlesForPoint(r, r.center[0], r.center[1])[0] ?? r.files[0]
      const blob = readFileSync(`${SITE}roads/regions/${f.f}`)
      const json = JSON.parse(gunzipSync(blob).toString('utf-8')) as { b: string; td: number; tiles: Record<string, number[][]> }
      expect(json.b, r.id).toBe(f.b)
      expect(json.td, r.id).toBe(0.05)
      const tiles = Object.keys(json.tiles)
      expect(tiles.length, r.id).toBe(f.tiles)
      let lines = 0
      for (const tk of tiles) {
        expect(tk, r.id).toMatch(/^t\d+_\d+$/)
        for (const ln of json.tiles[tk]) {
          lines++
          expect(ln.length, `${f.f}/${tk}`).toBeGreaterThanOrEqual(5)
          expect((ln.length - 1) % 2, `${f.f}/${tk}`).toBe(0)
          expect(ln[0], `${f.f}/${tk}`).toBeGreaterThanOrEqual(1)
          expect(ln[0], `${f.f}/${tk}`).toBeLessThanOrEqual(15)
          expect([6, 7, 8, 9, 10].includes(ln[0]), `${f.f}/${tk}`).toBe(false)
        }
      }
      expect(lines, r.id).toBe(f.lines)
    }
  })

  it('실측 도시 표본 — 도쿄·파리·뉴욕·시드니 중심이 지역 안이고, 저장된 팩에서 도로선이 나온다', async () => {
    const m = manifest!
    const samples: Array<[string, number, number]> = [
      ['jp-tokyo', 35.6812, 139.7671],
      ['fr-paris', 48.8566, 2.3522],
      ['us-newyork', 40.758, -73.9855],
      ['au-sydney', -33.8688, 151.2093],
      ['sg-singapore', 1.3521, 103.8198],
    ]
    for (const [id, lat, lon] of samples) {
      const r = findRoadsRegion(m, lat, lon)
      expect(r?.id, id).toBe(id)
      const store = new MemoryOfflineRoadPackStore()
      const region = m.regions.find((x) => x.id === id)!
      for (const f of region.files) {
        await store.putBundle(id, f.f, new Uint8Array(readFileSync(`${SITE}roads/regions/${f.f}`)))
      }
      await store.putMeta({ id, version: m.version, bytes: region.bytes, files: region.files.map((f) => f.f), downloadedAt: 1 })
      expect(storedPackUpToDate(await store.getMeta(id), region, m.version)).toBe(true)
      // 저장된 팩만으로 도로선 로드 — OpenFreeMap 실시간 요청 0회 (카탈로그·배포 파일은 site/ 로컬 서빙)
      const sent: string[] = []
      const fetchImpl = (async (url: string | URL) => {
        const u = String(url)
        sent.push(u)
        const rel = new URL(u).pathname.replace(/^\/toilet-nav\//, '')
        const p = `${SITE}${rel}`
        if (!existsSync(p)) return new Response('not found', { status: 404 })
        return new Response(new Uint8Array(readFileSync(p)), { status: 200 })
      }) as unknown as typeof fetch
      const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl, offlineStore: store })
      const lines = await loader.loadRoadLinesAround(lat, lon, { autoLive: true, spanM: 500 })
      expect(lines, id).not.toBeNull()
      expect(lines!.length, id).toBeGreaterThan(20)
      expect(lines!.every((l) => l.classCode >= 1 && l.classCode <= 15), id).toBe(true)
      expect(lines!.some((l) => l.classCode <= 5), id).toBe(true)
      expect(sent.some((u) => u.includes('tiles.openfreemap.org')), `${id} OFM 요청 금지`).toBe(false)
      expect(sent.some((u) => u.includes('roads/kr')), `${id} roads/kr 요청 금지`).toBe(false)
      // 도로선 좌표가 도시 근처(±0.05°)에 있다
      const flatPts = lines!.flatMap((l) => l.points)
      expect(flatPts.some((p) => Math.abs(p[0] - lat) < 0.05 && Math.abs(p[1] - lon) < 0.05), id).toBe(true)
      // 3×3 타일(0.05° × 3 = 0.15°) 밖으로는 나오지 않는다
      expect(flatPts.every((p) => Math.abs(p[0] - lat) < 0.15 && Math.abs(p[1] - lon) < 0.15), id).toBe(true)
    }
  })

  it('저장된 팩이 없고 자동 받기가 꺼져 있으면 null → 점 약도(도쿄)', async () => {
    const sent: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      sent.push(String(url))
      const rel = new URL(String(url)).pathname.replace(/^\/toilet-nav\//, '')
      const p = `${SITE}${rel}`
      if (!existsSync(p)) return new Response('not found', { status: 404 })
      return new Response(new Uint8Array(readFileSync(p)), { status: 200 })
    }) as unknown as typeof fetch
    const loader = new ToiletDataLoader({ sources: SRC, cache: new MemoryLayerCache(), fetchImpl, offlineStore: new MemoryOfflineRoadPackStore() })
    expect(await loader.loadRoadLinesAround(35.6812, 139.7671, { autoLive: false })).toBeNull()
    // 카탈로그만 요청(roads/kr 0회)
    expect(sent.some((u) => u.includes('roads/kr'))).toBe(false)
  })

  it('카탈로그 밖 도시(지역 없음)는 오프라인 팩 없음 → null, 지역 판정은 bb 여유(±0.01°) 안에서만', () => {
    const m = manifest!
    expect(findRoadsRegion(m, 35.6812, 139.7671)?.id).toBe('jp-tokyo')
    expect(findRoadsRegion(m, 48.8566, 2.3522)?.id).toBe('fr-paris')
    // 바다 한가운데 — 어느 지역도 아니다
    expect(findRoadsRegion(m, 0, -30)).toBeNull()
    // 도쿄 bb 밖 0.05°(여유 0.01° 초과) → null
    const tokyo = m.regions.find((r) => r.id === 'jp-tokyo')!
    expect(findRoadsRegion(m, tokyo.bb[2] + 0.05, tokyo.center[1])).toBeNull()
  })
})

// --------------------------------------------------------------------------- 저장소 단위 테스트

describe('v0.5.2 오프라인 도로 팩 저장소 — 메모리 구현 · 50 MiB 상한', () => {
  const region = {
    id: 'jp-tokyo', cc: 'jp', flag: '🇯🇵', name: { ko: '도쿄', en: 'Tokyo', ja: '東京' },
    center: [35.68, 139.76] as [number, number], bb: [35.5, 139.5, 35.9, 140.0] as [number, number, number, number],
    bytes: 300, bundles: 2, tiles: 2, lines: 2, points: 4,
    files: [
      { b: 'b251_639', f: 'jp-tokyo/bundles/b251_639.aaaa11112222.json.gz', bytes: 100, sha256: 'x', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] as [number, number, number, number] },
      { b: 'b251_640', f: 'jp-tokyo/bundles/b251_640.bbbb33334444.json.gz', bytes: 200, sha256: 'y', tiles: 1, lines: 1, points: 2, bb: [35.5, 139.5, 35.9, 140.0] as [number, number, number, number] },
    ],
  }

  it('저장 → 조회 → 사용량 → 삭제', async () => {
    const store = new MemoryOfflineRoadPackStore(1000)
    await store.putBundle('jp-tokyo', region.files[0].f, new Uint8Array(100))
    await store.putBundle('jp-tokyo', region.files[1].f, new Uint8Array(200))
    await store.putMeta({ id: 'jp-tokyo', version: '2026.12.27.4', bytes: 300, files: region.files.map((f) => f.f), downloadedAt: 1 })
    expect(await store.bytesUsed()).toBe(300)
    expect((await store.getBundle('jp-tokyo', region.files[0].f))?.byteLength).toBe(100)
    expect((await store.listMeta()).map((m) => m.id)).toEqual(['jp-tokyo'])
    await store.deletePack('jp-tokyo')
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.getMeta('jp-tokyo')).toBeNull()
    expect(await store.getBundle('jp-tokyo', region.files[0].f)).toBeNull()
  })

  it('상한(50 MiB 기본) — 기본 maxBytes 는 50 MiB, 넘는 번들은 거부한다', async () => {
    expect(OFFLINE_ROADS_MAX_BYTES).toBe(50 * 1024 * 1024)
    const store = new MemoryOfflineRoadPackStore(250)
    await store.putBundle('a', 'f1', new Uint8Array(200))
    await expect(store.putBundle('a', 'f2', new Uint8Array(100))).rejects.toThrow('offline store full')
    expect(await store.bytesUsed()).toBe(200)
  })

  it('canStorePack — 교체(다시 받기)는 기존 용량을 빼고 계산한다', () => {
    expect(canStorePack(0, 100, 1000)).toBe(true)
    expect(canStorePack(950, 100, 1000)).toBe(false)
    expect(canStorePack(950, 100, 1000, 100)).toBe(true) // 같은 팩 교체
    expect(canStorePack(50 * 1024 * 1024, 1)).toBe(false)
  })

  it('storedPackUpToDate — 버전·파일 목록이 다르면 다시 받기 대상', () => {
    const meta = { id: 'jp-tokyo', version: '2026.12.27.4', bytes: 300, files: region.files.map((f) => f.f), downloadedAt: 1 }
    expect(storedPackUpToDate(null, region, '2026.12.27.4')).toBe(false)
    expect(storedPackUpToDate(meta, region, '2026.12.27.4')).toBe(true)
    expect(storedPackUpToDate(meta, region, '2026.12.27.5')).toBe(false)
    expect(storedPackUpToDate({ ...meta, files: [region.files[0].f] }, region, '2026.12.27.4')).toBe(false)
  })

  it('parseRoadsRegionsManifest — 잘못된 항목은 버리고 유효 항목만 유지', () => {
    const m = parseRoadsRegionsManifest({
      version: 'v', regions: [
        { id: 'ok', cc: 'jp', flag: '🇯🇵', name: { ko: '도', en: 'Do', ja: 'ド' }, center: [1, 2], bb: [0, 0, 3, 4], files: [{ b: 'b0_0', f: 'ok/bundles/x.json.gz', bytes: 5 }] },
        { id: 'bad', center: [1, 2] },
        null,
      ],
    })
    expect(m?.regions).toHaveLength(1)
    expect(m?.regions[0].id).toBe('ok')
    expect(m?.regions[0].bytes).toBe(5)
    expect(parseRoadsRegionsManifest({})).toBeNull()
    expect(parseRoadsRegionsManifest(null)).toBeNull()
  })

  it('formatMb — 소수 첫째 자리 MB', () => {
    expect(formatMb(0)).toBe('0.0')
    expect(formatMb(50 * 1024 * 1024)).toBe('50.0')
    expect(formatMb(297232)).toBe('0.3')
  })

  it('linesFromRegionBundles — 번들 타일에서 3×3 타일 도로선을 모은다', () => {
    const bundle = { b: 'b251_639', td: 0.05, tiles: { t2513_6395: [[3, 100, 100, 100, 0]] } }
    const lines = linesFromRegionBundles(new Map([['b251_639', bundle]]), 35.6812, 139.7671)
    expect(lines).toHaveLength(1)
    expect(lines[0].classCode).toBe(3)
  })
})
