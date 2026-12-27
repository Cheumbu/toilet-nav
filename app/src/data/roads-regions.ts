/**
 * v0.5.2 — 해외 주요 여행지 오프라인 도로 팩 (`roads/regions/`) — 카탈로그 · 지역 판정 · 휴대폰 저장소.
 *
 *  - 카탈로그 `roads/regions/manifest.json`: 지역 목록(id · 국기 · 도시명 ko/en/ja · bb · bytes · 파일 목록).
 *    파일 경로 `f` 는 `roads/regions/` 기준 상대 경로(`<id>/bundles/<bkey>.<sha12>.json.gz`).
 *  - 번들 포맷은 한국 `roads/kr` 와 같다(0.05° 타일 · 0.5° 번들 · `[class, x0, y0, dx1, dy1, ...]`).
 *  - 저장소는 **별도 IndexedDB DB `toilet-nav-offline-roads`(스토어 blobs·meta, 50 MiB 상한)** —
 *    일반 LRU 캐시(`toilet-nav-cache` 20 MiB)와 섞이지 않는다(LRU 가 오프라인 팩을 밀어내지 않는다).
 *  - best-effort: OS 가 저장공간을 정리하면 사라질 수 있다(다시 받으면 된다).
 */
import { OFFLINE_ROADS_MAX_BYTES, ROADS_REGION_MARGIN_DEG } from '../config.ts'
import { bundleKeyForTile, linesInTile, tileIndex, type RoadLine, type RoadsBundle, type RoadsManifestBundle } from '../core/roads.ts'

export interface RoadsRegionFile extends RoadsManifestBundle {
  /** `roads/regions/` 기준 상대 경로 */
  f: string
}

export interface RoadsRegionName {
  ko: string
  en: string
  ja: string
}

export interface RoadsRegion {
  id: string
  cc: string
  flag: string
  name: RoadsRegionName
  center: [number, number]
  /** 실제 수록 도로의 bbox [south, west, north, east] */
  bb: [number, number, number, number]
  requested_bb?: [number, number, number, number]
  bytes: number
  bundles: number
  tiles: number
  lines: number
  points: number
  files: RoadsRegionFile[]
}

export interface RoadsRegionsManifest {
  dataset: string
  layer: string
  version: string
  license: string
  attribution?: Record<string, string>
  tile_deg: number
  bundle_deg: number
  regions: RoadsRegion[]
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN
}

function bboxOf(v: unknown): [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length < 4) return null
  const b = [num(v[0]), num(v[1]), num(v[2]), num(v[3])]
  return b.every(Number.isFinite) ? (b as [number, number, number, number]) : null
}

function pairOf(v: unknown): [number, number] | null {
  if (!Array.isArray(v) || v.length < 2) return null
  const p = [num(v[0]), num(v[1])]
  return p.every(Number.isFinite) ? (p as [number, number]) : null
}

/** 카탈로그 JSON 검증(잘못된 항목은 버린다) */
export function parseRoadsRegionsManifest(json: unknown): RoadsRegionsManifest | null {
  const d = (json ?? {}) as Record<string, unknown>
  if (!Array.isArray(d.regions)) return null
  const regions: RoadsRegion[] = []
  for (const raw of d.regions) {
    const r = (raw ?? {}) as Record<string, unknown>
    const bb = bboxOf(r.bb)
    const center = pairOf(r.center)
    if (typeof r.id !== 'string' || !bb || !center) continue
    const files: RoadsRegionFile[] = []
    if (Array.isArray(r.files)) {
      for (const rf of r.files) {
        const f = (rf ?? {}) as Record<string, unknown>
        if (typeof f.f !== 'string' || typeof f.b !== 'string') continue
        files.push({
          b: f.b,
          f: f.f,
          bytes: num(f.bytes) || 0,
          sha256: typeof f.sha256 === 'string' ? f.sha256 : '',
          tiles: num(f.tiles) || 0,
          lines: num(f.lines) || 0,
          points: num(f.points) || 0,
          bb: bboxOf(f.bb) ?? bb,
        })
      }
    }
    const nm = (r.name ?? {}) as Record<string, unknown>
    const name = { ko: String(nm.ko ?? r.id), en: String(nm.en ?? r.id), ja: String(nm.ja ?? r.id) }
    regions.push({
      id: r.id, cc: String(r.cc ?? ''), flag: String(r.flag ?? ''), name,
      center: [center[0], center[1]], bb,
      ...(bboxOf(r.requested_bb) ? { requested_bb: bboxOf(r.requested_bb) as [number, number, number, number] } : {}),
      bytes: num(r.bytes) || files.reduce((s, f) => s + f.bytes, 0),
      bundles: num(r.bundles) || files.length,
      tiles: num(r.tiles) || 0, lines: num(r.lines) || 0, points: num(r.points) || 0,
      files,
    })
  }
  return {
    dataset: String(d.dataset ?? 'toilet-nav-roads-regions'),
    layer: String(d.layer ?? 'roads'),
    version: String(d.version ?? ''),
    license: String(d.license ?? 'ODbL-1.0'),
    ...(d.attribution && typeof d.attribution === 'object' ? { attribution: d.attribution as Record<string, string> } : {}),
    tile_deg: num(d.tile_deg) || 0.05,
    bundle_deg: num(d.bundle_deg) || 0.5,
    regions,
  }
}

/** 위치가 지역 bb(±marginDeg) 안이면 그 지역 — 여러 개면 중심이 가까운 지역 */
export function findRoadsRegion(
  manifest: RoadsRegionsManifest | null | undefined,
  lat: number,
  lon: number,
  marginDeg: number = ROADS_REGION_MARGIN_DEG,
): RoadsRegion | null {
  if (!manifest || !manifest.regions.length) return null
  let best: RoadsRegion | null = null
  let bestD = Infinity
  for (const r of manifest.regions) {
    const [s, w, n, e] = r.bb
    if (lat < s - marginDeg || lat > n + marginDeg || lon < w - marginDeg || lon > e + marginDeg) continue
    const d = Math.hypot(lat - r.center[0], lon - r.center[1])
    if (d < bestD) {
      bestD = d
      best = r
    }
  }
  return best
}

/** 현재 0.05° 타일(3×3) 에 필요한 번들 파일들 — 한국 roads/kr 로더와 같은 방식 */
export function bundlesForPoint(region: RoadsRegion, lat: number, lon: number): RoadsRegionFile[] {
  const [ta, tb] = tileIndex(lat, lon)
  const keys = new Set<string>()
  for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) keys.add(bundleKeyForTile(`t${ta + da}_${tb + db}`))
  const out: RoadsRegionFile[] = []
  for (const k of keys) {
    const f = region.files.find((x) => x.b === k)
    if (f) out.push(f)
  }
  return out
}

/** 디코딩된 번들(들)에서 현재 위치 주변(3×3 타일) 도로선을 모은다 */
export function linesFromRegionBundles(bundles: Map<string, RoadsBundle>, lat: number, lon: number): RoadLine[] {
  const [ta, tb] = tileIndex(lat, lon)
  const out: RoadLine[] = []
  for (let da = -1; da <= 1; da++) {
    for (let db = -1; db <= 1; db++) {
      const tk = `t${ta + da}_${tb + db}`
      const b = bundles.get(bundleKeyForTile(tk))
      if (!b) continue
      out.push(...linesInTile(b, tk))
    }
  }
  return out
}

// --------------------------------------------------------------------------- 휴대폰 오프라인 저장소

export interface StoredRoadPackMeta {
  id: string
  /** 저장할 때의 카탈로그 version */
  version: string
  bytes: number
  files: string[]
  downloadedAt: number
}

export interface OfflineRoadPackStore {
  readonly maxBytes: number
  readonly kind: 'indexeddb' | 'memory'
  getMeta(id: string): Promise<StoredRoadPackMeta | null>
  listMeta(): Promise<StoredRoadPackMeta[]>
  putBundle(id: string, file: string, bytes: Uint8Array): Promise<void>
  getBundle(id: string, file: string): Promise<Uint8Array | null>
  putMeta(meta: StoredRoadPackMeta): Promise<void>
  deletePack(id: string): Promise<void>
  bytesUsed(): Promise<number>
  close?(): void
}

/** 저장 공간 판정 — 새 팩(region.bytes)이 50 MiB 상한 안에 들어가는가 (이미 저장된 같은 팩은 교체로 본다) */
export function canStorePack(
  usedBytes: number,
  packBytes: number,
  maxBytes: number = OFFLINE_ROADS_MAX_BYTES,
  replacingBytes = 0,
): boolean {
  return usedBytes - replacingBytes + packBytes <= maxBytes
}

/** 저장된 팩이 현재 카탈로그와 같은 내용인가(버전·파일 목록 대조 — 다르면 `다시 받기`) */
export function storedPackUpToDate(meta: StoredRoadPackMeta | null, region: RoadsRegion, version: string): boolean {
  if (!meta) return false
  if (meta.version !== version) return false
  const want = region.files.map((f) => f.f)
  if (meta.files.length !== want.length) return false
  return want.every((f) => meta.files.includes(f))
}

export function formatMb(bytes: number): string {
  return (Math.max(0, bytes) / (1024 * 1024)).toFixed(1)
}

export class MemoryOfflineRoadPackStore implements OfflineRoadPackStore {
  readonly kind = 'memory' as const
  readonly maxBytes: number
  private blobs = new Map<string, Uint8Array>()
  private meta = new Map<string, StoredRoadPackMeta>()

  constructor(maxBytes = OFFLINE_ROADS_MAX_BYTES) {
    this.maxBytes = maxBytes
  }

  private key(id: string, file: string): string {
    return `${id}|${file}`
  }

  async getMeta(id: string): Promise<StoredRoadPackMeta | null> {
    return this.meta.get(id) ?? null
  }

  async listMeta(): Promise<StoredRoadPackMeta[]> {
    return [...this.meta.values()].sort((a, b) => b.downloadedAt - a.downloadedAt)
  }

  async putBundle(id: string, file: string, bytes: Uint8Array): Promise<void> {
    const k = this.key(id, file)
    const prev = this.blobs.get(k)
    const used = await this.bytesUsed()
    if (!prev && used + bytes.byteLength > this.maxBytes) throw new Error('offline store full')
    this.blobs.set(k, bytes.slice())
  }

  async getBundle(id: string, file: string): Promise<Uint8Array | null> {
    return this.blobs.get(this.key(id, file)) ?? null
  }

  async putMeta(meta: StoredRoadPackMeta): Promise<void> {
    this.meta.set(meta.id, { ...meta, files: [...meta.files] })
  }

  async deletePack(id: string): Promise<void> {
    this.meta.delete(id)
    for (const k of [...this.blobs.keys()]) if (k.startsWith(`${id}|`)) this.blobs.delete(k)
  }

  async bytesUsed(): Promise<number> {
    let s = 0
    for (const b of this.blobs.values()) s += b.byteLength
    return s
  }
}

interface OfflineBlobRecord {
  k: string
  id: string
  file: string
  size: number
  bytes: ArrayBuffer
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'))
  })
}

/** 휴대폰 IndexedDB 오프라인 도로 팩 저장소 — DB `toilet-nav-offline-roads`(v1: blobs · meta), 50 MiB 상한 */
export class IndexedDbOfflineRoadPackStore implements OfflineRoadPackStore {
  readonly kind = 'indexeddb' as const
  readonly maxBytes: number
  private db: IDBDatabase | null = null

  constructor(private factory: IDBFactory, maxBytes = OFFLINE_ROADS_MAX_BYTES) {
    this.maxBytes = maxBytes
  }

  private async open(): Promise<IDBDatabase> {
    if (this.db) return this.db
    const req = this.factory.open('toilet-nav-offline-roads', 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'k' })
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' })
    }
    this.db = await reqToPromise(req)
    return this.db
  }

  async getMeta(id: string): Promise<StoredRoadPackMeta | null> {
    const db = await this.open()
    const tx = db.transaction('meta', 'readonly')
    const rec = (await reqToPromise(tx.objectStore('meta').get(id))) as StoredRoadPackMeta | undefined
    return rec ?? null
  }

  async listMeta(): Promise<StoredRoadPackMeta[]> {
    const db = await this.open()
    const tx = db.transaction('meta', 'readonly')
    const all = (await reqToPromise(tx.objectStore('meta').getAll())) as StoredRoadPackMeta[]
    return all.slice().sort((a, b) => b.downloadedAt - a.downloadedAt)
  }

  async putBundle(id: string, file: string, bytes: Uint8Array): Promise<void> {
    const db = await this.open()
    const k = `${id}|${file}`
    const existing = await this.getBundle(id, file)
    if (!existing) {
      const used = await this.bytesUsed()
      if (used + bytes.byteLength > this.maxBytes) throw new Error('offline store full')
    }
    const copy = bytes.slice()
    const rec: OfflineBlobRecord = { k, id, file, size: copy.byteLength, bytes: copy.buffer }
    const tx = db.transaction('blobs', 'readwrite')
    tx.objectStore('blobs').put(rec)
    await txDone(tx)
  }

  async getBundle(id: string, file: string): Promise<Uint8Array | null> {
    const db = await this.open()
    const tx = db.transaction('blobs', 'readonly')
    const rec = (await reqToPromise(tx.objectStore('blobs').get(`${id}|${file}`))) as OfflineBlobRecord | undefined
    return rec ? new Uint8Array(rec.bytes) : null
  }

  async putMeta(meta: StoredRoadPackMeta): Promise<void> {
    const db = await this.open()
    const tx = db.transaction('meta', 'readwrite')
    tx.objectStore('meta').put({ ...meta, files: [...meta.files] })
    await txDone(tx)
  }

  async deletePack(id: string): Promise<void> {
    const db = await this.open()
    const tx = db.transaction(['blobs', 'meta'], 'readwrite')
    const blobs = tx.objectStore('blobs')
    const meta = tx.objectStore('meta')
    const keys = (await reqToPromise(blobs.getAllKeys())) as string[]
    for (const k of keys) if (String(k).startsWith(`${id}|`)) blobs.delete(k)
    meta.delete(id)
    await txDone(tx)
  }

  async bytesUsed(): Promise<number> {
    const db = await this.open()
    const tx = db.transaction('blobs', 'readonly')
    const all = (await reqToPromise(tx.objectStore('blobs').getAll())) as OfflineBlobRecord[]
    return all.reduce((s, r) => s + (r.size || 0), 0)
  }

  close(): void {
    this.db?.close()
    this.db = null
  }
}

/** 브라우저면 IndexedDB(별도 DB), 없으면 메모리 저장소 */
export function createOfflineRoadPackStore(opts: { indexedDB?: IDBFactory | null; maxBytes?: number } = {}): OfflineRoadPackStore {
  const maxBytes = opts.maxBytes ?? OFFLINE_ROADS_MAX_BYTES
  const idb = opts.indexedDB ?? (typeof indexedDB !== 'undefined' ? indexedDB : null)
  if (idb) {
    try {
      return new IndexedDbOfflineRoadPackStore(idb, maxBytes)
    } catch {
      /* fall through */
    }
  }
  return new MemoryOfflineRoadPackStore(maxBytes)
}
