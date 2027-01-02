/**
 * roads 팩(한국 간선) 디코딩 + 288×144 약도 모델(북쪽 고정).
 *
 * 인코딩(roads_build.py/manifest.encoding 과 동일):
 *  - 0.05° 타일: t{floor((lat+90)*20)}_{floor((lon+180)*20)} · 원점 = (a/20-90, b/20-180)
 *  - 0.5° 번들: b{floor(a/10)}_{floor(b/10)} · JSON {"b", "td":0.05, "tiles": {tileKey: [[class, x0,y0,dx1,dy1,...], ...]}}
 *  - 좌표: 1e-5° 정수, 타일 원점 기준. 첫 점 절대, 이후 직전 점 기준 델타.
 *  - class: 1 motorway · 2 trunk · 3 primary · 4 secondary · 5 tertiary · 11~15 각 _link
 */
import { haversineM, normalizeDeg } from './geo.ts'
import {
  MAP_POLICY,
  ROUTE_SKETCH_ANCHOR_BANNER_TOP_PX,
  ROUTE_SKETCH_ANCHOR_SPAN_STEP_M,
  ROUTE_SKETCH_ANCHOR_TOP_PX,
  ROUTE_SKETCH_SPAN_MAX_M,
  ROUTE_SKETCH_SPAN_MIN_M,
  ROUTE_V2_OVERVIEW_MIN_M,
  ROUTE_V2_SPAN_MAX_M,
  ROUTE_V2_SPAN_TOP_PX,
  SKETCH_HEIGHT,
  SKETCH_PASSED_TAIL_M,
  SKETCH_SPAN_MAX_M,
  SKETCH_SPAN_MIN_M,
  SKETCH_WIDTH,
} from '../config.ts'
import type { RouteTracker, TrackerState } from './routing/tracker.ts'

export const ROAD_TILE_DEG = 0.05
export const ROAD_BUNDLE_DEG = 0.5
export const ROAD_COORD_SCALE = 100000

export interface RoadsManifestBundle {
  b: string
  f: string
  bytes: number
  sha256: string
  tiles: number
  lines: number
  points: number
  bb: [number, number, number, number]
  block_bb?: [number, number, number, number]
}

export interface RoadsManifest {
  dataset: string
  layer: string
  region: string
  version: string
  license: string
  attribution: Record<string, string>
  tile_deg: number
  bundle_deg: number
  stats: Record<string, unknown>
  bundles: RoadsManifestBundle[]
  encoding?: Record<string, unknown>
}

export interface RoadsBundle {
  b: string
  td: number
  tiles: Record<string, number[][]>
}

export interface RoadLine {
  classCode: number
  points: Array<[number, number]> // [lat, lon]
}

export function tileIndex(lat: number, lon: number): [number, number] {
  return [Math.floor((lat + 90) * 20), Math.floor((lon + 180) * 20)]
}

export function tileKeyFor(lat: number, lon: number): string {
  const [a, b] = tileIndex(lat, lon)
  return `t${a}_${b}`
}

export function parseTileKey(tk: string): [number, number] {
  const [a, b] = tk.slice(1).split('_')
  return [Number(a), Number(b)]
}

export function tileOrigin(ta: number, tb: number): [number, number] {
  return [ta / 20 - 90, tb / 20 - 180]
}

export function bundleKeyForTile(tk: string): string {
  const [a, b] = parseTileKey(tk)
  return `b${Math.floor(a / 10)}_${Math.floor(b / 10)}`
}

export function bundleKeyFor(lat: number, lon: number): string {
  return bundleKeyForTile(tileKeyFor(lat, lon))
}

export function parseBundleKey(b: string): [number, number] {
  const [a, c] = b.slice(1).split('_')
  return [Number(a), Number(c)]
}

export function decodeRoadLine(line: number[], tileKey: string): RoadLine {
  const [ta, tb] = parseTileKey(tileKey)
  const [lat0, lon0] = tileOrigin(ta, tb)
  const classCode = line[0]
  let x = line[1]
  let y = line[2]
  const points: Array<[number, number]> = [[lat0 + x / ROAD_COORD_SCALE, lon0 + y / ROAD_COORD_SCALE]]
  for (let i = 3; i + 1 < line.length; i += 2) {
    x += line[i]
    y += line[i + 1]
    points.push([lat0 + x / ROAD_COORD_SCALE, lon0 + y / ROAD_COORD_SCALE])
  }
  return { classCode, points }
}

export function linesInTile(bundle: RoadsBundle | null | undefined, tileKey: string): RoadLine[] {
  const raw = bundle?.tiles?.[tileKey]
  if (!raw) return []
  const out: RoadLine[] = []
  for (const ln of raw) {
    if (Array.isArray(ln) && ln.length >= 5) out.push(decodeRoadLine(ln, tileKey))
  }
  return out
}

/** 현재 위치 주변 타일(3×3) 중 주어진 번들 맵에 있는 도로선을 모은다. */
export function linesAround(bundles: Map<string, RoadsBundle>, lat: number, lon: number): RoadLine[] {
  const [ta, tb] = tileIndex(lat, lon)
  const out: RoadLine[] = []
  for (let da = -1; da <= 1; da++) {
    for (let db = -1; db <= 1; db++) {
      const tk = `t${ta + da}_${tb + db}`
      const bk = bundleKeyForTile(tk)
      const b = bundles.get(bk)
      if (!b) continue
      out.push(...linesInTile(b, tk))
    }
  }
  return out
}

export const ROAD_CLASS_NAMES: Record<number, string> = {
  1: 'motorway', 2: 'trunk', 3: 'primary', 4: 'secondary', 5: 'tertiary',
  11: 'motorway_link', 12: 'trunk_link', 13: 'primary_link', 14: 'secondary_link', 15: 'tertiary_link',
}

// --------------------------------------------------------------------------- sketch model
export interface SketchLine {
  classCode: number
  px: Array<[number, number]>
}

export interface SketchRouteOverlay {
  /** 지나온 경로(현재 위치 투영점까지) — 밝기 7 · 2px. v0.9.6 — 현재 위치에서 거꾸로 25m 꼬리만 */
  passed: Array<[number, number]>
  /** 앞으로 갈 경로 — 밝기 15 · 3px + 검정 헤일로 1px + 진행 방향 쉐브론 절단 */
  ahead: Array<[number, number]>
  /** 다음 회전 지점(화면 좌표) — 검정 원 + 밝기 15 링 */
  nextTurn: [number, number] | null
}

// --------------------------------------------------------------------------- v0.9.1 z14 상세 약도(건물·골목·공원·라벨)
/** 상세 레이어 원시 지오메트리(위경도 [lat, lon]) — 약도 모델이 화면 좌표로 투영·필터·클램프한다 */
export interface DetailLine {
  kind: 'minor' | 'service' | 'footway' | 'pedestrian' | 'path'
  points: Array<[number, number]>
}

export interface DetailLabel {
  text: string
  lat: number
  lon: number
  kind: 'station' | 'road'
  /** v0.9.2 — 글리프 미지원 시 폴백 이름(예: `name:en`) — D-06 */
  alts?: string[]
}

export interface SketchDetailSource {
  buildings: Array<Array<[number, number]>>
  parks: Array<Array<[number, number]>>
  water: Array<Array<[number, number]>>
  minor: DetailLine[]
  label: DetailLabel | null
}

/** 화면 좌표로 투영·필터·클램프를 마친 상세 지오메트리 */
export interface SketchDetailGeometry {
  buildings: Array<Array<[number, number]>>
  parks: Array<Array<[number, number]>>
  water: Array<Array<[number, number]>>
  minor: Array<{ kind: DetailLine['kind']; px: Array<[number, number]> }>
  /** 라벨(최대 1개) — 화면 좌표 앵커. 회전하지 않고 똑바로 그린다 */
  label: { text: string; alts?: string[]; x: number; y: number; kind: DetailLabel['kind'] } | null
  stats: {
    buildingCount: number
    buildingVertices: number
    parkCount: number
    waterCount: number
    minorLines: number
    minorVertices: number
    buildingsClampedByCount: boolean
    buildingsClampedByVertices: boolean
    minorClamped: boolean
  }
}

function ringAreaPx(ring: Array<[number, number]>): number {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(s) / 2
}

function ringBboxOverlaps(ring: Array<[number, number]>, w: number, h: number, margin: number): boolean {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return maxX >= -margin && minX <= w + margin && maxY >= -margin && minY <= h + margin
}

/**
 * v0.9.1 — 상세 지오메트리 투영 + 선택적 렌더링 + 고밀도 방어 상한(MAP_POLICY).
 *  · 건물: 화면 면적 ≥9px² · 큰 것부터 최대 120개 · 전체 정점 8,000개 상한.
 *  · 공원/물: 채움(밝기 1~2) — 화면 면적 ≥4px² · 최대 40개.
 *  · 골목: 최대 240줄 · 정점 6,000개.
 *  · 라벨: 최대 1개(역 이름 또는 핵심 도로명) — 화면 안일 때만.
 */
export function buildDetailGeometry(
  detail: SketchDetailSource | null | undefined,
  proj: (lat: number, lon: number) => [number, number],
  width: number,
  height: number,
  margin = 12,
): SketchDetailGeometry | null {
  if (!detail) return null
  const stats: SketchDetailGeometry['stats'] = {
    buildingCount: 0,
    buildingVertices: 0,
    parkCount: 0,
    waterCount: 0,
    minorLines: 0,
    minorVertices: 0,
    buildingsClampedByCount: false,
    buildingsClampedByVertices: false,
    minorClamped: false,
  }
  const projectPolygons = (rings: Array<Array<[number, number]>>): Array<{ ring: Array<[number, number]>; area: number }> => {
    const out: Array<{ ring: Array<[number, number]>; area: number }> = []
    for (const ring of rings ?? []) {
      if (!Array.isArray(ring) || ring.length < 3) continue
      const px: Array<[number, number]> = []
      for (const [la, lo] of ring) {
        const [x, y] = proj(la, lo)
        px.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10])
      }
      if (!ringBboxOverlaps(px, width, height, margin)) continue
      const area = ringAreaPx(px)
      if (area < MAP_POLICY.buildingMinScreenPx2) continue
      out.push({ ring: px, area })
    }
    out.sort((a, b) => b.area - a.area)
    return out
  }

  // 건물 — 면적 필터(≥9px²) + 큰 것부터 최대 120개 + 정점 8,000개 상한
  const bCandidates = projectPolygons(detail.buildings ?? [])
  const buildings: Array<Array<[number, number]>> = []
  let bVerts = 0
  for (const c of bCandidates) {
    if (buildings.length >= MAP_POLICY.buildingMaxCount) {
      stats.buildingsClampedByCount = true
      break
    }
    if (bVerts + c.ring.length > MAP_POLICY.buildingMaxVertices) {
      stats.buildingsClampedByVertices = true
      continue
    }
    buildings.push(c.ring)
    bVerts += c.ring.length
  }
  stats.buildingCount = buildings.length
  stats.buildingVertices = bVerts

  // 공원 · 물 — 가벼운 채움(밝기 1~2)
  const parks: Array<Array<[number, number]>> = []
  let pVerts = 0
  for (const c of projectPolygons(detail.parks ?? [])) {
    if (parks.length >= MAP_POLICY.parkMaxCount) break
    if (c.area < MAP_POLICY.parkMinScreenPx2) continue
    if (pVerts + c.ring.length > MAP_POLICY.buildingMaxVertices) break
    parks.push(c.ring)
    pVerts += c.ring.length
  }
  stats.parkCount = parks.length
  const water: Array<Array<[number, number]>> = []
  let wVerts = 0
  for (const c of projectPolygons(detail.water ?? [])) {
    if (water.length >= MAP_POLICY.parkMaxCount) break
    if (wVerts + c.ring.length > MAP_POLICY.buildingMaxVertices) break
    water.push(c.ring)
    wVerts += c.ring.length
  }
  stats.waterCount = water.length

  // 골목·이면·보행로 — 최대 240줄 · 정점 6,000개
  const minor: Array<{ kind: DetailLine['kind']; px: Array<[number, number]> }> = []
  let mVerts = 0
  for (const ln of detail.minor ?? []) {
    if (minor.length >= MAP_POLICY.minorMaxLines) {
      stats.minorClamped = true
      break
    }
    const pts = ln.points ?? []
    if (pts.length < 2) continue
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    const px: Array<[number, number]> = []
    for (const [la, lo] of pts) {
      const [x, y] = proj(la, lo)
      px.push([x, y])
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    if (maxX < -margin || minX > width + margin || maxY < -margin || minY > height + margin) continue
    if (mVerts + px.length > MAP_POLICY.minorMaxVertices) {
      stats.minorClamped = true
      break
    }
    minor.push({ kind: ln.kind, px })
    mVerts += px.length
  }
  stats.minorLines = minor.length
  stats.minorVertices = mVerts

  // 라벨 — 최대 1개(역 이름 또는 핵심 도로명). 화면 안일 때만.
  let label: SketchDetailGeometry['label'] = null
  if (detail.label && detail.label.text) {
    const [lx, ly] = proj(detail.label.lat, detail.label.lon)
    if (lx >= 6 && lx <= width - 6 && ly >= 6 && ly <= height - 6) {
      label = {
        text: detail.label.text, x: Math.round(lx), y: Math.round(ly), kind: detail.label.kind,
        ...(detail.label.alts && detail.label.alts.length > 0 ? { alts: detail.label.alts } : {}),
      }
    }
  }
  if (buildings.length === 0 && parks.length === 0 && water.length === 0 && minor.length === 0 && !label) return null
  return { buildings, parks, water, minor, label, stats }
}

export interface SketchModel {
  mode: 'roads' | 'dots'
  width: number
  height: number
  spanM: number
  mPerPx: number
  lines: SketchLine[]
  /** 시설(목표) 픽셀 좌표 — 회전 후. 화면 밖이면 렌더러가 경계에 표식을 붙인다 */
  target: [number, number] | null
  /** 현재 위치(자기) 픽셀 좌표 — 약도 중심 */
  self: [number, number] | null
  /** heading-up 회전에 쓴 heading(도, 0=북). null 이면 north-up */
  headingDeg?: number | null
  /** 북쪽이 화면에서 가리키는 상대 방향(도, 0=위·시계 방향). north-up 이면 0 */
  northDeg?: number
  reason?: string
  /** v0.4.0 도보 경로 모드 — 실제 경로 폴리라인(지나온/남은) 합성용 */
  route?: SketchRouteOverlay
  /** v0.8.0 A안 — 상단 반전 띠 배너 문구(있으면 약도 y=0..23 에 밝은 띠+검정 픽셀 글자로 그린다) */
  banner?: string | null
  /** v0.8.0 — 이탈 중 원래 경로의 가장 가까운 점(화면 px) — self → 이 점으로 로컬 복귀 점선(API 0회) */
  returnPoint?: [number, number] | null
  /** v0.9.1 — z14 상세 약도(건물·골목·공원·라벨). 없으면 기존 간선 약도만 */
  detail?: SketchDetailGeometry | null
}

export interface SketchOpts {
  /** 약도 중심(보통 현재 위치, 위치 없으면 목표 시설) */
  center: { lat: number; lon: number }
  target?: { lat: number; lon: number } | null
  self?: { lat: number; lon: number } | null
  /** 주변 도로선 — null/빈 배열이면 점 약도(A안) fallback */
  lines?: RoadLine[] | null
  width?: number
  height?: number
  spanM?: number
  /** heading-up 회전(도, 0=북) — null/없으면 north-up(북쪽 고정) */
  headingDeg?: number | null
  /** v0.9.1 — z14 상세 레이어(건물·골목·공원·라벨). 없으면 기존 간선 약도만 */
  detail?: SketchDetailSource | null
}

/** 시설 거리에 맞춘 약도 표시 폭(m) — 거리 × 4, 300~1000m (50m 단위) */
export function sketchSpanForDistance(distanceM: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) return SKETCH_SPAN_MIN_M
  const span = Math.min(SKETCH_SPAN_MAX_M, Math.max(SKETCH_SPAN_MIN_M, distanceM * 4))
  return Math.round(span / 50) * 50
}

/**
 * 약도 모델 생성. headingDeg 가 있으면 **heading-up**(걷는 방향이 위), 없으면 **북쪽 고정**(north-up).
 * 회전은 중심(현재 위치) 기준이며, 회전 뒤 화면 밖으로 나가는 선분은 렌더러가 화면 경계로 클리핑해 그린다
 * (회전 대각선 ≈ 559m @ 500m 폭 범위의 도로가 화면에 들어올 수 있다).
 * 도로 데이터가 없으면 즉시 점 약도(A안) fallback. 화면 크기 기본 288×144, 표시 폭 기본 500m.
 */
export function buildSketchModel(opts: SketchOpts): SketchModel {
  const width = opts.width ?? 288
  const height = opts.height ?? 144
  const spanM = opts.spanM ?? 500
  const mPerPx = spanM / width
  const ky = 110540
  const kx = Math.cos((opts.center.lat * Math.PI) / 180) * 111320
  const hasHeading = opts.headingDeg != null && Number.isFinite(opts.headingDeg)
  const theta = hasHeading ? ((opts.headingDeg as number) * Math.PI) / 180 : null
  const cx = width / 2
  const cy = height / 2
  const proj = (lat: number, lon: number): [number, number] => {
    let x = cx + ((lon - opts.center.lon) * kx) / mPerPx
    let y = cy - ((lat - opts.center.lat) * ky) / mPerPx
    if (theta != null) {
      const dx = x - cx
      const dy = y - cy
      const r = Math.hypot(dx, dy)
      const b = Math.atan2(dx, -dy) - theta
      x = cx + r * Math.sin(b)
      y = cy - r * Math.cos(b)
    }
    return [x, y]
  }
  const margin = 12
  const hasLines = Array.isArray(opts.lines) && opts.lines.length > 0
  const lines: SketchLine[] = []
  if (hasLines) {
    for (const ln of opts.lines!) {
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      const px: Array<[number, number]> = []
      for (const [la, lo] of ln.points) {
        const [x, y] = proj(la, lo)
        px.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10])
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      // 회전 후 바운딩 박스가 화면과 겹칠 때만 — 선분 단위 경계 클리핑은 렌더러가 한다
      if (maxX < -margin || minX > width + margin || maxY < -margin || minY > height + margin) continue
      lines.push({ classCode: ln.classCode, px })
    }
  }
  const mode: SketchModel['mode'] = lines.length > 0 ? 'roads' : 'dots'
  const detail = buildDetailGeometry(opts.detail ?? null, proj, width, height, margin)
  return {
    mode,
    width,
    height,
    spanM,
    mPerPx,
    lines,
    target: opts.target ? proj(opts.target.lat, opts.target.lon) : null,
    self: opts.self ? proj(opts.self.lat, opts.self.lon) : null,
    headingDeg: hasHeading ? normalizeDeg(opts.headingDeg as number) : null,
    northDeg: hasHeading ? normalizeDeg(-(opts.headingDeg as number)) : 0,
    detail,
    reason: mode === 'dots' ? (hasLines ? 'no-lines-in-view' : 'roads-unavailable') : undefined,
  }
}

/** 화면 밖으로 크게 벗어난 표식은 그리지 않기 위한 거리(m) */
export function distanceFromCenterM(lat: number, lon: number, center: { lat: number; lon: number }): number {
  return haversineM(center.lat, center.lon, lat, lon)
}

// --------------------------------------------------------------------------- v0.4.0 도보 경로 약도

/** 도보 경로 모드 약도 표시 폭(m) — v1.1.1 롤백(routeCameraAnchorV1=false): 현재~다음 회전 중간 중심, 150~600m(50m 단위) */
export function routeSketchSpanForDistance(distanceM: number): number {
  const d = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
  const raw = Math.max(ROUTE_SKETCH_SPAN_MIN_M, Math.min(ROUTE_SKETCH_SPAN_MAX_M, Math.max(120, d * 2.2)))
  return Math.round(raw / 50) * 50
}

/** 경로 약도 기본 self-앵커 비율(가운데) — `anchorYRatio` 를 생략했을 때 */
export const ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO = 0.5

/**
 * v1.1.2 (E-70) — self-앵커 경로 약도의 최소 표시 폭(m).
 *  self 를 화면 세로 ay = height·r 에 고정했을 때 정면 d m 의 다음 회전은 y = ay − d·(width/span) 에 온다.
 *  그 점이 상단 안전 여백(top) 아래로 남으려면 span ≥ width·d / (height·r − top).
 *  · 50m 올림 · 150..600m 로 자른다(600m 상한 유지).
 *  · r=0.7: ≈3.24·d — 600m 에서 185m. 상단 이탈 배너가 있으면 top=33 → ≈4.25·d — 600m 에서 141m.
 *  · 그보다 먼 d 에서는 600m 를 유지한다 — 회전을 화면 경계로 강제로 붙이지 않고 기존 방향·거리 글자에 맡긴다.
 */
export function routeSketchAnchorSpan(
  distanceM: number,
  anchorYRatio: number = ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO,
  hasBanner = false,
): number {
  const d = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
  const r = Number.isFinite(anchorYRatio) ? anchorYRatio : ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO
  const top = hasBanner ? ROUTE_SKETCH_ANCHOR_BANNER_TOP_PX : ROUTE_SKETCH_ANCHOR_TOP_PX
  const available = Math.max(1, SKETCH_HEIGHT * r - top)
  const raw = (SKETCH_WIDTH * d) / available
  const step = ROUTE_SKETCH_ANCHOR_SPAN_STEP_M
  const stepped = Math.ceil(raw / step) * step
  return Math.max(ROUTE_SKETCH_SPAN_MIN_M, Math.min(ROUTE_SKETCH_SPAN_MAX_M, stepped))
}

/**
 * v1.3.0(stableZoomV2 · P0-4) — 자동 경로 약도 표시 폭(m) 상한 400m · 상단 top 고정 12px.
 *  · 배너(24px 띠) 등장으로 top 이 12→33px 로 바뀌어도 span 산식은 고정 top=12 를 쓴다(배너 등장만으로 줌 0).
 *  · 50m 올림 · 150..400m 로 자른다. 400m 보다 먼 회전 지점은 화면 밖으로 나가고 경계 쉐브론·상단 방향·거리 숫자에 맡긴다.
 */
export function routeSketchAnchorSpanV2(
  distanceM: number,
  anchorYRatio: number = ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO,
): number {
  const raw = routeSketchAnchorSpanRawV2(distanceM, anchorYRatio)
  const step = ROUTE_SKETCH_ANCHOR_SPAN_STEP_M
  const stepped = Math.ceil(raw / step) * step
  return Math.max(ROUTE_SKETCH_SPAN_MIN_M, Math.min(ROUTE_V2_SPAN_MAX_M, stepped))
}

/** v1.3.0(stableZoomV2) — 50m 올림·삼한 전의 연속 목표 span(m). ±20% 히스테리시스 판정에 쓴다 */
export function routeSketchAnchorSpanRawV2(
  distanceM: number,
  anchorYRatio: number = ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO,
): number {
  const d = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
  const r = Number.isFinite(anchorYRatio) ? anchorYRatio : ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO
  const available = Math.max(1, SKETCH_HEIGHT * r - ROUTE_V2_SPAN_TOP_PX)
  return (SKETCH_WIDTH * d) / available
}

/**
 * v1.3.0(stableZoomV2) — 수동 `전체 경로 보기` 만 허용하는 넓은 표시 폭(m).
 *  · 경로 전체 거리(50m 올림)를 쓰되 최소 600m · 상한 2000m · 자동 줌 상한 400m 는 쓰지 않는다.
 */
export function routeOverviewSpanM(routeTotalM: number): number {
  const d = Number.isFinite(routeTotalM) && routeTotalM > 0 ? routeTotalM : 0
  const stepped = Math.ceil(d / 50) * 50
  return Math.max(ROUTE_V2_OVERVIEW_MIN_M, Math.min(2000, stepped))
}

/**
 * v0.9.6 — 지나온 길(passed) 꼬리 자르기: 마지막 점(현재 위치·진행 지점)에서 거꾸로 maxM(m, 실제 지리 거리)까지만 남긴다.
 *  · 픽셀 거리가 아니라 haversine 미터 누적으로 자르므로 줌/축척(heading-up·north-up·spanM)이 바뀌어도 꼬리 길이가 같다.
 *  · 경로 전체(출발점부터)가 maxM 이내면 출발점까지 전부 유지한다.
 *  · 잘리는 지점은 그 선분 위를 선형 보간해 정확히 maxM 이 되는 새 점으로 만든다.
 *  · 길이 0(출발 직후 — 시작점과 현재 위치가 같음) 또는 점이 2개 미만이면 빈 배열(그릴 선 없음).
 */
export function trimPassedTail(
  points: ReadonlyArray<{ lat: number; lon: number }>,
  maxM: number = SKETCH_PASSED_TAIL_M,
): Array<{ lat: number; lon: number }> {
  const n = Array.isArray(points) ? points.length : 0
  if (n < 2 || !(maxM > 0)) return []
  const tail: Array<{ lat: number; lon: number }> = [{ lat: points[n - 1].lat, lon: points[n - 1].lon }]
  let acc = 0
  for (let i = n - 1; i > 0; i--) {
    const b = points[i]
    const a = points[i - 1]
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon) || !Number.isFinite(b.lat) || !Number.isFinite(b.lon)) break
    const d = haversineM(a.lat, a.lon, b.lat, b.lon)
    if (!(d > 0)) continue // 중복점 — 길이가 없으므로 건너뛴다
    if (acc + d <= maxM) {
      tail.push({ lat: a.lat, lon: a.lon })
      acc += d
      continue
    }
    const remaining = maxM - acc
    if (remaining > 1e-6) {
      const f = remaining / d // b 에서 a 쪽으로 remaining 만큼
      tail.push({ lat: b.lat + (a.lat - b.lat) * f, lon: b.lon + (a.lon - b.lon) * f })
      acc = maxM
    }
    break
  }
  if (!(acc > 0)) return [] // 0m — 그릴 선 없음
  tail.reverse() // 출발 쪽(오래된 점) → 현재 위치 순
  return tail
}

export interface RouteSketchOpts {
  center: { lat: number; lon: number }
  target?: { lat: number; lon: number } | null
  lines?: RoadLine[] | null
  width?: number
  height?: number
  spanM?: number
  headingDeg?: number | null
  tracker: RouteTracker
  state: TrackerState
  /** v0.8.0 — 상단 반전 띠 배너 문구(이탈 중일 때 안경 플러그인이 i18n 으로 만든다) */
  banner?: string | null
  /** v0.9.1 — z14 상세 레이어(건물·골목·공원·라벨). 없으면 기존 간선 약도만 */
  detail?: SketchDetailSource | null
  /**
   * v1.1.2 (E-70) — self(내 위치)를 화면 세로 어디에 고정할지 비율. 0.5=가운데(144, 72) · 0.7=아래 70%(144, 100.8).
   * 생략하면 0.5(기존 호출·중앙 고정 유지). 투영·회전축은 항상 self = (width/2, height·anchorYRatio) 다.
   */
  anchorYRatio?: number
  /** v1.1.2 — 롤백(routeCameraAnchorV1=false)용: v1.1.1 의 '현재 위치~다음 회전 중간 중심' + (144, 72) 회전축 동작 */
  legacyMidpointCenter?: boolean
}

// --------------------------------------------------------------------------- v1.1.3(F-03) z14 상세 커버리지 포함 판정
/** v1.1.3(F-03) — 상세 약도 로드 커버리지 메타(plugin.detailCoverage 의 지리 부분) */
export interface DetailCoverageLike {
  lat: number
  lon: number
  spanM: number
  fetchSpanM: number
}

/**
 * v1.1.3(F-03) — 약도 bbox [south, west, north, east] — 받아 둔 상세 데이터가 실제로 덮는 지리 범위.
 *  loader `sketchBbox` 와 같은 공식(화면 폭 spanM · 높이 spanM/2 의 회전 대각선 반지름 + 여유 30m).
 */
export function detailFetchBbox(centerLat: number, centerLon: number, spanM: number): [number, number, number, number] {
  const w = Number.isFinite(spanM) && spanM > 0 ? spanM : 500
  const r = Math.hypot(w / 2, w / 4) + 30
  const dLat = r / 110540
  const kx = Math.max(1, Math.cos((centerLat * Math.PI) / 180) * 111320)
  const dLon = r / kx
  return [centerLat - dLat, centerLon - dLon, centerLat + dLat, centerLon + dLon]
}

/**
 * v1.1.3(F-03) — 캐시된 z14 상세가 새 화면 범위를 지리적으로 포함하는가.
 *  v1.1.2 까지는 `detailCoverage.spanM === span` 완전 일치만 허용해서 앵커 단계(0.5→0.6→0.7)나
 *  이탈 배너로 span 이 바뀔 때마다 상세가 사라졌다가 다시 받아졌다(깜빡임).
 *  이제는 받아 둔 커버리지(fetch bbox — 표시 폭의 1.5배로 받는다)가 새 화면 bbox 를 덮으면 그대로 재사용하고,
 *  밖으로 나가거나 그 이상 넓어질 때만 새로 받는다.
 */
export function detailCoverageCovers(
  coverage: DetailCoverageLike | null | undefined,
  lat: number,
  lon: number,
  spanM: number,
): boolean {
  if (!coverage) return false
  const { lat: cLat, lon: cLon, fetchSpanM } = coverage
  if (!Number.isFinite(cLat) || !Number.isFinite(cLon) || !Number.isFinite(fetchSpanM) || !(fetchSpanM > 0)) return false
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(spanM) || !(spanM > 0)) return false
  const loaded = detailFetchBbox(cLat, cLon, fetchSpanM)
  const view = detailFetchBbox(lat, lon, spanM)
  const eps = 1e-9
  return view[0] >= loaded[0] - eps && view[1] >= loaded[1] - eps && view[2] <= loaded[2] + eps && view[3] <= loaded[3] + eps
}

/**
 * 도보 경로 약도 모델 — 간선도로(희미하게) + 지나온/남은 경로 + 다음 회전 지점 + ◎/◆
 * v1.1.2 (E-70) — **self(opts.center) 가 회전축이자 앵커**다: heading-up 으로 돌아도 self 는 늘 (width/2, height·anchorYRatio) 에
 * 고정되고(호 위를 돌지 않는다), 경로·도로는 self 기준으로 투영한 뒤 heading 반대(−θ)로 돌린다.
 * 직선 약도(buildSketchModel)의 중앙 고정은 건드리지 않는다.
 */
export function buildRouteSketchModel(opts: RouteSketchOpts): SketchModel {
  const width = opts.width ?? 288
  const height = opts.height ?? 144
  const spanM = opts.spanM ?? routeSketchSpanForDistance(opts.state.distanceToNextStepM)
  const mPerPx = spanM / width
  const legacy = opts.legacyMidpointCenter === true
  // v1.1.2 (E-70) — 롤백일 때만 v1.1.1 의 '현재 위치~다음 회전' 중간 중심을 쓴다. 기본은 self(opts.center) 기준.
  const nextLoc = opts.state.nextStep?.location
  const viewCenter = legacy && nextLoc
    ? { lat: (opts.center.lat + nextLoc[1]) / 2, lon: (opts.center.lon + nextLoc[0]) / 2 }
    : { lat: opts.center.lat, lon: opts.center.lon }
  const ky = 110540
  const kx = Math.cos((viewCenter.lat * Math.PI) / 180) * 111320
  const hasHeading = opts.headingDeg != null && Number.isFinite(opts.headingDeg)
  const theta = hasHeading ? ((opts.headingDeg as number) * Math.PI) / 180 : null
  // 회전축 = 앵커 — 새 동작에서는 self 가 정확히 (ax, ay) 에 고정된다. 롤백은 (width/2, height/2).
  const anchorRatioRaw = opts.anchorYRatio != null && Number.isFinite(opts.anchorYRatio)
    ? (opts.anchorYRatio as number)
    : ROUTE_SKETCH_ANCHOR_DEFAULT_RATIO
  const anchorRatio = Math.max(0.5, anchorRatioRaw)
  const ax = width / 2
  const ay = legacy ? height / 2 : height * anchorRatio
  const proj = (lat: number, lon: number): [number, number] => {
    // self 기준 동쪽·북쪽 오프셋(m) → 앵커 (ax, ay) 에 배치 → heading 반대(−θ)로 회전
    const eastM = (lon - viewCenter.lon) * kx
    const northM = (lat - viewCenter.lat) * ky
    let x = ax + eastM / mPerPx
    let y = ay - northM / mPerPx
    if (theta != null) {
      const dx = x - ax
      const dy = y - ay
      const r = Math.hypot(dx, dy)
      const b = Math.atan2(dx, -dy) - theta
      x = ax + r * Math.sin(b)
      y = ay - r * Math.cos(b)
    }
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
  }
  const margin = 12
  const hasLines = Array.isArray(opts.lines) && opts.lines.length > 0
  const lines: SketchLine[] = []
  if (hasLines) {
    for (const ln of opts.lines!) {
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      const px: Array<[number, number]> = []
      for (const [la, lo] of ln.points) {
        const [x, y] = proj(la, lo)
        px.push([x, y])
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      if (maxX < -margin || minX > width + margin || maxY < -margin || minY > height + margin) continue
      lines.push({ classCode: ln.classCode, px })
    }
  }
  const pts = opts.tracker.points
  const seg = Math.max(0, Math.min(opts.state.segIndex, Math.max(0, pts.length - 2)))
  // v0.9.6 — 지나온 길은 현재 위치(진행 지점)에서 거꾸로 25m 꼬리만 남긴다(앞으로 갈 경로 ahead 는 그대로)
  const passedPts = trimPassedTail([...pts.slice(0, seg + 1), opts.state.snapped], SKETCH_PASSED_TAIL_M)
  const aheadPts = [opts.state.snapped, ...pts.slice(seg + 1)]
  const toPx = (arr: Array<{ lat: number; lon: number }>): Array<[number, number]> => arr.map((p) => proj(p.lat, p.lon))
  let nextTurn: [number, number] | null = null
  if (opts.state.nextStep?.location) {
    nextTurn = proj(opts.state.nextStep.location[1], opts.state.nextStep.location[0])
  }
  // v0.8.0 — 이탈 중이면 원래 경로의 가장 가까운 점(nearestPoint)을 화면 좌표로 옮긴다(로컬 복귀 점선 끝)
  const returnPoint: [number, number] | null =
    opts.state.offRoute && opts.state.nearestPoint ? proj(opts.state.nearestPoint.lat, opts.state.nearestPoint.lon) : null
  const mode: SketchModel['mode'] = lines.length > 0 ? 'roads' : 'dots'
  const detail = buildDetailGeometry(opts.detail ?? null, proj, width, height, margin)
  return {
    mode,
    width,
    height,
    spanM,
    mPerPx,
    lines,
    target: opts.target ? proj(opts.target.lat, opts.target.lon) : null,
    self: proj(opts.center.lat, opts.center.lon),
    headingDeg: hasHeading ? normalizeDeg(opts.headingDeg as number) : null,
    northDeg: hasHeading ? normalizeDeg(-(opts.headingDeg as number)) : 0,
    route: { passed: toPx(passedPts), ahead: toPx(aheadPts), nextTurn },
    banner: opts.banner ?? null,
    returnPoint,
    detail,
    reason: mode === 'dots' ? (hasLines ? 'no-lines-in-view' : 'roads-unavailable') : undefined,
  }
}
