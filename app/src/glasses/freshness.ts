/**
 * v1.0.0(#9 freshnessUI) — 위치 신선도 상태 문구.  → v1.1.0(locationFreshnessV1) 속도별 임계값.
 *
 *  | 마지막 fix 수신 후 | 표시 | 처리 |
 *  | 0~3초  | 정상 안내             | 정상 |
 *  | 3~5초  | `위치 갱신 중`        | 폴링 보조 |
 *  | 5~10초 | `GPS 지연 · N초 전`   | 마지막 위치 명시 |
 *  | 10초+  | `위치 신호 대기`      | 회전 확정·자동 재탐색 보류 |
 *  | 회복   | `위치 갱신 완료`(짧게) | 자동 정상 복귀 |
 *
 *  v1.1.0 — 속도 프로필별 임계값(초): WALK 3/5/10 · FAST 2/3.5/7 · RUN 정상 ≤1 / 주의 1~2 / 불확실 >2 / 중단 >5.
 *  오래된 거리·화살표를 정상 안내처럼 보여 주지 않는다 — 임계값을 넘으면 상태 줄이 우선한다.
 *
 *  롤백(freshnessUI=false)은 v0.7.1 문구(위치 갱신 지연 · 위치 확인 중 · 위치 보정 중 · 위치 복구).
 */
import { t, glassesLanguage } from '../i18n/index.ts'
import type { LocationHealth } from '../core/navigation/engine.ts'
import { speedProfileOf, type SpeedProfileId } from '../core/navigation/speed-profile.ts'

export interface FreshnessOpts {
  /** v1.0.0 문구 사용(기본 true). false → v0.7.1 문구 */
  v2?: boolean
  /** 마지막 fix 수신 이후 경과(ms) — `N초 전` 계산 */
  ageMs?: number
}

export interface FreshnessThresholds {
  /** 이 시간(ms) 이상 공백이면 delay(위치 갱신 중) */
  delayMs: number
  /** 이 시간(ms) 이상 공백이면 checking(GPS 지연 · N초 전) */
  checkingMs: number
  /** 이 시간(ms) 이상 공백이면 locating(위치 신호 대기) */
  staleMs: number
}

/** v1.1.0 — 프로필별 신선도 임계값(ms). 프로필 없으면 WALK(v1.0.0 값과 같다) */
export function freshnessThresholds(profile?: SpeedProfileId | null): FreshnessThresholds {
  const p = speedProfileOf(profile ?? 'WALK')
  return { delayMs: p.freshDelayMs, checkingMs: p.freshCheckingMs, staleMs: p.freshStaleMs }
}

export type FreshnessLevel = 'live' | 'delay' | 'checking' | 'locating'

/**
 * 공백 경과(ms) → 신선도 단계(순수). v1.1.0 locationFreshnessV1 의 단일 계산식.
 *  · live     : 정상 안내 가능
 *  · delay    : `위치 갱신 중`
 *  · checking : `GPS 지연 · N초 전`
 *  · locating : `위치 신호 대기`(회전 확정·자동 재탐색 보류)
 */
export function freshnessLevel(ageMs: number, thresholds: FreshnessThresholds): FreshnessLevel {
  const age = Number.isFinite(ageMs) ? Math.max(0, ageMs) : 0
  if (age >= thresholds.staleMs) return 'locating'
  if (age >= thresholds.checkingMs) return 'checking'
  if (age >= thresholds.delayMs) return 'delay'
  return 'live'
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
