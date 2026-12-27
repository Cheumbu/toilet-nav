/**
 * v0.6.0 — IndexedDB 레이어 캐시 v2 (BUG-04) 단위 테스트.
 *
 *  - put 마다 20 MiB `getAll()` 을 하지 않는다 — stats 한 건 + `[layer, at]` 인덱스 커서 eviction.
 *  - DB v1 → v2 마이그레이션: 기존 entries 무손실, meta·stats 구축(커서만 사용).
 *  - QuotaExceededError 는 일반 오류와 분리 — 오래된 항목을 더 비우고 재시도, 계속 실패하면 그대로 알린다.
 *  - IndexedDB 열기·접근 실패 시 메모리 전용으로 강등(ResilientLayerCache).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  IndexedDbLayerCache,
  MemoryLayerCache,
  ResilientLayerCache,
  createLayerCache,
} from '../src/data/cache.ts'
import { isQuotaExceededError } from '../src/data/idb-util.ts'
import {
  FakeDomException,
  FakeIndexedDBFactory,
  installFakeKeyRange,
  uninstallFakeKeyRange,
  type FakeRequest,
} from './helpers/fake-indexeddb.ts'

const b = (n: number, v = 7) => new Uint8Array(n).fill(v)

/** v1 DB(toilet-nav-cache) 만들기 — entries 스토어만 있고 meta·stats·인덱스가 없다 */
async function seedV1Cache(factory: FakeIndexedDBFactory, dbName: string, records: Array<{ layer: string; key: string; size: number; at: number; fill: number }>) {
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(dbName, 1) as unknown as FakeRequest<unknown>
    req.onupgradeneeded = () => {
      const db = req.result as unknown as { createObjectStore: (n: string, o: { keyPath: string }) => unknown }
      db.createObjectStore('entries', { keyPath: 'k' })
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve()
  })
  const db = factory.dbs.get(dbName)!
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('entries', 'readwrite')
    const store = tx.objectStore('entries')
    for (const r of records) {
      const bytes = new Uint8Array(r.size).fill(r.fill)
      store.put({ k: `${r.layer}|${r.key}`, layer: r.layer, key: r.key, size: r.size, at: r.at, bytes: bytes.buffer })
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

const quotaErr = () => new FakeDomException('QuotaExceededError', 'The quota has been exceeded.', 22)

describe('v0.6.0 IndexedDB 레이어 캐시 v2 — 메타·stats·인덱스 커서 eviction (BUG-04)', () => {
  let factory: FakeIndexedDBFactory

  beforeEach(() => {
    installFakeKeyRange()
    factory = new FakeIndexedDBFactory()
  })

  afterEach(() => {
    uninstallFakeKeyRange()
  })

  it('put/get/bytesUsed/layerBytes/delete/clear — put 마다 getAll 하지 않는다', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 1000, 'db-basic')
    await cache.put('odbl', 'a', b(10, 1))
    await cache.put('public-seoul', 'a', b(20, 2))
    await cache.put('roads', 'a', b(30, 3))
    expect((await cache.get('odbl', 'a'))?.byteLength).toBe(10)
    expect((await cache.get('public-seoul', 'a'))?.[0]).toBe(2)
    expect(await cache.layerBytes('odbl')).toBe(10)
    expect(await cache.layerBytes('roads')).toBe(30)
    expect(await cache.bytesUsed()).toBe(60)
    // 전체 조회(getAll) 0회 — stats 한 건과 meta·index 커서만 쓴다
    expect(factory.getAllCalls.filter((c) => c.db === 'db-basic' && c.store === 'entries')).toEqual([])
    await cache.delete('public-seoul', 'a')
    expect(await cache.get('public-seoul', 'a')).toBeNull()
    expect(await cache.bytesUsed()).toBe(40)
    expect(await cache.layerBytes('public-seoul')).toBe(0)
    await cache.clear('roads')
    expect(await cache.bytesUsed()).toBe(10)
    await cache.clear()
    expect(await cache.bytesUsed()).toBe(0)
    expect(await cache.layerBytes('odbl')).toBe(0)
    cache.close()
  })

  it('상한을 넘으면 [layer, at] 인덱스 커서로 가장 오래 안 쓴 항목부터 지운다(LRU, 레이어 공통)', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100, 'db-lru')
    await cache.put('odbl', 'k1', b(40))
    await cache.put('ofm', 'k2', b(40))
    // k1 최근 사용 → LRU 는 k2(ofm)
    expect(await cache.get('odbl', 'k1')).not.toBeNull()
    await cache.put('roads', 'k3', b(40))
    expect(await cache.bytesUsed()).toBeLessThanOrEqual(100)
    expect(await cache.get('ofm', 'k2')).toBeNull()
    expect(await cache.get('odbl', 'k1')).not.toBeNull()
    expect(await cache.get('roads', 'k3')).not.toBeNull()
    // 레이어별 바이트 합도 일관
    expect((await cache.layerBytes('odbl')) + (await cache.layerBytes('roads'))).toBe(await cache.bytesUsed())
    expect(factory.getAllCalls).toEqual([])
    cache.close()
  })

  it('상한보다 큰 항목은 저장하지 않는다', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 50, 'db-big')
    await cache.put('odbl', 'big', b(51))
    expect(await cache.get('odbl', 'big')).toBeNull()
    expect(await cache.bytesUsed()).toBe(0)
    cache.close()
  })

  it('DB v1 → v2 마이그레이션: 기존 entries 를 잃지 않고 meta·stats 를 커서로 구축한다(무손실)', async () => {
    await seedV1Cache(factory, 'db-mig', [
      { layer: 'odbl', key: 'p1', size: 30, at: 100, fill: 1 },
      { layer: 'odbl', key: 'p2', size: 20, at: 200, fill: 2 },
      { layer: 'roads', key: 'r1', size: 40, at: 150, fill: 3 },
    ])
    expect(factory.dbs.get('db-mig')!.version).toBe(1)
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100, 'db-mig')
    // 열면 v2 로 업그레이드 — 데이터 그대로(읽기는 at 을 갱신하므로 먼저 통계부터 확인)
    expect(await cache.bytesUsed()).toBe(90)
    expect(await cache.layerBytes('odbl')).toBe(50)
    expect(await cache.layerBytes('roads')).toBe(40)
    expect(factory.dbs.get('db-mig')!.version).toBe(2)
    const p1 = await cache.get('odbl', 'p1') // touch 1
    expect(p1?.byteLength).toBe(30)
    expect(p1?.[0]).toBe(1)
    expect((await cache.get('roads', 'r1'))?.[0]).toBe(3) // touch 2 — p2(200) 만 안 건드렸다
    // 마이그레이션도 커서만 사용 — entries getAll 없음
    expect(factory.getAllCalls.filter((c) => c.store === 'entries')).toEqual([])
    // 구축된 meta(at) 로 eviction 이 바로 동작한다: 가장 오래된 p2(at 200) 부터
    await cache.put('ofm', 't1', b(30, 9))
    expect(await cache.get('odbl', 'p2')).toBeNull() // at 200 — 가장 오래됨
    expect(await cache.get('roads', 'r1')).not.toBeNull()
    expect(await cache.get('odbl', 'p1')).not.toBeNull()
    expect(await cache.bytesUsed()).toBeLessThanOrEqual(100)
    cache.close()
  })

  it('stats 가 없거나 깨지면 meta 커서로 다시 센다(blob getAll 없음)', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 1000, 'db-stats')
    await cache.put('odbl', 'a', b(10))
    await cache.put('roads', 'b', b(20))
    // stats 레코드를 지운다
    const db = factory.dbs.get('db-stats')!
    await new Promise<void>((resolve) => {
      const tx = db.transaction('stats', 'readwrite')
      tx.objectStore('stats').delete('total')
      tx.oncomplete = () => resolve()
    })
    expect(await cache.bytesUsed()).toBe(30)
    expect(await cache.layerBytes('roads')).toBe(20)
    expect(factory.getAllCalls.filter((c) => c.store === 'entries')).toEqual([])
    cache.close()
  })

  it('QuotaExceededError — 일반 오류와 구분하고, 오래된 항목을 더 비운 뒤 재시도해 저장한다', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100, 'db-quota')
    await cache.put('odbl', 'k1', b(20))
    await cache.put('odbl', 'k2', b(20))
    await cache.put('odbl', 'k3', b(20))
    let failsLeft = 1
    factory.failPutWith = (store) => (store === 'entries' && failsLeft-- > 0 ? quotaErr() : null)
    await cache.put('odbl', 'k4', b(20))
    expect(await cache.get('odbl', 'k4')).not.toBeNull()
    // 1/4 로 비운 뒤 재시도 성공 — 남은 항목이 줄었다
    expect(await cache.bytesUsed()).toBeLessThanOrEqual(100)
    expect(await cache.bytesUsed()).toBeLessThan(80)
    cache.close()
  })

  it('QuotaExceededError 가 계속되면 isQuotaExceededError 로 전파된다(일반 오류 아님)', async () => {
    const cache = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100, 'db-quota2')
    factory.failPutWith = () => quotaErr()
    let caught: unknown = null
    try {
      await cache.put('odbl', 'k1', b(10))
    } catch (e) {
      caught = e
    }
    expect(caught).not.toBeNull()
    expect(isQuotaExceededError(caught)).toBe(true)
    expect(caught instanceof Error && caught.name).toBe('QuotaExceededError')
    cache.close()
  })

  it('IndexedDB 열기 실패(손상·프라이빗 브라우징) → 메모리 전용으로 강등해 계속 동작한다', async () => {
    factory.failOpenWith = new FakeDomException('SecurityError', 'The operation is insecure.')
    const cache = createLayerCache({ indexedDB: factory as unknown as IDBFactory, maxBytes: 1000, dbName: 'db-broken' })
    expect(cache).toBeInstanceOf(ResilientLayerCache)
    expect(cache.kind).toBe('indexeddb')
    await cache.put('odbl', 'a', b(12, 5))
    expect((await cache.get('odbl', 'a'))?.byteLength).toBe(12)
    expect(cache.kind).toBe('memory')
    expect((cache as ResilientLayerCache).isDegraded).toBe(true)
    expect(await cache.bytesUsed()).toBe(12)
    expect(await cache.layerBytes('odbl')).toBe(12)
    await cache.delete?.('odbl', 'a')
    expect(await cache.bytesUsed()).toBe(0)
    cache.close?.()
  })

  it('트랜잭션이 손상 오류(비쿼터)로 실패하면 그 뒤부터 메모리 전용으로 강등된다', async () => {
    const primary = new IndexedDbLayerCache(factory as unknown as IDBFactory, 1000, 'db-corrupt-tx')
    const cache = new ResilientLayerCache(primary, new MemoryLayerCache(1000))
    factory.failPutWith = (store) => (store === 'entries' ? new FakeDomException('UnknownError', 'database disk image is malformed') : null)
    await cache.put('odbl', 'k', b(5))
    expect(cache.kind).toBe('memory')
    expect(cache.isDegraded).toBe(true)
    expect((await cache.get('odbl', 'k'))?.byteLength).toBe(5)
  })

  it('ResilientLayerCache — 용량 부족은 강등하지 않고 그대로 알린다', async () => {
    const primary = new IndexedDbLayerCache(factory as unknown as IDBFactory, 100, 'db-quota3')
    const cache = new ResilientLayerCache(primary, new MemoryLayerCache(100))
    factory.failPutWith = () => quotaErr()
    let caught: unknown = null
    try {
      await cache.put('odbl', 'k', b(10))
    } catch (e) {
      caught = e
    }
    expect(isQuotaExceededError(caught)).toBe(true)
    expect(cache.kind).toBe('indexeddb')
    expect(cache.isDegraded).toBe(false)
  })
})
