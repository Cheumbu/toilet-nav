/**
 * 데이터 로더 — 레이어 분리(odbl + public-seoul) 각각 fetch → 메모리에서만 표시 묶음.
 *  - 위치 → 지역 결정(대략 bbox 표) → 레이어 manifest → 지역 인덱스 → 주변 팩(bb 거리순) → gzip JSON
 *  - GitHub Pages 우선 → jsDelivr 폴백(단순 GET), 실패 시 같은 경로의 캐시(IndexedDB) 사용
 *  - 콘텐츠 해시 파일명(`<packid>.<sha12>.json.gz`)은 **캐시 우선**, 그 밖(manifest·index)은 네트워크 우선 + 캐시 폴백
 *  - 같은 파일 동시 요청은 하나로 합치고(in-flight), 세션 동안 manifest·index JSON 은 메모리에 유지
 *  - 받은 팩 바이트의 SHA-256 앞 12자리가 파일명과 다르면 버린다(가능할 때)
 *  - 한국이면 서울 레이어(public-seoul)를 선택 레이어로 추가 로드 — 실패해도 앱은 정상(odbl 만으로 동작)
 *  - 반경 안에 팩이 없으면 자동으로 먼 팩을 받지 않는다(장거리 자동 추천 금지).
 */
import { DATA_SOURCES, LAYER_PATHS, NEARBY_SEARCH_RADIUS_M, ROADS_KR_MANIFEST_PATH, type DataSource } from '../config.ts'
import { groupRuntimeDisplay, type DisplayFacility } from '../core/dedupe.ts'
import { haversineM, validLatLon } from '../core/geo.ts'
import { decodePack, gunzipJson, type DecodedPack } from '../core/pack.ts'
import {
  bundleKeyForTile, linesAround, tileIndex, type RoadLine, type RoadsBundle, type RoadsManifest, type RoadsManifestBundle,
} from '../core/roads.ts'
import { createLayerCache, type CacheLayer, type LayerCacheStore } from './cache.ts'
import { REGION_PACK_BOXES, KR_BBOX } from './region-bboxes.ts'
import { fetchBinaryWithFallback } from './sources.ts'
import type { Facility, LayerId, LayerManifest, PackFile, RegionIndex } from './types.ts'

export function isKorea(lat: number, lon: number): boolean {
  return lat >= KR_BBOX[0] && lat <= KR_BBOX[2] && lon >= KR_BBOX[1] && lon <= KR_BBOX[3]
}

/** 위치 → 지역(ISO alpha-2 소문자). 팩 bbox 중 포함(가장 작은 면적) → 없으면 150km 내 가장 가까운 팩 bbox. */
export function regionForLocation(lat: number, lon: number): string | null {
  if (!validLatLon(lat, lon)) return null
  let best: { cc: string; area: number } | null = null
  for (const r of REGION_PACK_BOXES) {
    const [s, w, n, e] = r.bb
    if (lat >= s && lat <= n && lon >= w && lon <= e) {
      const area = Math.max(1e-6, (n - s) * (e - w))
      if (!best || area < best.area) best = { cc: r.cc, area }
    }
  }
  if (best) return best.cc
  let near: { cc: string; d: number } | null = null
  for (const r of REGION_PACK_BOXES) {
    const [s, w, n, e] = r.bb
    const clat = Math.min(Math.max(lat, s), n)
    const clon = Math.min(Math.max(lon, w), e)
    const d = haversineM(lat, lon, clat, clon)
    if (!near || d < near.d) near = { cc: r.cc, d }
  }
  return near && near.d <= 150_000 ? near.cc : null
}

function bboxDistanceM(lat: number, lon: number, bb: [number, number, number, number]): number {
  const clat = Math.min(Math.max(lat, bb[0]), bb[2])
  const clon = Math.min(Math.max(lon, bb[1]), bb[3])
  return haversineM(lat, lon, clat, clon)
}

/**
 * 서버 PackClient.nearest 와 같은 pack 선택: bb 거리순 → radiusM 이내.
 * fallbackNearest=true 면 반경 안에 없을 때 가장 가까운 1개로 확장한다(감사 P0-12 이후 기본 false —
 * 반경 밖 자동 확장 금지, 사용자가 직접 넓힐 때만 radiusM 을 키운다).
 */
export function selectPacksForPoint(
  index: RegionIndex, lat: number, lon: number, radiusM = NEARBY_SEARCH_RADIUS_M, maxPacks = 6, fallbackNearest = false,
): PackFile[] {
  const withDist = index.packs.map((p) => ({ p, d: bboxDistanceM(lat, lon, p.bb) })).sort((a, b) => a.d - b.d)
  let chosen = withDist.filter((x) => x.d <= radiusM).map((x) => x.p)
  if (chosen.length === 0 && fallbackNearest && withDist.length > 0) chosen = [withDist[0].p]
  return chosen.slice(0, maxPacks)
}

/** 콘텐츠 해시가 파일명에 박힌 자산(팩·번들) — 불변이므로 캐시 우선. */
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
}

export interface FacilitiesAroundResult {
  facilities: DisplayFacility[]
  region: string | null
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

  constructor(opts: LoaderOpts = {}) {
    this.sources = opts.sources ?? DATA_SOURCES
    this.cache = opts.cache ?? createLayerCache()
    this.fetchImpl = opts.fetchImpl
    this.decompress = opts.decompress ?? gunzipJson
    this.hostTimeoutMs = opts.hostTimeoutMs
    this.totalTimeoutMs = opts.totalTimeoutMs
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
      await this.cache.put(layer, path, bytes)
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
    const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as T
    this.jsonMemo.set(memoKey, parsed)
    return parsed
  }

  async loadLayerManifest(layer: LayerId, sourcesUsed?: Set<string>): Promise<LayerManifest> {
    return this.getJson<LayerManifest>(layer, `${LAYER_PATHS[layer]}/manifest.json`, sourcesUsed)
  }

  async loadRegionIndex(layer: LayerId, region: string, sourcesUsed?: Set<string>): Promise<RegionIndex> {
    return this.getJson<RegionIndex>(layer, `${LAYER_PATHS[layer]}/regions/${region}/index.json`, sourcesUsed)
  }

  async loadPack(layer: LayerId, region: string, pack: PackFile, sourcesUsed?: Set<string>): Promise<DecodedPack> {
    const path = `${LAYER_PATHS[layer]}/regions/${region}/${pack.f}`
    const bytes = await this.getBytes(layer, path, sourcesUsed)
    const json = await this.decompress(bytes)
    return decodePack(json, layer)
  }

  /** 세션 메모 캐시 무효화(새 데이터 태그·재시도용) */
  clearMemo(): void {
    this.jsonMemo.clear()
    this.inflight.clear()
  }

  /**
   * 위치 주변 시설 — ODbL 레이어(필수) + 서울 레이어(한국일 때 선택) 별도 fetch → 메모리 표시 묶음.
   * 서울 레이어 실패는 오류로 올리지 않고 errors 에만 남긴다(ODbL 만으로 정상 동작).
   * 반경 안에 팩이 없으면 자동 확장하지 않는다(빈 목록을 돌려주고, 호출부가 "주변에 없음"을 표시).
   */
  async loadFacilitiesAround(
    lat: number, lon: number,
    opts: { radiusM?: number; includeSeoulLayer?: boolean; region?: string; fallbackNearest?: boolean } = {},
  ): Promise<FacilitiesAroundResult> {
    const radiusM = opts.radiusM ?? NEARBY_SEARCH_RADIUS_M
    const region = opts.region ?? regionForLocation(lat, lon)
    const fallbackNearest = opts.fallbackNearest ?? false
    const errors: string[] = []
    const layersLoaded: LayerId[] = []
    const sourcesUsed = new Set<string>()
    const odbl: Facility[] = []
    const seoul: Facility[] = []
    if (!region) throw new Error('no region for location')

    // 1) ODbL 레이어(필수) — manifest(라이선스·버전) → 지역 인덱스 → 주변 팩
    try {
      await this.loadLayerManifest('odbl', sourcesUsed)
      const idx = await this.loadRegionIndex('odbl', region, sourcesUsed)
      const packs = selectPacksForPoint(idx, lat, lon, radiusM, 6, fallbackNearest)
      for (const p of packs) {
        const decoded = await this.loadPack('odbl', region, p, sourcesUsed)
        odbl.push(...decoded.items)
      }
      layersLoaded.push('odbl')
    } catch (e) {
      errors.push(`odbl: ${e instanceof Error ? e.message : String(e)}`)
    }

    // 2) 서울 레이어(선택) — 위치가 한국일 때만
    if (opts.includeSeoulLayer !== false && (region === 'kr' || isKorea(lat, lon))) {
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
    return { facilities, region, layersLoaded, sourcesUsed: [...sourcesUsed], errors }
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
   * 현재 위치 주변(3×3 타일) 도로선. 한국 밖·매니페스트/번들 실패 → null (→ 점 약도 fallback).
   */
  async loadRoadLinesAround(lat: number, lon: number): Promise<RoadLine[] | null> {
    if (!isKorea(lat, lon)) return null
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
        const bytes = await this.getBytes('roads', `roads/kr/${entry.f}`)
        const json = (await this.decompress(bytes)) as RoadsBundle
        bundles.set(k, json)
      }
      if (bundles.size === 0) return []
      return linesAround(bundles, lat, lon)
    } catch {
      return null
    }
  }
}
