/**
 * v0.5.2 — OpenFreeMap 실시간 z13 MVT 도로 약도 (해외 실시간 도로, 온라인일 때만).
 *
 *  - 약도 bbox 와 교차하는 **z13 타일만**(1~4개, 3×3 일괄 금지 · z14/z15 금지) 받아
 *    `transportation` 레이어의 간선 5종(motorway/trunk/primary/secondary/tertiary, ramp → *_link)만 추출한다.
 *  - `pbf` + `@mapbox/vector-tile` 최소 파서(maplibre-gl 전체는 쓰지 않는다).
 *  - 좌표: MVT 타일 좌표(extent 4096, y 아래 방향) → 위경도. 단순화는 오프라인 팩과 같은 DP 20 m.
 *  - 결과는 기존 `RoadLine` 모델 — 288×144 4비트 약도(`buildSketchModel`/`renderSketchGray4`)가 그대로 그린다.
 */
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import {
  OFM_MAX_TILES,
  OFM_ROADS_ZOOM,
  OFM_SIMPLIFY_TOL_M,
  SKETCH_SPAN_MAX_M,
} from '../config.ts'
import type { RoadLine } from '../core/roads.ts'

/** OpenMapTiles `transportation.class` → roads 팩 class code (1~5). ramp 는 +10 (`_link` 11~15). */
export const OFM_ARTERIAL_CLASS: Record<string, number> = {
  motorway: 1,
  trunk: 2,
  primary: 3,
  secondary: 4,
  tertiary: 5,
}

export interface OfmTile {
  z: number
  x: number
  y: number
}

const MAX_MERC_LAT = 85.05112878

function clampLat(lat: number): number {
  return Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat))
}

/** 위경도 → XYZ 타일 번호(z 고정) */
export function latLonToTile(lat: number, lon: number, z: number = OFM_ROADS_ZOOM): { x: number; y: number } {
  const n = 2 ** z
  const la = (clampLat(lat) * Math.PI) / 180
  const x = Math.floor(((lon + 180) / 360) * n)
  const y = Math.floor(((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n)
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) }
}

/** 타일 안 픽셀 좌표(extent 기준, y 아래 방향) → 위경도 [lat, lon] */
export function tilePointToLatLon(z: number, tx: number, ty: number, px: number, py: number, extent = 4096): [number, number] {
  const n = 2 ** z
  const lon = ((tx + px / extent) / n) * 360 - 180
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + py / extent)) / n)))
  return [(latRad * 180) / Math.PI, lon]
}

/**
 * 약도 bbox [south, west, north, east] — 약도 화면(폭 spanM, 높이 spanM/2)의 회전 대각선 반지름까지 덮는다.
 * (heading-up 회전으로 화면 모서리에 들어오는 도로도 그리기 위해 대각선 반지름 + 여유 30 m)
 */
export function sketchBbox(centerLat: number, centerLon: number, spanM: number): [number, number, number, number] {
  const w = Number.isFinite(spanM) && spanM > 0 ? spanM : 500
  const r = Math.hypot(w / 2, w / 4) + 30
  const dLat = r / 110540
  const kx = Math.max(1, Math.cos((centerLat * Math.PI) / 180) * 111320)
  const dLon = r / kx
  return [centerLat - dLat, centerLon - dLon, centerLat + dLat, centerLon + dLon]
}

/**
 * bbox 와 교차하는 z13 타일 목록 — 보통 1~4개. 4개를 넘으면 bbox 중심에 가까운 타일 4개만 남긴다(3×3 일괄 금지).
 */
export function tilesForBbox(
  bb: [number, number, number, number],
  z: number = OFM_ROADS_ZOOM,
  maxTiles: number = OFM_MAX_TILES,
): OfmTile[] {
  const [s, w, n, e] = bb
  const tl = latLonToTile(n, w, z)
  const br = latLonToTile(s, e, z)
  const out: OfmTile[] = []
  for (let x = tl.x; x <= br.x; x++) {
    for (let y = tl.y; y <= br.y; y++) out.push({ z, x, y })
  }
  if (out.length <= maxTiles) return out
  const c = latLonToTile((s + n) / 2, (w + e) / 2, z)
  const cx = c.x + 0.5
  const cy = c.y + 0.5
  return out
    .map((t) => ({ t, d: Math.hypot(t.x + 0.5 - cx, t.y + 0.5 - cy) }))
    .sort((a, b2) => a.d - b2.d)
    .slice(0, maxTiles)
    .map((x) => x.t)
}

/** 약도 중심·폭(m)에 맞는 실시간 타일 목록 */
export function tilesForSketch(
  lat: number,
  lon: number,
  spanM: number,
  z: number = OFM_ROADS_ZOOM,
  maxTiles: number = OFM_MAX_TILES,
): OfmTile[] {
  return tilesForBbox(sketchBbox(lat, lon, spanM), z, maxTiles)
}

/** TileJSON 의 `tiles[0]` 템플릿 → 타일 URL */
export function ofmTileUrl(template: string, z: number, x: number, y: number): string {
  return template
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y))
}

/** Douglas-Peucker 단순화(m) — 오프라인 팩(roads_build.py)과 같은 로컬 등장방형 투영·허용오차 20 m */
export function simplifyLine(points: Array<[number, number]>, tolM: number = OFM_SIMPLIFY_TOL_M): Array<[number, number]> {
  const n = points.length
  if (n <= 2 || tolM <= 0) return points.slice()
  let latSum = 0
  for (const p of points) latSum += p[0]
  const lat0 = latSum / n
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320
  const ky = 110540
  const xs = new Float64Array(n)
  const ys = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    xs[i] = points[i][1] * kx
    ys[i] = points[i][0] * ky
  }
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack: Array<[number, number]> = [[0, n - 1]]
  const tol2 = tolM * tolM
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number]
    if (b <= a + 1) continue
    const ax = xs[a]
    const ay = ys[a]
    const bx = xs[b]
    const by = ys[b]
    const dx = bx - ax
    const dy = by - ay
    const seg2 = dx * dx + dy * dy
    let bestD2 = -1
    let bestI = -1
    for (let i = a + 1; i < b; i++) {
      const px = xs[i] - ax
      const py = ys[i] - ay
      let d2: number
      if (seg2 <= 1e-12) {
        d2 = px * px + py * py
      } else {
        let t = (px * dx + py * dy) / seg2
        if (t < 0) t = 0
        else if (t > 1) t = 1
        const qx = px - t * dx
        const qy = py - t * dy
        d2 = qx * qx + qy * qy
      }
      if (d2 > bestD2) {
        bestD2 = d2
        bestI = i
      }
    }
    if (bestD2 > tol2 && bestI > a) {
      keep[bestI] = 1
      stack.push([a, bestI], [bestI, b])
    }
  }
  const out: Array<[number, number]> = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i])
  return out
}

/**
 * MVT 타일(transportation 레이어) → 간선 도로선. 타일 밖 좌표도 타일 좌표계 그대로 위경도로 바꾼다(경계 여유).
 * 실패(깨진 타일·레이어 없음)는 빈 배열.
 */
export function parseOfmTransportation(bytes: Uint8Array, z: number, tx: number, ty: number): RoadLine[] {
  const out: RoadLine[] = []
  let vt: VectorTile
  try {
    vt = new VectorTile(new PbfReader(bytes))
  } catch {
    return out
  }
  const layer = vt.layers['transportation']
  if (!layer) return out
  const extent = layer.extent || 4096
  for (let i = 0; i < layer.length; i++) {
    let f
    try {
      f = layer.feature(i)
    } catch {
      continue
    }
    if (f.type !== 2) continue // 2 = LineString (도로)
    const cls = (f.properties as Record<string, unknown>).class
    const base = typeof cls === 'string' ? OFM_ARTERIAL_CLASS[cls] : undefined
    if (base == null) continue
    const rampRaw = (f.properties as Record<string, unknown>).ramp
    const isRamp = rampRaw === 1 || rampRaw === true || rampRaw === 'yes'
    const classCode = isRamp ? base + 10 : base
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
      const simp = simplifyLine(pts, OFM_SIMPLIFY_TOL_M)
      if (simp.length >= 2) out.push({ classCode, points: simp })
    }
  }
  return out
}

/** 선분의 축 정렬 bbox 가 주어진 bbox 와 겹치는가 */
function segIntersectsBbox(
  a: [number, number], b: [number, number], bb: [number, number, number, number],
): boolean {
  const minLat = Math.min(a[0], b[0])
  const maxLat = Math.max(a[0], b[0])
  const minLon = Math.min(a[1], b[1])
  const maxLon = Math.max(a[1], b[1])
  return maxLat >= bb[0] && minLat <= bb[2] && maxLon >= bb[1] && minLon <= bb[3]
}

/**
 * 도로선을 약도 bbox 안과 겹치는 연속 구간만 남긴다(타일 전체·먼 도로는 버린다).
 * 한 점만 bbox 밖인 연속 구간은 안쪽 점까지 포함해 잘라 낸다.
 */
export function clipRoadLinesToBbox(lines: RoadLine[], bb: [number, number, number, number]): RoadLine[] {
  const out: RoadLine[] = []
  for (const ln of lines) {
    const pts = ln.points
    let run: Array<[number, number]> = []
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      if (segIntersectsBbox(a, b, bb)) {
        if (run.length === 0) run = [a, b]
        else run.push(b)
      } else if (run.length >= 2) {
        out.push({ classCode: ln.classCode, points: run })
        run = []
      } else {
        run = []
      }
    }
    if (run.length >= 2) out.push({ classCode: ln.classCode, points: run })
  }
  return out
}

/** 기본 약도 폭(m) — 호출자가 spanM 을 주지 않았을 때의 bbox 계산용(약도 최대 폭 1000 m) */
export const OFM_DEFAULT_SPAN_M = SKETCH_SPAN_MAX_M
