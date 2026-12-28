/**
 * 방향 상태 머신 헬퍼 — v0.8.1.
 *
 *  TRACKING  ▲ 진행 방향 (신뢰 이동 방향)
 *  HOLD      최근 방향 유지 — 첫 결측·이동 근거 약화 → 최대 clamp(2.2·median(Δt), 4, 7)초
 *  NORTH     ◎ 북쪽 기준 — HOLD 만료 · 정지 확정 15초 · 신뢰도 저하 → 최소 유지 1.5초(◎↔▲ 깜빡임 방지)
 *  RECOVERING 방향 확인 중 — NORTH 에서 신뢰 방향 1회 → 일관 2회(차 ≤30°) → TRACKING, 아니면 NORTH
 */
import {
  HEADING_HOLD_DT_FACTOR,
  HEADING_HOLD_MAX_MS,
  HEADING_HOLD_MIN_MS,
  HEADING_NORTH_MIN_HOLD_MS,
  HEADING_STATIONARY_RELEASE_MS,
} from '../../config.ts'
import type { HeadingMode } from './types.ts'

/** 최근 fix 간격(ms) 목록 → 중앙값. 비었으면 null */
export function medianOf(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x) && x > 0).slice().sort((a, b) => a - b)
  if (v.length === 0) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

/** HOLD 최대 유지 시간(ms) = clamp(2.2·median(Δt), 4, 7)초 — Δt 가 없으면 1초 가정 → 4초 */
export function holdTimeoutMs(medianDtMs: number | null): number {
  const dt = medianDtMs != null && Number.isFinite(medianDtMs) && medianDtMs > 0 ? medianDtMs : 1000
  const raw = HEADING_HOLD_DT_FACTOR * dt
  return Math.max(HEADING_HOLD_MIN_MS, Math.min(HEADING_HOLD_MAX_MS, raw))
}

/** 현재 모드와 진입 시각을 들고 있는 최소 추적기 */
export class HeadingModeTracker {
  mode: HeadingMode = 'north'
  /** 현재 모드에 들어온 시각(ms). 초기 NORTH 는 -Infinity — 최소 유지 시간이 최초 획득을 막지 않는다 */
  since = -Infinity

  reset(): void {
    this.mode = 'north'
    this.since = -Infinity
  }

  /** 모드를 바꾼다 — 바뀌었으면 true. 같은 모드면 since 를 건드리지 않는다 */
  set(next: HeadingMode, nowMs: number): boolean {
    if (next === this.mode) return false
    this.mode = next
    this.since = nowMs
    return true
  }

  /** NORTH 최소 유지(1.5초)가 지났는가 */
  northMinHoldElapsed(nowMs: number): boolean {
    return !Number.isFinite(this.since) || nowMs - this.since >= HEADING_NORTH_MIN_HOLD_MS
  }
}

/** 정지 확정 후 이 시간이 지나면 방향을 해제한다(NORTH) */
export const STATIONARY_RELEASE_MS = HEADING_STATIONARY_RELEASE_MS
