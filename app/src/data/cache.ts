/**
 * 레이어별 캐시 — IndexedDB(브라우저) / 메모리(테스트·미지원 시). 전체 20MB 상한(LRU).
 * 캐시 키에 layer 를 포함해 odbl / public-seoul / roads 가 서로 섞이지 않는다.
 * 위치·검색 기록은 저장하지 않는다(여기 저장하는 것은 공개 데이터 파일 바이트뿐).
 *
 * v0.6.0 — 감사 P1-1(BUG-04) 구조 개선:
 *  - `entries`(바이트) · `meta`(key·layer·size·at 만) · `stats`(총·레이어별 바이트, 항목 수) 스토어로 분리.
 *  - `put` 마다 20 MiB `getAll()` 하지 않는다 → stats 한 건 get + `meta` 의 `[layer, at]` 인덱스 커서로
 *    가장 오래 안 쓴 항목부터 eviction. blob·meta·stats 를 한 readwrite 트랜잭션으로 쓴다.
 *  - DB 버전 1 → 2 마이그레이션: onupgradeneeded 에서 `entries` 커서를 돌며 meta·stats 를 구축한다(무손실).
 *  - `QuotaExceededError` 는 일반 오류와 구분한다(내부에서 오래된 항목을 더 비우고 1회 재시도).
 *  - IndexedDB 열기·접근 실패(손상·프라이빗 브라우징 등)는 `ResilientLayerCache` 가 메모리 전용으로 강등한다.
 */
import { CACHE_DB_NAME, CACHE_DB_VERSION, CACHE_MAX_BYTES, MAP_POLICY } from '../config.ts'
import type { LayerId } from './types.ts'
import { idbKeyRange, isQuotaExceededError, reqToPromise, txDone } from './idb-util.ts'

export type CacheLayer = LayerId | 'roads' | 'ofm' | 'ofm-detail'

/**
 * v0.9.2 — 레이어별 독립 예산(D-04·GM-20·GM-21·DZ-21·GX-01).
 *  · 전역 20 MiB LRU 와 **별개로** 레이어마다 상한을 강제한다(주로 `ofm-detail` 6 MiB).
 *  · 같은 레이어 안에서 가장 오래 안 쓴 항목부터 축출하고, 새 항목 하나가 상한을 넘으면
 *    기존 항목을 비우지 않고 저장을 거부한다(자기축출 금지).
 *  · 상한은 IndexedDB stats 의 layerBytes 로 재시작 뒤에도 유지된다.
 */
export type LayerCaps = Partial<Record<CacheLayer, number>>
export const DEFAULT_LAYER_CAPS: LayerCaps = { 'ofm-detail': MAP_POLICY.detailCacheMaxBytes }

/** v0.9.2 — 레이어 예산을 넘는 항목의 저장 거부(호출부는 롤백 후 계속 동작) */
export class LayerBudgetExceededError extends Error {
  constructor(readonly layer: string, readonly size: number, readonly maxBytes: number) {
    super(`layer ${layer}: ${size}B exceeds layer cap ${maxBytes}B`)
    this.name = 'LayerBudgetExceededError'
  }
}

export interface LayerCacheStore {
  readonly maxBytes: number
  /** 'indexeddb' | 'memory' (ResilientLayerCache 는 강등되면 'memory') */
  readonly kind?: 'indexeddb' | 'memory'
  get(layer: CacheLayer, key: string): Promise<Uint8Array | null>
  put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void>
  /** v0.5.4 P0-9 — 손상된 캐시 항목을 즉시 지운다(깨진 gzip·JSON 을 다시 사용하지 않도록) */
  delete?(layer: CacheLayer, key: string): Promise<void>
  bytesUsed(): Promise<number>
  layerBytes(layer: CacheLayer): Promise<number>
  clear(layer?: CacheLayer): Promise<void>
  /** v0.9.2 — 레이어 상한을 지금 적용해 오래된 항목부터 정리한다(세션 시작 시 복원) */
  enforceLayerCap?(layer: CacheLayer): Promise<void>
  /** v0.9.2 — 이 레이어의 상한(없으면 undefined) */
  layerMaxBytes?(layer: CacheLayer): number | undefined
  close?(): void
}

export interface EvictEntry {
  layer: string
  key: string
  size: number
  at: number
}

/** 상한을 넘지 않도록 오래된 것부터 지울 항목을 고른다(순수 함수 — LRU). 메모리 캐시가 쓴다. */
export function planEviction(entries: EvictEntry[], maxBytes: number, incomingSize: number): EvictEntry[] {
  let used = entries.reduce((s, e) => s + e.size, 0)
  const sorted = [...entries].sort((a, b) => a.at - b.at)
  const evict: EvictEntry[] = []
  for (const e of sorted) {
    if (used + incomingSize <= maxBytes) break
    evict.push(e)
    used -= e.size
  }
  return evict
}

export function cacheKey(layer: string, key: string): string {
  return `${layer}|${key}`
}

export class MemoryLayerCache implements LayerCacheStore {
  readonly kind = 'memory' as const
  readonly maxBytes: number
  private layerCaps: LayerCaps
  private entries = new Map<string, { layer: CacheLayer; key: string; bytes: Uint8Array; at: number }>()
  private clock = 0

  constructor(maxBytes = CACHE_MAX_BYTES, layerCaps: LayerCaps = DEFAULT_LAYER_CAPS) {
    this.maxBytes = maxBytes
    this.layerCaps = { ...layerCaps }
  }

  layerMaxBytes(layer: CacheLayer): number | undefined {
    return this.layerCaps[layer]
  }

  /** 이 레이어에 들어 있는 바이트 합(제외 키 옵션) */
  private layerUsed(layer: CacheLayer, exclude?: string): number {
    let s = 0
    for (const [k, e] of this.entries) {
      if (e.layer !== layer) continue
      if (exclude != null && k === exclude) continue
      s += e.bytes.byteLength
    }
    return s
  }

  /** 같은 레이어 안에서 오래된 항목부터 상한 이하로 줄인다 */
  private trimLayer(layer: CacheLayer, cap: number, exclude?: string): void {
    let used = this.layerUsed(layer, exclude)
    if (used <= cap) return
    const list = [...this.entries.entries()]
      .filter(([k, e]) => e.layer === layer && k !== exclude)
      .sort((a, b) => a[1].at - b[1].at)
    for (const [k, e] of list) {
      if (used <= cap) break
      this.entries.delete(k)
      used -= e.bytes.byteLength
    }
  }

  async enforceLayerCap(layer: CacheLayer): Promise<void> {
    const cap = this.layerCaps[layer]
    if (cap != null) this.trimLayer(layer, cap)
  }

  async get(layer: CacheLayer, key: string): Promise<Uint8Array | null> {
    const e = this.entries.get(cacheKey(layer, key))
    if (!e) return null
    e.at = ++this.clock
    return e.bytes
  }

  async put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void> {
    const k = cacheKey(layer, key)
    const cap = this.layerCaps[layer]
    // 레이어 상한보다 큰 항목은 기존 항목을 비우지 않고 저장을 거부한다(GM-20)
    if (cap != null && bytes.byteLength > cap) throw new LayerBudgetExceededError(layer, bytes.byteLength, cap)
    if (this.entries.has(k)) this.entries.delete(k)
    if (bytes.byteLength > this.maxBytes) return
    if (cap != null) this.trimLayer(layer, cap - bytes.byteLength, k)
    if (this.totalUsed() + bytes.byteLength > this.maxBytes) {
      const list: EvictEntry[] = [...this.entries.entries()].map(([kk, e]) => ({ layer: e.layer, key: e.key, size: e.bytes.byteLength, at: e.at }))
      const evict = planEviction(list, this.maxBytes, bytes.byteLength)
      for (const e of evict) this.entries.delete(cacheKey(e.layer, e.key))
    }
    this.entries.set(k, { layer, key, bytes, at: ++this.clock })
  }

  private totalUsed(): number {
    let s = 0
    for (const e of this.entries.values()) s += e.bytes.byteLength
    return s
  }

  async delete(layer: CacheLayer, key: string): Promise<void> {
    this.entries.delete(cacheKey(layer, key))
  }

  async bytesUsed(): Promise<number> {
    let s = 0
    for (const e of this.entries.values()) s += e.bytes.byteLength
    return s
  }

  async layerBytes(layer: CacheLayer): Promise<number> {
    let s = 0
    for (const e of this.entries.values()) if (e.layer === layer) s += e.bytes.byteLength
    return s
  }

  async clear(layer?: CacheLayer): Promise<void> {
    if (!layer) {
      this.entries.clear()
      return
    }
    for (const [k, e] of [...this.entries.entries()]) if (e.layer === layer) this.entries.delete(k)
  }

  close(): void {
    /* nothing to close */
  }
}

// --------------------------------------------------------------------------- IndexedDB v2 (meta · stats · index cursor)

const STORE_ENTRIES = 'entries'
const STORE_META = 'meta'
const STORE_STATS = 'stats'
const STATS_KEY = 'total'
const INDEX_BY_AT = 'by_at'
const INDEX_BY_LAYER_AT = 'by_layer_at'

interface IdbRecord {
  k: string
  layer: string
  key: string
  size: number
  at: number
  bytes: ArrayBuffer | Uint8Array
}

interface CacheMetaRecord {
  k: string
  layer: string
  key: string
  size: number
  at: number
}

interface CacheStatsRecord {
  k: string
  bytesUsed: number
  entries: number
  layerBytes: Record<string, number>
}

function emptyStats(): CacheStatsRecord {
  return { k: STATS_KEY, bytesUsed: 0, entries: 0, layerBytes: {} }
}

/**
 * `[layer, at]` 인덱스의 한 레이어 범위를 오래된 순(at 오름차순)으로 한 건씩 넘겨 주는 커서 래퍼.
 * getAll 없이 커서로만 움직인다.
 */
class IndexCursorWalker {
  private req: IDBRequest<IDBCursorWithValue | null> | null = null
  private current: IDBCursorWithValue | null = null
  private finished = false

  constructor(private idx: IDBIndex, private range: IDBKeyRange) {}

  async first(): Promise<CacheMetaRecord | null> {
    if (this.finished) return null
    if (this.req === null) {
      this.req = this.idx.openCursor(this.range)
      const cur = await reqToPromise(this.req)
      this.current = cur
      if (!cur) this.finished = true
    }
    return this.value()
  }

  value(): CacheMetaRecord | null {
    return this.current ? (this.current.value as CacheMetaRecord) : null
  }

  async advance(): Promise<CacheMetaRecord | null> {
    if (this.finished || !this.current || !this.req) return null
    const req = this.req
    const cur = this.current
    const next = await new Promise<IDBCursorWithValue | null>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
      cur.continue()
    })
    this.current = next
    if (!next) this.finished = true
    return this.value()
  }
}

/** IndexedDB 레이어별 캐시(상한 20MB, 오래된 항목부터 제거). DB v2 — entries · meta · stats. */
export class IndexedDbLayerCache implements LayerCacheStore {
  readonly kind = 'indexeddb' as const
  readonly maxBytes: number
  private db: IDBDatabase | null = null
  private dbPromise: Promise<IDBDatabase> | null = null
  private lastAt = 0

  constructor(
    private factory: IDBFactory,
    maxBytes = CACHE_MAX_BYTES,
    private dbName: string = CACHE_DB_NAME,
    private layerCaps: LayerCaps = DEFAULT_LAYER_CAPS,
  ) {
    this.maxBytes = maxBytes
  }

  layerMaxBytes(layer: CacheLayer): number | undefined {
    return this.layerCaps[layer]
  }

  private open(): Promise<IDBDatabase> {
    if (this.db) return Promise.resolve(this.db)
    if (this.dbPromise) return this.dbPromise
    const p = new Promise<IDBDatabase>((resolve, reject) => {
      let req: IDBOpenDBRequest
      try {
        req = this.factory.open(this.dbName, CACHE_DB_VERSION)
      } catch (e) {
        reject(e)
        return
      }
      req.onupgradeneeded = () => this.upgrade(req)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('indexeddb open failed'))
      req.onblocked = () => reject(new Error('indexeddb open blocked'))
    })
      .then((db) => {
        this.db = db
        try {
          db.onversionchange = () => {
            db.close()
            this.db = null
            this.dbPromise = null
          }
        } catch {
          /* 이벤트 핸들러를 막는 구현은 무시 */
        }
        return db
      })
    this.dbPromise = p
    p.catch(() => {
      this.dbPromise = null
    })
    return p
  }

  /** DB 버전 1 → 2 (또는 새 DB): 스토어·인덱스 생성 + 기존 엔트리 커서로 meta·stats 구축(무손실) */
  private upgrade(req: IDBOpenDBRequest): void {
    const db = req.result
    const tx = req.transaction
    if (!db.objectStoreNames.contains(STORE_ENTRIES)) db.createObjectStore(STORE_ENTRIES, { keyPath: 'k' })
    const entries = tx!.objectStore(STORE_ENTRIES)
    if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META, { keyPath: 'k' })
    const meta = tx!.objectStore(STORE_META)
    if (!meta.indexNames.contains(INDEX_BY_AT)) meta.createIndex(INDEX_BY_AT, 'at')
    if (!meta.indexNames.contains(INDEX_BY_LAYER_AT)) meta.createIndex(INDEX_BY_LAYER_AT, ['layer', 'at'])
    if (!db.objectStoreNames.contains(STORE_STATS)) db.createObjectStore(STORE_STATS, { keyPath: 'k' })
    const stats = tx!.objectStore(STORE_STATS)
    // v1 의 entries 를 한 건씩 커서로 읽어 meta·stats 를 만든다 — getAll 없음
    const acc = emptyStats()
    const cursorReq = entries.openCursor()
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result
      if (cur) {
        const r = cur.value as IdbRecord
        if (r && typeof r.k === 'string' && typeof r.size === 'number') {
          meta.put({ k: r.k, layer: r.layer, key: r.key, size: r.size, at: r.at } satisfies CacheMetaRecord)
          acc.bytesUsed += r.size
          acc.entries += 1
          acc.layerBytes[r.layer] = (acc.layerBytes[r.layer] ?? 0) + r.size
        }
        cur.continue()
      } else {
        stats.put(acc)
      }
    }
  }

  private nextAt(): number {
    const now = Date.now() * 1000
    this.lastAt = now > this.lastAt ? now : this.lastAt + 1
    return this.lastAt
  }

  private async ensureStats(db: IDBDatabase): Promise<CacheStatsRecord> {
    const tx = db.transaction(STORE_STATS, 'readonly')
    const rec = (await reqToPromise(tx.objectStore(STORE_STATS).get(STATS_KEY))) as CacheStatsRecord | undefined
    if (rec && Number.isFinite(rec.bytesUsed) && rec.layerBytes && typeof rec.layerBytes === 'object') return rec
    return this.rebuildStats(db)
  }

  /** stats 가 없거나 깨졌을 때 meta 커서만으로 다시 센다(바이트는 읽지 않는다) */
  private async rebuildStats(db: IDBDatabase): Promise<CacheStatsRecord> {
    const acc = emptyStats()
    const rtx = db.transaction(STORE_META, 'readonly')
    const req = rtx.objectStore(STORE_META).openCursor()
    await new Promise<void>((resolve, reject) => {
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) {
          resolve()
          return
        }
        const r = cur.value as CacheMetaRecord
        acc.bytesUsed += r.size || 0
        acc.entries += 1
        acc.layerBytes[r.layer] = (acc.layerBytes[r.layer] ?? 0) + (r.size || 0)
        cur.continue()
      }
    })
    const wtx = db.transaction(STORE_STATS, 'readwrite')
    wtx.objectStore(STORE_STATS).put(acc)
    await txDone(wtx)
    return acc
  }

  /** `[layer, at]` 인덱스 커서(레이어별 머리 후보 중 가장 오래된 것)로 stats.bytesUsed ≤ targetBytes 까지 지운다. */
  private async evictInTx(
    tx: IDBTransaction,
    stats: CacheStatsRecord,
    targetBytes: number,
    excludeKey: string,
  ): Promise<void> {
    const entries = tx.objectStore(STORE_ENTRIES)
    const meta = tx.objectStore(STORE_META)
    const kr = idbKeyRange()
    const layers = Object.keys(stats.layerBytes).filter((l) => (stats.layerBytes[l] ?? 0) > 0)
    const walkers: Array<{ walker: IndexCursorWalker; head: CacheMetaRecord | null }> = []
    for (const layer of layers) {
      const walker = new IndexCursorWalker(meta.index(INDEX_BY_LAYER_AT), kr.bound([layer], [layer, []]))
      let head = await walker.first()
      while (head && head.k === excludeKey) head = await walker.advance()
      walkers.push({ walker, head })
    }
    while (stats.bytesUsed > targetBytes) {
      let pick: { walker: IndexCursorWalker; head: CacheMetaRecord | null } | null = null
      for (const w of walkers) {
        if (!w.head) continue
        if (!pick || w.head.at < pick.head!.at) pick = w
      }
      if (!pick || !pick.head) break
      const rec = pick.head
      entries.delete(rec.k)
      meta.delete(rec.k)
      stats.bytesUsed = Math.max(0, stats.bytesUsed - rec.size)
      stats.entries = Math.max(0, stats.entries - 1)
      stats.layerBytes[rec.layer] = Math.max(0, (stats.layerBytes[rec.layer] ?? 0) - rec.size)
      let next = await pick.walker.advance()
      while (next && next.k === excludeKey) next = await pick.walker.advance()
      pick.head = next
    }
  }

  /** 한 레이어 안에서 오래된 항목부터 지워 layerBytes[layer] ≤ cap 으로 줄인다(같은 트랜잭션) */
  private async evictLayerInTx(
    tx: IDBTransaction,
    stats: CacheStatsRecord,
    layer: string,
    capBytes: number,
    excludeKey: string,
  ): Promise<void> {
    const entries = tx.objectStore(STORE_ENTRIES)
    const meta = tx.objectStore(STORE_META)
    const kr = idbKeyRange()
    const walker = new IndexCursorWalker(meta.index(INDEX_BY_LAYER_AT), kr.bound([layer], [layer, []]))
    let head = await walker.first()
    while (head && head.k === excludeKey) head = await walker.advance()
    while (head && (stats.layerBytes[layer] ?? 0) > capBytes) {
      const rec = head
      entries.delete(rec.k)
      meta.delete(rec.k)
      stats.bytesUsed = Math.max(0, stats.bytesUsed - rec.size)
      stats.entries = Math.max(0, stats.entries - 1)
      stats.layerBytes[rec.layer] = Math.max(0, (stats.layerBytes[rec.layer] ?? 0) - rec.size)
      let next = await walker.advance()
      while (next && next.k === excludeKey) next = await walker.advance()
      head = next
    }
  }

  /** v0.9.2 — 세션 시작 시 레이어 상한 초과분 정리(IndexedDB stats 복원 값 기준) */
  async enforceLayerCap(layer: CacheLayer): Promise<void> {
    const cap = this.layerCaps[layer]
    if (cap == null) return
    const db = await this.open()
    const st0 = await this.ensureStats(db)
    if ((st0.layerBytes[layer] ?? 0) <= cap) return
    const tx = db.transaction([STORE_ENTRIES, STORE_META, STORE_STATS], 'readwrite')
    const statsStore = tx.objectStore(STORE_STATS)
    const st = (await reqToPromise(statsStore.get(STATS_KEY))) as CacheStatsRecord | undefined
    if (st) {
      st.layerBytes = { ...st.layerBytes }
      await this.evictLayerInTx(tx, st, layer, cap, '')
      statsStore.put(st)
    }
    await txDone(tx)
  }

  private async putOnce(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void> {
    const db = await this.open()
    const st0 = await this.ensureStats(db)
    const k = cacheKey(layer, key)
    const incoming = bytes.byteLength
    const tx = db.transaction([STORE_ENTRIES, STORE_META, STORE_STATS], 'readwrite')
    const entries = tx.objectStore(STORE_ENTRIES)
    const meta = tx.objectStore(STORE_META)
    const statsStore = tx.objectStore(STORE_STATS)
    const prev = (await reqToPromise(meta.get(k))) as CacheMetaRecord | undefined
    const st = ((await reqToPromise(statsStore.get(STATS_KEY))) as CacheStatsRecord | undefined) ?? { ...st0, layerBytes: { ...st0.layerBytes } }
    st.layerBytes = { ...st.layerBytes }
    const prevSize = prev ? prev.size : 0
    st.bytesUsed = st.bytesUsed - prevSize + incoming
    if (!prev) st.entries += 1
    st.layerBytes[layer] = Math.max(0, (st.layerBytes[layer] ?? 0) - prevSize) + incoming
    // v0.9.2 — 레이어 독립 예산(예: ofm-detail 6 MiB): 같은 레이어 안에서만 오래된 것부터 축출한다
    const cap = this.layerCaps[layer]
    if (cap != null && st.layerBytes[layer] > cap) await this.evictLayerInTx(tx, st, layer, cap, k)
    if (st.bytesUsed > this.maxBytes) await this.evictInTx(tx, st, this.maxBytes, k)
    const at = this.nextAt()
    meta.put({ k, layer, key, size: incoming, at } satisfies CacheMetaRecord)
    entries.put({ k, layer, key, size: incoming, at, bytes } satisfies IdbRecord)
    statsStore.put(st)
    await txDone(tx)
  }

  private async evictTo(db: IDBDatabase, targetBytes: number): Promise<void> {
    const tx = db.transaction([STORE_ENTRIES, STORE_META, STORE_STATS], 'readwrite')
    const statsStore = tx.objectStore(STORE_STATS)
    const st = (await reqToPromise(statsStore.get(STATS_KEY))) as CacheStatsRecord | undefined
    if (!st) {
      await txDone(tx)
      return
    }
    st.layerBytes = { ...st.layerBytes }
    await this.evictInTx(tx, st, Math.max(0, targetBytes), '')
    statsStore.put(st)
    await txDone(tx)
  }

  async get(layer: CacheLayer, key: string): Promise<Uint8Array | null> {
    const db = await this.open()
    const k = cacheKey(layer, key)
    const tx = db.transaction([STORE_ENTRIES, STORE_META], 'readwrite')
    const rec = (await reqToPromise(tx.objectStore(STORE_ENTRIES).get(k))) as IdbRecord | undefined
    if (!rec) {
      await txDone(tx)
      return null
    }
    const at = this.nextAt()
    tx.objectStore(STORE_META).put({ k, layer, key, size: rec.size, at } satisfies CacheMetaRecord)
    await txDone(tx)
    return new Uint8Array(rec.bytes as ArrayBuffer)
  }

  async put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void> {
    const cap = this.layerCaps[layer]
    if (cap != null && bytes.byteLength > cap) throw new LayerBudgetExceededError(layer, bytes.byteLength, cap)
    if (bytes.byteLength > this.maxBytes) return
    try {
      await this.putOnce(layer, key, bytes)
    } catch (e) {
      if (!isQuotaExceededError(e)) throw e
      // 브라우저 저장 공간 부족 — 오래된 항목을 더 비우고 1회, 그래도 안 되면 전체 비우고 1회 더 시도
      const db = await this.open()
      await this.evictTo(db, Math.floor(this.maxBytes / 4)).catch(() => undefined)
      try {
        await this.putOnce(layer, key, bytes)
      } catch (e2) {
        if (!isQuotaExceededError(e2)) throw e2
        await this.clear().catch(() => undefined)
        await this.putOnce(layer, key, bytes)
      }
    }
  }

  async delete(layer: CacheLayer, key: string): Promise<void> {
    const db = await this.open()
    const k = cacheKey(layer, key)
    const tx = db.transaction([STORE_ENTRIES, STORE_META, STORE_STATS], 'readwrite')
    const metaStore = tx.objectStore(STORE_META)
    const prev = (await reqToPromise(metaStore.get(k))) as CacheMetaRecord | undefined
    if (prev) {
      tx.objectStore(STORE_ENTRIES).delete(k)
      metaStore.delete(k)
      const statsStore = tx.objectStore(STORE_STATS)
      const st = (await reqToPromise(statsStore.get(STATS_KEY))) as CacheStatsRecord | undefined
      if (st) {
        st.bytesUsed = Math.max(0, st.bytesUsed - prev.size)
        st.entries = Math.max(0, st.entries - 1)
        st.layerBytes = { ...st.layerBytes, [prev.layer]: Math.max(0, (st.layerBytes[prev.layer] ?? 0) - prev.size) }
        statsStore.put(st)
      }
    }
    await txDone(tx)
  }

  async bytesUsed(): Promise<number> {
    const db = await this.open()
    return (await this.ensureStats(db)).bytesUsed
  }

  async layerBytes(layer: CacheLayer): Promise<number> {
    const db = await this.open()
    return (await this.ensureStats(db)).layerBytes[layer] ?? 0
  }

  async clear(layer?: CacheLayer): Promise<void> {
    const db = await this.open()
    const tx = db.transaction([STORE_ENTRIES, STORE_META, STORE_STATS], 'readwrite')
    const entries = tx.objectStore(STORE_ENTRIES)
    const meta = tx.objectStore(STORE_META)
    const statsStore = tx.objectStore(STORE_STATS)
    if (!layer) {
      entries.clear()
      meta.clear()
      statsStore.put(emptyStats())
      await txDone(tx)
      return
    }
    const st = ((await reqToPromise(statsStore.get(STATS_KEY))) as CacheStatsRecord | undefined) ?? emptyStats()
    st.layerBytes = { ...st.layerBytes }
    const walker = new IndexCursorWalker(meta.index(INDEX_BY_LAYER_AT), idbKeyRange().bound([layer], [layer, []]))
    let rec = await walker.first()
    while (rec) {
      entries.delete(rec.k)
      meta.delete(rec.k)
      st.bytesUsed = Math.max(0, st.bytesUsed - rec.size)
      st.entries = Math.max(0, st.entries - 1)
      st.layerBytes[rec.layer] = Math.max(0, (st.layerBytes[rec.layer] ?? 0) - rec.size)
      rec = await walker.advance()
    }
    statsStore.put(st)
    await txDone(tx)
  }

  close(): void {
    try {
      this.db?.close()
    } catch {
      /* ignore */
    }
    this.db = null
    this.dbPromise = null
  }
}

/**
 * v0.6.0 — IndexedDB 손상·접근 불가(프라이빗 브라우징, 열기 거부, 트랜잭션 InvalidState 등) 시
 * 같은 작업을 메모리 캐시로 내려 실행하는 강등 래퍼. 용량 부족(QuotaExceededError)은 강등하지 않고 그대로 알린다.
 * v0.6.3 CA-02 — 비쿼터 오류는 **한 번 제한 재시도**한 뒤에만 강등한다(일시 오류 보호).
 * 강등되면 `isDegraded`/`kind === 'memory'` 로 UI 가 경고할 수 있다.
 */
export class ResilientLayerCache implements LayerCacheStore {
  readonly maxBytes: number
  private degraded = false
  /** 강등 여부(진단·테스트용) */
  get isDegraded(): boolean {
    return this.degraded
  }
  get kind(): 'indexeddb' | 'memory' {
    return this.degraded ? 'memory' : 'indexeddb'
  }

  constructor(private primary: LayerCacheStore, private fallback: LayerCacheStore) {
    this.maxBytes = primary.maxBytes
  }

  private async run<T>(op: (s: LayerCacheStore) => Promise<T>): Promise<T> {
    if (!this.degraded) {
      try {
        return await op(this.primary)
      } catch (e) {
        if (isQuotaExceededError(e) || e instanceof LayerBudgetExceededError) throw e
        // 일시 오류 제한 재시도 — 한 번 더 시도하고, 그래도 실패하면 그때만 메모리로 강등한다
        try {
          return await op(this.primary)
        } catch (e2) {
          if (isQuotaExceededError(e2) || e2 instanceof LayerBudgetExceededError) throw e2
          this.degraded = true
          try {
            this.primary.close?.()
          } catch {
            /* ignore */
          }
        }
      }
    }
    return op(this.fallback)
  }

  get(layer: CacheLayer, key: string): Promise<Uint8Array | null> {
    return this.run((s) => s.get(layer, key))
  }
  put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void> {
    return this.run((s) => s.put(layer, key, bytes))
  }
  delete(layer: CacheLayer, key: string): Promise<void> {
    return this.run((s) => (s.delete ? s.delete(layer, key) : Promise.resolve()))
  }
  bytesUsed(): Promise<number> {
    return this.run((s) => s.bytesUsed())
  }
  layerBytes(layer: CacheLayer): Promise<number> {
    return this.run((s) => s.layerBytes(layer))
  }
  clear(layer?: CacheLayer): Promise<void> {
    return this.run((s) => s.clear(layer))
  }
  layerMaxBytes(layer: CacheLayer): number | undefined {
    return this.primary.layerMaxBytes?.(layer) ?? this.fallback.layerMaxBytes?.(layer)
  }
  enforceLayerCap(layer: CacheLayer): Promise<void> {
    return this.run((s) => (s.enforceLayerCap ? s.enforceLayerCap(layer) : Promise.resolve()))
  }
  close(): void {
    try {
      this.primary.close?.()
    } catch {
      /* ignore */
    }
    this.fallback.close?.()
  }
}

/** 브라우저면 IndexedDB(+메모리 강등), 없으면 메모리 캐시 */
export function createLayerCache(opts: { indexedDB?: IDBFactory | null; maxBytes?: number; dbName?: string; layerCaps?: LayerCaps } = {}): LayerCacheStore {
  const maxBytes = opts.maxBytes ?? CACHE_MAX_BYTES
  const layerCaps = opts.layerCaps ?? DEFAULT_LAYER_CAPS
  const idb = opts.indexedDB !== undefined ? opts.indexedDB : (typeof indexedDB !== 'undefined' ? indexedDB : null)
  if (idb) {
    return new ResilientLayerCache(
      new IndexedDbLayerCache(idb, maxBytes, opts.dbName ?? CACHE_DB_NAME, layerCaps),
      new MemoryLayerCache(maxBytes, layerCaps),
    )
  }
  return new MemoryLayerCache(maxBytes, layerCaps)
}
