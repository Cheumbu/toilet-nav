/**
 * v1.0.0(#9 freshnessUI) — 위치 신선도 상태 문구.
 *
 *  | 마지막 fix 수신 후 | 표시 | 처리 |
 *  | 0~3초  | 정상 안내             | 정상 |
 *  | 3~5초  | `위치 갱신 중`        | 폴링 보조 |
 *  | 5~10초 | `GPS 지연 · N초 전`   | 마지막 위치 명시 |
 *  | 10초+  | `위치 신호 대기`      | 회전 확정·자동 재탐색 보류 |
 *  | 회복   | `위치 갱신 완료`(짧게) | 자동 정상 복귀 |
 *
 *  롤백(freshnessUI=false)은 v0.7.1 문구(위치 갱신 지연 · 위치 확인 중 · 위치 보정 중 · 위치 복구).
 */
import { t, glassesLanguage } from '../i18n/index.ts'
import type { LocationHealth } from '../core/navigation/engine.ts'

export interface FreshnessOpts {
  /** v1.0.0 문구 사용(기본 true). false → v0.7.1 문구 */
  v2?: boolean
  /** 마지막 fix 수신 이후 경과(ms) — `N초 전` 계산 */
  ageMs?: number
}

/** 상태 줄 문구 — 정상(live)이면 null */
export function freshnessStatusText(lang: string, health: LocationHealth, opts: FreshnessOpts = {}): string | null {
  const l = glassesLanguage(lang)
  const v2 = opts.v2 !== false
  const age = typeof opts.ageMs === 'number' && Number.isFinite(opts.ageMs) ? Math.max(0, opts.ageMs) : 0
  const sec = Math.max(1, Math.round(age / 1000))
  switch (health) {
    case 'delay':
      return v2 ? t(l, 'locUpdating') : t(l, 'locDelay')
    case 'checking':
      return v2 ? t(l, 'locDelaySec', { sec }) : t(l, 'locChecking')
    case 'locating':
      return v2 ? t(l, 'locWaiting') : t(l, 'locating')
    case 'recovered':
      return v2 ? t(l, 'locRecoverDone') : t(l, 'locRecovered')
    case 'live':
    default:
      return null
  }
}
