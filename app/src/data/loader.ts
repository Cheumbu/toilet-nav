/**
 * 데이터 로더 — 레이어 분리(odbl + public-seoul) 각각 fetch → 메모리에서만 표시 묶음.
 *  - v0.5.0: 위치 → **글로벌 공간 인덱스**(`odbl/geoindex.<sha12>.json.gz`, 0.25° 셀 → 팩 목록)로
 *    주변 실제 팩을 고른다(국경이면 여러 나라 팩을 함께). 국가 bbox 판정(region-bboxes)은 제거.
 *  - 레이어 manifest(라이선스·버전) → (서울 레이어만 지역 인덱스) → 주변 팩(bb 거리순) → gzip JSON
 *  - GitHub Pages 우선 → jsDelivr 폴백(단순 GET), 실패 시 같은 경로의 캐시(IndexedDB) 사용
 *  - 콘텐츠 해시 파일명(`<packid>.<sha12>.json.gz`, `geoindex.<sha12>.json.gz`)은 **캐시 우선**,
 *    그 밖(manifest·지역 index)은 네트워크 우선 + 캐시 폴백
 *  - 같은 파일 동시 요청은 하나로 합치고(in-flight), 세션 동안 manifest·geoindex JSON 은 메모리에 유지
 *  - 받은 팩·인덱스 바이트의 SHA-256 앞 12자리가 파일명과 다르면 버린다(가능할 때)
 *  - 한국이면 서울 레이어(public-seoul)를 선택 레이어로 추가 로드 — 실패해도 앱은 정상(odbl 만으로 동작).
 *    해외에서는 서울 레이어를 요청하지 않는다(0회).
 *  - 반경 안에 팩이 없으면 자동으로 먼 팩을 받지 않는다(장거리 자동 추천 금지) — 빈 목록을 돌려준다.
 *  - 간선 roads 약도 공급 우선순위(v0.5.2 `loadRoadLinesAround`):
 *      1) 한국 `roads/kr`  2) 휴대폰 IndexedDB 저장 오프라인 도로 팩(`roads/regions/`, 별도 스토어 50 MiB)
 *      3) OpenFreeMap 실시간 z13(자동 받기 ON 일 때만 · 일반 20 MiB LRU 캐시 재사용)  4) null(점 약도 폴백)
 */
import {
  BUNDLE_DECODE_WEIGHT_FACTOR,
  BUNDLE_MEMO_MAX_BYTES,
  BUNDLE_MEMO_MAX_ENTRIES,
  DATA_SOURCES,
  GEOINDEX_DEFAULT_FILE,
  HOST_TIMEOUT_MS,
  LAYER_PATHS,
  MAP_POLICY,
  NEARBY_SEARCH_RADIUS_M,
  OFM_CACHE_LAYER,
  OFM_MAX_TILES,
  OFM_ROADS_ZOOM,
  OFM_TILE_CONCURRENCY,
  OFM_TILE_MEMO_MAX_ENTRIES,
  OFM_TILE_TEMPLATE_FALLBACK,
  OFM_TILEJSON_RETRY_MS,
  OFM_TILEJSON_URL,
  ROADS_KR_MANIFEST_PATH,
  ROADS_REGIONS_MANIFEST_PATH,
  ROADS_REGIONS_PATH_PREFIX,
  TOTAL_TIMEOUT_MS,
  type DataSource,
} from '../config.ts'
import { groupRuntimeDisplay, type DisplayFacility } from '../core/dedupe.ts'
import { haversineM, validLatLon } from '../core/geo.ts'
import { BoundedLru } from '../core/lru.ts'
import { decodePack, gunzipJson, type DecodedPack } from '../core/pack.ts'
import {
  bundleKeyForTile, linesAround, tileIndex, type RoadLine, type RoadsBundle, type RoadsManifest, type RoadsManifestBundle, type SketchDetailSource,
} from '../core/roads.ts'
import { createLayerCache, type CacheLayer, type LayerCacheStore } from './cache.ts'
import { parseGeoIndex, selectGeoPacks, type GeoIndex, type GeoPack } from './geoindex.ts'
import {
  DetailByteBudget,
  detailTileHasContent,
  emptyDetailLoadResult,
  mergeOfmDetailTiles,
  parseOfmDetailTile,
  type DetailLoadResult,
  type DetailTileCoverage,
  type DetailTileStatus,
  type OfmDetailTile,
} from './ofm-detail.ts'
import {
  OFM_DEFAULT_SPAN_M,
  clipRoadLinesToBbox,
  ofmTileUrl,
  parseOfmTransportation,
  sketchBbox,
  tilePointToLatLon,
  tilesForBbox,
  type OfmTile,
} from './ofm.ts'
import {
  bundlesForPoint,
  createOfflineRoadPackStore,
  findRoadsRegion,
  linesFromRegionBundles,
  parseRoadsRegionsManifest,
  storedPackUpToDate,
  type OfflineRoadPackStore,
  type RoadsRegionsManifest,
} from './roads-regions.ts'
import {
  LOCAL_PIN_CONCURRENCY,
  LOCAL_PIN_TILE_TIMEOUT_MS,
  isKoreaLatLon,
  loadLocalPinLines,
  saveLocalPin,
  type LocalPinMeta,
  type LocalPinProgress,
} from './local-pins.ts'
import { fetchBinaryWithFallback } from './sources.ts'
import type { Facility, LayerId, LayerManifest, PackFile, RegionIndex } from './types.ts'

/**
 * 한국(제주·울릉도·독도 포함) 판정 — 서울 레이어·간선 roads 약도 로드 여부 판단용.
 * v0.6.0: 단일 사각형 대신 `KR_BBOXES` 위도 띠 상자들로 판정한다(쓰시마·규슈·야마구치 오판 제거).
 * v0.6.2: 구현은 `local-pins.ts` 의 `isKoreaLatLon` 으로 옮겼다(폰 UI 가 같은 판정을 쓴다).
 */
export function isKorea(lat: number, lon: number): boolean {
  return isKoreaLatLon(lat, lon)
}

/** 디코드된 번들 메모리 사용량 추정(좌표 점 1개 ≈ 8B + 줄/타일 오버헤드) */
export function estimateBundleBytes(bundle: RoadsBundle): number {
  let n = 0
  const tiles = bundle?.tiles
  if (tiles && typeof tiles === 'object') {
    for (const lines of Object.values(tiles)) {
      if (!Array.isArray(lines)) continue
      for (const ln of lines) n += Array.isArray(ln) ? ln.length : 0
    }
  }
  return n * 8 + 512
}

function bboxDistanceM(lat: number, lon: number, bb: [number, number, number, number]): number {
  const clat = Math.min(Math.max(lat, bb[0]), bb[2])
  const clon = Math.min(Math.max(lon, bb[1]), bb[3])
  return haversineM(lat, lon, clat, clon)
}

/**
 * 지역 인덱스(서울 레이어 전용)에서 주변 팩 선택: bb 거리순 → radiusM 이내.
 * (ODbL 레이어는 글로벌 공간 인덱스 `selectGeoPacks` 로 고른다.)
 */
export function selectPacksForPoint(
  index: RegionIndex, lat: number, lon: number, radiusM = NEARBY_SEARCH_RADIUS_M, maxPacks = 6, fallbackNearest = false,
): PackFile[] {
  const withDist = index.packs.map((p) => ({ p, d: bboxDistanceM(lat, lon, p.bb) })).sort((a, b) => a.d - b.d)
  let chosen = withDist.filter((x) => x.d <= radiusM).map((x) => x.p)
  if (chosen.length === 0 && fallbackNearest && withDist.length > 0) chosen = [withDist[0].p]
  return chosen.slice(0, maxPacks)
}

/** 콘텐츠 해시가 파일명에 박힌 자산(팩·번들·geoindex) — 불변이므로 캐시 우선. */
export function isHashedAssetPath(path: string): boolean {
  return /\.[0-9a-f]{12}\.json\.gz$/.test(path)
}

export function hashPrefixFromPath(path: string): string | null {
  const m = path.match(/\.([0-9a-f]{12})\.json\.gz$/)
  return m ? m[1] : null
}

async function sha256HexPrefix(bytes: Uint8Array, len: number): Promise<string | null> {
  const subtle = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: Crypto }).crypto?.subtle : undefined
  if (!subtle) return null
  try {
    const digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource)
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, len)
  } catch {
    return null
  }
}

export interface LoaderOpts {
  sources?: DataSource[]
  cache?: LayerCacheStore
  fetchImpl?: typeof fetch
  decompress?: (bytes: Uint8Array) => Promise<unknown>
  hostTimeoutMs?: number
  totalTimeoutMs?: number
  /** v0.5.2 — 휴대폰 오프라인 도로 팩 저장소(없으면 메모리 저장소 — 저장된 팩 없음) */
  offlineStore?: OfflineRoadPackStore
  /** v0.5.2 — OpenFreeMap 실시간 타일용 fetch(없으면 fetchImpl/전역 fetch) */
  ofmFetchImpl?: typeof fetch
  /** v0.5.2 — 테스트용 TileJSON URL·템플릿 고정(없으면 `OFM_TILEJSON_URL` → 실측 템플릿) */
  ofmTileJsonUrl?: string
  ofmTemplate?: string
  /** v0.6.0 — 한국 roads/kr 번들 디코드 LRU 상한(기본 12개 · 8 MiB) */
  bundleMemoMaxEntries?: number
  bundleMemoMaxBytes?: number
  /** v0.6.0 — OpenFreeMap 타일 디코드 LRU 상한(기본 48개) */
  ofmTileMemoMax?: number
  now?: () => number
}

/** v0.5.2 — `loadRoadLinesAround` 선택 인자 */
export interface RoadLinesOpts {
  /** 약도 폭(m) — 실시간 z13 타일 bbox 계산용(기본 최대 약도 폭 1000 m) */
  spanM?: number
  /** 취소 신호(화면 이동·새 위치 요청) */
  signal?: AbortSignal
  /** false → OpenFreeMap 실시간 요청 생략(저장된 오프라인 팩만, 없으면 점 약도) */
  autoLive?: boolean
}

export interface FacilitiesAroundResult {
  facilities: DisplayFacility[]
  /** 대표 지역 — 불러온 시설 중 가장 가까운 시설의 팩 지역(없으면 null) */
  region: string | null
  /** 고른 팩들의 지역 코드(국경이면 여러 나라) — 거리순·중복 제거 */
  regions: string[]
  layersLoaded: LayerId[]
  sourcesUsed: string[]
  errors: string[]
}

export class ToiletDataLoader {
  private sources: DataSource[]
  private cache: LayerCacheStore
  private fetchImpl?: typeof fetch
  private decompress: (bytes: Uint8Array) => Promise<unknown>
  private hostTimeoutMs?: number
  private totalTimeoutMs?: number
  private inflight = new Map<string, Promise<{ bytes: Uint8Array; sourceId: string }>>()
  private jsonMemo = new Map<string, unknown>()
  private geoIndex: GeoIndex | null = null
  private geoIndexInflight: Promise<GeoIndex> | null = null
  // v0.5.2 — 해외 오프라인 도로 팩·OpenFreeMap 실시간
  private offlineStore: OfflineRoadPackStore
  private ofmFetchImpl?: typeof fetch
  private ofmTileJsonUrl: string
  private ofmTemplateFix: string | null
  private now: () => number
  private roadsRegions: RoadsRegionsManifest | null = null
  private roadsRegionsLoaded = false
  private roadsRegionsInflight: Promise<RoadsRegionsManifest | null> | null = null
  private roadsRegionsFailedAt = 0
  private ofmTemplateMemo: string | null = null
  /** v0.6.0 — TileJSON 실패 시각(백오프 60 s 뒤 재시도 — 1회 실패로 세션 고정 금지) */
  private ofmTemplateFailedAt = 0
  /** v0.6.0 — 타일 디코드 메모 LRU(항목 상한) */
  private ofmTileMemo: BoundedLru<string, RoadLine[]>
  /** v0.6.0 — 한국 roads/kr 번들 디코드 결과 LRU(용량 상한) — 이동 중 반복 IndexedDB 읽기·gzip 재해제 제거 */
  private krBundleMemo: BoundedLru<string, RoadsBundle>
  private krBundleInflight = new Map<string, Promise<RoadsBundle | null>>()
  /** v0.6.2 — 저장된 주변 핀 타일 디코드 메모 LRU(핀|타일 키 → 도로선) */
  private localPinTileMemo: BoundedLru<string, RoadLine[]>
  /** v0.9.1 — z14 상세 타일 디코드 세션 메모리(상한 8 MiB · 원본 바이트 기준 LRU) */
  private detailTileMemo = new Map<string, OfmDetailTile>()
  private detailMemoBudget = new DetailByteBudget(MAP_POLICY.sessionMemMaxBytes)
  /** v0.9.2 — 상세 전용 캐시 레이어(`ofm-detail`) 실측 바이트(세션 시작 시 IndexedDB stats 로 복원) */
  private detailIdbBytes = 0
  private detailBudgetSynced = false
  /** v0.9.2 — 타일 키별 실패 백오프(무한 재요청 차단 · 영역이 바뀌어도 같은 타일은 재요청하지 않는다) */
  private detailTileRetryUntil = new Map<string, number>()
  private detailTileFails = new Map<string, number>()

  constructor(opts: LoaderOpts = {}) {
    this.sources = opts.sources ?? DATA_SOURCES
    this.cache = opts.cache ?? createLayerCache()
    this.fetchImpl = opts.fetchImpl
    this.decompress = opts.decompress ?? gunzipJson
    this.hostTimeoutMs = opts.hostTimeoutMs
    this.totalTimeoutMs = opts.totalTimeoutMs
    this.offlineStore = opts.offlineStore ?? createOfflineRoadPackStore({ indexedDB: null })
    this.ofmFetchImpl = opts.ofmFetchImpl
    this.ofmTileJsonUrl = opts.ofmTileJsonUrl ?? OFM_TILEJSON_URL
    this.ofmTemplateFix = opts.ofmTemplate ?? null
    this.ofmTileMemo = new BoundedLru<string, RoadLine[]>(opts.ofmTileMemoMax ?? OFM_TILE_MEMO_MAX_ENTRIES)
    this.localPinTileMemo = new BoundedLru<string, RoadLine[]>(opts.ofmTileMemoMax ?? OFM_TILE_MEMO_MAX_ENTRIES)
    this.krBundleMemo = new BoundedLru<string, RoadsBundle>(
      opts.bundleMemoMaxEntries ?? BUNDLE_MEMO_MAX_ENTRIES,
      opts.bundleMemoMaxBytes ?? BUNDLE_MEMO_MAX_BYTES,
    )
    this.now = opts.now ?? (() => Date.now())
  }

  /** v0.6.0 — 캐시 쓰기 실패(용량 부족·IDB 오류)는 데이터 사용을 막지 않는다 */
  private async safeCachePut(layer: CacheLayer, path: string, bytes: Uint8Array): Promise<void> {
    try {
      await this.cache.put(layer, path, bytes)
    } catch {
      /* 캐시에 못 써도 받은 바이트는 그대로 쓴다 */
    }
  }

  /** 동일 경로 동시 요청 단일화 */
  private fetchNetwork(path: string): Promise<{ bytes: Uint8Array; sourceId: string }> {
    const existing = this.inflight.get(path)
    if (existing) return existing
    const p = fetchBinaryWithFallback(path, {
      sources: this.sources, fetchImpl: this.fetchImpl,
      hostTimeoutMs: this.hostTimeoutMs, totalTimeoutMs: this.totalTimeoutMs,
    })
      .then((r) => ({ bytes: r.bytes, sourceId: r.source.id }))
      .finally(() => {
        this.inflight.delete(path)
      })
    this.inflight.set(path, p)
    return p
  }

  /**
   * 바이트 조회 — 해시 파일은 캐시 우선, 그 밖은 네트워크 우선(실패 시 캐시).
   * 해시가 있는 파일은 받은 바이트의 SHA-256 접두와 대조하고, 다르면 버린다.
   */
  private async getBytes(layer: CacheLayer, path: string, sourcesUsed?: Set<string>): Promise<Uint8Array> {
    const hashed = isHashedAssetPath(path)
    const cached = await this.cache.get(layer, path)
    if (hashed && cached) {
      sourcesUsed?.add('cache')
      return cached
    }
    try {
      const { bytes, sourceId } = await this.fetchNetwork(path)
      if (hashed) {
        const want = hashPrefixFromPath(path)
        if (want) {
          const got = await sha256HexPrefix(bytes, want.length)
          if (got && got !== want) throw new Error(`sha256 prefix mismatch ${got} != ${want}`)
        }
      }
      sourcesUsed?.add(sourceId)
      await this.safeCachePut(layer, path, bytes)
      return bytes
    } catch (e) {
      if (cached) {
        sourcesUsed?.add('cache')
        return cached
      }
      throw e
    }
  }

  private async getJson<T>(layer: CacheLayer, path: string, sourcesUsed?: Set<string>): Promise<T> {
    const memoKey = `${layer}:${path}`
    if (this.jsonMemo.has(memoKey)) return this.jsonMemo.get(memoKey) as T
    const bytes = await this.getBytes(layer, path, sourcesUsed)
    let parsed: T
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as T
    } catch (e) {
      // v0.5.4 P0-9 — 깨진 캐시 JSON 은 즉시 버린다(다음 요청이 반복 실패하지 않도록)
      await this.cache.delete?.(layer, path).catch(() => undefined)
      throw e
    }
    this.jsonMemo.set(memoKey, parsed)
    return parsed
  }

  /**
   * v0.5.4 P0-9 — 검증(압축 해제·디코드)이 실패한 캐시는 즉시 지우고 네트워크에서 1회만 다시 받는다.
   * 다시 받은 바이트도 실패하면 그 오류를 그대로 올린다(호출부가 점 약도·오류로 내려간다).
   */
  private async decodeWithCacheRepair<T>(
    layer: CacheLayer, path: string, decode: (bytes: Uint8Array) => Promise<T>, sourcesUsed?: Set<string>,
  ): Promise<T> {
    const bytes = await this.getBytes(layer, path, sourcesUsed)
    try {
      return await decode(bytes)
    } catch (e) {
      await this.cache.delete?.(layer, path).catch(() => undefined)
      const fresh = await this.getBytes(layer, path, sourcesUsed)
      return await decode(fresh)
    }
  }

  async loadLayerManifest(layer: LayerId, sourcesUsed?: Set<string>): Promise<LayerManifest> {
    return this.getJson<LayerManifest>(layer, `${LAYER_PATHS[layer]}/manifest.json`, sourcesUsed)
  }

  /**
   * 글로벌 공간 인덱스(odbl) — manifest.geoindex.file(예: `geoindex.<sha12>.json.gz`)을 받아 푼다.
   * 내용 해시 파일명이라 캐시 우선 + SHA-256 접두 대조. 세션 동안 메모리에 유지한다.
   */
  async loadGeoIndex(sourcesUsed?: Set<string>): Promise<GeoIndex> {
    if (this.geoIndex) return this.geoIndex
    if (this.geoIndexInflight) return this.geoIndexInflight
    const p = (async () => {
      const manifest = await this.loadLayerManifest('odbl', sourcesUsed)
      const file = (manifest.geoindex?.file || GEOINDEX_DEFAULT_FILE).replace(/^\/+/, '')
      const path = `${LAYER_PATHS.odbl}/${file}`
      const idx = await this.decodeWithCacheRepair('odbl', path, async (bytes) => parseGeoIndex(await this.decompress(bytes)), sourcesUsed)
      this.geoIndex = idx
      return idx
    })().finally(() => {
      this.geoIndexInflight = null
    })
    this.geoIndexInflight = p
    return p
  }

  async loadRegionIndex(layer: LayerId, region: string, sourcesUsed?: Set<string>): Promise<RegionIndex> {
    return this.getJson<RegionIndex>(layer, `${LAYER_PATHS[layer]}/regions/${region}/index.json`, sourcesUsed)
  }

  async loadPack(layer: LayerId, region: string, pack: PackFile, sourcesUsed?: Set<string>): Promise<DecodedPack> {
    const path = `${LAYER_PATHS[layer]}/regions/${region}/${pack.f}`
    return this.decodeWithCacheRepair(layer, path, async (bytes) => decodePack(await this.decompress(bytes), layer), sourcesUsed)
  }

  /** 세션 메모 캐시 무효화(새 데이터 태그·재시도용) */
  clearMemo(): void {
    this.jsonMemo.clear()
    this.inflight.clear()
    this.geoIndex = null
    this.geoIndexInflight = null
    this.roadsRegions = null
    this.roadsRegionsLoaded = false
    this.roadsRegionsInflight = null
    this.roadsRegionsFailedAt = 0
    this.ofmTileMemo.clear()
    this.localPinTileMemo.clear()
    this.krBundleMemo.clear()
    this.krBundleInflight.clear()
    this.ofmTemplateMemo = null
    this.ofmTemplateFailedAt = 0
  }

  /** v0.6.0 — 한국 roads/kr 번들 하나: 메모 LRU → (없으면) IndexedDB·네트워크 → 디코드. 같은 키 동시 요청은 하나로 합친다. */
  private async loadKrBundle(path: string, compressedBytes: number): Promise<RoadsBundle | null> {
    const memo = this.krBundleMemo.get(path)
    if (memo) return memo
    const existing = this.krBundleInflight.get(path)
    if (existing) return existing
    const p = (async () => {
      try {
        const json = await this.decodeWithCacheRepair('roads', path, async (bytes) => (await this.decompress(bytes)) as RoadsBundle)
        if (!json || typeof json !== 'object' || !json.tiles) return null
        const est = estimateBundleBytes(json)
        const weight = Math.max(est, compressedBytes * BUNDLE_DECODE_WEIGHT_FACTOR)
        this.krBundleMemo.set(path, json, weight)
        return json
      } catch {
        return null
      }
    })().finally(() => {
      this.krBundleInflight.delete(path)
    })
    this.krBundleInflight.set(path, p)
    return p
  }

  /**
   * 위치 주변 시설 — ODbL 레이어(필수) + 서울 레이어(한국일 때만 선택) 별도 fetch → 메모리 표시 묶음.
   *  - ODbL: 글로벌 공간 인덱스(0.25° 셀 → 팩) → 반경 안 실제 팩(국경이면 여러 지역) → 팩 로드.
   *  - 서울 레이어 실패는 오류로 올리지 않고 errors 에만 남긴다(ODbL 만으로 정상 동작).
   *  - 반경 안에 팩이 없으면(바다·사막 등) 자동 확장하지 않는다 — 빈 목록을 돌려주고 호출부가 "주변에 없음"을 표시.
   */
  async loadFacilitiesAround(
    lat: number, lon: number,
    opts: { radiusM?: number; includeSeoulLayer?: boolean; maxPacks?: number } = {},
  ): Promise<FacilitiesAroundResult> {
    const radiusM = opts.radiusM ?? NEARBY_SEARCH_RADIUS_M
    const maxPacks = opts.maxPacks ?? 6
    const errors: string[] = []
    const layersLoaded: LayerId[] = []
    const sourcesUsed = new Set<string>()
    const odbl: Facility[] = []
    const seoul: Facility[] = []
    let regions: string[] = []
    let primaryRegion: string | null = null

    if (!validLatLon(lat, lon)) throw new Error('no region for location')

    // 1) ODbL 레이어(필수) — manifest(라이선스·버전) → 글로벌 공간 인덱스 → 주변 팩
    try {
      await this.loadLayerManifest('odbl', sourcesUsed)
      const geo = await this.loadGeoIndex(sourcesUsed)
      const packs: GeoPack[] = selectGeoPacks(geo, lat, lon, radiusM, maxPacks)
      regions = [...new Set(packs.map((p) => p.cc))]
      // 대표 지역 = 불러온 시설 중 가장 가까운 시설의 팩 지역(넓은 bbox 띠에 끌리지 않는다)
      let nearestCc: string | null = null
      let nearestD = Infinity
      for (const gp of packs) {
        const pf: PackFile = { p: gp.p, f: gp.f, b: gp.b, n: gp.n, bb: gp.bb }
        const decoded = await this.loadPack('odbl', gp.cc, pf, sourcesUsed)
        odbl.push(...decoded.items)
        for (const f of decoded.items) {
          const d = haversineM(lat, lon, f.lat, f.lon)
          if (d < nearestD) {
            nearestD = d
            nearestCc = gp.cc
          }
        }
      }
      primaryRegion = nearestCc ?? regions[0] ?? null
      layersLoaded.push('odbl')
    } catch (e) {
      errors.push(`odbl: ${e instanceof Error ? e.message : String(e)}`)
    }

    // 2) 서울 레이어(선택) — 위치가 한국일 때만 (해외: 요청 0회)
    if (opts.includeSeoulLayer !== false && (regions.includes('kr') || isKorea(lat, lon))) {
      try {
        await this.loadLayerManifest('public-seoul', sourcesUsed)
        const idx = await this.loadRegionIndex('public-seoul', 'kr', sourcesUsed)
        const packs = selectPacksForPoint(idx, lat, lon, radiusM, 6, false) // 서울 팩 bb 반경 안일 때만
        for (const p of packs) {
          const decoded = await this.loadPack('public-seoul', 'kr', p, sourcesUsed)
          seoul.push(...decoded.items)
        }
        if (packs.length > 0) layersLoaded.push('public-seoul')
      } catch (e) {
        errors.push(`public-seoul: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    if (layersLoaded.length === 0) throw new Error(errors.join(' | ') || 'no layer loaded')
    const facilities = groupRuntimeDisplay(odbl, seoul)
    return { facilities, region: primaryRegion, regions, layersLoaded, sourcesUsed: [...sourcesUsed], errors }
  }

  // ------------------------------------------------------------------------- roads(약도)
  async loadRoadsManifest(sourcesUsed?: Set<string>): Promise<RoadsManifest | null> {
    try {
      return await this.getJson<RoadsManifest>('roads', ROADS_KR_MANIFEST_PATH, sourcesUsed)
    } catch {
      return null
    }
  }

  findRoadsBundle(manifest: RoadsManifest, bundleKey: string): RoadsManifestBundle | null {
    return manifest.bundles.find((b) => b.b === bundleKey) ?? null
  }

  /**
   * 해외 지역 오프라인 도로 팩 카탈로그(`roads/regions/manifest.json`). 세션 동안 메모리에 유지.
   * 실패 후 60초 안에는 다시 요청하지 않는다(이동 마다 반복 실패 방지).
   */
  async loadRoadsRegionsManifest(): Promise<RoadsRegionsManifest | null> {
    if (this.roadsRegionsLoaded) return this.roadsRegions
    if (this.roadsRegionsInflight) return this.roadsRegionsInflight
    if (this.roadsRegionsFailedAt && this.now() - this.roadsRegionsFailedAt < 60_000) return null
    const p = (async () => {
      try {
        const raw = await this.getJson<unknown>('roads', ROADS_REGIONS_MANIFEST_PATH)
        const parsed = parseRoadsRegionsManifest(raw)
        this.roadsRegions = parsed
        this.roadsRegionsLoaded = parsed != null
        if (!parsed) this.roadsRegionsFailedAt = this.now()
        return parsed
      } catch {
        this.roadsRegionsFailedAt = this.now()
        return null
      }
    })().finally(() => {
      this.roadsRegionsInflight = null
    })
    this.roadsRegionsInflight = p
    return p
  }

  /** 휴대폰 WebView 다운로드용 — `roads/regions/<file>` 바이트 (파일명 해시 대조, 일반 LRU 캐시에는 넣지 않는다) */
  async fetchRoadRegionFile(file: string, signal?: AbortSignal): Promise<Uint8Array> {
    const path = `${ROADS_REGIONS_PATH_PREFIX}${file.replace(/^\/+/, '')}`
    const r = await fetchBinaryWithFallback(path, {
      sources: this.sources,
      fetchImpl: this.fetchImpl,
      hostTimeoutMs: this.hostTimeoutMs,
      totalTimeoutMs: this.totalTimeoutMs,
      signal,
    })
    const want = hashPrefixFromPath(path)
    if (want) {
      const got = await sha256HexPrefix(r.bytes, want.length)
      if (got && got !== want) throw new Error(`sha256 prefix mismatch ${got} != ${want}`)
    }
    return r.bytes
  }

  /**
   * 한국 roads/kr — 현재 위치 주변(3×3 타일) 도로선. 매니페스트·번들 실패 → null(점 약도).
   * v0.6.0: 번들 디코드 결과를 LRU 메모 캐시(기본 12개·8 MiB)에 둔다 — 같은 번들 안을 걷는 동안
   * IndexedDB 재읽기·gzip 재해제를 하지 않는다(BUG-02). 한 번들 실패는 건너뛰고 나머지로 그린다.
   */
  private async loadKrRoadLines(lat: number, lon: number): Promise<RoadLine[] | null> {
    try {
      const manifest = await this.loadRoadsManifest()
      if (!manifest) return null
      const [ta, tb] = tileIndex(lat, lon)
      const keys = new Set<string>()
      for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) keys.add(bundleKeyForTile(`t${ta + da}_${tb + db}`))
      const bundles = new Map<string, RoadsBundle>()
      for (const k of keys) {
        const entry = this.findRoadsBundle(manifest, k)
        if (!entry) continue
        const json = await this.loadKrBundle(`roads/kr/${entry.f}`, entry.bytes || 0)
        if (json) bundles.set(k, json)
      }
      if (bundles.size === 0) return []
      return linesAround(bundles, lat, lon)
    } catch {
      return null
    }
  }

  /**
   * 휴대폰에 저장된 오프라인 도로 팩(IndexedDB 별도 스토어)에서 현재 위치 주변 도로선.
   * 저장된 팩이 없거나 현재 카탈로그와 다르면 null(다음 공급원으로 넘어간다).
   */
  async loadRoadLinesFromOfflinePack(lat: number, lon: number): Promise<RoadLine[] | null> {
    const manifest = await this.loadRoadsRegionsManifest()
    if (!manifest) return null
    const region = findRoadsRegion(manifest, lat, lon)
    if (!region) return null
    let meta
    try {
      meta = await this.offlineStore.getMeta(region.id)
    } catch {
      return null
    }
    if (!storedPackUpToDate(meta, region, manifest.version)) return null
    const needed = bundlesForPoint(region, lat, lon)
    if (needed.length === 0) return null
    const bundles = new Map<string, RoadsBundle>()
    for (const f of needed) {
      let bytes: Uint8Array | null = null
      try {
        bytes = await this.offlineStore.getBundle(region.id, f.f)
      } catch {
        bytes = null
      }
      if (!bytes) continue
      try {
        const json = (await this.decompress(bytes)) as RoadsBundle
        if (json && typeof json === 'object' && json.tiles) bundles.set(f.b, json)
      } catch {
        /* 깨진 번들은 건너뛴다 */
      }
    }
    if (bundles.size === 0) return null
    const lines = linesFromRegionBundles(bundles, lat, lon)
    return lines.length > 0 ? lines : null
  }

  private async fetchWithTimeout(url: string, timeoutMs: number, outer?: AbortSignal): Promise<Response> {
    const f = this.ofmFetchImpl ?? this.fetchImpl ?? fetch
    const ctrl = new AbortController()
    const onAbort = () => ctrl.abort()
    if (outer) {
      if (outer.aborted) ctrl.abort()
      else outer.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => ctrl.abort(), Math.max(1, timeoutMs))
    try {
      return await f(url, { signal: ctrl.signal })
    } finally {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onAbort)
    }
  }

  /**
   * OpenFreeMap TileJSON → 타일 템플릿(세션 메모).
   * v0.6.0: 실패하면 마지막 실측 템플릿으로 폴백하되 60초 동안만 재시도를 쉰다 — 1회 실패가 세션 내내 고정되지 않는다.
   */
  private async resolveOfmTemplate(signal?: AbortSignal): Promise<string> {
    if (this.ofmTemplateFix) return this.ofmTemplateFix
    if (this.ofmTemplateMemo) return this.ofmTemplateMemo
    if (this.ofmTemplateFailedAt && this.now() - this.ofmTemplateFailedAt < OFM_TILEJSON_RETRY_MS) return OFM_TILE_TEMPLATE_FALLBACK
    try {
      const res = await this.fetchWithTimeout(this.ofmTileJsonUrl, this.hostTimeoutMs ?? HOST_TIMEOUT_MS, signal)
      if (res && res.ok) {
        const tj = (await res.json()) as { tiles?: unknown }
        const t = Array.isArray(tj?.tiles) ? tj.tiles.find((s) => typeof s === 'string' && s.includes('{z}')) : null
        if (typeof t === 'string') {
          this.ofmTemplateMemo = t
          this.ofmTemplateFailedAt = 0
          return t
        }
      }
    } catch {
      /* fall through */
    }
    this.ofmTemplateFailedAt = this.now()
    return OFM_TILE_TEMPLATE_FALLBACK
  }

  /** 실시간 타일 1개 → 도로선(메모 LRU 48개 → IndexedDB 20 MiB LRU 캐시 → 네트워크). 실패는 null. */
  private async fetchOfmTileLines(
    tile: OfmTile, template: string, deadline: number, signal?: AbortSignal,
  ): Promise<RoadLine[] | null> {
    const key = `${tile.z}/${tile.x}/${tile.y}`
    const memo = this.ofmTileMemo.get(key)
    if (memo) return memo
    try {
      const cached = await this.cache.get(OFM_CACHE_LAYER, key)
      if (cached) {
        const parsed = parseOfmTransportation(cached, tile.z, tile.x, tile.y)
        this.ofmTileMemo.set(key, parsed)
        return parsed
      }
    } catch {
      /* 캐시 읽기 실패는 네트워크로 */
    }
    const remaining = deadline - this.now()
    if (remaining <= 0 || signal?.aborted) return null
    const timeout = Math.min(this.hostTimeoutMs ?? HOST_TIMEOUT_MS, remaining)
    try {
      const res = await this.fetchWithTimeout(ofmTileUrl(template, tile.z, tile.x, tile.y), timeout, signal)
      if (!res || !res.ok) return null
      const bytes = new Uint8Array(await res.arrayBuffer())
      try {
        await this.cache.put(OFM_CACHE_LAYER, key, bytes)
      } catch {
        /* 캐시 쓰기 실패는 무시 */
      }
      const parsed = parseOfmTransportation(bytes, tile.z, tile.x, tile.y)
      this.ofmTileMemo.set(key, parsed)
      return parsed
    } catch {
      return null
    }
  }

  /**
   * OpenFreeMap 실시간 z13 도로선 — 약도 bbox 와 교차하는 타일만(1~4개, 동시성 ≤2, z13 고정).
   * 전체 마감(TOTAL_TIMEOUT_MS)을 넘기면 남은 타일은 건너뛴다. 실패·0줄 → null(점 약도 유지).
   */
  async loadRoadLinesLiveOfm(lat: number, lon: number, opts: { spanM?: number; signal?: AbortSignal } = {}): Promise<RoadLine[] | null> {
    const spanM = opts.spanM && Number.isFinite(opts.spanM) ? opts.spanM : OFM_DEFAULT_SPAN_M
    const bbox = sketchBbox(lat, lon, spanM)
    const tiles = tilesForBbox(bbox, OFM_ROADS_ZOOM, OFM_MAX_TILES)
    if (tiles.length === 0) return null
    const template = await this.resolveOfmTemplate(opts.signal)
    const deadline = this.now() + (this.totalTimeoutMs ?? TOTAL_TIMEOUT_MS)
    const batches: RoadLine[] = []
    let idx = 0
    const worker = async (): Promise<void> => {
      while (idx < tiles.length) {
        if (opts.signal?.aborted || this.now() > deadline) return
        const tile = tiles[idx++]
        const lines = await this.fetchOfmTileLines(tile, template, deadline, opts.signal)
        if (lines && lines.length > 0) batches.push(...lines)
      }
    }
    await Promise.all(Array.from({ length: Math.min(OFM_TILE_CONCURRENCY, tiles.length) }, () => worker()))
    if (batches.length === 0) return null
    const clipped = clipRoadLinesToBbox(batches, bbox)
    return clipped.length > 0 ? clipped : null
  }

  // ------------------------------------------------------------------------- v0.6.2 주변 도로 저장(로컬 핀)

  /** OpenFreeMap z13 타일 1개 원본 MVT 바이트(타임아웃 기본 8초). 실패·빈 본문은 null. */
  async fetchOfmTileBytes(tile: OfmTile, timeoutMs: number = LOCAL_PIN_TILE_TIMEOUT_MS, signal?: AbortSignal): Promise<Uint8Array | null> {
    if (signal?.aborted) return null
    const template = await this.resolveOfmTemplate(signal)
    try {
      const res = await this.fetchWithTimeout(ofmTileUrl(template, tile.z, tile.x, tile.y), timeoutMs, signal)
      if (!res || !res.ok) return null
      const buf = new Uint8Array(await res.arrayBuffer())
      return buf.byteLength > 0 ? buf : null
    } catch {
      return null
    }
  }

  /**
   * v0.6.2 — 현재 위치 주변 3×3 z13 도로 타일을 오프라인 저장소에 `local-pin:{latGrid}:{lonGrid}` 핀으로 저장.
   *  - 동시성 ≤2 · 타일당 8초 타임아웃 · 세대별 staging(beginReplacement → putReplacementBundle → commitReplacement / 실패 abortReplacement)
   *  - 용량 초과(`OfflineStorageFullError`/`QuotaExceededError`)는 그대로 올린다(호출부가 안내).
   */
  async saveLocalPinAround(
    lat: number,
    lon: number,
    opts: {
      onProgress?: (p: LocalPinProgress) => void
      signal?: AbortSignal
      timeoutMs?: number
      concurrency?: number
      now?: () => number
    } = {},
  ): Promise<LocalPinMeta> {
    const timeoutMs = opts.timeoutMs ?? LOCAL_PIN_TILE_TIMEOUT_MS
    return saveLocalPin({
      store: this.offlineStore,
      fetchTile: (tile, signal) => this.fetchOfmTileBytes(tile, timeoutMs, signal),
      lat,
      lon,
      now: opts.now ?? this.now,
      concurrency: opts.concurrency ?? LOCAL_PIN_CONCURRENCY,
      signal: opts.signal,
      onProgress: opts.onProgress,
    })
  }

  /**
   * v0.6.2 — 기기에 저장한 주변 핀(`local-pin:*`)에서 현재 위치 주변 도로선(오프라인).
   * 약도 bbox 와 교차하는 z13 타일을 가진 핀을 가까운 순으로 찾아 파싱·클리핑한다. 없으면 null.
   */
  async loadRoadLinesFromLocalPin(
    lat: number,
    lon: number,
    opts: { spanM?: number; signal?: AbortSignal } = {},
  ): Promise<RoadLine[] | null> {
    return loadLocalPinLines(this.offlineStore, lat, lon, {
      spanM: opts.spanM,
      signal: opts.signal,
      memo: this.localPinTileMemo,
    })
  }

  /**
   * 현재 위치 주변 도로선 — 공급 우선순위(v0.6.2):
   *   1) 한국 `roads/kr` → 2) 휴대폰 IndexedDB 오프라인 도시 팩 → 3) 저장한 주변 핀(`local-pin:*`)
   *   → 4) OpenFreeMap 실시간 z13(autoLive ≠ false) → 5) null
   * 해외에서는 roads/kr 요청을 보내지 않는다(0회). v0.6.0: isKorea 경계를 KR_BBOXES 로 보정해
   * 쓰시마·규슈(후쿠오카·시모노세키 등)는 해외 경로(오프라인 팩·OFM·핀)로 간다.
   */
  async loadRoadLinesAround(lat: number, lon: number, opts: RoadLinesOpts = {}): Promise<RoadLine[] | null> {
    if (isKorea(lat, lon)) {
      const kr = await this.loadKrRoadLines(lat, lon)
      // v0.6.3 LP-02 — 한국 팩이 빈 배열 `[]`(번들 전부 실패·수록 도로 0)일 때도 상위 폴백을 허용한다
      // (loadKrRoadLines 의 반환 계약은 그대로 — null 은 매니페스트·예외 실패, [] 는 빈 결과).
      if (kr !== null && kr.length > 0) return kr
      // 한국 기본 팩을 못 받았거나 비어 있으면 오프라인 팩 · 저장한 핀 · 실시간으로 내려간다
    }
    if (opts.signal?.aborted) return null
    try {
      const off = await this.loadRoadLinesFromOfflinePack(lat, lon)
      if (off && off.length > 0) return off
    } catch {
      /* 오프라인 팩 조회 실패 → 다음 공급원 */
    }
    if (opts.signal?.aborted) return null
    try {
      const pin = await this.loadRoadLinesFromLocalPin(lat, lon, opts)
      if (pin && pin.length > 0) return pin
    } catch {
      /* 저장한 주변 핀 조회 실패 → 다음 공급원 */
    }
    if (opts.signal?.aborted) return null
    if (opts.autoLive !== false) {
      try {
        const live = await this.loadRoadLinesLiveOfm(lat, lon, opts)
        if (live && live.length > 0) return live
      } catch {
        /* 실시간 실패 → 점 약도 */
      }
    }
    return null
  }

  // --------------------------------------------------------------------------- v0.9.1 z14 상세 약도(선택) · v0.9.2 실패/부분 커버리지 계약
  /** 진단용 — 상세 타일 캐시 규모(세션 메모리 · `ofm-detail` 레이어) */
  detailCacheStats(): { memoEntries: number; memoBytes: number; cacheBytes: number; memoMaxBytes: number; cacheMaxBytes: number; retryKeys: number } {
    return {
      memoEntries: this.detailTileMemo.size,
      memoBytes: this.detailMemoBudget.bytes,
      cacheBytes: this.detailIdbBytes,
      memoMaxBytes: MAP_POLICY.sessionMemMaxBytes,
      cacheMaxBytes: MAP_POLICY.detailCacheMaxBytes,
      retryKeys: this.detailTileRetryUntil.size,
    }
  }

  /**
   * v0.9.2(D-04) — 세션 시작(첫 상세 요청) 시 `ofm-detail` IndexedDB 레이어 용량을 집계·복원하고
   * 6 MiB 상한을 넘는 이전 세션 항목을 오래된 순으로 정리한다. 재시작 뒤에도 예산이 유지된다.
   */
  private async syncDetailBudget(): Promise<void> {
    if (this.detailBudgetSynced) return
    this.detailBudgetSynced = true
    const layer = MAP_POLICY.detailCacheLayer as CacheLayer
    try {
      await this.cache.enforceLayerCap?.(layer)
      this.detailIdbBytes = await this.cache.layerBytes(layer)
    } catch {
      this.detailIdbBytes = 0
    }
  }

  /** 타일 실패 백오프(30s → 2배 → 최대 300s) */
  private noteDetailTileFailure(key: string): number {
    const fails = (this.detailTileFails.get(key) ?? 0) + 1
    this.detailTileFails.set(key, fails)
    const delay = Math.min(MAP_POLICY.detailRetryMaxMs, MAP_POLICY.detailRetryBaseMs * 2 ** (fails - 1))
    const until = this.now() + delay
    this.detailTileRetryUntil.set(key, until)
    return until
  }

  /** 상세 타일 1장 — 메모 LRU(8 MiB) → IndexedDB 상세 레이어(6 MiB 레이어 상한) → 저장소(네트워크). */
  private async fetchOfmDetailTile(
    tile: OfmTile, template: string, deadline: number, signal?: AbortSignal,
  ): Promise<{ status: DetailTileStatus; tile?: OfmDetailTile; retryAt?: number }> {
    const key = `${tile.z}/${tile.x}/${tile.y}`
    const until = this.detailTileRetryUntil.get(key)
    // v0.9.2(D-03·DX-01) — 실패한 타일은 백오프가 끝날 때까지 네트워크를 다시 치지 않는다(영역이 바뀌어도 타일 키 기준)
    if (until != null && this.now() < until) return { status: 'failed', retryAt: until }
    const memo = this.detailTileMemo.get(key)
    if (memo) {
      this.detailTileMemo.delete(key)
      this.detailTileMemo.set(key, memo)
      return { status: detailTileHasContent(memo) ? 'ok' : 'empty', tile: memo }
    }
    let bytes: Uint8Array | null = null
    let fromCache = false
    try {
      bytes = await this.cache.get(MAP_POLICY.detailCacheLayer as CacheLayer, key)
      fromCache = bytes != null
    } catch {
      bytes = null
    }
    if (!bytes) {
      const remaining = deadline - this.now()
      if (remaining <= 0 || signal?.aborted) return { status: 'failed', retryAt: this.noteDetailTileFailure(key) }
      const timeout = Math.min(this.hostTimeoutMs ?? HOST_TIMEOUT_MS, remaining)
      try {
        const res = await this.fetchWithTimeout(ofmTileUrl(template, tile.z, tile.x, tile.y), timeout, signal)
        if (!res || !res.ok) return { status: 'failed', retryAt: this.noteDetailTileFailure(key) }
        bytes = new Uint8Array(await res.arrayBuffer())
      } catch {
        return { status: 'failed', retryAt: this.noteDetailTileFailure(key) }
      }
      if (bytes.byteLength === 0) return { status: 'failed', retryAt: this.noteDetailTileFailure(key) }
      // v0.9.2(D-04·GM-20·GM-21·DZ-21) — `ofm-detail` 6 MiB 예산은 캐시 레이어 상한이 직접 집행한다
      //  (같은 레이어 안에서만 LRU 축출 · 새 항목이 상한을 넘으면 거부 · 전역 20 MiB 와 별개).
      const layer = MAP_POLICY.detailCacheLayer as CacheLayer
      if (bytes.byteLength <= MAP_POLICY.detailCacheMaxBytes) {
        try {
          await this.cache.put(layer, key, bytes)
        } catch {
          /* 저장 실패(할당량·상한)는 데이터 사용을 막지 않는다 — 예산 계정은 아래에서 실측값으로 롤백 */
        }
      }
      try {
        this.detailIdbBytes = await this.cache.layerBytes(layer)
      } catch {
        /* ignore */
      }
    }
    const parsed = parseOfmDetailTile(bytes, tile.z, tile.x, tile.y)
    // 세션 메모리 상한(8 MiB · 원본 바이트 기준) — 새 항목이 상한을 넘으면 기존 항목을 비우지 않고 거부
    for (const evict of this.detailMemoBudget.admit(key, bytes.byteLength)) this.detailTileMemo.delete(evict)
    if (this.detailMemoBudget.has(key)) this.detailTileMemo.set(key, parsed)
    if (!fromCache) {
      this.detailTileRetryUntil.delete(key)
      this.detailTileFails.delete(key)
    }
    return { status: detailTileHasContent(parsed) ? 'ok' : 'empty', tile: parsed }
  }

  /**
   * v0.9.1 → v0.9.2 — 현재 위치 주변 z14 상세 레이어(건물·골목·보행로·공원·라벨 후보).
   *  · 상세 전용 제한 조회: z14 고정(allowZoom15=false) · bbox 교차 타일 최대 4장 · 동시 2 · 4s/15s 타임아웃.
   *  · 반환 계약(D-03·DX-02·DZ-34): `ready`(전 타일 성공) · `partial`(일부 성공 + 실패 타일 missing) ·
   *    `empty`(정상 빈 영역 — 재시도 대상 아님) · `failed`(데이터 없음 — 타일 백오프 retryAt).
   *    성공 타일의 bbox 만 커버리지로 돌려주고 미커버 구간은 missing 으로 남긴다.
   *  · 한국에서도 이 경로로 상세를 받아 기본 roads/kr 간선 위에 병행 합성한다(회의 핵심 결정).
   */
  async loadDetailSketchAround(
    lat: number, lon: number, opts: { spanM?: number; signal?: AbortSignal } = {},
  ): Promise<DetailLoadResult> {
    const spanM = opts.spanM && Number.isFinite(opts.spanM) ? opts.spanM : OFM_DEFAULT_SPAN_M
    const bbox = sketchBbox(lat, lon, spanM)
    const z = MAP_POLICY.allowZoom15 ? Math.min(15, MAP_POLICY.detailZoom + 1) : MAP_POLICY.detailZoom
    const tiles = tilesForBbox(bbox, z, MAP_POLICY.maxTiles)
    if (tiles.length === 0) return emptyDetailLoadResult('empty')
    await this.syncDetailBudget()
    const template = await this.resolveOfmTemplate(opts.signal)
    const deadline = this.now() + (this.totalTimeoutMs ?? TOTAL_TIMEOUT_MS)
    const byKey = new Map<string, { status: DetailTileStatus; tile?: OfmDetailTile; retryAt?: number }>()
    let idx = 0
    const worker = async (): Promise<void> => {
      while (idx < tiles.length) {
        if (opts.signal?.aborted || this.now() > deadline) return
        const tile = tiles[idx++]
        const key = `${tile.z}/${tile.x}/${tile.y}`
        const r = await this.fetchOfmDetailTile(tile, template, deadline, opts.signal)
        byKey.set(key, r)
      }
    }
    await Promise.all(Array.from({ length: Math.min(MAP_POLICY.concurrency, tiles.length) }, () => worker()))
    const coverage: DetailTileCoverage[] = []
    const okTiles: OfmDetailTile[] = []
    const missing: string[] = []
    const retryTimes: number[] = []
    for (const tile of tiles) {
      const key = `${tile.z}/${tile.x}/${tile.y}`
      let r = byKey.get(key)
      if (!r) {
        // 시간 초과·중단으로 처리하지 못한 타일 — 중단이 아니면 실패 백오프를 건다
        const retryAt = opts.signal?.aborted ? this.now() + MAP_POLICY.detailRetryBaseMs : this.noteDetailTileFailure(key)
        r = { status: 'failed', retryAt }
      }
      const status: DetailTileStatus = r.status
      coverage.push({ key, z: tile.z, x: tile.x, y: tile.y, bbox: detailTileBbox(tile), status })
      if (status === 'ok' && r.tile) okTiles.push(r.tile)
      else if (status === 'failed') {
        missing.push(key)
        retryTimes.push(r.retryAt ?? this.now() + MAP_POLICY.detailRetryBaseMs)
      }
    }
    const failedCount = missing.length
    const okCount = okTiles.length
    const retryAt = retryTimes.length > 0 ? Math.min(...retryTimes) : null
    if (failedCount === tiles.length) return { status: 'failed', source: null, tiles: coverage, missing, retryAt }
    if (okCount === 0) {
      if (failedCount > 0) return { status: 'failed', source: null, tiles: coverage, missing, retryAt }
      return { status: 'empty', source: null, tiles: coverage, missing: [], retryAt: null }
    }
    const merged = mergeOfmDetailTiles(okTiles, bbox)
    const empty =
      merged.buildings.length === 0 && merged.parks.length === 0 && merged.water.length === 0 && merged.minor.length === 0 && !merged.label
    if (empty) {
      if (failedCount > 0) return { status: 'failed', source: null, tiles: coverage, missing, retryAt }
      return { status: 'empty', source: null, tiles: coverage, missing: [], retryAt: null }
    }
    return { status: failedCount > 0 ? 'partial' : 'ready', source: merged, tiles: coverage, missing, retryAt }
  }
}

/** 타일 경계 bbox [south, west, north, east] */
function detailTileBbox(t: OfmTile): [number, number, number, number] {
  const [north, west] = tilePointToLatLon(t.z, t.x, t.y, 0, 0)
  const [south, east] = tilePointToLatLon(t.z, t.x + 1, t.y + 1, 0, 0)
  return [south, west, north, east]
}
