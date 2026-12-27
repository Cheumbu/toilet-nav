/** 위경도 기반 거리 정렬 등 팩 디코딩 — 팩 JSON(gzip) → Facility[] */
import type { Facility, LayerId } from '../data/types.ts'
import { bearingDeg, haversineM, validLatLon } from './geo.ts'
import { gunzipBytes } from './inflate.ts'

export interface DecodedPack {
  packId: string
  dataVersion: string
  cell: number
  tiles: string[]
  items: Facility[]
}

/** 13컬럼 행 → Facility. 팩에 선택 컬럼(13=level, 14=entrance)이 있으면 읽는다. */
export function rowToFacility(row: unknown[], layer: LayerId, dataVersion?: string | null): Facility | null {
  if (!Array.isArray(row) || row.length < 13) return null
  const lat = Number(row[1])
  const lon = Number(row[2])
  if (!validLatLon(lat, lon)) return null
  const refs = Array.isArray(row[10]) ? (row[10] as unknown[]).map(String) : []
  const facility: Facility = {
    id: String(row[0]),
    lat,
    lon,
    name: (row[3] as string | null) ?? null,
    access: (row[4] as string | null) ?? null,
    opening_hours: (row[5] as string | null) ?? null,
    timezone: (row[6] as string | null) ?? null,
    fee: (row[7] as string | null) ?? null,
    wheelchair: (row[8] as string | null) ?? null,
    changing_table: (row[9] as string | null) ?? null,
    source_refs: refs,
    source_updated_at: (row[11] as string | null) ?? null,
    location_confidence: row[12] == null ? null : Number(row[12]),
    layer,
    data_version: dataVersion ?? null,
  }
  if (row.length > 13 && row[13] != null) facility.level = String(row[13])
  if (row.length > 14 && row[14] != null) facility.entrance = String(row[14])
  return facility
}

export function decodePack(data: unknown, layer: LayerId): DecodedPack {
  const d = (data ?? {}) as Record<string, unknown>
  const items = Array.isArray(d.items) ? d.items : []
  const facilities: Facility[] = []
  for (const row of items) {
    const f = rowToFacility(row as unknown[], layer, typeof d.v === 'string' ? d.v : null)
    if (f) facilities.push(f)
  }
  return {
    packId: String(d.p ?? ''),
    dataVersion: String(d.v ?? ''),
    cell: Number(d.cell ?? 0.01),
    tiles: Array.isArray(d.tiles) ? (d.tiles as unknown[]).map(String) : [],
    items: facilities,
  }
}

/**
 * gzip 바이트 → JSON.
 *  - `DecompressionStream('gzip')` 우선(브라우저·Node 22), 미지원·실패 시 순수 JS inflate 로 폴백.
 *    (iOS 16.4 미만 WKWebView 등에서 전체 팩 로드가 실패하던 문제 대응)
 */
export async function gunzipJson(bytes: Uint8Array): Promise<unknown> {
  let raw: Uint8Array
  let streamed = false
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('gzip')
      const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(ds)
      const buf = await new Response(stream).arrayBuffer()
      raw = new Uint8Array(buf)
      streamed = true
    } catch {
      raw = gunzipBytes(bytes)
    }
  } else {
    raw = gunzipBytes(bytes)
  }
  void streamed
  return JSON.parse(new TextDecoder('utf-8').decode(raw))
}

export interface NearbyFacility<T extends Facility = Facility> {
  facility: T
  distanceM: number
  bearingDeg: number
}

/** Haversine 거리로 정렬(가까운 순). radiusM 을 주면 그 밖은 제외. */
export function sortByDistance<T extends Facility>(items: T[], lat: number, lon: number, radiusM?: number): NearbyFacility<T>[] {
  const out: NearbyFacility<T>[] = []
  for (const f of items) {
    const d = haversineM(lat, lon, f.lat, f.lon)
    if (radiusM != null && d > radiusM) continue
    out.push({ facility: f, distanceM: d, bearingDeg: bearingDeg(lat, lon, f.lat, f.lon) })
  }
  out.sort((a, b) => a.distanceM - b.distanceM || a.facility.id.localeCompare(b.facility.id))
  return out
}
