/**
 * v0.6.2 — `[현재 위치 주변 도로 저장]` (전 세계 0원 오프라인 핀) 단위 테스트.
 *
 *  - 핀 id·격자(`local-pin:{latGrid}:{lonGrid}`) · 3×3 z13 타일(9개) · 파일 키 왕복
 *  - saveLocalPin: 원자적 staging · 동시성 ≤2 · 진행률 · 부분 실패 · 전부 실패(정리) · 용량 초과 · 중단 · 같은 자리 재저장
 *  - loader: saveLocalPinAround → 오프라인 조회(loadRoadLinesFromLocalPin → loadRoadLinesAround) · 삭제 후 null
 *  - IndexedDB v2 저장소(별도 DB)에 핀 저장·재열기 후 유지 · 고아/오래된 staging 정리
 *  - 한국 판정(isKoreaLatLon) · 한국 기본 팩 실패 시 핀 폴백
 */
import { describe, expect, it } from 'vitest'
import type { DataSource } from '../src/config.ts'
import { MemoryLayerCache } from '../src/data/cache.ts'
import { isStorageFullError } from '../src/data/idb-util.ts'
import { ToiletDataLoader } from '../src/data/loader.ts'
import {
  LOCAL_PIN_CONCURRENCY,
  LOCAL_PIN_PREFIX,
  LOCAL_PIN_SCHEMA,
  isKoreaLatLon,
  isLocalPinMeta,
  loadLocalPinLines,
  localPinGrid,
  localPinId,
  localPinTiles,
  ofmTileFileKey,
  parseLocalPinId,
  parseOfmTileFileKey,
  saveLocalPin,
} from '../src/data/local-pins.ts'
import type { OfmTile } from '../src/data/ofm.ts'
import { latLonToTile, sketchBbox, tilesForBbox } from '../src/data/ofm.ts'
import {
  IndexedDbOfflineRoadPackStore,
  MemoryOfflineRoadPackStore,
  STAGING_STALE_MS,
  createOfflineRoadPackStore,
} from '../src/data/roads-regions.ts'
import {
  FakeIndexedDBFactory,
  installFakeKeyRange,
  uninstallFakeKeyRange,
} from './helpers/fake-indexeddb.ts'
import { syntheticRoadTile } from './helpers/mvt.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const SRC: DataSource[] = [{ id: 'github-pages', baseUrl: 'https://example.github.io/toilet-nav' }]
const TOKYO = { lat: 35.6812, lon: 139.7671 }
const BUSAN = { lat: 35.1152, lon: 129.0422 }
const TEMPLATE = 'https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'

function tileUrlOf(t: OfmTile): string {
  return TEMPLATE.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y))
}

function makeOfmFetch(center: { lat: number; lon: number }, opts: { fail?: boolean } = {}) {
  const sent: string[] = []
  const f = (async (input: unknown) => {
    const url = String(input)
    sent.push(url)
    const m = /\/planet\/test\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url)
    if (opts.fail || !m) return new Response('not found', { status: 404 })
    const tile = { z: Number(m[1]), x: Number(m[2]), y: Number(m[3]) }
    return new Response(syntheticRoadTile(tile, center) as unknown as BodyInit, { status: 200 })
  }) as unknown as typeof fetch
  return { fetch: f, sent }
}

const failingFetch = (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch

describe('v0.6.2 local-pins — 핀 id·격자·3×3 타일', () => {
  it('local-pin:{latGrid}:{lonGrid} — 0.02° 격자, 같은 칸은 같은 핀(원자적 교체)', () => {
    expect(LOCAL_PIN_PREFIX).toBe('local-pin:')
    expect(localPinId(35.6812, 139.7671)).toBe('local-pin:35.68:139.76')
    expect(localPinId(35.6819, 139.7679)).toBe(localPinId(35.6812, 139.7671))
    expect(localPinId(35.70, 139.7671)).not.toBe(localPinId(35.6812, 139.7671))
    expect(localPinGrid(-0.0001, -0.0001)).toEqual(['-0.02', '-0.02'])
    expect(localPinGrid(0, 0)).toEqual(['0.00', '0.00'])
    expect(parseLocalPinId('local-pin:35.68:139.76')).toEqual({ lat: 35.68, lon: 139.76 })
    expect(parseLocalPinId('jp-tokyo')).toBeNull()
    expect(parseLocalPinId('local-pin:abc:def')).toBeNull()
  })

  it('3×3 z13 타일 9개(중심 포함) · 파일 키 z13/x/y.pbf 왕복', () => {
    const tiles = localPinTiles(TOKYO.lat, TOKYO.lon)
    expect(tiles).toHaveLength(9)
    const c = latLonToTile(TOKYO.lat, TOKYO.lon, 13)
    expect(tiles.some((t) => t.x === c.x && t.y === c.y)).toBe(true)
    expect(new Set(tiles.map((t) => `${t.x}/${t.y}`)).size).toBe(9)
    for (const t of tiles) {
      expect(t.z).toBe(13)
      expect(Math.abs(t.x - c.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(t.y - c.y)).toBeLessThanOrEqual(1)
      const key = ofmTileFileKey(t)
      expect(key).toBe(`z13/${t.x}/${t.y}.pbf`)
      expect(parseOfmTileFileKey(key)).toEqual(t)
    }
    expect(parseOfmTileFileKey('nope')).toBeNull()
  })

  it('isKoreaLatLon — 한국 상자(KR_BBOXES) 안/밖 (쓰시마·후쿠오카는 밖)', () => {
    expect(isKoreaLatLon(BUSAN.lat, BUSAN.lon)).toBe(true)
    expect(isKoreaLatLon(37.5665, 126.978)).toBe(true)
    expect(isKoreaLatLon(33.5, 126.5)).toBe(true) // 제주
    expect(isKoreaLatLon(TOKYO.lat, TOKYO.lon)).toBe(false)
    expect(isKoreaLatLon(33.59, 130.4)).toBe(false) // 후쿠오카
    expect(isKoreaLatLon(34.4, 129.3)).toBe(false) // 쓰시마
    expect(isKoreaLatLon(Number.NaN, 127)).toBe(false)
  })
})

describe('v0.6.2 saveLocalPin — 원자적 staging 저장', () => {
  it('9타일 저장 → 메타(kind · center · tileCount 9 · bytes) · 진행률 1..9 · staging 정리', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const progress: Array<{ done: number; total: number; ok: number }> = []
    const meta = await saveLocalPin({
      store,
      lat: TOKYO.lat,
      lon: TOKYO.lon,
      now: () => 1_700_000_000_000,
      fetchTile: async (tile) => syntheticRoadTile(tile, TOKYO),
      onProgress: (p) => progress.push({ ...p }),
    })
    expect(meta.id).toBe(localPinId(TOKYO.lat, TOKYO.lon))
    expect(meta.kind).toBe('local-pin')
    expect(meta.version).toBe(LOCAL_PIN_SCHEMA)
    expect(meta.center).toEqual([TOKYO.lat, TOKYO.lon])
    expect(meta.zoom).toBe(13)
    expect(meta.tileCount).toBe(9)
    expect(meta.expectedTiles).toBe(9)
    expect(meta.files).toHaveLength(9)
    expect(meta.files.every((f) => /^z13\/\d+\/\d+\.pbf$/.test(f))).toBe(true)
    expect(meta.bytes).toBeGreaterThan(0)
    expect(meta.downloadedAt).toBe(1_700_000_000_000)
    expect(progress).toHaveLength(9)
    expect(progress[progress.length - 1]).toEqual({ done: 9, total: 9, ok: 9 })
    // 저장소: 메타 1건 · 용량 일치 · 고아 정리 후에도 남는다
    const list = await store.listMeta()
    expect(list).toHaveLength(1)
    expect(isLocalPinMeta(list[0])).toBe(true)
    expect(await store.bytesUsed()).toBe(meta.bytes)
    expect(await store.cleanupOrphans(1_700_000_000_000 + STAGING_STALE_MS * 2)).toBe(0)
    expect(await store.getMeta(meta.id)).not.toBeNull()
    // 번들 바이트가 그대로 읽힌다
    const bytes = await store.getBundle(meta.id, meta.files[0])
    expect(bytes?.byteLength).toBeGreaterThan(0)
  })

  it('동시성 ≤ 2 (LOCAL_PIN_CONCURRENCY)', async () => {
    expect(LOCAL_PIN_CONCURRENCY).toBe(2)
    const store = new MemoryOfflineRoadPackStore()
    let active = 0
    let maxActive = 0
    await saveLocalPin({
      store,
      lat: TOKYO.lat,
      lon: TOKYO.lon,
      fetchTile: async (tile) => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await sleep(2)
        active -= 1
        return syntheticRoadTile(tile, TOKYO)
      },
    })
    expect(maxActive).toBeLessThanOrEqual(2)
    expect(maxActive).toBe(2)
  })

  it('일부 인접 타일 실패 → 받은 타일만 commit (중심 타일이 있으면 성공)', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const c = latLonToTile(TOKYO.lat, TOKYO.lon, 13)
    const meta = await saveLocalPin({
      store,
      lat: TOKYO.lat,
      lon: TOKYO.lon,
      fetchTile: async (tile) => {
        if (tile.x === c.x && tile.y === c.y) return syntheticRoadTile(tile, TOKYO)
        if (tile.y > c.y) return null // 남쪽 절반 실패
        return syntheticRoadTile(tile, TOKYO)
      },
    })
    expect(meta.tileCount).toBeGreaterThanOrEqual(1)
    expect(meta.tileCount).toBeLessThan(9)
    expect(meta.expectedTiles).toBe(9)
    expect(meta.files).toHaveLength(meta.tileCount)
    expect(await store.getMeta(meta.id)).not.toBeNull()
  })

  it('중심 타일 실패 or 전부 실패 → throw · 부분 저장 정리(용량 0 · 메타 없음)', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const c = latLonToTile(TOKYO.lat, TOKYO.lon, 13)
    await expect(
      saveLocalPin({
        store,
        lat: TOKYO.lat,
        lon: TOKYO.lon,
        fetchTile: async (tile) => (tile.x === c.x && tile.y === c.y ? null : syntheticRoadTile(tile, TOKYO)),
      }),
    ).rejects.toThrow(/no tiles/)
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.listMeta()).toHaveLength(0)
    await expect(
      saveLocalPin({ store, lat: TOKYO.lat, lon: TOKYO.lon, fetchTile: async () => null }),
    ).rejects.toThrow(/no tiles/)
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.listMeta()).toHaveLength(0)
  })

  it('50 MiB 상한 초과(OfflineStorageFullError) → 그대로 올리고 부분 저장 정리', async () => {
    const store = new MemoryOfflineRoadPackStore(500)
    const big = new Uint8Array(200).fill(9)
    let err: unknown = null
    try {
      await saveLocalPin({ store, lat: TOKYO.lat, lon: TOKYO.lon, fetchTile: async () => big })
    } catch (e) {
      err = e
    }
    expect(isStorageFullError(err)).toBe(true)
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.listMeta()).toHaveLength(0)
  })

  it('중단(AbortSignal) → aborted · 부분 저장 정리', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const ctrl = new AbortController()
    let n = 0
    await expect(
      saveLocalPin({
        store,
        lat: TOKYO.lat,
        lon: TOKYO.lon,
        signal: ctrl.signal,
        fetchTile: async (tile) => {
          n += 1
          if (n === 2) ctrl.abort()
          return syntheticRoadTile(tile, TOKYO)
        },
      }),
    ).rejects.toThrow(/aborted/)
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.listMeta()).toHaveLength(0)
  })

  it('같은 격자에서 다시 저장 → 같은 핀을 교체(용량 누적 없음)', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const first = await saveLocalPin({
      store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 1000,
      fetchTile: async (tile) => new Uint8Array(100).fill(1),
    })
    expect(first.bytes).toBe(900)
    const second = await saveLocalPin({
      store, lat: TOKYO.lat + 0.001, lon: TOKYO.lon + 0.001, now: () => 2000,
      fetchTile: async (tile) => new Uint8Array(150).fill(2),
    })
    expect(second.id).toBe(first.id)
    expect(second.bytes).toBe(1350)
    expect(await store.bytesUsed()).toBe(1350)
    const list = await store.listMeta()
    expect(list).toHaveLength(1)
    expect(list[0].downloadedAt).toBe(2000)
  })
  it('v0.6.3 P0-1 — 재저장 실패·취소·용량 초과 시 기존 핀이 100% 보존된다', async () => {
    const store = new MemoryOfflineRoadPackStore(2000)
    const first = await saveLocalPin({
      store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 1000,
      fetchTile: async (tile) => new Uint8Array(100).fill(1),
    })
    expect(first.bytes).toBe(900)

    // ① 재저장이 용량 초과로 실패 → 기존 핀 유지
    await expect(
      saveLocalPin({
        store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 2000,
        fetchTile: async (tile) => new Uint8Array(200).fill(2), // 9×200=1800 + 기존 900 > 2000
      }),
    ).rejects.toThrow()
    let meta = (await store.getMeta(first.id)) as (typeof first) | null
    expect(meta?.bytes).toBe(900)
    expect(meta?.downloadedAt).toBe(1000)
    expect((await store.getBundle(first.id, first.files[0]))?.[0]).toBe(1)
    expect(await store.bytesUsed()).toBe(900)

    // ② 재저장이 중단(abort) → 기존 핀 유지
    const ctrl = new AbortController()
    let n = 0
    await expect(
      saveLocalPin({
        store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 3000, signal: ctrl.signal,
        fetchTile: async (tile) => {
          n += 1
          if (n === 3) ctrl.abort()
          return new Uint8Array(50).fill(3)
        },
      }),
    ).rejects.toThrow(/aborted/)
    meta = (await store.getMeta(first.id)) as (typeof first) | null
    expect(meta?.bytes).toBe(900)
    expect(meta?.downloadedAt).toBe(1000)
    expect(await store.bytesUsed()).toBe(900)

    // ③ 재저장 성공 → 확정 시에만 새 핀으로 교체
    const second = await saveLocalPin({
      store, lat: TOKYO.lat + 0.001, lon: TOKYO.lon + 0.001, now: () => 4000,
      fetchTile: async (tile) => new Uint8Array(100).fill(4),
    })
    expect(second.id).toBe(first.id)
    expect(second.downloadedAt).toBe(4000)
    expect(await store.bytesUsed()).toBe(900)
    expect((await store.getBundle(first.id, first.files[0]))?.[0]).toBe(4)
  })

  it('v0.6.3 P0-7 — 취소 직후 대기 중 쓰기가 staging 을 재생성하지 않는다', async () => {
    const store = new MemoryOfflineRoadPackStore()
    // 쓰기가 느린 저장소를 흉내: putReplacementBundle 이 지연되는 동안 abort
    const slow: typeof store = store
    const origPut = slow.putReplacementBundle.bind(slow)
    let releaseFirst: () => void = () => undefined
    const firstGate = new Promise<void>((r) => { releaseFirst = r })
    let calls = 0
    slow.putReplacementBundle = async (h, file, bytes) => {
      calls += 1
      if (calls === 1) await firstGate
      return origPut(h, file, bytes)
    }
    const ctrl = new AbortController()
    const p = saveLocalPin({
      store: slow, lat: TOKYO.lat, lon: TOKYO.lon, signal: ctrl.signal,
      fetchTile: async (tile) => new Uint8Array(100).fill(1),
    })
    await sleep(5)
    ctrl.abort()
    releaseFirst()
    await expect(p).rejects.toThrow(/aborted/)
    // 대기 중이던 쓰기가 끝난 뒤에도 고아 staging 이 남지 않는다
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.listMeta()).toHaveLength(0)
    expect(await store.cleanupOrphans(Date.now() + STAGING_STALE_MS * 2)).toBe(0)
  })
})

describe('v0.6.2 loader — 주변 도로 저장 → 오프라인 조회 → 삭제', () => {
  it('저장한 핀에서 오프라인 약도 도로선을 꺼낸다 (autoLive=false · 실시간 실패에도 핀)', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const ofm = makeOfmFetch(TOKYO)
    const saver = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl: failingFetch,
      ofmFetchImpl: ofm.fetch, ofmTemplate: TEMPLATE, offlineStore: store,
    })
    const meta = await saver.saveLocalPinAround(TOKYO.lat, TOKYO.lon, { now: () => 5000 })
    expect(meta.tileCount).toBe(9)
    expect(ofm.sent).toHaveLength(9)
    expect(ofm.sent.every((u) => /\/planet\/test\/13\/\d+\/\d+\.pbf$/.test(u))).toBe(true)

    // 오프라인(실시간·매니페스트 모두 실패) 로더 — 핀에서 약도 도로선
    const offline = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl: failingFetch,
      ofmFetchImpl: failingFetch, ofmTemplate: TEMPLATE, offlineStore: store,
    })
    const lines = await offline.loadRoadLinesAround(TOKYO.lat, TOKYO.lon, { autoLive: false, spanM: 500 })
    expect(lines).not.toBeNull()
    expect(lines!.length).toBeGreaterThan(0)
    expect(lines!.some((l) => l.classCode === 3)).toBe(true) // primary 도로
    // 직접 조회도 같다
    const direct = await offline.loadRoadLinesFromLocalPin(TOKYO.lat, TOKYO.lon, { spanM: 500 })
    expect(direct!.length).toBe(lines!.length)

    // autoLive=true 라도 실시간이 실패하면 핀 도로선이 그대로 나온다(핀이 실시간보다 먼저)
    const linesLiveFail = await offline.loadRoadLinesAround(TOKYO.lat, TOKYO.lon, { autoLive: true, spanM: 500 })
    expect(linesLiveFail!.length).toBeGreaterThan(0)

    // 저장한 곳에서 멀리 떨어진 곳(파리) → 핀 없음
    const paris = await offline.loadRoadLinesAround(48.8566, 2.3522, { autoLive: false })
    expect(paris).toBeNull()

    // 삭제하면 오프라인 약도 없음
    await store.deletePack(localPinId(TOKYO.lat, TOKYO.lon))
    const after = await offline.loadRoadLinesAround(TOKYO.lat, TOKYO.lon, { autoLive: false, spanM: 500 })
    expect(after).toBeNull()
  })

  it('한국 — 기본 roads/kr 이 있으면 그걸(기존), 기본 팩을 못 받으면 저장한 핀으로 폴백', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const ofm = makeOfmFetch(BUSAN)
    const saver = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl: failingFetch,
      ofmFetchImpl: ofm.fetch, ofmTemplate: TEMPLATE, offlineStore: store,
    })
    await saver.saveLocalPinAround(BUSAN.lat, BUSAN.lon)
    const offline = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl: failingFetch,
      ofmFetchImpl: failingFetch, ofmTemplate: TEMPLATE, offlineStore: store,
    })
    const lines = await offline.loadRoadLinesAround(BUSAN.lat, BUSAN.lon, { spanM: 500 })
    expect(lines).not.toBeNull()
    expect(lines!.length).toBeGreaterThan(0)
  })

  it('약도 bbox 에 걸친 타일만 사용 — 500 m 약도에서 핀 타일을 파싱·클리핑한다', async () => {
    const store = new MemoryOfflineRoadPackStore()
    const ofm = makeOfmFetch(TOKYO)
    const saver = new ToiletDataLoader({
      sources: SRC, cache: new MemoryLayerCache(), fetchImpl: failingFetch,
      ofmFetchImpl: ofm.fetch, ofmTemplate: TEMPLATE, offlineStore: store,
    })
    await saver.saveLocalPinAround(TOKYO.lat, TOKYO.lon)
    const bbox = sketchBbox(TOKYO.lat, TOKYO.lon, 500)
    const needed = tilesForBbox(bbox, 13, 4)
    expect(needed.length).toBeGreaterThanOrEqual(1)
    // 클리핑 결과 점이 모두 약도 bbox 근처(±0.02°)에 있다
    const lines = await loadLocalPinLines(store, TOKYO.lat, TOKYO.lon, { spanM: 500 })!
    expect(lines).not.toBeNull()
    for (const ln of lines!) {
      for (const [la, lo] of ln.points) {
        expect(la).toBeGreaterThan(bbox[0] - 0.005)
        expect(la).toBeLessThan(bbox[2] + 0.005)
        expect(lo).toBeGreaterThan(bbox[1] - 0.005)
        expect(lo).toBeLessThan(bbox[3] + 0.005)
      }
    }
  })
})

describe('v0.6.2 IndexedDB v2 오프라인 저장소 — 핀 영속·삭제·고아 정리', () => {
  it('핀 저장 → 새 저장소 인스턴스로 다시 열어도 유지(메타·번들·용량) → 삭제 시 0', async () => {
    installFakeKeyRange()
    try {
      const factory = new FakeIndexedDBFactory()
      const dbName = 'off-local-pin'
      const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 50 * 1024 * 1024, dbName)
      const meta = await saveLocalPin({
        store, lat: TOKYO.lat, lon: TOKYO.lon, now: () => 1234,
        fetchTile: async (tile) => syntheticRoadTile(tile, TOKYO),
      })
      expect(await store.bytesUsed()).toBe(meta.bytes)

      // 다시 연다(앱 재시작과 같은) — Resilient 래퍼 경유
      const reopened = createOfflineRoadPackStore({ indexedDB: factory as unknown as IDBFactory, dbName })
      const list = await reopened.listMeta()
      expect(list).toHaveLength(1)
      expect(isLocalPinMeta(list[0])).toBe(true)
      expect(isLocalPinMeta(list[0]) && list[0].tileCount).toBe(9)
      expect(await reopened.bytesUsed()).toBe(meta.bytes)
      const bytes = await reopened.getBundle(meta.id, meta.files[0])
      expect(bytes?.byteLength).toBeGreaterThan(0)

      // 고아 정리 — commit 된 핀은 남는다
      expect(await reopened.cleanupOrphans!(1234 + STAGING_STALE_MS * 2)).toBe(0)
      expect((await reopened.listMeta()).length).toBe(1)

      // 삭제 → 메타·번들·용량 모두 0
      await reopened.deletePack(meta.id)
      expect(await reopened.listMeta()).toHaveLength(0)
      expect(await reopened.bytesUsed()).toBe(0)
      expect(await reopened.getBundle(meta.id, meta.files[0])).toBeNull()
      reopened.close?.()
    } finally {
      uninstallFakeKeyRange()
    }
  })

  it('중간 종료로 남은 핀 staging(1시간 초과)은 cleanupOrphans 가 정리한다', async () => {
    installFakeKeyRange()
    try {
      const factory = new FakeIndexedDBFactory()
      const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 50 * 1024 * 1024, 'off-pin-orphan')
      const id = localPinId(TOKYO.lat, TOKYO.lon)
      const h = await store.beginReplacement(id, 0)
      await store.putReplacementBundle(h, 'z13/1/1.pbf', new Uint8Array(300).fill(1))
      expect(await store.bytesUsed()).toBe(300)
      // 아직 1시간 안 → 정리하지 않는다
      expect(await store.cleanupOrphans(STAGING_STALE_MS - 1)).toBe(0)
      expect(await store.bytesUsed()).toBe(300)
      // 1시간 초과 → 고아 번들 정리
      expect(await store.cleanupOrphans(STAGING_STALE_MS + 1)).toBe(300)
      expect(await store.bytesUsed()).toBe(0)
      expect(await store.listMeta()).toHaveLength(0)
      store.close()
    } finally {
      uninstallFakeKeyRange()
    }
  })
})
