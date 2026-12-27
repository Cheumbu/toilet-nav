/**
 * v0.6.2 — `[현재 위치 주변 도로 저장]` (전 세계 0원 오프라인 핀).
 *
 *  - 사용자가 버튼을 누르면 현재 위치의 OpenFreeMap z13 타일(중심 + 인접 8개 = 3×3, 최대 9개)을
 *    기존 오프라인 저장소 `toilet-nav-offline-roads` v2(50 MiB 상한)에
 *    **`local-pin:{latGrid}:{lonGrid}`** 핀으로 저장한다(서버 용량 0 B — 타일은 기기에만).
 *  - 저장은 **세대별 staging**(v0.6.3): `beginReplacement(id)` → 타일별 `putReplacementBundle(handle, key, bytes)` →
 *    `commitReplacement(handle, meta)`. 기존 핀은 확정(commit) 전까지 그대로 남고, 중단·실패(용량 부족 포함) 시
 *    `abortReplacement(handle)` 로 **이번 작업 세대의 staging 만** 지운다 — 기존 핀·도시 팩은 100% 보존된다.
 *    작업 세대(operationId)를 검증해 취소 뒤 늦은 쓰기나 같은 id 의 늦은 abort 가 새 작업을 건드리지 못한다.
 *  - 조회: 현재 약도 bbox 와 교차하는 z13 타일이 저장된 핀을 찾아 MVT 를 파싱·클리핑한다
 *    (`loader.loadRoadLinesFromLocalPin` → `loadRoadLinesAround` 의 오프라인 공급원).
 *  - 0.02° 격자(위도 약 2.2 km) — 같은 자리에서 다시 저장하면 같은 핀을 교체한다.
 *  - 타일 데이터: © OpenStreetMap contributors (ODbL) · OpenFreeMap · OpenMapTiles.
 */
import { KR_BBOXES, OFM_MAX_TILES, OFM_ROADS_ZOOM } from '../config.ts'
import { haversineM, validLatLon } from '../core/geo.ts'
import type { RoadLine } from '../core/roads.ts'
import {
  OFM_DEFAULT_SPAN_M,
  clipRoadLinesToBbox,
  latLonToTile,
  parseOfmTransportation,
  sketchBbox,
  tilesForBbox,
  type OfmTile,
} from './ofm.ts'
import type { OfflineRoadPackStore, ReplacementHandle, StoredRoadPackMeta } from './roads-regions.ts'

/** 오프라인 저장소 팩 id 접두 — 도시 팩(`jp-tokyo` 등)과 구분한다 */
export const LOCAL_PIN_PREFIX = 'local-pin:'
/** 핀 메타 스키마 버전(타일 파일 키 `z13/x/y.pbf` 형식이 바뀌면 올린다) */
export const LOCAL_PIN_SCHEMA = 'ofm-z13-pin-v1'
/** 핀 격자(도) — 약 2.2 km(위도). 같은 격자 칸에서 다시 저장하면 같은 핀을 원자적으로 교체 */
export const LOCAL_PIN_GRID_DEG = 0.02
/** 타일 1개 타임아웃(ms) */
export const LOCAL_PIN_TILE_TIMEOUT_MS = 8000
/** 타일 동시 요청 상한(≤2 — OpenFreeMap 오프라인 조건 4 이하) */
export const LOCAL_PIN_CONCURRENCY = 2
/** 이보다 정확도가 나쁘면(±m) 저장하지 않고 안내한다 */
export const LOCAL_PIN_MAX_ACCURACY_M = 300
/** 저장 공간 게이지 표시 상한(MB) 기본값 — 저장소 maxBytes 와 함께 쓴다 */

export interface LocalPinMeta extends StoredRoadPackMeta {
  kind: 'local-pin'
  /** 저장할 때의 현재 위치 [lat, lon] */
  center: [number, number]
  zoom: number
  /** 실제 저장한 타일 수 */
  tileCount: number
  /** 시도한 타일 수(보통 9 — 경계에서는 더 적을 수 있다) */
  expectedTiles: number
}

export interface LocalPinProgress {
  done: number
  total: number
  ok: number
}

export function isLocalPinMeta(m: StoredRoadPackMeta | null | undefined): m is LocalPinMeta {
  if (!m || typeof m.id !== 'string' || !m.id.startsWith(LOCAL_PIN_PREFIX)) return false
  const x = m as Partial<LocalPinMeta>
  return x.kind === 'local-pin' && Array.isArray(m.files)
}

/** 한국(제주·울릉도·독도 포함) 판정 — `loader.isKorea` 와 같은 상자(`KR_BBOXES`)를 쓴다 */
export function isKoreaLatLon(lat: number, lon: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  for (const b of KR_BBOXES) {
    if (lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3]) return true
  }
  return false
}

/** 핀 격자 좌표 문자열(예: `35.10`, `129.04`) — 음수는 내림이라 `-0.00` 이 나오지 않게 정규화 */
export function localPinGrid(lat: number, lon: number): [string, string] {
  const fix = (v: number): string => {
    const g = Math.floor(v / LOCAL_PIN_GRID_DEG) * LOCAL_PIN_GRID_DEG
    return (Object.is(g, -0) ? 0 : g).toFixed(2)
  }
  return [fix(lat), fix(lon)]
}

/** `local-pin:{latGrid}:{lonGrid}` */
export function localPinId(lat: number, lon: number): string {
  const [la, lo] = localPinGrid(lat, lon)
  return `${LOCAL_PIN_PREFIX}${la}:${lo}`
}

export function parseLocalPinId(id: string): { lat: number; lon: number } | null {
  if (typeof id !== 'string' || !id.startsWith(LOCAL_PIN_PREFIX)) return null
  const parts = id.slice(LOCAL_PIN_PREFIX.length).split(':')
  if (parts.length !== 2) return null
  const lat = Number(parts[0])
  const lon = Number(parts[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return { lat, lon }
}

/** 중심 타일 + 인접 8개 = 3×3 z13 타일(최대 9개). 범위를 벗어나는 타일은 뺀다. */
export function localPinTiles(lat: number, lon: number, z: number = OFM_ROADS_ZOOM): OfmTile[] {
  const c = latLonToTile(lat, lon, z)
  const n = 2 ** z
  const out: OfmTile[] = []
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = c.x + dx
      const y = c.y + dy
      if (x < 0 || y < 0 || x >= n || y >= n) continue
      out.push({ z, x, y })
    }
  }
  return out
}

export function ofmTileFileKey(t: OfmTile): string {
  return `z${t.z}/${t.x}/${t.y}.pbf`
}

export function parseOfmTileFileKey(file: string): OfmTile | null {
  const m = /^z(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(file)
  if (!m) return null
  const z = Number(m[1])
  const x = Number(m[2])
  const y = Number(m[3])
  if (![z, x, y].every(Number.isFinite)) return null
  return { z, x, y }
}

export interface SaveLocalPinOpts {
  store: OfflineRoadPackStore
  /** 타일 1개 원본 MVT 바이트(실패는 null) */
  fetchTile: (tile: OfmTile, signal?: AbortSignal) => Promise<Uint8Array | null>
  lat: number
  lon: number
  now?: () => number
  concurrency?: number
  signal?: AbortSignal
  onProgress?: (p: LocalPinProgress) => void
}

/**
 * 현재 위치 주변 z13 도로 타일(3×3)을 오프라인 저장소에 **원자적 staging** 으로 저장한다.
 *  - 중심 타일을 받지 못했거나 성공 타일이 0개면 실패(부분 저장 정리 후 throw).
 *  - 일부 인접 타일만 실패하면 받은 타일만 commit(타일 수가 9보다 적을 수 있다).
 *  - `putBundle` 이 용량 부족(`OfflineStorageFullError`/`QuotaExceededError`)을 던지면 그대로 올린다
 *    (호출부가 `isStorageFullError` 로 '저장 공간이 부족해요' 안내).
 */
export async function saveLocalPin(opts: SaveLocalPinOpts): Promise<LocalPinMeta> {
  const { store, fetchTile, lat, lon } = opts
  if (!validLatLon(lat, lon)) throw new Error('invalid location')
  const now = opts.now ?? (() => Date.now())
  const id = localPinId(lat, lon)
  const tiles = localPinTiles(lat, lon)
  const total = tiles.length
  if (total === 0) throw new Error('local pin: no tiles')
  const concurrency = Math.max(1, Math.min(LOCAL_PIN_CONCURRENCY, opts.concurrency ?? LOCAL_PIN_CONCURRENCY))
  const c0 = latLonToTile(lat, lon, OFM_ROADS_ZOOM)
  const centerKey = ofmTileFileKey({ z: OFM_ROADS_ZOOM, x: c0.x, y: c0.y })

  const ac = new AbortController()
  const onAbort = (): void => ac.abort()
  if (opts.signal) {
    if (opts.signal.aborted) ac.abort()
    else opts.signal.addEventListener('abort', onAbort, { once: true })
  }
  const signal = ac.signal

  let handle: ReplacementHandle | null = null
  let writesClosed = false
  // 저장 쓰기는 한 줄로 직렬화한다 — 가짜 IndexedDB(테스트)처럼 트랜잭션이 겹칠 수 있는 환경에서도
  // stats 카운터가 유실되지 않게(실제 IndexedDB 는 readwrite 트랜잭션을 직렬화한다).
  let writeChain: Promise<void> = Promise.resolve()
  try {
    // v0.6.3 — 세대별 staging: 기존 핀·도시 팩을 지우지 않고 이번 세대의 staging 만 연다
    handle = await store.beginReplacement(id, now())
    const h = handle
    const files: string[] = []
    let done = 0
    let ok = 0
    let bytes = 0
    let centerOk = false
    let next = 0
    let failure: unknown = null
    const writeBundle = (key: string, data: Uint8Array): Promise<void> => {
      const p = writeChain.then(() => {
        if (writesClosed) throw new Error('aborted')
        return store.putReplacementBundle(h, key, data)
      })
      writeChain = p.catch(() => undefined)
      return p
    }
    const worker = async (): Promise<void> => {
      while (next < tiles.length && failure == null && !signal.aborted) {
        const tile = tiles[next++]
        let data: Uint8Array | null = null
        try {
          data = await fetchTile(tile, signal)
        } catch {
          data = null
        }
        if (signal.aborted) return
        if (data && data.byteLength > 0) {
          const key = ofmTileFileKey(tile)
          try {
            await writeBundle(key, data)
          } catch (e) {
            failure = e
            return
          }
          files.push(key)
          bytes += data.byteLength
          ok += 1
          if (key === centerKey) centerOk = true
        }
        done += 1
        opts.onProgress?.({ done, total, ok })
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, tiles.length) }, () => worker()))
    if (failure != null) throw failure
    if (signal.aborted) throw new Error('aborted')
    if (!centerOk || ok === 0) throw new Error('local pin: no tiles fetched')
    const meta: LocalPinMeta = {
      id,
      version: LOCAL_PIN_SCHEMA,
      bytes,
      files,
      downloadedAt: now(),
      kind: 'local-pin',
      center: [lat, lon],
      zoom: OFM_ROADS_ZOOM,
      tileCount: files.length,
      expectedTiles: total,
    }
    await store.commitReplacement(handle, meta)
    writesClosed = true
    return meta
  } catch (e) {
    // v0.6.3 — abort 순서: 신규 쓰기 차단 → 대기 중인 쓰기 종료 확인 → 이번 세대의 staging 만 정리
    writesClosed = true
    await writeChain.catch(() => undefined)
    try {
      if (handle) await store.abortReplacement(handle)
    } catch {
      /* 정리 실패는 원래 오류를 가리지 않는다 */
    }
    throw e
  } finally {
    opts.signal?.removeEventListener('abort', onAbort)
  }
}

export interface LocalPinMemo {
  get(key: string): RoadLine[] | undefined
  set(key: string, value: RoadLine[]): void
}

/**
 * 저장된 주변 핀에서 현재 위치 주변 도로선을 꺼낸다(오프라인).
 * 약도 bbox 와 교차하는 z13 타일을 가진 핀을 가까운 순으로 살펴, 저장된 타일을 파싱·클리핑한다.
 * 핀이 없거나 해당 타일이 없으면 null.
 */
export async function loadLocalPinLines(
  store: OfflineRoadPackStore,
  lat: number,
  lon: number,
  opts: { spanM?: number; signal?: AbortSignal; memo?: LocalPinMemo } = {},
): Promise<RoadLine[] | null> {
  if (!validLatLon(lat, lon)) return null
  let metas: StoredRoadPackMeta[]
  try {
    metas = await store.listMeta()
  } catch {
    return null
  }
  const pins = metas
    .filter(isLocalPinMeta)
    .filter((p) => p.version === LOCAL_PIN_SCHEMA && p.zoom === OFM_ROADS_ZOOM)
    .slice()
    .sort((a, b) => haversineM(lat, lon, a.center[0], a.center[1]) - haversineM(lat, lon, b.center[0], b.center[1]))
  if (pins.length === 0) return null
  const spanM = opts.spanM && Number.isFinite(opts.spanM) ? opts.spanM : OFM_DEFAULT_SPAN_M
  const bbox = sketchBbox(lat, lon, spanM)
  const needed = tilesForBbox(bbox, OFM_ROADS_ZOOM, OFM_MAX_TILES)
  if (needed.length === 0) return null
  for (const pin of pins) {
    if (opts.signal?.aborted) return null
    const have = needed.filter((t) => pin.files.includes(ofmTileFileKey(t)))
    if (have.length === 0) continue
    const batches: RoadLine[] = []
    for (const t of have) {
      const key = ofmTileFileKey(t)
      // v0.6.3 LP-03 — 메모 키에 핀 저장 세대(저장 시각·타일 수)를 포함해 재저장·삭제 뒤 오른 타일 메모를 재사용하지 않는다
      const generation = `${pin.downloadedAt}|${pin.tileCount ?? pin.files.length}`
      const memoKey = `${pin.id}@${generation}|${key}`
      const cached = opts.memo?.get(memoKey)
      if (cached) {
        batches.push(...cached)
        continue
      }
      let bytes: Uint8Array | null = null
      try {
        bytes = await store.getBundle(pin.id, key)
      } catch {
        bytes = null
      }
      if (!bytes) continue
      let lines: RoadLine[] = []
      try {
        lines = parseOfmTransportation(bytes, t.z, t.x, t.y)
      } catch {
        lines = []
      }
      opts.memo?.set(memoKey, lines)
      batches.push(...lines)
    }
    if (batches.length === 0) continue
    const clipped = clipRoadLinesToBbox(batches, bbox)
    if (clipped.length > 0) return clipped
  }
  return null
}
