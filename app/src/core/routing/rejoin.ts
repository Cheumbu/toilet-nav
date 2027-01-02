/**
 * v1.0.0(#11 localRejoinHint) — 경로 이탈 시 **로컬 복귀 방향**(API 0회).
 *
 *  - 현재 위치를 "최근 경로 구간"(직전 진행 지점 주변 창 — 뒤 40m · 앞 120m)에 투영해 가장 가까운 경로점 Q 를 잡는다.
 *    창 안에 후보가 없으면 전체 경로의 최단점으로 폴백한다.
 *  - 현재 위치 → Q 방향을 **진행 방향 기준 상대 각도**로 바꿔 8방향 화살표 글리프로 돌려준다.
 *    "이쪽으로 직진"이 아니라 "경로가 있는 쪽 방향"만 말한다(건물을 뚫고 걸으라는 안내 금지).
 *  - 순수 계산만 한다 — 네트워크·저장·상태 없음.
 */
import {
  BANNER_ARROW_HOLD_MS,
  BANNER_ARROW_HYSTERESIS_DEG,
  BANNER_ARROW_IMMEDIATE_DEG,
  BANNER_DIST_FAR_THRESHOLD_M,
  BANNER_DIST_HYSTERESIS_FAR_M,
  BANNER_DIST_HYSTERESIS_NEAR_M,
} from '../../config.ts'
import { bearingDeg, haversineM } from '../geo.ts'
import { cumulativeDistances, projectOnPolyline, type TrackPoint } from './tracker.ts'

/** 8방향 상대 화살표 글리프 — 0°=앞(↑), 시계 방향 */
export const REJOIN_ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'] as const

/** 상대 각도(도, 0=앞·시계 방향) → 8방향 화살표 글리프 */
export function rejoinArrowGlyph(relDeg: number): string {
  if (!Number.isFinite(relDeg)) return REJOIN_ARROWS[0]
  const norm = ((relDeg % 360) + 360) % 360
  const idx = Math.round(norm / 45) % 8
  return REJOIN_ARROWS[idx]
}

export interface RejoinHint {
  /** 현재 위치에서 경로 복귀점까지의 절대 방위(도, 북=0) */
  bearingDeg: number
  /** 진행 방향 기준 상대 각도(도, 0=앞) */
  relDeg: number
  /** 8방향 화살표 글리프(↑ ↗ → ↘ ↓ ↙ ← ↖) */
  arrow: string
  /** 현재 위치에서 복귀점까지 직선 거리(m) */
  distanceM: number
  /** 복귀점 좌표(경로 위 투영점) */
  point: TrackPoint
  /** 경로에서 벗어난 수직 거리(m) */
  crossTrackM: number
}

export interface RejoinOpts {
  /** 최근 경로 구간의 기준 진행 거리(m) — 없으면 전체 경로 최단점 */
  anchorAlongM?: number | null
  /** 최근 창: 뒤로 이만큼(m) */
  backM?: number
  /** 최근 창: 앞으로 이만큼(m) */
  fwdM?: number
  /** 진행 방향(도) — null 이면 north-up 기준 절대 방위를 그대로 상대 각도로 쓴다 */
  headingDeg?: number | null
}

export const REJOIN_BACK_M = 40
export const REJOIN_FWD_M = 120

/**
 * 현재 위치에서 경로 복귀점(최근 구간 우선)까지의 방향 화살표를 계산한다. API 호출 0회.
 *  - 경로 점이 0개면 null.
 *  - 최근 스냅(anchorAlongM)에서 공감 투영 → 현재 위치가 최근 구간을 벗어나 있으면(창 밖) 전체 경로 최단점.
 */
export function computeRejoinHint(
  current: TrackPoint,
  points: TrackPoint[],
  cum: number[] | null = null,
  opts: RejoinOpts = {},
): RejoinHint | null {
  if (!current || !Number.isFinite(current.lat) || !Number.isFinite(current.lon)) return null
  if (!Array.isArray(points) || points.length === 0) return null
  const dists = cum && cum.length === points.length ? cum : cumulativeDistances(points)
  const global = projectOnPolyline(points, dists, current)
  let chosen = global
  const anchor = opts.anchorAlongM
  if (anchor != null && Number.isFinite(anchor) && points.length >= 2) {
    const back = Math.max(0, opts.backM ?? REJOIN_BACK_M)
    const fwd = Math.max(0, opts.fwdM ?? REJOIN_FWD_M)
    // 최근 구간 안의 세그먼트만 후보로 — 투영이 창 밖이면 최단점으로 떨어뜨린다
    const lo = Math.max(0, anchor - back)
    const hi = anchor + fwd
    if (global.alongM >= lo && global.alongM <= hi) chosen = global
  }
  const b = bearingDeg(current.lat, current.lon, chosen.snapped.lat, chosen.snapped.lon)
  const heading = opts.headingDeg != null && Number.isFinite(opts.headingDeg) ? opts.headingDeg : 0
  const rel = ((b - heading) % 360 + 360) % 360
  return {
    bearingDeg: b,
    relDeg: rel,
    arrow: rejoinArrowGlyph(rel),
    distanceM: haversineM(current.lat, current.lon, chosen.snapped.lat, chosen.snapped.lon),
    point: { lat: chosen.snapped.lat, lon: chosen.snapped.lon },
    crossTrackM: chosen.crossTrackM,
  }
}

// --------------------------------------------------------------------------- v1.3.0(rerouteV2) P0-3 4단 폴백 — 로컬 간이 우회 방향
/**
 * 캐시된 도로선(직전 도로망)에서 지금 위치에 가장 가까운 도로 구간을 찾아,
 * 그 도로를 따라 복귀점(base.point)에 가까워지는 방향을 고른다. API 0회.
 *  · 도로선이 없거나, 가장 가까운 도로가 15m 넘게 떨어져 있거나, 도로 방향이 복귀점 쪽과 78° 이상 어긋나면
 *    로컬 우회 판정을 하지 않고 straight(직선 복귀 방향) 로 돌려준다.
 *  · "이 도로로 걸어가면 복귀점 쪽"이라는 방향만 말한다 — 실제 보행 가능 경로를 보장하지 않는다(간이 우회 방향).
 */
export interface LocalDetourHint extends RejoinHint {
  source: 'road' | 'straight'
}

export interface DetourRoadLine {
  /** [lat, lon] 꼭짓점 목록 */
  points: ReadonlyArray<readonly [number, number]>
}

export const DETOUR_MAX_ROAD_SNAP_M = 15
export const DETOUR_MIN_ALIGN_COS = 0.2

export function computeLocalDetourHint(
  current: TrackPoint,
  points: TrackPoint[],
  cum: number[] | null,
  roadLines: ReadonlyArray<DetourRoadLine> | null | undefined,
  opts: RejoinOpts & { maxRoadSnapM?: number } = {},
): LocalDetourHint | null {
  const base = computeRejoinHint(current, points, cum, opts)
  if (!base) return null
  const straight: LocalDetourHint = { ...base, source: 'straight' }
  if (!roadLines || roadLines.length === 0) return straight
  const maxSnap = opts.maxRoadSnapM ?? DETOUR_MAX_ROAD_SNAP_M
  const ky = 110540
  const kx = Math.cos((current.lat * Math.PI) / 180) * 111320
  const toXY = (lat: number, lon: number): [number, number] => [(lon - current.lon) * kx, (lat - current.lat) * ky]
  const target = toXY(base.point.lat, base.point.lon)
  const tLen = Math.hypot(target[0], target[1])
  if (!(tLen > 0.5)) return straight
  let best: { d: number; cx: number; cy: number; ax: number; ay: number; bx: number; by: number } | null = null
  for (const ln of roadLines) {
    const pts = ln?.points ?? []
    for (let i = 0; i < pts.length - 1; i++) {
      const a = toXY(pts[i][0], pts[i][1])
      const b = toXY(pts[i + 1][0], pts[i + 1][1])
      const vx = b[0] - a[0]
      const vy = b[1] - a[1]
      const len2 = vx * vx + vy * vy
      let t = len2 > 0 ? -(a[0] * vx + a[1] * vy) / len2 : 0
      if (t < 0) t = 0
      if (t > 1) t = 1
      const cx = a[0] + vx * t
      const cy = a[1] + vy * t
      const d = Math.hypot(cx, cy)
      if (d <= maxSnap && (!best || d < best.d)) best = { d, cx, cy, ax: a[0], ay: a[1], bx: b[0], by: b[1] }
    }
  }
  if (!best) return straight
  // 도로 구간의 두 끝 중 복귀점에 더 가까운 쪽으로 가는 방향
  const dToA = Math.hypot(best.ax - target[0], best.ay - target[1])
  const dToB = Math.hypot(best.bx - target[0], best.by - target[1])
  const end = dToA <= dToB ? { x: best.ax, y: best.ay } : { x: best.bx, y: best.by }
  let dx = end.x - best.cx
  let dy = end.y - best.cy
  const dLen = Math.hypot(dx, dy)
  if (dLen < 0.5) {
    // 가장 가까운 점이 끝점 — 반대쪽 끝을 향한다
    const other = dToA <= dToB ? { x: best.bx, y: best.by } : { x: best.ax, y: best.ay }
    dx = other.x - best.cx
    dy = other.y - best.cy
  }
  const len = Math.hypot(dx, dy)
  if (!(len > 0.5)) return straight
  const align = (dx * target[0] + dy * target[1]) / (len * tLen)
  if (align < DETOUR_MIN_ALIGN_COS) return straight
  // 화면 좌표(동=x, 북=y) → 절대 방위(북=0, 시계 방향)
  const roadBearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360
  const heading = opts.headingDeg != null && Number.isFinite(opts.headingDeg) ? opts.headingDeg : 0
  const rel = (((roadBearing - heading) % 360) + 360) % 360
  return { ...base, source: 'road', bearingDeg: roadBearing, relDeg: rel, arrow: rejoinArrowGlyph(rel) }
}


// =========================================================================== v1.3.2(sketchStabilityV2 · bannerHysteresis)
/**
 * v1.3.2(P0-4) — 이탈 배너 거리 양자화 + 경계 히스테리시스.
 *  · 표시 단위는 v1.0.0 그대로: 100m 미만 5m · 100m 이상 10m.
 *  · 5m 구간 경계는 ±2m, 10m 구간 경계는 ±3m 만큼 늦게 넘어간다(경계에서 거리가 오르내려도 문구가 떨지 않는다).
 *  · 100m 구간 전환도 히스테리시스: 5m→10m 는 100m+3m, 10m→5m 는 100m−2m.
 *  · 같은 입력을 반복 호출해도 결과가 바뀌지 않는다(멱등 — 배너 문구는 한 fix 에 여러 번 읽힌다).
 */
export class BannerDistanceQuantizer {
  private q: number | null = null

  reset(): void {
    this.q = null
  }

  /** 마지막 양자화 값(없으면 null) — 진단·테스트용 */
  get value(): number | null {
    return this.q
  }

  quantize(rawM: number): number {
    if (!Number.isFinite(rawM) || rawM <= 0) {
      this.q = 0
      return 0
    }
    const prev = this.q
    const prevFar = prev != null && prev >= BANNER_DIST_FAR_THRESHOLD_M
    // 구간(5m ↔ 10m) 전환 히스테리시스: 5m 구간에서 10m 구간으로는 +3m, 되돌아올 때는 −2m
    const far =
      prev == null
        ? rawM >= BANNER_DIST_FAR_THRESHOLD_M
        : prevFar
          ? rawM >= BANNER_DIST_FAR_THRESHOLD_M - BANNER_DIST_HYSTERESIS_NEAR_M
          : rawM >= BANNER_DIST_FAR_THRESHOLD_M + BANNER_DIST_HYSTERESIS_FAR_M
    if (far) {
      const step = 10
      const hy = BANNER_DIST_HYSTERESIS_FAR_M
      const boundary = step / 2 + hy
      if (prev != null && prevFar && Math.abs(rawM - prev) <= boundary) return prev
      const b = Math.max(BANNER_DIST_FAR_THRESHOLD_M, Math.round(rawM / step) * step)
      this.q = b
      return b
    }
    const step = 5
    const hy = BANNER_DIST_HYSTERESIS_NEAR_M
    const boundary = step / 2 + hy
    if (prev != null && !prevFar && prev > 0 && Math.abs(rawM - prev) <= boundary) return prev
    const b = Math.min(BANNER_DIST_FAR_THRESHOLD_M - step, Math.max(step, Math.round(rawM / step) * step))
    this.q = b
    return b
  }
}

/**
 * v1.3.2(P0-4) — 8방향 복귀 화살표 히스테리시스.
 *  · 현재 화살표 중심(45° 간격)에서 ±(22.5° + 30°) 안의 흔들림은 화살표를 바꾸지 않는다.
 *  · 그 밖이라도 60° 넘는 큰 방향 변화·반대 전환은 즉시 반영한다.
 *  · 52.5~60° 사이의 경계 변화는 같은 후보가 1초 이상 유지돼야 바꾼다.
 */
export class RejoinArrowHysteresis {
  private arrow: string | null = null
  private centerDeg = 0
  private candidate: string | null = null
  private candidateSince: number | null = null

  reset(): void {
    this.arrow = null
    this.centerDeg = 0
    this.candidate = null
    this.candidateSince = null
  }

  get current(): string | null {
    return this.arrow
  }

  private switchTo(idx: number): string {
    const glyph = REJOIN_ARROWS[idx]
    this.arrow = glyph
    this.centerDeg = idx * 45
    this.candidate = null
    this.candidateSince = null
    return glyph
  }

  update(relDeg: number, nowMs: number): string {
    if (!Number.isFinite(relDeg)) return this.arrow ?? REJOIN_ARROWS[0]
    const norm = ((relDeg % 360) + 360) % 360
    const idx = Math.round(norm / 45) % 8
    const desired = REJOIN_ARROWS[idx]
    if (this.arrow == null) {
      this.arrow = desired
      this.centerDeg = idx * 45
      return desired
    }
    if (desired === this.arrow) {
      this.candidate = null
      this.candidateSince = null
      return this.arrow
    }
    // 현재 화살표 중심에서 가장 짧은 각도 차이(0..180)
    const diff = (((norm - this.centerDeg) % 360) + 360) % 360
    const d = diff > 180 ? 360 - diff : diff
    const immediate = BANNER_ARROW_IMMEDIATE_DEG
    const band = 22.5 + BANNER_ARROW_HYSTERESIS_DEG
    if (d >= immediate) return this.switchTo(idx)
    if (d <= band) {
      this.candidate = null
      this.candidateSince = null
      return this.arrow
    }
    if (this.candidate !== desired) {
      this.candidate = desired
      this.candidateSince = nowMs
      return this.arrow
    }
    if (this.candidateSince != null && nowMs - this.candidateSince >= BANNER_ARROW_HOLD_MS) {
      return this.switchTo(idx)
    }
    return this.arrow
  }
}
