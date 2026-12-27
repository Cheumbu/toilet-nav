/**
 * 레이어별 캐시 — IndexedDB(브라우저) / 메모리(테스트·미지원 시). 전체 20MB 상한(LRU).
 * 캐시 키에 layer 를 포함해 odbl / public-seoul / roads 가 서로 섞이지 않는다.
 * 위치·검색 기록은 저장하지 않는다(여기 저장하는 것은 공개 데이터 파일 바이트뿐).
 */
import { CACHE_MAX_BYTES } from '../config.ts'
import type { LayerId } from './types.ts'

export type CacheLayer = LayerId | 'roads' | 'ofm'

export interface LayerCacheStore {
  readonly maxBytes: number
  get(layer: CacheLayer, key: string): Promise<Uint8Array | null>
  put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void>
  /** v0.5.4 P0-9 — 손상된 캐시 항목을 즉시 지운다(깨진 gzip·JSON 을 다시 사용하지 않도록) */
  delete?(layer: CacheLayer, key: string): Promise<void>
  bytesUsed(): Promise<number>
  layerBytes(layer: CacheLayer): Promise<number>
  clear(layer?: CacheLayer): Promise<void>
  close?(): void
}

export interface EvictEntry {
  layer: string
  key: string
  size: number
  at: number
}

/** 상한을 넘지 않도록 오래된 것부터 지울 항목을 고른다(순수 함수 — LRU). */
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
  readonly maxBytes: number
  private entries = new Map<string, { layer: CacheLayer; key: string; bytes: Uint8Array; at: number }>()
  private clock = 0

  constructor(maxBytes = CACHE_MAX_BYTES) {
    this.maxBytes = maxBytes
  }

  async get(layer: CacheLayer, key: string): Promise<Uint8Array | null> {
    const e = this.entries.get(cacheKey(layer, key))
    if (!e) return null
    e.at = ++this.clock
    return e.bytes
  }

  async put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void> {
    const k = cacheKey(layer, key)
    if (this.entries.has(k)) this.entries.delete(k)
    if (bytes.byteLength > this.maxBytes) return
    const list: EvictEntry[] = [...this.entries.entries()].map(([kk, e]) => ({ layer: e.layer, key: e.key, size: e.bytes.byteLength, at: e.at }))
    const evict = planEviction(list, this.maxBytes, bytes.byteLength)
    for (const e of evict) this.entries.delete(cacheKey(e.layer, e.key))
    this.entries.set(k, { layer, key, bytes, at: ++this.clock })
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
}

interface IdbRecord {
  k: string
  layer: string
  key: string
  size: number
  at: number
  bytes: ArrayBuffer
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** IndexedDB 레이어별 캐시(상한 20MB, 오래된 항목부터 제거). */
export class IndexedDbLayerCache implements LayerCacheStore {
  readonly maxBytes: number
  private db: IDBDatabase | null = null
  private clock = 0

  constructor(private factory: IDBFactory, maxBytes = CACHE_MAX_BYTES) {
    this.maxBytes = maxBytes
  }

  private async open(): Promise<IDBDatabase> {
    if (this.db) return this.db
    const req = this.factory.open('toilet-nav-cache', 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries', { keyPath: 'k' })
    }
    this.db = await reqToPromise(req)
    return this.db
  }

  private async all(): Promise<IdbRecord[]> {
    const db = await this.open()
    const tx = db.transaction('entries', 'readonly')
    return (await reqToPromise(tx.objectStore('entries').getAll())) as IdbRecord[]
  }

  async get(layer: CacheLayer, key: string): Promise<Uint8Array | null> {
    const db = await this.open()
    const tx = db.transaction('entries', 'readwrite')
    const store = tx.objectStore('entries')
    const rec = (await reqToPromise(store.get(cacheKey(layer, key)))) as IdbRecord | undefined
    if (!rec) return null
    rec.at = Date.now() * 1000 + ++this.clock
    store.put(rec)
    return new Uint8Array(rec.bytes)
  }

  async put(layer: CacheLayer, key: string, bytes: Uint8Array): Promise<void> {
    if (bytes.byteLength > this.maxBytes) return
    const db = await this.open()
    const records = await this.all()
    const entries: EvictEntry[] = records.map((r) => ({ layer: r.layer, key: r.key, size: r.size, at: r.at }))
    const evict = planEviction(entries, this.maxBytes, bytes.byteLength)
    const tx = db.transaction('entries', 'readwrite')
    const store = tx.objectStore('entries')
    for (const e of evict) store.delete(cacheKey(e.layer, e.key))
    const at = Date.now() * 1000 + ++this.clock
    const copy = bytes.slice()
    const rec: IdbRecord = { k: cacheKey(layer, key), layer, key, size: copy.byteLength, at, bytes: copy.buffer }
    store.put(rec)
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async delete(layer: CacheLayer, key: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction('entries', 'readwrite')
    tx.objectStore('entries').delete(cacheKey(layer, key))
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }

  async bytesUsed(): Promise<number> {
    return (await this.all()).reduce((s, r) => s + r.size, 0)
  }

  async layerBytes(layer: CacheLayer): Promise<number> {
    return (await this.all()).filter((r) => r.layer === layer).reduce((s, r) => s + r.size, 0)
  }

  async clear(layer?: CacheLayer): Promise<void> {
    const db = await this.open()
    if (!layer) {
      const tx = db.transaction('entries', 'readwrite')
      tx.objectStore('entries').clear()
      return
    }
    const records = await this.all()
    const tx = db.transaction('entries', 'readwrite')
    const store = tx.objectStore('entries')
    for (const r of records) if (r.layer === layer) store.delete(r.k)
  }

  close(): void {
    this.db?.close()
    this.db = null
  }
}

/** 브라우저면 IndexedDB, 없으면 메모리 캐시 */
export function createLayerCache(opts: { indexedDB?: IDBFactory | null; maxBytes?: number } = {}): LayerCacheStore {
  const maxBytes = opts.maxBytes ?? CACHE_MAX_BYTES
  const idb = opts.indexedDB ?? (typeof indexedDB !== 'undefined' ? indexedDB : null)
  if (idb) {
    try {
      return new IndexedDbLayerCache(idb, maxBytes)
    } catch {
      /* fall through */
    }
  }
  return new MemoryLayerCache(maxBytes)
}
