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
import { OFFLINE_ROADS_DB_NAME, OFFLINE_ROADS_DB_VERSION, OFFLINE_ROADS_MAX_BYTES, ROADS_REGION_MARGIN_DEG } from '../config.ts'
import { bundleKeyForTile, linesInTile, tileIndex, type RoadLine, type RoadsBundle, type RoadsManifestBundle } from '../core/roads.ts'
import { OfflineStorageFullError, idbKeyRange, isStorageFullError, reqToPromise, txDone } from './idb-util.ts'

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

// --------------------------------------------------------------------------- 휴대폰 오프라인 저장소 (v0.6.0 재설계)

export interface StoredRoadPackMeta {
  id: string
  /** 저장할 때의 카탈로그 version */
  version: string
  bytes: number
  files: string[]
  downloadedAt: number
}

/**
 * v0.6.0 — 도시 다운로드 staging 기록(실패·중단 시 고아 번들 정리 판단용).
 * v0.6.3 — 세대별 staging: `id` 는 세대별 staging id(`<논리 id>#stg-<n>`), `logicalId` 는 확정 팩의 논리 id,
 * `operationId` 는 작업 세대 번호다. 확정 팩(`meta`)은 확정(commit) 전까지 그대로 보존된다.
 */
export interface StagingRecord {
  id: string
  logicalId?: string
  operationId?: number
  startedAt: number
  bytes: number
  files: number
}

/** v0.6.3 — 세대별 staging 교체 작업 손잡이. `operationId` 로 같은 id 의 이전 작업과 구분한다. */
export interface ReplacementHandle {
  /** 확정 팩의 논리 id (도시 id · `local-pin:*`) */
  id: string
  /** 이번 작업 세대만의 staging 팩 id (`<id>#stg-<n>`) */
  stagingId: string
  /** 작업 세대 번호 — 늦은 abort·쓰기가 새 작업을 건드리지 못하게 한다 */
  operationId: number
}

/** 세대 staging id 의 구분 표식 */
export const STAGING_ID_MARK = '#stg-'
export function isStagingPackId(id: string): boolean {
  return typeof id === 'string' && id.includes(STAGING_ID_MARK)
}

let replacementSeq = 0
function nextReplacementId(id: string): { stagingId: string; operationId: number } {
  replacementSeq += 1
  return { stagingId: `${id}${STAGING_ID_MARK}${replacementSeq}`, operationId: replacementSeq }
}

/** 이 시간(1시간)을 넘긴 staging 은 앱이 중간에 종료된 것으로 보고 정리한다 */
export const STAGING_STALE_MS = 60 * 60 * 1000

export interface OfflineRoadPackStore {
  readonly maxBytes: number
  readonly kind: 'indexeddb' | 'memory'
  /** IndexedDB 접근 불가로 메모리 전용으로 강등됐는가 */
  readonly isDegraded?: boolean
  getMeta(id: string): Promise<StoredRoadPackMeta | null>
  listMeta(): Promise<StoredRoadPackMeta[]>
  putBundle(id: string, file: string, bytes: Uint8Array): Promise<void>
  getBundle(id: string, file: string): Promise<Uint8Array | null>
  putMeta(meta: StoredRoadPackMeta): Promise<void>
  deletePack(id: string): Promise<void>
  /**
   * v0.6.3 — 세대별 staging 시작: 기존 확정 팩(번들·메타)은 **그대로 두고** 이번 세대의 staging 만 연다.
   * `beginPack` 처럼 먼저 지우지 않으므로, 이어지는 저장이 실패·취소·용량 초과로 끝나도 기존 팩이 남는다.
   */
  beginReplacement(id: string, now?: number): Promise<ReplacementHandle>
  /** v0.6.3 — 이번 세대의 staging 에 번들 저장(세대가 바뀌었으면 거부) */
  putReplacementBundle(handle: ReplacementHandle, file: string, bytes: Uint8Array): Promise<void>
  /** v0.6.3 — 이번 세대 staging 을 확정 팩으로 원자적 승격(이전 확정 번들 정리 + 새 번들 이동 + 메타 갱신) */
  commitReplacement(handle: ReplacementHandle, meta: StoredRoadPackMeta): Promise<void>
  /** v0.6.3 — 이번 세대의 staging 만 정리 — 기존 확정 팩은 절대 건드리지 않는다 */
  abortReplacement(handle: ReplacementHandle): Promise<void>
  /** v0.6.0 — 메타 없는 고아 번들·오래된 staging 정리 → 비운 바이트 */
  cleanupOrphans?(now?: number): Promise<number>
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

function packKey(id: string, file: string): string {
  return `${id}|${file}`
}

/** 메모리 오프라인 도로 팩 저장소(테스트·미지원 시) — 카운터 기반 용량 추적·staging */
export class MemoryOfflineRoadPackStore implements OfflineRoadPackStore {
  readonly kind = 'memory' as const
  readonly maxBytes: number
  private blobs = new Map<string, Uint8Array>()
  private sizes = new Map<string, number>()
  private meta = new Map<string, StoredRoadPackMeta>()
  private staging = new Map<string, StagingRecord>()
  private activeOps = new Map<string, number>()
  private used = 0

  constructor(maxBytes = OFFLINE_ROADS_MAX_BYTES) {
    this.maxBytes = maxBytes
  }

  async getMeta(id: string): Promise<StoredRoadPackMeta | null> {
    return this.meta.get(id) ?? null
  }

  async listMeta(): Promise<StoredRoadPackMeta[]> {
    return [...this.meta.values()].sort((a, b) => b.downloadedAt - a.downloadedAt)
  }

  async putBundle(id: string, file: string, bytes: Uint8Array): Promise<void> {
    const k = packKey(id, file)
    if (isStagingPackId(id) && !this.staging.has(id)) throw new Error('staging is not active')
    const prev = this.sizes.get(k) ?? 0
    // v0.6.3 — 세대 staging 은 기존 확정 팩과 동시에 존재한다(용량은 둘 다 합산).
    // 동시 보관 공간이 부족하면 저장을 거절하고 기존 팩은 그대로 둔다.
    if (this.used - prev + bytes.byteLength > this.maxBytes) throw new OfflineStorageFullError()
    this.blobs.set(k, bytes.slice())
    this.sizes.set(k, bytes.byteLength)
    this.used = this.used - prev + bytes.byteLength
    const st = this.staging.get(id)
    if (st) {
      st.bytes = st.bytes - prev + bytes.byteLength
      if (!prev) st.files += 1
    }
  }

  async getBundle(id: string, file: string): Promise<Uint8Array | null> {
    return this.blobs.get(packKey(id, file)) ?? null
  }

  async putMeta(meta: StoredRoadPackMeta): Promise<void> {
    this.meta.set(meta.id, { ...meta, files: [...meta.files] })
    this.staging.delete(meta.id)
  }

  private removeBundles(id: string): number {
    let freed = 0
    for (const k of [...this.blobs.keys()]) {
      if (!k.startsWith(`${id}|`)) continue
      freed += this.sizes.get(k) ?? 0
      this.blobs.delete(k)
      this.sizes.delete(k)
    }
    this.used -= freed
    return freed
  }

  /** v0.6.3 — 세대별 staging 시작: 이전 확정 팩·메타는 그대로 보존한다 */
  async beginReplacement(id: string, nowMs: number = Date.now()): Promise<ReplacementHandle> {
    const { stagingId, operationId } = nextReplacementId(id)
    // 같은 논리 id 의 이전 미완료 staging 세대만 정리한다(확정 팩은 그대로)
    for (const [sid, rec] of [...this.staging.entries()]) {
      if (sid === stagingId) continue
      if (rec.logicalId === id) {
        this.removeBundles(sid)
        this.staging.delete(sid)
      }
    }
    this.staging.set(stagingId, { id: stagingId, logicalId: id, operationId, startedAt: nowMs, bytes: 0, files: 0 })
    this.activeOps.set(id, operationId)
    return { id, stagingId, operationId }
  }

  async putReplacementBundle(handle: ReplacementHandle, file: string, bytes: Uint8Array): Promise<void> {
    if (this.activeOps.get(handle.id) !== handle.operationId) throw new Error('replacement is no longer active')
    await this.putBundle(handle.stagingId, file, bytes)
  }

  async commitReplacement(handle: ReplacementHandle, meta: StoredRoadPackMeta): Promise<void> {
    if (this.activeOps.get(handle.id) !== handle.operationId) throw new Error('replacement is no longer active')
    // 모든 staged 번들이 있는지 먼저 확인한다
    let newBytes = 0
    const staged: Array<{ file: string; data: Uint8Array }> = []
    for (const file of meta.files) {
      const data = this.blobs.get(packKey(handle.stagingId, file))
      if (!data) throw new Error('missing staged bundle')
      staged.push({ file, data })
      newBytes += data.byteLength
    }
    // 이전 확정 팩 번들 정리 → 새 번들을 논리 id 로 이동(총 용량은 staging 이 이미 포함)
    this.removeBundles(handle.id)
    for (const { file, data } of staged) {
      const src = packKey(handle.stagingId, file)
      this.blobs.delete(src)
      this.sizes.delete(src)
      const dst = packKey(handle.id, file)
      this.blobs.set(dst, data)
      this.sizes.set(dst, data.byteLength)
    }
    this.meta.set(handle.id, { ...meta, id: handle.id, files: [...meta.files], bytes: newBytes })
    this.staging.delete(handle.stagingId)
    this.staging.delete(handle.id)
    this.activeOps.delete(handle.id)
  }

  async abortReplacement(handle: ReplacementHandle): Promise<void> {
    // 이번 작업 세대의 staging 만 지운다 — 확정 팩(논리 id)은 절대 건드리지 않는다
    this.removeBundles(handle.stagingId)
    this.staging.delete(handle.stagingId)
    if (this.activeOps.get(handle.id) === handle.operationId) this.activeOps.delete(handle.id)
  }

  async deletePack(id: string): Promise<void> {
    this.removeBundles(id)
    this.meta.delete(id)
    this.staging.delete(id)
    for (const [sid, rec] of [...this.staging.entries()]) {
      if (rec.logicalId === id) {
        this.removeBundles(sid)
        this.staging.delete(sid)
      }
    }
    this.activeOps.delete(id)
  }

  async cleanupOrphans(nowMs: number = Date.now()): Promise<number> {
    const idsWithBundles = new Set([...this.blobs.keys()].map((k) => k.slice(0, k.indexOf('|'))))
    const stale = [...this.staging.values()].filter((s) => nowMs - s.startedAt > STAGING_STALE_MS).map((s) => s.id)
    let freed = 0
    for (const id of idsWithBundles) {
      const liveStaging = this.staging.has(id) && !stale.includes(id)
      if (!this.meta.has(id) && !liveStaging) freed += this.removeBundles(id)
    }
    for (const id of stale) {
      if (!this.meta.has(id)) freed += this.removeBundles(id)
      this.staging.delete(id)
    }
    return freed
  }

  async bytesUsed(): Promise<number> {
    return this.used
  }

  close(): void {
    /* nothing to close */
  }
}

interface OfflineBlobRecord {
  k: string
  id: string
  file: string
  size: number
  bytes: ArrayBuffer | Uint8Array
}

interface BundleMetaRecord {
  k: string
  id: string
  file: string
  size: number
}

interface OfflineStatsRecord {
  k: string
  bytesUsed: number
  packBytes: Record<string, number>
}

const OFF_STORE_BLOBS = 'blobs'
const OFF_STORE_META = 'meta'
const OFF_STORE_BUNDLE_META = 'bundle_meta'
const OFF_STORE_STAGING = 'staging'
const OFF_STORE_STATS = 'stats'
const OFF_INDEX_BY_PACK = 'by_pack'
const OFF_STATS_KEY = 'total'

function emptyOfflineStats(): OfflineStatsRecord {
  return { k: OFF_STATS_KEY, bytesUsed: 0, packBytes: {} }
}

/** `by_pack` 인덱스에서 한 도시(id)의 번들 메타를 한 건씩 넘겨 주는 커서 래퍼 */
class BundleCursorWalker {
  private req: IDBRequest<IDBCursorWithValue | null> | null = null
  private current: IDBCursorWithValue | null = null
  private finished = false

  constructor(private idx: IDBIndex, private id: string) {}

  async first(): Promise<BundleMetaRecord | null> {
    if (this.finished) return null
    if (this.req === null) {
      this.req = this.idx.openCursor(idbKeyRange().only(this.id))
      const cur = await reqToPromise(this.req)
      this.current = cur
      if (!cur) this.finished = true
    }
    return this.value()
  }

  value(): BundleMetaRecord | null {
    return this.current ? (this.current.value as BundleMetaRecord) : null
  }

  async advance(): Promise<BundleMetaRecord | null> {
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

/**
 * 휴대폰 IndexedDB 오프라인 도로 팩 저장소 — DB `toilet-nav-offline-roads` v2
 * (`blobs` · `meta` · `bundle_meta`(+`by_pack` 인덱스) · `staging` · `stats`), 50 MiB 상한.
 *
 *  - v0.5.x 는 `putBundle` 마다 `blobs` 전체(최대 50 MiB)를 `getAll()` 하고 `bytes.slice()` 로 복사했다(BUG-05).
 *    v0.6.0 은 `stats` 카운터 한 건과 `bundle_meta` 한 건만 읽어 용량을 판정하고, 복사 없이 저장한다.
 *  - `deletePack`·`abortReplacement` 은 `by_pack` 인덱스 커서로 그 팩 id 의 번들만 지운다(전체 키 조회 없음).
 *  - v0.6.3 세대별 staging: `beginReplacement` → `putReplacementBundle` → `commitReplacement` / `abortReplacement`.
 *    확정 메타(`meta`)와 기존 번들은 commit 전까지 그대로 남고, `staging` 레코드는 세대별 staging id(`<id>#stg-<n>`)로 둔다.
 *  - v1 → v2 마이그레이션: onupgradeneeded 에서 `blobs` 커서를 돌며 `bundle_meta`·`stats` 를 구축한다(무손실).
 */
export class IndexedDbOfflineRoadPackStore implements OfflineRoadPackStore {
  readonly kind = 'indexeddb' as const
  readonly maxBytes: number
  private db: IDBDatabase | null = null
  private dbPromise: Promise<IDBDatabase> | null = null
  private activeOps = new Map<string, number>()

  constructor(private factory: IDBFactory, maxBytes = OFFLINE_ROADS_MAX_BYTES, private dbName: string = OFFLINE_ROADS_DB_NAME) {
    this.maxBytes = maxBytes
  }

  private open(): Promise<IDBDatabase> {
    if (this.db) return Promise.resolve(this.db)
    if (this.dbPromise) return this.dbPromise
    const p = new Promise<IDBDatabase>((resolve, reject) => {
      let req: IDBOpenDBRequest
      try {
        req = this.factory.open(this.dbName, OFFLINE_ROADS_DB_VERSION)
      } catch (e) {
        reject(e)
        return
      }
      req.onupgradeneeded = () => this.upgrade(req)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('indexeddb open failed'))
      req.onblocked = () => reject(new Error('indexeddb open blocked'))
    }).then((db) => {
      this.db = db
      try {
        db.onversionchange = () => {
          db.close()
          this.db = null
          this.dbPromise = null
        }
      } catch {
        /* ignore */
      }
      return db
    })
    this.dbPromise = p
    p.catch(() => {
      this.dbPromise = null
    })
    return p
  }

  private upgrade(req: IDBOpenDBRequest): void {
    const db = req.result
    const tx = req.transaction
    if (!db.objectStoreNames.contains(OFF_STORE_BLOBS)) db.createObjectStore(OFF_STORE_BLOBS, { keyPath: 'k' })
    const blobs = tx!.objectStore(OFF_STORE_BLOBS)
    if (!db.objectStoreNames.contains(OFF_STORE_META)) db.createObjectStore(OFF_STORE_META, { keyPath: 'id' })
    if (!db.objectStoreNames.contains(OFF_STORE_BUNDLE_META)) db.createObjectStore(OFF_STORE_BUNDLE_META, { keyPath: 'k' })
    const bundleMeta = tx!.objectStore(OFF_STORE_BUNDLE_META)
    if (!bundleMeta.indexNames.contains(OFF_INDEX_BY_PACK)) bundleMeta.createIndex(OFF_INDEX_BY_PACK, 'id')
    if (!db.objectStoreNames.contains(OFF_STORE_STAGING)) db.createObjectStore(OFF_STORE_STAGING, { keyPath: 'id' })
    if (!db.objectStoreNames.contains(OFF_STORE_STATS)) db.createObjectStore(OFF_STORE_STATS, { keyPath: 'k' })
    const stats = tx!.objectStore(OFF_STORE_STATS)
    // v1 blobs 커서 → bundle_meta · stats 구축 (한 건씩, 전체 getAll 없음)
    const acc = emptyOfflineStats()
    const cursorReq = blobs.openCursor()
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result
      if (cur) {
        const r = cur.value as OfflineBlobRecord
        if (r && typeof r.k === 'string' && typeof r.size === 'number') {
          bundleMeta.put({ k: r.k, id: r.id, file: r.file, size: r.size } satisfies BundleMetaRecord)
          acc.bytesUsed += r.size
          acc.packBytes[r.id] = (acc.packBytes[r.id] ?? 0) + r.size
        }
        cur.continue()
      } else {
        stats.put(acc)
      }
    }
  }

  private async ensureStats(db: IDBDatabase): Promise<OfflineStatsRecord> {
    const tx = db.transaction(OFF_STORE_STATS, 'readonly')
    const rec = (await reqToPromise(tx.objectStore(OFF_STORE_STATS).get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined
    if (rec && Number.isFinite(rec.bytesUsed) && rec.packBytes && typeof rec.packBytes === 'object') return rec
    return this.rebuildStats(db)
  }

  private async rebuildStats(db: IDBDatabase): Promise<OfflineStatsRecord> {
    const acc = emptyOfflineStats()
    const rtx = db.transaction(OFF_STORE_BUNDLE_META, 'readonly')
    const req = rtx.objectStore(OFF_STORE_BUNDLE_META).openCursor()
    await new Promise<void>((resolve, reject) => {
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) {
          resolve()
          return
        }
        const r = cur.value as BundleMetaRecord
        acc.bytesUsed += r.size || 0
        acc.packBytes[r.id] = (acc.packBytes[r.id] ?? 0) + (r.size || 0)
        cur.continue()
      }
    })
    const wtx = db.transaction(OFF_STORE_STATS, 'readwrite')
    wtx.objectStore(OFF_STORE_STATS).put(acc)
    await txDone(wtx)
    return acc
  }

  /** 한 도시(id)의 번들 전부를 by_pack 인덱스 커서로 지우고 stats 를 줄인다 — tx 안에서 호출 */
  private async purgeBundlesInTx(tx: IDBTransaction, id: string, stats: OfflineStatsRecord | undefined): Promise<number> {
    const blobs = tx.objectStore(OFF_STORE_BLOBS)
    const bundleMeta = tx.objectStore(OFF_STORE_BUNDLE_META)
    const walker = new BundleCursorWalker(bundleMeta.index(OFF_INDEX_BY_PACK), id)
    let freed = 0
    let rec = await walker.first()
    while (rec) {
      blobs.delete(rec.k)
      bundleMeta.delete(rec.k)
      freed += rec.size
      rec = await walker.advance()
    }
    if (stats && freed > 0) {
      stats.bytesUsed = Math.max(0, stats.bytesUsed - freed)
      stats.packBytes[id] = Math.max(0, (stats.packBytes[id] ?? 0) - freed)
    }
    return freed
  }

  async getMeta(id: string): Promise<StoredRoadPackMeta | null> {
    const db = await this.open()
    const tx = db.transaction(OFF_STORE_META, 'readonly')
    const rec = (await reqToPromise(tx.objectStore(OFF_STORE_META).get(id))) as StoredRoadPackMeta | undefined
    return rec ?? null
  }

  async listMeta(): Promise<StoredRoadPackMeta[]> {
    const db = await this.open()
    const tx = db.transaction(OFF_STORE_META, 'readonly')
    const all = (await reqToPromise(tx.objectStore(OFF_STORE_META).getAll())) as StoredRoadPackMeta[]
    return all.slice().sort((a, b) => b.downloadedAt - a.downloadedAt)
  }

  async putBundle(id: string, file: string, bytes: Uint8Array): Promise<void> {
    const db = await this.open()
    const st0 = await this.ensureStats(db)
    const k = packKey(id, file)
    const incoming = bytes.byteLength
    const tx = db.transaction([OFF_STORE_BLOBS, OFF_STORE_BUNDLE_META, OFF_STORE_STAGING, OFF_STORE_STATS], 'readwrite')
    const blobs = tx.objectStore(OFF_STORE_BLOBS)
    const bundleMeta = tx.objectStore(OFF_STORE_BUNDLE_META)
    const stagingStore = tx.objectStore(OFF_STORE_STAGING)
    const statsStore = tx.objectStore(OFF_STORE_STATS)
    // v0.6.3 — 세대 staging 은 살아 있는 staging 기록이 있을 때만 쓴다(취소·대체 뒤 늦은 쓰기 거부 — NEW-01)
    const stg = (await reqToPromise(stagingStore.get(id))) as StagingRecord | undefined
    if (isStagingPackId(id) && !stg) throw new Error('staging is not active')
    const prev = (await reqToPromise(bundleMeta.get(k))) as BundleMetaRecord | undefined
    const prevSize = prev ? prev.size : 0
    const st = ((await reqToPromise(statsStore.get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined) ?? {
      ...st0,
      packBytes: { ...st0.packBytes },
    }
    // v0.6.3 — staging 은 기존 확정 팩과 동시에 보관된다. 둘 다 합친 용량이 상한을 넘으면 거절(기존 유지).
    if (st.bytesUsed - prevSize + incoming > this.maxBytes) {
      try {
        tx.abort()
      } catch {
        /* ignore */
      }
      throw new OfflineStorageFullError()
    }
    st.packBytes = { ...st.packBytes }
    st.bytesUsed = st.bytesUsed - prevSize + incoming
    st.packBytes[id] = Math.max(0, (st.packBytes[id] ?? 0) - prevSize) + incoming
    const rec: OfflineBlobRecord = { k, id, file, size: incoming, bytes }
    blobs.put(rec)
    bundleMeta.put({ k, id, file, size: incoming } satisfies BundleMetaRecord)
    if (stg) {
      stagingStore.put({
        ...stg,
        bytes: Math.max(0, stg.bytes - prevSize) + incoming,
        files: prev ? stg.files : stg.files + 1,
      } satisfies StagingRecord)
    }
    statsStore.put(st)
    await txDone(tx)
  }

  async getBundle(id: string, file: string): Promise<Uint8Array | null> {
    const db = await this.open()
    const tx = db.transaction(OFF_STORE_BLOBS, 'readonly')
    const rec = (await reqToPromise(tx.objectStore(OFF_STORE_BLOBS).get(packKey(id, file)))) as OfflineBlobRecord | undefined
    return rec ? new Uint8Array(rec.bytes as ArrayBuffer) : null
  }

  async putMeta(meta: StoredRoadPackMeta): Promise<void> {
    const db = await this.open()
    const tx = db.transaction([OFF_STORE_META, OFF_STORE_STAGING], 'readwrite')
    tx.objectStore(OFF_STORE_META).put({ ...meta, files: [...meta.files] })
    tx.objectStore(OFF_STORE_STAGING).delete(meta.id)
    await txDone(tx)
  }

  /**
   * v0.6.3 — 세대별 staging 시작: 기존 확정 팩(번들·메타)은 **그대로 두고** 이번 세대의 staging 만 연다.
   * 같은 논리 id 의 이전 미완료 staging 세대는 정리하되, 확정 팩과 메타는 건드리지 않는다.
   */
  async beginReplacement(id: string, nowMs: number = Date.now()): Promise<ReplacementHandle> {
    const db = await this.open()
    await this.ensureStats(db)
    const { stagingId, operationId } = nextReplacementId(id)
    const tx = db.transaction(
      [OFF_STORE_BLOBS, OFF_STORE_BUNDLE_META, OFF_STORE_META, OFF_STORE_STAGING, OFF_STORE_STATS],
      'readwrite',
    )
    const stagingStore = tx.objectStore(OFF_STORE_STAGING)
    const statsStore = tx.objectStore(OFF_STORE_STATS)
    const st = (await reqToPromise(statsStore.get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined
    const stagings = (await reqToPromise(stagingStore.getAll())) as StagingRecord[]
    for (const old of stagings) {
      if (old.id === stagingId) continue
      if (old.logicalId === id) {
        await this.purgeBundlesInTx(tx, old.id, st)
        stagingStore.delete(old.id)
      }
    }
    stagingStore.put({ id: stagingId, logicalId: id, operationId, startedAt: nowMs, bytes: 0, files: 0 } satisfies StagingRecord)
    if (st) statsStore.put(st)
    await txDone(tx)
    this.activeOps.set(id, operationId)
    return { id, stagingId, operationId }
  }

  async putReplacementBundle(handle: ReplacementHandle, file: string, bytes: Uint8Array): Promise<void> {
    if (this.activeOps.get(handle.id) !== handle.operationId) throw new Error('replacement is no longer active')
    await this.putBundle(handle.stagingId, file, bytes)
  }

  async commitReplacement(handle: ReplacementHandle, meta: StoredRoadPackMeta): Promise<void> {
    if (this.activeOps.get(handle.id) !== handle.operationId) throw new Error('replacement is no longer active')
    const db = await this.open()
    await this.ensureStats(db)
    const tx = db.transaction(
      [OFF_STORE_BLOBS, OFF_STORE_BUNDLE_META, OFF_STORE_META, OFF_STORE_STAGING, OFF_STORE_STATS],
      'readwrite',
    )
    const blobs = tx.objectStore(OFF_STORE_BLOBS)
    const bundleMeta = tx.objectStore(OFF_STORE_BUNDLE_META)
    const metaStore = tx.objectStore(OFF_STORE_META)
    const stagingStore = tx.objectStore(OFF_STORE_STAGING)
    const statsStore = tx.objectStore(OFF_STORE_STATS)
    const st = (await reqToPromise(statsStore.get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined
    // 모든 staged 번들이 있는지 먼저 확인한다(원자성 — 중간 실패 시 확정 팩을 건드리지 않는다)
    const staged: OfflineBlobRecord[] = []
    for (const file of meta.files) {
      const rec = (await reqToPromise(blobs.get(packKey(handle.stagingId, file)))) as OfflineBlobRecord | undefined
      if (!rec) {
        try {
          tx.abort()
        } catch {
          /* ignore */
        }
        throw new Error('missing staged bundle')
      }
      staged.push(rec)
    }
    // 이전 확정 팩 번들 정리 → 새 번들을 논리 id 로 이동(원자적 한 트랜잭션)
    await this.purgeBundlesInTx(tx, handle.id, st)
    let newBytes = 0
    for (const rec of staged) {
      const srcKey = rec.k
      const dstKey = packKey(handle.id, rec.file)
      blobs.put({ k: dstKey, id: handle.id, file: rec.file, size: rec.size, bytes: rec.bytes } satisfies OfflineBlobRecord)
      bundleMeta.put({ k: dstKey, id: handle.id, file: rec.file, size: rec.size } satisfies BundleMetaRecord)
      blobs.delete(srcKey)
      bundleMeta.delete(srcKey)
      newBytes += rec.size
    }
    if (st) {
      st.packBytes = { ...st.packBytes }
      delete st.packBytes[handle.stagingId]
      st.packBytes[handle.id] = newBytes
      st.bytesUsed = Math.max(0, st.bytesUsed)
      statsStore.put(st)
    }
    metaStore.put({ ...meta, id: handle.id, files: [...meta.files], bytes: newBytes })
    stagingStore.delete(handle.stagingId)
    stagingStore.delete(handle.id)
    await txDone(tx)
    this.activeOps.delete(handle.id)
  }

  async abortReplacement(handle: ReplacementHandle): Promise<void> {
    // 이번 작업 세대의 staging 만 지운다 — 확정 팩(논리 id)은 절대 건드리지 않는다
    const db = await this.open()
    await this.ensureStats(db)
    const tx = db.transaction(
      [OFF_STORE_BLOBS, OFF_STORE_BUNDLE_META, OFF_STORE_STAGING, OFF_STORE_STATS],
      'readwrite',
    )
    const stagingStore = tx.objectStore(OFF_STORE_STAGING)
    const statsStore = tx.objectStore(OFF_STORE_STATS)
    const st = (await reqToPromise(statsStore.get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined
    await this.purgeBundlesInTx(tx, handle.stagingId, st)
    stagingStore.delete(handle.stagingId)
    if (st) statsStore.put(st)
    await txDone(tx)
    if (this.activeOps.get(handle.id) === handle.operationId) this.activeOps.delete(handle.id)
  }

  async deletePack(id: string): Promise<void> {
    const db = await this.open()
    await this.ensureStats(db)
    const tx = db.transaction(
      [OFF_STORE_BLOBS, OFF_STORE_BUNDLE_META, OFF_STORE_META, OFF_STORE_STAGING, OFF_STORE_STATS],
      'readwrite',
    )
    const statsStore = tx.objectStore(OFF_STORE_STATS)
    const st = (await reqToPromise(statsStore.get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined
    await this.purgeBundlesInTx(tx, id, st)
    tx.objectStore(OFF_STORE_META).delete(id)
    tx.objectStore(OFF_STORE_STAGING).delete(id)
    // 같은 논리 id 의 미완료 staging 세대도 함께 정리
    const stagings = (await reqToPromise(tx.objectStore(OFF_STORE_STAGING).getAll())) as StagingRecord[]
    for (const old of stagings) {
      if (old.id === id) continue
      if (old.logicalId === id) {
        await this.purgeBundlesInTx(tx, old.id, st)
        tx.objectStore(OFF_STORE_STAGING).delete(old.id)
      }
    }
    if (st) statsStore.put(st)
    await txDone(tx)
    this.activeOps.delete(id)
  }

  /**
   * v0.6.0 — 메타 없는 고아 번들(중간 종료·중단 잔여)과 1시간 넘은 staging 정리.
   * 정리한 바이트 합을 돌려준다. 읽기는 메타 스토어만(blobs 는 지울 때 키로만 접근).
   */
  async cleanupOrphans(nowMs: number = Date.now()): Promise<number> {
    const db = await this.open()
    await this.ensureStats(db)
    const rtx = db.transaction([OFF_STORE_META, OFF_STORE_STAGING, OFF_STORE_BUNDLE_META], 'readonly')
    const metas = (await reqToPromise(rtx.objectStore(OFF_STORE_META).getAll())) as StoredRoadPackMeta[]
    const stagings = (await reqToPromise(rtx.objectStore(OFF_STORE_STAGING).getAll())) as StagingRecord[]
    const bundleMetas = (await reqToPromise(rtx.objectStore(OFF_STORE_BUNDLE_META).getAll())) as BundleMetaRecord[]
    const committed = new Set(metas.map((m) => m.id))
    const staleStaging = stagings.filter((s) => nowMs - s.startedAt > STAGING_STALE_MS).map((s) => s.id)
    const liveStaging = new Set(stagings.filter((s) => nowMs - s.startedAt <= STAGING_STALE_MS).map((s) => s.id))
    const idsWithBundles = new Set(bundleMetas.map((b) => b.id))
    const drop = new Set<string>()
    for (const id of idsWithBundles) if (!committed.has(id) && !liveStaging.has(id)) drop.add(id)
    for (const id of staleStaging) if (!committed.has(id)) drop.add(id)
    if (drop.size === 0) {
      // 번들 없는 오래된 staging 표시만 지운다
      if (staleStaging.length > 0) {
        const tx = db.transaction(OFF_STORE_STAGING, 'readwrite')
        for (const id of staleStaging) tx.objectStore(OFF_STORE_STAGING).delete(id)
        await txDone(tx)
      }
      return 0
    }
    const tx = db.transaction(
      [OFF_STORE_BLOBS, OFF_STORE_BUNDLE_META, OFF_STORE_STAGING, OFF_STORE_STATS],
      'readwrite',
    )
    const statsStore = tx.objectStore(OFF_STORE_STATS)
    const st = (await reqToPromise(statsStore.get(OFF_STATS_KEY))) as OfflineStatsRecord | undefined
    let freed = 0
    for (const id of drop) freed += await this.purgeBundlesInTx(tx, id, st)
    for (const id of staleStaging) tx.objectStore(OFF_STORE_STAGING).delete(id)
    if (st) statsStore.put(st)
    await txDone(tx)
    return freed
  }

  async bytesUsed(): Promise<number> {
    const db = await this.open()
    return (await this.ensureStats(db)).bytesUsed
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
 * v0.6.0 — IndexedDB 접근 불가·손상 시 메모리 저장소로 내려 실행하는 강등 래퍼.
 * 용량 부족(OfflineStorageFullError·QuotaExceededError)은 강등하지 않고 그대로 알린다(저장 공간 부족 안내).
 * v0.6.3 — (1) 비쿼터 오류는 **한 번 제한 재시도**한 뒤에만 강등한다(일시 오류 보호).
 *           (2) 강등 상태(`isDegraded`·`kind === 'memory'`)는 UI 가 경고 배너로 알린다(무고지 강등 금지).
 *           (3) 세대별 staging 교체는 폴백 저장소에서도 이어 쓸 수 있게 작업 세대별 손잡이를 옮긴다.
 */
export class ResilientOfflineRoadPackStore implements OfflineRoadPackStore {
  readonly maxBytes: number
  private degraded = false
  private fallbackHandles = new Map<number, ReplacementHandle>()
  get isDegraded(): boolean {
    return this.degraded
  }
  get kind(): 'indexeddb' | 'memory' {
    return this.degraded ? 'memory' : 'indexeddb'
  }

  constructor(private primary: OfflineRoadPackStore, private fallback: OfflineRoadPackStore) {
    this.maxBytes = primary.maxBytes
  }

  private async run<T>(op: (s: OfflineRoadPackStore, onPrimary: boolean) => Promise<T>): Promise<T> {
    if (!this.degraded) {
      try {
        return await op(this.primary, true)
      } catch (e) {
        if (isStorageFullError(e)) throw e
        // 일시 오류 제한 재시도 — 한 번 더 시도하고, 그래도 실패하면 그때만 메모리로 강등한다
        try {
          return await op(this.primary, true)
        } catch (e2) {
          if (isStorageFullError(e2)) throw e2
          this.degraded = true
          try {
            this.primary.close?.()
          } catch {
            /* ignore */
          }
        }
      }
    }
    return op(this.fallback, false)
  }

  private async fallbackHandleFor(handle: ReplacementHandle): Promise<ReplacementHandle> {
    let h = this.fallbackHandles.get(handle.operationId)
    if (!h) {
      h = await this.fallback.beginReplacement(handle.id)
      this.fallbackHandles.set(handle.operationId, h)
    }
    return h
  }

  getMeta(id: string): Promise<StoredRoadPackMeta | null> {
    return this.run((s) => s.getMeta(id))
  }
  listMeta(): Promise<StoredRoadPackMeta[]> {
    return this.run((s) => s.listMeta())
  }
  putBundle(id: string, file: string, bytes: Uint8Array): Promise<void> {
    return this.run((s) => s.putBundle(id, file, bytes))
  }
  getBundle(id: string, file: string): Promise<Uint8Array | null> {
    return this.run((s) => s.getBundle(id, file))
  }
  putMeta(meta: StoredRoadPackMeta): Promise<void> {
    return this.run((s) => s.putMeta(meta))
  }
  deletePack(id: string): Promise<void> {
    return this.run((s) => s.deletePack(id))
  }
  beginReplacement(id: string, now?: number): Promise<ReplacementHandle> {
    return this.run((s) => s.beginReplacement(id, now))
  }
  putReplacementBundle(handle: ReplacementHandle, file: string, bytes: Uint8Array): Promise<void> {
    return this.run(async (s, onPrimary) => {
      const h = onPrimary ? handle : await this.fallbackHandleFor(handle)
      return s.putReplacementBundle(h, file, bytes)
    })
  }
  commitReplacement(handle: ReplacementHandle, meta: StoredRoadPackMeta): Promise<void> {
    return this.run(async (s, onPrimary) => {
      const h = onPrimary ? handle : (this.fallbackHandles.get(handle.operationId) ?? (await this.fallbackHandleFor(handle)))
      await s.commitReplacement(h, meta)
      this.fallbackHandles.delete(handle.operationId)
    })
  }
  abortReplacement(handle: ReplacementHandle): Promise<void> {
    return this.run(async (s, onPrimary) => {
      const h = onPrimary ? handle : this.fallbackHandles.get(handle.operationId)
      if (!h) return
      await s.abortReplacement(h)
      this.fallbackHandles.delete(handle.operationId)
    })
  }
  cleanupOrphans(now?: number): Promise<number> {
    return this.run((s) => (s.cleanupOrphans ? s.cleanupOrphans(now) : Promise.resolve(0)))
  }
  bytesUsed(): Promise<number> {
    return this.run((s) => s.bytesUsed())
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

/** 브라우저면 IndexedDB(별도 DB · 메모리 강등), 없으면 메모리 저장소 */
export function createOfflineRoadPackStore(
  opts: { indexedDB?: IDBFactory | null; maxBytes?: number; dbName?: string } = {},
): OfflineRoadPackStore {
  const maxBytes = opts.maxBytes ?? OFFLINE_ROADS_MAX_BYTES
  const idb = opts.indexedDB !== undefined ? opts.indexedDB : (typeof indexedDB !== 'undefined' ? indexedDB : null)
  if (idb) {
    return new ResilientOfflineRoadPackStore(
      new IndexedDbOfflineRoadPackStore(idb, maxBytes, opts.dbName ?? OFFLINE_ROADS_DB_NAME),
      new MemoryOfflineRoadPackStore(maxBytes),
    )
  }
  return new MemoryOfflineRoadPackStore(maxBytes)
}
