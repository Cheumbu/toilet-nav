/**
 * v1.0.0(#11 localRejoinHint) — 경로 이탈 시 **로컬 복귀 방향**(API 0회).
 *
 *  - 현재 위치를 "최근 경로 구간"(직전 진행 지점 주변 창 — 뒤 40m · 앞 120m)에 투영해 가장 가까운 경로점 Q 를 잡는다.
 *    창 안에 후보가 없으면 전체 경로의 최단점으로 폴백한다.
 *  - 현재 위치 → Q 방향을 **진행 방향 기준 상대 각도**로 바꿔 8방향 화살표 글리프로 돌려준다.
 *    "이쪽으로 직진"이 아니라 "경로가 있는 쪽 방향"만 말한다(건물을 뚫고 걸으라는 안내 금지).
 *  - 순수 계산만 한다 — 네트워크·저장·상태 없음.
 */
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
