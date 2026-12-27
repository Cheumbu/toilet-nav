/**
 * v0.6.0 — 오프라인 도로 팩 저장소 재설계 (BUG-05 · DEV-03) 단위 테스트.
 * v0.6.3 — 세대별 staging(beginReplacement → putReplacementBundle → commitReplacement / abortReplacement)으로 개편:
 *   기존 확정 팩은 확정 전까지 보존되고, 실패·취소·용량 초과 시 이번 세대 staging 만 정리된다(P0-1 · P0-7).
 *
 *  - `putBundle` 이 50 MiB `blobs.getAll()`·`bytes.slice()` 를 하지 않는다 — stats 카운터 + bundle_meta.
 *  - DB v1 → v2 마이그레이션: 기존 blobs·meta 무손실, bundle_meta·by_pack 인덱스·stats 구축(커서만 사용).
 *  - 세대별 staging · 고아 번들·오래된 staging 정리(cleanupOrphans) · 늦은 abort/쓰기 세대 검증.
 *  - 용량 부족(OfflineStorageFullError·QuotaExceededError) 구분 · IndexedDB 불가 시 메모리 강등(제한 재시도 뒤).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isQuotaExceededError, isStorageFullError } from '../src/data/idb-util.ts'
import {
  IndexedDbOfflineRoadPackStore,
  MemoryOfflineRoadPackStore,
  ResilientOfflineRoadPackStore,
  STAGING_STALE_MS,
  createOfflineRoadPackStore,
  type OfflineRoadPackStore,
  type StoredRoadPackMeta,
} from '../src/data/roads-regions.ts'
import {
  FakeDomException,
  FakeIndexedDBFactory,
  installFakeKeyRange,
  uninstallFakeKeyRange,
  type FakeRequest,
} from './helpers/fake-indexeddb.ts'

const u8 = (n: number, v = 5) => new Uint8Array(n).fill(v)

const metaOf = (id: string, files: string[], bytes: number, downloadedAt = 1): StoredRoadPackMeta => ({
  id,
  version: '2026.12.27.4',
  bytes,
  files,
  downloadedAt,
})

/** 세대별 staging 으로 팩 하나를 확정 저장한다 */
async function putPack(store: OfflineRoadPackStore, id: string, files: Array<[string, Uint8Array]>, at = 1): Promise<StoredRoadPackMeta> {
  const h = await store.beginReplacement(id, at)
  for (const [f, bytes] of files) await store.putReplacementBundle(h, f, bytes)
  const meta = metaOf(id, files.map(([f]) => f), files.reduce((s, [, b]) => s + b.byteLength, 0), at)
  await store.commitReplacement(h, meta)
  return meta
}

async function seedV1OfflineDb(factory: FakeIndexedDBFactory, dbName: string) {
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(dbName, 1) as unknown as FakeRequest<unknown>
    req.onupgradeneeded = () => {
      const db = req.result as unknown as {
        createObjectStore: (n: string, o: { keyPath: string }) => unknown
      }
      db.createObjectStore('blobs', { keyPath: 'k' })
      db.createObjectStore('meta', { keyPath: 'id' })
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve()
  })
  const db = factory.dbs.get(dbName)!
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['blobs', 'meta'], 'readwrite')
    const blobs = tx.objectStore('blobs')
    const meta = tx.objectStore('meta')
    const f1 = 'jp-tokyo/bundles/b1.json.gz'
    const f2 = 'jp-tokyo/bundles/b2.json.gz'
    blobs.put({ k: `jp-tokyo|${f1}`, id: 'jp-tokyo', file: f1, size: 100, bytes: u8(100, 1).buffer })
    blobs.put({ k: `jp-tokyo|${f2}`, id: 'jp-tokyo', file: f2, size: 200, bytes: u8(200, 2).buffer })
    meta.put({ id: 'jp-tokyo', version: '2026.12.27.4', bytes: 300, files: [f1, f2], downloadedAt: 10 })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

describe('v0.6.0/v0.6.3 오프라인 도로 팩 IndexedDB 저장소 v2 — 카운터·세대 staging·고아 정리', () => {
  let factory: FakeIndexedDBFactory

  beforeEach(() => {
    installFakeKeyRange()
    factory = new FakeIndexedDBFactory()
  })

  afterEach(() => {
    uninstallFakeKeyRange()
  })

  it('beginReplacement → putReplacementBundle ×2 → commitReplacement: 저장·조회·용량 / blobs getAll 0회', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 1000, 'off-basic')
    await putPack(store, 'jp-tokyo', [['f1', u8(100, 1)], ['f2', u8(200, 2)]])
    expect(await store.bytesUsed()).toBe(300)
    expect((await store.getBundle('jp-tokyo', 'f1'))?.byteLength).toBe(100)
    expect((await store.getBundle('jp-tokyo', 'f2'))?.[0]).toBe(2)
    expect((await store.listMeta()).map((m) => m.id)).toEqual(['jp-tokyo'])
    // putBundle 마다 전체 blobs 조회 금지(BUG-05)
    expect(factory.getAllCalls.filter((c) => c.db === 'off-basic' && c.store === 'blobs')).toEqual([])
    // 삭제는 by_pack 인덱스 커서 — getAll/getAllKeys 없음
    await store.deletePack('jp-tokyo')
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.getMeta('jp-tokyo')).toBeNull()
    expect(await store.getBundle('jp-tokyo', 'f1')).toBeNull()
    expect(factory.getAllCalls.filter((c) => c.db === 'off-basic' && c.store === 'blobs')).toEqual([])
    store.close()
  })

  it('용량 상한 — stats 카운터로 판정하고 넘으면 OfflineStorageFullError(용량 부족 안내용)', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 250, 'off-cap')
    await store.putBundle('a', 'f1', u8(200))
    let caught: unknown = null
    try {
      await store.putBundle('a', 'f2', u8(100))
    } catch (e) {
      caught = e
    }
    expect(caught).not.toBeNull()
    expect(isStorageFullError(caught)).toBe(true)
    expect(caught instanceof Error && caught.name).toBe('OfflineStorageFullError')
    expect(await store.bytesUsed()).toBe(200) // 실패한 번들은 반영되지 않는다
    expect(await store.getBundle('a', 'f2')).toBeNull()
    // 같은 키 교체는 기존 크기를 빼고 판정한다(200 - 200 + 240 ≤ 250)
    await store.putBundle('a', 'f1', u8(240, 9))
    expect(await store.bytesUsed()).toBe(240)
    store.close()
  })

  it('DB v1 → v2 마이그레이션: 기존 blobs·meta 를 잃지 않고 bundle_meta·stats 를 구축한다', async () => {
    await seedV1OfflineDb(factory, 'off-mig')
    expect(factory.dbs.get('off-mig')!.version).toBe(1)
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 1000, 'off-mig')
    expect(await store.bytesUsed()).toBe(300)
    expect((await store.getMeta('jp-tokyo'))?.files).toHaveLength(2)
    expect((await store.getBundle('jp-tokyo', 'jp-tokyo/bundles/b2.json.gz'))?.[0]).toBe(2)
    expect(factory.dbs.get('off-mig')!.version).toBe(2)
    expect(factory.getAllCalls.filter((c) => c.store === 'blobs')).toEqual([])
    // 마이그레이션 후 by_pack 인덱스·stats 로 삭제가 동작한다
    await store.deletePack('jp-tokyo')
    expect(await store.bytesUsed()).toBe(0)
    expect(await store.getBundle('jp-tokyo', 'jp-tokyo/bundles/b1.json.gz')).toBeNull()
    store.close()
  })

  it('세대 staging — 진행 중인 다운로드는 고아로 지우지 않고, 확정(commitReplacement)되면 저장됨이 된다', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 1000, 'off-stage')
    const h = await store.beginReplacement('jp-tokyo', 1000)
    await store.putReplacementBundle(h, 'f1', u8(100))
    await store.putReplacementBundle(h, 'f2', u8(200))
    // 아직 진행 중(1시간 미만) → 정리 대상 아님
    expect(await store.cleanupOrphans(1000 + 60_000)).toBe(0)
    expect(await store.bytesUsed()).toBe(300)
    expect(await store.getMeta('jp-tokyo')).toBeNull() // 확정 전에는 저장됨 아님
    await store.commitReplacement(h, metaOf('jp-tokyo', ['f1', 'f2'], 300))
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(300)
    expect(await store.cleanupOrphans(1000 + STAGING_STALE_MS + 1)).toBe(0) // 확정된 팩은 건드리지 않는다
    expect(await store.bytesUsed()).toBe(300)
    store.close()
  })

  it('고아 번들 정리 — 앱이 중간에 종료돼 남은 번들·오래된 staging 를 지운다', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 1000, 'off-orphan')
    // 정상 팩 하나
    await putPack(store, 'jp-tokyo', [['f1', u8(100)]], 1000)
    // 중간 종료 시나리오: beginReplacement 후 번들 하나만 넣고 중지
    const h = await store.beginReplacement('fr-paris', 1000)
    await store.putReplacementBundle(h, 'g1', u8(150))
    expect(await store.bytesUsed()).toBe(250)
    // 1시간 지나지 않은 staging 은 유지
    await store.cleanupOrphans(1000 + 1000)
    expect(await store.bytesUsed()).toBe(250)
    // 1시간 초과 → 고아 번들 회수
    const freed = await store.cleanupOrphans(1000 + STAGING_STALE_MS + 1)
    expect(freed).toBe(150)
    expect(await store.bytesUsed()).toBe(100)
    expect(await store.getBundle('fr-paris', 'g1')).toBeNull()
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(100)
    // staging 없이(크래시 후 잔여) 메타도 없는 번들은 바로 고아로 정리
    await store.putBundle('us-newyork', 'h1', u8(70))
    expect(await store.bytesUsed()).toBe(170)
    expect(await store.cleanupOrphans(2000)).toBe(70)
    expect(await store.bytesUsed()).toBe(100)
    store.close()
  })

  it('P0-1 — 재저장 실패·취소·용량 초과에도 기존 확정 팩이 100% 보존된다', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 1000, 'off-preserve')
    await putPack(store, 'jp-tokyo', [['f1', u8(100, 1)], ['f2', u8(200, 2)]], 1)
    // ① 다시 받기 시작 → 기존 팩은 그대로 (beginReplacement 는 지우지 않는다)
    const h = await store.beginReplacement('jp-tokyo', 2)
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(300)
    expect((await store.getBundle('jp-tokyo', 'f1'))?.[0]).toBe(1)
    expect(await store.bytesUsed()).toBe(300)
    // 새 번들 하나 쓰고 중단 → 이번 세대 staging 만 정리, 기존 팩 유지
    await store.putReplacementBundle(h, 'f1', u8(120, 9))
    expect(await store.bytesUsed()).toBe(420)
    await store.abortReplacement(h)
    expect(await store.bytesUsed()).toBe(300)
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(300)
    expect((await store.getBundle('jp-tokyo', 'f1'))?.[0]).toBe(1)
    expect((await store.listMeta()).length).toBe(1)
    // ② 용량 초과 — 기존 300 + 새 번들 800 > 1000 → 거절, 기존 유지
    const h2 = await store.beginReplacement('jp-tokyo', 3)
    let caught: unknown = null
    try {
      await store.putReplacementBundle(h2, 'f1', u8(800, 7))
    } catch (e) {
      caught = e
    }
    expect(isStorageFullError(caught)).toBe(true)
    await store.abortReplacement(h2)
    expect(await store.bytesUsed()).toBe(300)
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(300)
    expect((await store.getBundle('jp-tokyo', 'f2'))?.[0]).toBe(2)
    // ③ 성공 교체 — 확정 시에만 새 팩으로 바뀌고 용량도 새 팩 기준
    await putPack(store, 'jp-tokyo', [['f3', u8(150, 3)]], 4)
    expect(await store.bytesUsed()).toBe(150)
    expect((await store.getMeta('jp-tokyo'))?.files).toEqual(['f3'])
    expect(await store.getBundle('jp-tokyo', 'f1')).toBeNull()
    expect((await store.getBundle('jp-tokyo', 'f3'))?.[0]).toBe(3)
    store.close()
  })

  it('P0-7 — 작업 세대(operationId): 취소된 세대의 늦은 쓰기·늦은 abort 가 새 작업을 건드리지 못한다', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 5000, 'off-gen')
    const a = await store.beginReplacement('jp-tokyo', 1)
    await store.putReplacementBundle(a, 'f1', u8(100, 1))
    // 같은 id 의 새 세대 B 시작 → 이전 미완료 staging A 는 정리된다
    const b = await store.beginReplacement('jp-tokyo', 2)
    expect(b.operationId).not.toBe(a.operationId)
    expect(b.stagingId).not.toBe(a.stagingId)
    expect(await store.bytesUsed()).toBe(0)
    // A 의 늦은 쓰기는 거부된다(세대 불일치)
    await expect(store.putReplacementBundle(a, 'f1', u8(50, 1))).rejects.toThrow(/no longer active/)
    await store.putReplacementBundle(b, 'f1', u8(200, 2))
    // A 의 늦은 abort 는 B 의 staging 을 지우지 않는다
    await store.abortReplacement(a)
    expect(await store.bytesUsed()).toBe(200)
    await store.commitReplacement(b, metaOf('jp-tokyo', ['f1'], 200, 2))
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(200)
    expect((await store.getBundle('jp-tokyo', 'f1'))?.[0]).toBe(2)
    // abort 직후 staging id 로 들어온 늦은 쓰기도 거부(SDL 재생성 방지)
    const c = await store.beginReplacement('fr-paris', 3)
    await store.abortReplacement(c)
    await expect(store.putBundle(c.stagingId, 'g1', u8(10))).rejects.toThrow(/staging is not active/)
    expect(await store.bytesUsed()).toBe(200)
    store.close()
  })

  it('IndexedDB QuotaExceededError 는 isQuotaExceededError·isStorageFullError 로 전파된다', async () => {
    const store = new IndexedDbOfflineRoadPackStore(factory as unknown as IDBFactory, 1000, 'off-quota')
    factory.failPutWith = (name) => (name === 'blobs' ? new FakeDomException('QuotaExceededError', 'quota', 22) : null)
    let caught: unknown = null
    try {
      await store.putBundle('jp-tokyo', 'f1', u8(10))
    } catch (e) {
      caught = e
    }
    expect(isQuotaExceededError(caught)).toBe(true)
    expect(isStorageFullError(caught)).toBe(true)
    store.close()
  })

  it('IndexedDB 열기 실패 → ResilientOfflineRoadPackStore 가 메모리 저장소로 강등한다', async () => {
    factory.failOpenWith = new FakeDomException('SecurityError', 'The operation is insecure.')
    const store = createOfflineRoadPackStore({ indexedDB: factory as unknown as IDBFactory, maxBytes: 1000, dbName: 'off-broken' })
    expect(store).toBeInstanceOf(ResilientOfflineRoadPackStore)
    const rstore = store as ResilientOfflineRoadPackStore
    await putPack(rstore, 'jp-tokyo', [['f1', u8(50)]])
    expect(store.kind).toBe('memory')
    expect(store.isDegraded).toBe(true)
    expect(await store.bytesUsed()).toBe(50)
    expect((await store.getBundle('jp-tokyo', 'f1'))?.byteLength).toBe(50)
    expect((await store.listMeta()).map((m) => m.id)).toEqual(['jp-tokyo'])
  })

  it('P0-4 — Resilient: 비쿼터 오류는 한 번 제한 재시도하고, 성공하면 강등하지 않는다', async () => {
    let failOnce = true
    const primary: OfflineRoadPackStore = {
      maxBytes: 1000,
      kind: 'indexeddb',
      async getMeta() { return null },
      async listMeta() {
        if (failOnce) {
          failOnce = false
          throw new Error('InvalidStateError (transient)')
        }
        return []
      },
      async putBundle() {},
      async getBundle() { return null },
      async putMeta() {},
      async deletePack() {},
      async beginReplacement(id, now) { return { id, stagingId: `${id}#stg-1`, operationId: 1 } },
      async putReplacementBundle() {},
      async commitReplacement() {},
      async abortReplacement() {},
      async bytesUsed() { return 0 },
      close() {},
    }
    const fallback = new MemoryOfflineRoadPackStore(1000)
    const store = new ResilientOfflineRoadPackStore(primary, fallback)
    // 첫 호출은 재시도로 성공 → 강등 없음
    expect(await store.listMeta()).toEqual([])
    expect(store.isDegraded).toBe(false)
    expect(store.kind).toBe('indexeddb')
    // 계속 실패하면 그때만 강등되고 UI 가 경고할 수 있는 상태가 된다
    primary.listMeta = async () => {
      throw new Error('InvalidStateError (persistent)')
    }
    expect(await store.listMeta()).toEqual([])
    expect(store.isDegraded).toBe(true)
    expect(store.kind).toBe('memory')
  })

  it('메모리 저장소도 같은 세대 staging·고아 정리 규칙을 따른다', async () => {
    const store = new MemoryOfflineRoadPackStore(1000)
    const h = await store.beginReplacement('jp-tokyo', 1000)
    await store.putReplacementBundle(h, 'f1', u8(100))
    await store.putReplacementBundle(h, 'f2', u8(200))
    expect(await store.bytesUsed()).toBe(300)
    expect(await store.cleanupOrphans(1000 + 10)).toBe(0) // 진행 중
    await store.abortReplacement(h)
    expect(await store.bytesUsed()).toBe(0)
    await putPack(store, 'jp-tokyo', [['f1', u8(100)]], 1000)
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(100)
    // 재저장 취소 → 기존 보존
    const h2 = await store.beginReplacement('jp-tokyo', 1001)
    await store.putReplacementBundle(h2, 'f1', u8(150))
    await store.abortReplacement(h2)
    expect((await store.getMeta('jp-tokyo'))?.bytes).toBe(100)
    expect((await store.getBundle('jp-tokyo', 'f1'))?.[0]).toBe(5)
    expect(await store.bytesUsed()).toBe(100)
    const h3 = await store.beginReplacement('fr-paris', 1000)
    await store.putReplacementBundle(h3, 'g1', u8(150))
    expect(await store.cleanupOrphans(1000 + STAGING_STALE_MS + 1)).toBe(150)
    expect(await store.bytesUsed()).toBe(100)
    await store.putBundle('us-newyork', 'h1', u8(70))
    expect(await store.cleanupOrphans(2000)).toBe(70)
    expect(await store.bytesUsed()).toBe(100)
  })
})
