/**
 * v1.0.0(#14 quickDestinationSwitch) — 더 가까운 화장실로 "1초 전환"(캐시 재정렬 → 확인 → 직선 안내, API 0회).
 *
 *  - 이미 받아 둔 주변 목록(`entries`)만으로 현재 목적지보다 뚜렷하게 가까운 후보를 골라 순위로 돌려준다.
 *  - **자동 전환 금지** — 언제나 사용자가 확인(탭)했을 때만 바뀐다. 이 모듈은 후보 계산만 한다(순수 · 네트워크 0).
 */
import { haversineM } from '../geo.ts'

export interface QuickSwitchPlace {
  id: string
  name: string | null
  lat: number
  lon: number
}

export interface QuickSwitchCandidate {
  id: string
  name: string | null
  lat: number
  lon: number
  /** 현재 위치에서 후보까지 거리(m) */
  distanceM: number
  /** 현재 목적지보다 가까운 거리(m) */
  savedM: number
}

export interface QuickSwitchOpts {
  /** 이보다 가까워야 후보(기본 25m) */
  minGainM?: number
  /** 최대 후보 수(기본 3) */
  limit?: number
}

export const QUICK_SWITCH_MIN_GAIN_M = 25
export const QUICK_SWITCH_LIMIT = 3

/**
 * 현재 목적지보다 가까운 화장실 후보를 가까운 순으로 돌려준다. 지금 목적지는 제외한다.
 *  `currentDistM` 은 현재 목적지까지 직선거리(m) — 호출부가 이미 계산한 값을 넘긴다.
 */
export function rankQuickSwitchCandidates(
  current: { lat: number; lon: number },
  currentDestId: string,
  currentDistM: number,
  places: ReadonlyArray<QuickSwitchPlace>,
  opts: QuickSwitchOpts = {},
): QuickSwitchCandidate[] {
  if (!current || !Number.isFinite(current.lat) || !Number.isFinite(current.lon)) return []
  if (!Number.isFinite(currentDistM)) return []
  const minGain = Math.max(0, opts.minGainM ?? QUICK_SWITCH_MIN_GAIN_M)
  const limit = Math.max(1, opts.limit ?? QUICK_SWITCH_LIMIT)
  const out: QuickSwitchCandidate[] = []
  const seen = new Set<string>()
  for (const p of places) {
    if (!p || p.id === currentDestId || seen.has(p.id)) continue
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue
    const d = haversineM(current.lat, current.lon, p.lat, p.lon)
    const saved = currentDistM - d
    if (saved < minGain) continue
    seen.add(p.id)
    out.push({ id: p.id, name: p.name ?? null, lat: p.lat, lon: p.lon, distanceM: d, savedM: saved })
  }
  out.sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id))
  return out.slice(0, limit)
}
