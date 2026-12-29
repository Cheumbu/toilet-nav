/**
 * v0.9.1 — OpenFreeMap z14 상세 약도 레이어(선택적 파싱) — 4인 회의 REPORT.md §3-2 그대로.
 *
 *  - 기본 간선 약도(z13 · 한국 roads/kr) 위에 **병행 합성**하는 상세 레이어만 뽑는다:
 *      · building  : 최소 면적(MAP_POLICY.buildingMinAreaM2) 이상 링만
 *      · park / landcover(green) : 공원 채움
 *      · water     : 하천·물 채움
 *      · transportation(minor/service/footway/pedestrian/path) : 골목·보행로(단순화 5m)
 *      · 라벨 후보 : 역 이름(poi railway/subway) 또는 핵심 도로명(transportation_name)
 *  - **POI 는 그리지 않는다**(상점·식당 등 전면 제외 — 라벨 후보만 최대 1개).
 *  - 간선(motorway~tertiary)은 여기서 뽑지 않는다 — 기존 z13 · roads/kr 간선 렌더가 그대로 맡는다.
 *  - 상세 타일 캐시는 공용 20 MiB LRU 와 다른 레이어(`ofm-detail`)에 두고 6 MiB 상한을 강제한다.
 */
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { MAP_POLICY } from '../config.ts'
import type { DetailLine, DetailLabel, SketchDetailSource } from '../core/roads.ts'
import { simplifyLine, tilePointToLatLon } from './ofm.ts'

export type DetailMinorKind = DetailLine['kind']

/** OpenMapTiles transportation.class → 상세 골목 종류 */
export const DETAIL_MINOR_CLASS: Record<string, DetailMinorKind> = {
  minor: 'minor',
  service: 'service',
  footway: 'footway',
  pedestrian: 'pedestrian',
  path: 'path',
}

/** 라벨 도로명 우선순위 — 작을수록 우선(간선 → 골목 → 보행로) */
export const DETAIL_ROAD_RANK: Record<string, number> = {
  motorway: 1,
  trunk: 2,
  primary: 3,
  secondary: 4,
  tertiary: 5,
  minor: 6,
  service: 7,
  pedestrian: 8,
  footway: 9,
  path: 10,
}

/** 공원으로 그릴 landcover class(OpenMapTiles) */
export const DETAIL_GREEN_CLASSES = new Set([
  'grass', 'wood', 'forest', 'meadow', 'recreation_ground', 'garden', 'village_green',
  'park', 'pitch', 'cemetery', 'grave_yard', 'scrub', 'wetland', 'heath',
])

export interface OfmDetailRoadLabel extends DetailLabel {
  rank: number
}

export interface OfmDetailTile {
  buildings: Array<Array<[number, number]>>
  parks: Array<Array<[number, number]>>
  water: Array<Array<[number, number]>>
  minor: DetailLine[]
  stations: DetailLabel[]
  roads: OfmDetailRoadLabel[]
}

export function emptyOfmDetailTile(): OfmDetailTile {
  return { buildings: [], parks: [], water: [], minor: [], stations: [], roads: [] }
}

/** v0.9.2 — 상세 로더 반환 계약(D-03·DX-02·DZ-34). 실패·빈 타일·부분 성공을 명시적으로 구분한다. */
export type DetailTileStatus = 'ok' | 'empty' | 'failed'

export interface DetailTileCoverage {
  /** "z/x/y" */
  key: string
  z: number
  x: number
  y: number
  /** [south, west, north, east] */
  bbox: [number, number, number, number]
  status: DetailTileStatus
}

export type DetailLoadStatus = 'ready' | 'partial' | 'empty' | 'failed' | 'disabled'

export interface DetailLoadResult {
  status: DetailLoadStatus
  /** ready·partial 일 때만 상세 소스 */
  source: SketchDetailSource | null
  /** 요청 영역의 타일별 결과(커버리지 판정에 쓴다) */
  tiles: DetailTileCoverage[]
  /** 실패해 아직 못 받은 타일 키(추후 보완 요청 대상) */
  missing: string[]
  /** 이 시각(ms epoch)까지 실패 타일을 다시 요청하지 않는다 — 백오프 없으면 null */
  retryAt: number | null
}

export function emptyDetailLoadResult(status: DetailLoadStatus = 'empty'): DetailLoadResult {
  return { status, source: null, tiles: [], missing: [], retryAt: null }
}

/** 타일에 표시할 상세 객체가 하나라도 있는가(정상 빈 타일 판정) */
export function detailTileHasContent(t: OfmDetailTile): boolean {
  return (
    t.buildings.length > 0 || t.parks.length > 0 || t.water.length > 0 || t.minor.length > 0 ||
    t.stations.length > 0 || t.roads.length > 0
  )
}

/** 링(위경도 [lat,lon])의 평면 면적(m²) — 중심 위도 기준 등장방형 근사 */
export function ringAreaM2(ring: Array<[number, number]>): number {
  const n = ring.length
  if (n < 3) return 0
  let latSum = 0
  for (const p of ring) latSum += p[0]
  const lat0 = latSum / n
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320
  const ky = 110540
  let s = 0
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    s += a[1] * kx * (b[0] * ky) - b[1] * kx * (a[0] * ky)
  }
  return Math.abs(s) / 2
}

function ringCentroid(ring: Array<[number, number]>): [number, number] {
  let la = 0
  let lo = 0
  for (const p of ring) {
    la += p[0]
    lo += p[1]
  }
  return [la / ring.length, lo / ring.length]
}

function pickNames(props: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const k of ['name:ko', 'name', 'name:en']) {
    const v = props[k]
    if (typeof v !== 'string') continue
    const s = v.trim()
    if (s.length > 0 && !out.includes(s)) out.push(s)
  }
  return out
}

function pickName(props: Record<string, unknown>): string | null {
  return pickNames(props)[0] ?? null
}

function readRings(f: { loadGeometry(): unknown }, z: number, tx: number, ty: number, extent: number): Array<Array<[number, number]>> {
  let geom: Array<Array<{ x: number; y: number }>>
  try {
    geom = f.loadGeometry() as Array<Array<{ x: number; y: number }>>
  } catch {
    return []
  }
  const out: Array<Array<[number, number]>> = []
  for (const ring of geom ?? []) {
    if (!ring || ring.length < 3) continue
    const pts: Array<[number, number]> = []
    for (const p of ring) {
      const ll = tilePointToLatLon(z, tx, ty, p.x, p.y, extent)
      const last = pts[pts.length - 1]
      if (last && last[0] === ll[0] && last[1] === ll[1]) continue
      pts.push(ll)
    }
    if (pts.length >= 3) out.push(pts)
  }
  return out
}

/**
 * z14 MVT 타일 1장 → 상세 레이어. 실패(깨진 타일·레이어 없음)는 빈 결과.
 * 레이어·속성 단계에서 먼저 거른다(POI 미파싱 · 건물 최소 면적 · 골목 5m 단순화).
 */
export function parseOfmDetailTile(bytes: Uint8Array, z: number, tx: number, ty: number): OfmDetailTile {
  const out = emptyOfmDetailTile()
  let vt: VectorTile
  try {
    vt = new VectorTile(new PbfReader(bytes))
  } catch {
    return out
  }
  // 1) 건물 — 최소 면적 이상만(정점 상한은 약도 모델이 투영 후 강제)
  const bLayer = vt.layers['building']
  if (bLayer) {
    const extent = bLayer.extent || 4096
    for (let i = 0; i < bLayer.length; i++) {
      let f
      try {
        f = bLayer.feature(i)
      } catch {
        continue
      }
      if (f.type !== 3) continue
      for (const ring of readRings(f, z, tx, ty, extent)) {
        if (ringAreaM2(ring) < MAP_POLICY.buildingMinAreaM2) continue
        out.buildings.push(ring)
      }
    }
  }
  // 2) 공원 — park 레이어 + landcover(green class)
  for (const layerName of ['park', 'landcover'] as const) {
    const layer = vt.layers[layerName]
    if (!layer) continue
    const extent = layer.extent || 4096
    for (let i = 0; i < layer.length; i++) {
      let f
      try {
        f = layer.feature(i)
      } catch {
        continue
      }
      if (f.type !== 3) continue
      const cls = (f.properties as Record<string, unknown>).class
      if (layerName === 'landcover' && !(typeof cls === 'string' && DETAIL_GREEN_CLASSES.has(cls))) continue
      for (const ring of readRings(f, z, tx, ty, extent)) out.parks.push(ring)
    }
  }
  // 3) 물
  const wLayer = vt.layers['water']
  if (wLayer) {
    const extent = wLayer.extent || 4096
    for (let i = 0; i < wLayer.length; i++) {
      let f
      try {
        f = wLayer.feature(i)
      } catch {
        continue
      }
      if (f.type !== 3) continue
      for (const ring of readRings(f, z, tx, ty, extent)) out.water.push(ring)
    }
  }
  // 4) 골목·이면·보행로 + 도로명 라벨 후보
  const tLayer = vt.layers['transportation']
  if (tLayer) {
    const extent = tLayer.extent || 4096
    for (let i = 0; i < tLayer.length; i++) {
      let f
      try {
        f = tLayer.feature(i)
      } catch {
        continue
      }
      if (f.type !== 2) continue
      const props = f.properties as Record<string, unknown>
      const cls = typeof props.class === 'string' ? props.class : ''
      const kind = DETAIL_MINOR_CLASS[cls]
      if (!kind) continue
      if (props.brunnel === 'tunnel') continue
      let rings: Array<Array<{ x: number; y: number }>>
      try {
        rings = f.loadGeometry() as Array<Array<{ x: number; y: number }>>
      } catch {
        continue
      }
      for (const ring of rings) {
        if (!ring || ring.length < 2) continue
        const pts: Array<[number, number]> = []
        let prevX = NaN
        let prevY = NaN
        for (const p of ring) {
          if (p.x === prevX && p.y === prevY) continue
          prevX = p.x
          prevY = p.y
          pts.push(tilePointToLatLon(z, tx, ty, p.x, p.y, extent))
        }
        if (pts.length < 2) continue
        const simp = simplifyLine(pts, MAP_POLICY.detailSimplifyTolM)
        if (simp.length >= 2) out.minor.push({ kind, points: simp })
      }
    }
  }
  // 5) 라벨 후보 — 역(지하철·철도역) 또는 핵심 도로명 (POI 상점 등은 여기서도 버린다)
  const poiLayer = vt.layers['poi']
  if (poiLayer) {
    const extent = poiLayer.extent || 4096
    for (let i = 0; i < poiLayer.length; i++) {
      let f
      try {
        f = poiLayer.feature(i)
      } catch {
        continue
      }
      const props = f.properties as Record<string, unknown>
      const cls = typeof props.class === 'string' ? props.class : ''
      const sub = typeof props.subclass === 'string' ? props.subclass : ''
      const isStation = cls === 'railway' && (sub === 'subway' || sub === 'station' || sub === 'halt' || sub === 'tram_stop')
      if (!isStation) continue
      const names = pickNames(props)
      if (names.length === 0) continue
      let pos: [number, number] | null = null
      try {
        const geom = f.loadGeometry() as Array<Array<{ x: number; y: number }>>
        const p = geom?.[0]?.[0]
        if (p) pos = tilePointToLatLon(z, tx, ty, p.x, p.y, extent)
      } catch {
        pos = null
      }
      if (pos) out.stations.push({ text: names[0], lat: pos[0], lon: pos[1], kind: 'station', ...(names.length > 1 ? { alts: names.slice(1) } : {}) })
    }
  }
  const tnLayer = vt.layers['transportation_name']
  if (tnLayer) {
    const extent = tnLayer.extent || 4096
    for (let i = 0; i < tnLayer.length; i++) {
      let f
      try {
        f = tnLayer.feature(i)
      } catch {
        continue
      }
      const props = f.properties as Record<string, unknown>
      const cls = typeof props.class === 'string' ? props.class : ''
      const rank = DETAIL_ROAD_RANK[cls]
      if (rank == null) continue
      const names = pickNames(props)
      if (names.length === 0) continue
      let pos: [number, number] | null = null
      try {
        const geom = f.loadGeometry() as Array<Array<{ x: number; y: number }>>
        const ring = geom?.[0]
        if (ring && ring.length > 0) {
          const p = ring[Math.floor(ring.length / 2)]
          pos = tilePointToLatLon(z, tx, ty, p.x, p.y, extent)
        }
      } catch {
        pos = null
      }
      if (pos) out.roads.push({ text: names[0], lat: pos[0], lon: pos[1], kind: 'road', rank, ...(names.length > 1 ? { alts: names.slice(1) } : {}) })
    }
  }
  return out
}

/** 링이 bbox 와 겹치는가(정점 하나라도 안이거나 bbox 가 링 안에 있으면 겹침) */
export function ringIntersectsBbox(ring: Array<[number, number]>, bb: [number, number, number, number]): boolean {
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const [la, lo] of ring) {
    if (la < minLat) minLat = la
    if (la > maxLat) maxLat = la
    if (lo < minLon) minLon = lo
    if (lo > maxLon) maxLon = lo
  }
  return maxLat >= bb[0] && minLat <= bb[2] && maxLon >= bb[1] && minLon <= bb[3]
}

/**
 * 타일 여러 장 → 약도 bbox 안 상세 소스 하나로 합친다.
 *  · 라벨: 역 이름 우선(bbox 중심에 가장 가까운 역) → 없으면 핵심 도로명(우선순위 → 거리).
 */
export function mergeOfmDetailTiles(tiles: OfmDetailTile[], bb: [number, number, number, number]): SketchDetailSource {
  const buildings: Array<Array<[number, number]>> = []
  const parks: Array<Array<[number, number]>> = []
  const water: Array<Array<[number, number]>> = []
  const minor: DetailLine[] = []
  const stations: DetailLabel[] = []
  const roads: OfmDetailRoadLabel[] = []
  for (const t of tiles) {
    for (const r of t.buildings) if (ringIntersectsBbox(r, bb)) buildings.push(r)
    for (const r of t.parks) if (ringIntersectsBbox(r, bb)) parks.push(r)
    for (const r of t.water) if (ringIntersectsBbox(r, bb)) water.push(r)
    for (const ln of t.minor) minor.push(ln)
    for (const s of t.stations) stations.push(s)
    for (const r of t.roads) roads.push(r)
  }
  const cLat = (bb[0] + bb[2]) / 2
  const cLon = (bb[1] + bb[3]) / 2
  const dist2 = (lat: number, lon: number): number => (lat - cLat) ** 2 + ((lon - cLon) * Math.cos((cLat * Math.PI) / 180)) ** 2
  let label: DetailLabel | null = null
  if (stations.length > 0) {
    stations.sort((a, b) => dist2(a.lat, a.lon) - dist2(b.lat, b.lon))
    label = stations[0]
  } else if (roads.length > 0) {
    roads.sort((a, b) => a.rank - b.rank || dist2(a.lat, a.lon) - dist2(b.lat, b.lon))
    label = {
      text: roads[0].text, lat: roads[0].lat, lon: roads[0].lon, kind: 'road',
      ...(roads[0].alts && roads[0].alts.length > 0 ? { alts: roads[0].alts } : {}),
    }
  }
  return { buildings, parks, water, minor, label }
}

/** 상세 소스의 대략 규모(진단·캐시 태그용) */
export function detailSourceSummary(src: SketchDetailSource | null | undefined): { buildings: number; parks: number; water: number; minor: number; label: string | null } {
  return {
    buildings: src?.buildings?.length ?? 0,
    parks: src?.parks?.length ?? 0,
    water: src?.water?.length ?? 0,
    minor: src?.minor?.length ?? 0,
    label: src?.label?.text ?? null,
  }
}

/** 바이트 상한(LRU) — 상세 세션 메모리(8 MiB) 예산을 강제한다.
 *  v0.9.2 — 새 항목 하나가 상한을 넘으면 기존 항목을 축출하지 않고 저장을 거부한다(GM-20 자기축출 금지).
 *  IndexedDB `ofm-detail` 6 MiB 예산은 cache.ts 의 레이어 상한이 직접 집행한다(D-04).
 */
export class DetailByteBudget {
  private order: Array<{ key: string; size: number }> = []
  private used = 0
  constructor(readonly maxBytes: number) {}

  get bytes(): number {
    return this.used
  }

  has(key: string): boolean {
    return this.order.some((e) => e.key === key)
  }

  keys(): string[] {
    return this.order.map((e) => e.key)
  }

  /** 키를 넣고 상한을 넘으면 가장 오래된 키부터 돌려준다(호출부가 저장소에서 지운다).
   *  항목 자체가 상한보다 크면 기존 항목을 그대로 두고 거부한다(반환 [], has(key)=false). */
  admit(key: string, size: number): string[] {
    const s = Math.max(0, size)
    if (s > this.maxBytes) {
      const idx = this.order.findIndex((e) => e.key === key)
      if (idx >= 0) {
        this.used -= this.order[idx].size
        this.order.splice(idx, 1)
      }
      return []
    }
    const idx = this.order.findIndex((e) => e.key === key)
    if (idx >= 0) {
      this.used -= this.order[idx].size
      this.order.splice(idx, 1)
    }
    this.order.push({ key, size: s })
    this.used += s
    const evicted: string[] = []
    while (this.used > this.maxBytes && this.order.length > 0) {
      const old = this.order.shift() as { key: string; size: number }
      this.used -= old.size
      if (old.key !== key) evicted.push(old.key)
    }
    return evicted
  }

  clear(): void {
    this.order = []
    this.used = 0
  }
}
