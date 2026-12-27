/**
 * 글로벌 공간 인덱스(geoindex, v0.5.0) — 0.25° 격자 셀 → 주변 팩 목록.
 *
 * - 파일: `odbl/geoindex.<sha12>.json.gz` (manifest.geoindex.file) — 내용 해시 파일명의 불변 자산.
 * - 구조: { grid_deg: 0.25, packs: [[region, pack_id, file, bytes, items, bbox]], cells: { "row_col": "i,j,…" } }
 *   - row = floor((lat + 90) / grid_deg), col = floor((lon + 180) / grid_deg)
 *   - cells["row_col"] = 그 0.25° 셀에 0.05° 타일이 하나라도 들어가는 팩의 0-based 인덱스
 * - 국가 bbox(합집합)로 지역을 고르던 `region-bboxes.ts` 를 대체한다:
 *   국경·월경지·해외령에서도 그 좌표의 실제 타일이 속한 팩(여러 나라 포함)을 정확히 찾는다.
 */
import { haversineM, validLatLon } from '../core/geo.ts'

/** packs 배열의 한 항목 */
export interface GeoPack {
  /** 지역 코드(ISO alpha-2 소문자) — 팩 파일 경로 `regions/<cc>/<f>` */
  cc: string
  /** 팩 id */
  p: string
  /** `regions/<cc>/` 아래 상대 파일 경로(예: packs/pXXXX.<sha12>.json.gz) */
  f: string
  /** gzip 바이트 수 */
  b: number
  /** 시설 수 */
  n: number
  /** 시설 좌표 bbox [south, west, north, east] */
  bb: [number, number, number, number]
}

export interface GeoIndex {
  gridDeg: number
  packs: GeoPack[]
  /** 셀 키 "row_col" → 팩 인덱스 배열 */
  cells: Record<string, number[]>
  version?: string | null
}

export interface RawGeoIndex {
  dataset?: string
  schema_version?: number
  version?: string
  data_version?: string
  grid_deg?: number
  tile_deg?: number
  packs?: unknown
  cells?: unknown
}

/** manifest.geoindex 블록(선택) */
export interface GeoIndexManifestMeta {
  schema_version?: number
  file: string
  sha256?: string
  bytes?: number
  grid_deg?: number
  tile_deg?: number
  packs?: number
  cells?: number
  pack_refs?: number
  max_packs_per_cell?: number
  built_at?: string
  note?: string
}

export const DEFAULT_GRID_DEG = 0.25

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function toBbox(v: unknown): [number, number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 4) return null
  const b = v.map(Number)
  if (!b.every((x) => Number.isFinite(x))) return null
  return [b[0], b[1], b[2], b[3]]
}

/** geoindex.json.gz 을 푼 객체 → GeoIndex. 형식이 어긋나면 Error. */
export function parseGeoIndex(raw: unknown): GeoIndex {
  const d = (raw ?? {}) as RawGeoIndex
  const gridDeg = isNum(d.grid_deg) && d.grid_deg > 0 ? d.grid_deg : DEFAULT_GRID_DEG
  if (!Array.isArray(d.packs) || d.packs.length === 0) throw new Error('geoindex: missing packs')
  const packs: GeoPack[] = []
  for (const row of d.packs as unknown[]) {
    if (!Array.isArray(row) || row.length < 6) throw new Error('geoindex: bad pack row')
    const [cc, p, f, b, n, bbRaw] = row as unknown[]
    const bb = toBbox(bbRaw)
    if (typeof cc !== 'string' || typeof p !== 'string' || typeof f !== 'string' || !bb) {
      throw new Error('geoindex: bad pack fields')
    }
    packs.push({
      cc,
      p,
      f,
      b: Number(b) || 0,
      n: Number(n) || 0,
      bb,
    })
  }
  const cellsIn = d.cells
  const cells: Record<string, number[]> = {}
  if (cellsIn && typeof cellsIn === 'object' && !Array.isArray(cellsIn)) {
    for (const [k, v] of Object.entries(cellsIn as Record<string, unknown>)) {
      if (typeof v === 'string') {
        const arr = v.length === 0 ? [] : v.split(',').map((x) => Number(x) || 0)
        cells[k] = arr
      } else if (Array.isArray(v)) {
        cells[k] = v.map((x) => Number(x) || 0)
      }
    }
  } else if (Array.isArray(cellsIn)) {
    for (const row of cellsIn as unknown[]) {
      if (Array.isArray(row) && row.length >= 3) {
        const [r, c, idx] = row as [number, number, unknown]
        if (Array.isArray(idx)) cells[`${r}_${c}`] = idx.map((x) => Number(x) || 0)
      }
    }
  }
  if (Object.keys(cells).length === 0) throw new Error('geoindex: missing cells')
  const version = typeof d.version === 'string' ? d.version : typeof d.data_version === 'string' ? d.data_version : null
  return { gridDeg, packs, cells, version }
}

/** 위도 → 격자 행(0 … 180/grid - 1) */
export function geoCellRow(lat: number, gridDeg: number): number {
  return Math.floor((lat + 90) / gridDeg)
}

/** 경도 → 격자 열(0 … 360/grid - 1, -180° 가 0) */
export function geoCellCol(lon: number, gridDeg: number): number {
  return Math.floor((lon + 180) / gridDeg)
}

export function geoCellKey(row: number, col: number): string {
  return `${row}_${col}`
}

/**
 * 반경(원)을 감싸는 위경도 사각형이 걸치는 격자 셀 키들.
 * 경도는 ±180° 경계에서 열을 감아(wrap) 서쪽·동쪽 끝나라는 같은 셀 키를 쓴다.
 */
export function geoCellKeysForRadius(lat: number, lon: number, radiusM: number, gridDeg: number): string[] {
  const dLat = radiusM / 111_320
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180))
  const dLon = dLat / cosLat
  const rows = Math.round(180 / gridDeg)
  const cols = Math.round(360 / gridDeg)
  const r0 = Math.max(0, Math.floor((lat - dLat + 90) / gridDeg))
  const r1 = Math.min(rows - 1, Math.floor((Math.min(90, lat + dLat) + 90) / gridDeg))
  const c0 = Math.floor((lon - dLon + 180) / gridDeg)
  const c1 = Math.floor((lon + dLon + 180) / gridDeg)
  const out: string[] = []
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const cc = ((c % cols) + cols) % cols
      out.push(`${r}_${cc}`)
    }
  }
  return out
}

/** 점 → 팩 bbox 사각형까지의 최단 거리(m). bbox 안이면 0. */
export function bboxDistanceM(lat: number, lon: number, bb: [number, number, number, number]): number {
  const clat = Math.min(Math.max(lat, bb[0]), bb[2])
  const clon = Math.min(Math.max(lon, bb[1]), bb[3])
  return haversineM(lat, lon, clat, clon)
}

/**
 * 위치 주변의 실제 팩 선택 — 반경 사각형에 걸친 0.25° 셀의 팩 후보 중
 * bbox 거리 ≤ radiusM 인 팩을 가까운 순으로 최대 maxPacks 개.
 * 같은 거리(0 등)면 bbox 면적이 작은 팩(더 좁은 범위)을 먼저 고른다 — 넓은 띠 모양 bbox
 * (예: 싱가포르에서 마주치는 my 팩)이 같은 셀의 지역 팩보다 앞서지 않는다.
 * (반경 밖으로 자동 확장하지 않는다 — 장거리 자동 추천 금지)
 */
export function selectGeoPacks(
  index: GeoIndex,
  lat: number,
  lon: number,
  radiusM: number,
  maxPacks = 6,
): GeoPack[] {
  if (!validLatLon(lat, lon) || !(radiusM > 0)) return []
  const keys = geoCellKeysForRadius(lat, lon, radiusM, index.gridDeg)
  const seen = new Set<number>()
  const hits: Array<{ i: number; d: number; a: number }> = []
  for (const k of keys) {
    const arr = index.cells[k]
    if (!arr) continue
    for (const i of arr) {
      if (seen.has(i)) continue
      seen.add(i)
      const p = index.packs[i]
      if (!p) continue
      const d = bboxDistanceM(lat, lon, p.bb)
      if (d <= radiusM) {
        const a = Math.max(1e-9, (p.bb[2] - p.bb[0]) * (p.bb[3] - p.bb[1]))
        hits.push({ i, d, a })
      }
    }
  }
  hits.sort((x, y) => x.d - y.d || x.a - y.a || x.i - y.i)
  return hits.slice(0, Math.max(0, maxPacks)).map((h) => index.packs[h.i])
}
