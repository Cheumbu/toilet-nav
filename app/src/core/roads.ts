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
import { SKETCH_SPAN_MAX_M, SKETCH_SPAN_MIN_M, ROUTE_SKETCH_SPAN_MAX_M, ROUTE_SKETCH_SPAN_MIN_M } from '../config.ts'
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
  /** 지나온 경로(현재 위치 투영점까지) — 밝기 7 · 2px */
  passed: Array<[number, number]>
  /** 앞으로 갈 경로 — 밝기 15 · 3px + 검정 헤일로 1px + 진행 방향 쉐브론 절단 */
  ahead: Array<[number, number]>
  /** 다음 회전 지점(화면 좌표) — 검정 원 + 밝기 15 링 */
  nextTurn: [number, number] | null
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
    reason: mode === 'dots' ? (hasLines ? 'no-lines-in-view' : 'roads-unavailable') : undefined,
  }
}

/** 화면 밖으로 크게 벗어난 표식은 그리지 않기 위한 거리(m) */
export function distanceFromCenterM(lat: number, lon: number, center: { lat: number; lon: number }): number {
  return haversineM(center.lat, center.lon, lat, lon)
}

// --------------------------------------------------------------------------- v0.4.0 도보 경로 약도

/** 도보 경로 모드 약도 표시 폭(m) — 현재~다음 회전 중심, 150~600m(50m 단위) */
export function routeSketchSpanForDistance(distanceM: number): number {
  const d = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
  const raw = Math.max(ROUTE_SKETCH_SPAN_MIN_M, Math.min(ROUTE_SKETCH_SPAN_MAX_M, Math.max(120, d * 2.2)))
  return Math.round(raw / 50) * 50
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
}

/** 도보 경로 약도 모델 — 간선도로(희미하게) + 지나온/남은 경로 + 다음 회전 지점 + ◎/◆ */
export function buildRouteSketchModel(opts: RouteSketchOpts): SketchModel {
  const width = opts.width ?? 288
  const height = opts.height ?? 144
  const spanM = opts.spanM ?? routeSketchSpanForDistance(opts.state.distanceToNextStepM)
  const mPerPx = spanM / width
  // '현재 위치~다음 회전'이 한 화면에 들어오도록 두 지점의 중간을 화면 중심으로 잡는다.
  const nextLoc = opts.state.nextStep?.location
  const viewCenter = nextLoc
    ? { lat: (opts.center.lat + nextLoc[1]) / 2, lon: (opts.center.lon + nextLoc[0]) / 2 }
    : { lat: opts.center.lat, lon: opts.center.lon }
  const ky = 110540
  const kx = Math.cos((viewCenter.lat * Math.PI) / 180) * 111320
  const hasHeading = opts.headingDeg != null && Number.isFinite(opts.headingDeg)
  const theta = hasHeading ? ((opts.headingDeg as number) * Math.PI) / 180 : null
  const cx = width / 2
  const cy = height / 2
  const proj = (lat: number, lon: number): [number, number] => {
    let x = cx + ((lon - viewCenter.lon) * kx) / mPerPx
    let y = cy - ((lat - viewCenter.lat) * ky) / mPerPx
    if (theta != null) {
      const dx = x - cx
      const dy = y - cy
      const r = Math.hypot(dx, dy)
      const b = Math.atan2(dx, -dy) - theta
      x = cx + r * Math.sin(b)
      y = cy - r * Math.cos(b)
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
  const passedPts = [...pts.slice(0, seg + 1), opts.state.snapped]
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
    reason: mode === 'dots' ? (hasLines ? 'no-lines-in-view' : 'roads-unavailable') : undefined,
  }
}
