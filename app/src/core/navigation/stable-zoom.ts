/**
 * v1.3.0(stableZoomV2 · P0-4) — 자동 줌 안정화 상태 머신(순수 · 타이머 없음).
 *
 * 4인 회의(2027-01-02) 결론:
 *  · 자동 경로 약도 span 상한 400m(50m 단계 150/200/250/300/350/400) · 배너 등장과 무관하게 top=12px 고정 산식.
 *  · 히스테리시스 ±20% — 목표가 현재 span 의 ±20% 안이면 바꾸지 않는다.
 *  · 한 갱신에서 최대 1단계(50m)만 이동, 같은 단계는 최소 5초 유지.
 *  · 정지(stopped) 중에는 span 을 유지한다(앵커만 부드럽게 이동).
 *  · 모드 전환(경로 ↔ 직선)은 3초 디바운스 동안 직전 span 을 승계한 뒤 점진 조정.
 *  · 수동 `전체 경로 보기`(manualOverview)만 600m+ 허용 — 명시 조작이므로 즉시 적용.
 */
import {
  ROUTE_SKETCH_ANCHOR_SPAN_STEP_M,
  ROUTE_V2_MODE_SWITCH_DEBOUNCE_MS,
  ROUTE_V2_SPAN_CHANGE_RATIO,
  ROUTE_V2_SPAN_MAX_M,
  ROUTE_V2_SPAN_MIN_DWELL_MS,
  SKETCH_SCALE_HYSTERESIS,
  SKETCH_SCALE_STEPS_M,
  SKETCH_SPAN_MAX_M,
  SKETCH_SPAN_MIN_M,
} from '../../config.ts'
import { routeOverviewSpanM, routeSketchAnchorSpanRawV2, routeSketchAnchorSpanV2 } from '../roads.ts'

export type StableZoomModal = 'route' | 'straight'

/** 자동 경로 약도 50m 단계 — 150..400m */
export const STABLE_ZOOM_ROUTE_STEPS: readonly number[] = (() => {
  const out: number[] = []
  for (let s = 150; s <= ROUTE_V2_SPAN_MAX_M; s += ROUTE_SKETCH_ANCHOR_SPAN_STEP_M) out.push(s)
  return out
})()

/** 직선 약도 고정 축척 단계 — 300/500/750/1000m */
export const STABLE_ZOOM_STRAIGHT_STEPS: readonly number[] = SKETCH_SCALE_STEPS_M

/** 직선 약도 목표 축척 — 기존 scheduler.stableSpanForDistance 와 같은 공식(15% 히스테리시스) */
export function straightZoomTarget(distanceM: number, prevSpan: number | null): number {
  const d = Number.isFinite(distanceM) && distanceM > 0 ? distanceM : 0
  const raw = Math.max(SKETCH_SPAN_MIN_M, Math.min(SKETCH_SPAN_MAX_M, d * 4))
  if (prevSpan != null && Number.isFinite(prevSpan) && prevSpan > 0) {
    const margin = SKETCH_SCALE_HYSTERESIS * prevSpan
    if (raw >= prevSpan - margin && raw <= prevSpan + margin) return prevSpan
  }
  let best: number = SKETCH_SCALE_STEPS_M[0]
  let bestDiff = Infinity
  for (const step of SKETCH_SCALE_STEPS_M) {
    const diff = Math.abs(step - raw)
    if (diff < bestDiff - 1e-9) {
      best = step
      bestDiff = diff
    }
  }
  return best
}

export interface StableZoomInput {
  nowMs: number
  modal: StableZoomModal
  /** route: 다음 회전까지 거리(m) · straight: 목적지 직선거리(m) */
  distanceM: number
  /** route: self 앵커 세로 비율(0.5/0.6/0.7) */
  anchorYRatio?: number
  /** 정지 상태 — span 유지 */
  stopped?: boolean
  /** 수동 전체 경로 보기 — 600m+ 허용(명시 조작) */
  manualOverview?: boolean
  /** 경로 전체 거리(m) — manualOverview 계산용 */
  routeTotalM?: number
}

export interface StableZoomResult {
  spanM: number
  /** 목표(자동 산식) spanM */
  targetSpanM: number
  changed: boolean
  /** 5초 유지·±20% 히스테리시스·정지·모드 디바운스로 유지됨 */
  held: boolean
  /** 모드 전환 직후 직전 span 승계 중 */
  inherited: boolean
}

interface CurState {
  spanM: number
  stepAtMs: number
  modal: StableZoomModal
  modalAtMs: number
}

export class StableZoomController {
  private cur: CurState | null = null
  private readonly dwellMs: number
  private readonly debounceMs: number
  private readonly hysteresis: number

  constructor(opts: { dwellMs?: number; modeDebounceMs?: number; hysteresis?: number } = {}) {
    this.dwellMs = opts.dwellMs ?? ROUTE_V2_SPAN_MIN_DWELL_MS
    this.debounceMs = opts.modeDebounceMs ?? ROUTE_V2_MODE_SWITCH_DEBOUNCE_MS
    this.hysteresis = opts.hysteresis ?? ROUTE_V2_SPAN_CHANGE_RATIO
  }

  get current(): { spanM: number; modal: StableZoomModal; stepAtMs: number } | null {
    return this.cur ? { spanM: this.cur.spanM, modal: this.cur.modal, stepAtMs: this.cur.stepAtMs } : null
  }

  reset(): void {
    this.cur = null
  }

  private autoTarget(input: StableZoomInput, prevSpan: number | null): number {
    if (input.modal === 'route') return routeSketchAnchorSpanV2(input.distanceM, input.anchorYRatio)
    return straightZoomTarget(input.distanceM, prevSpan)
  }

  /** 히스테리시스 판정용 연속(비양자화) 목표 span */
  private autoRawTarget(input: StableZoomInput): number {
    if (input.modal === 'route') return routeSketchAnchorSpanRawV2(input.distanceM, input.anchorYRatio)
    const d = Number.isFinite(input.distanceM) && input.distanceM > 0 ? input.distanceM : 0
    return Math.max(SKETCH_SPAN_MIN_M, Math.min(SKETCH_SPAN_MAX_M, d * 4))
  }

  private stepsFor(modal: StableZoomModal): readonly number[] {
    return modal === 'route' ? STABLE_ZOOM_ROUTE_STEPS : STABLE_ZOOM_STRAIGHT_STEPS
  }

  /** 현재 span 에서 목표 방향으로 딱 한 단계 옮긴 값 (목표와 같으면 null) */
  private stepToward(modal: StableZoomModal, curSpan: number, target: number): number | null {
    if (target === curSpan) return null
    const steps = this.stepsFor(modal)
    let next: number | null = null
    if (target > curSpan) {
      for (const s of steps) {
        if (s > curSpan) {
          next = s
          break
        }
      }
      if (next == null) next = Math.max(curSpan, Math.min(target, steps[steps.length - 1]))
    } else {
      for (let i = steps.length - 1; i >= 0; i--) {
        if (steps[i] < curSpan) {
          next = steps[i]
          break
        }
      }
      if (next == null) next = Math.min(curSpan, Math.max(target, steps[0]))
    }
    if (next === curSpan) return null
    // 목표를 지나치지 않게 한다
    if (target > curSpan && next > target) next = target
    if (target < curSpan && next < target) next = target
    return next
  }

  update(input: StableZoomInput): StableZoomResult {
    const now = input.nowMs
    // 1) 최초 — 산식 그대로 시작
    if (!this.cur) {
      const target = input.manualOverview
        ? routeOverviewSpanM(input.routeTotalM ?? 0)
        : this.autoTarget(input, null)
      this.cur = { spanM: target, stepAtMs: now, modal: input.modal, modalAtMs: now }
      return { spanM: target, targetSpanM: target, changed: true, held: false, inherited: false }
    }
    const cur = this.cur
    const prevSpan = cur.spanM
    // 2) 모드 전환 — 디바운스 동안 직전 span 승계
    const modalChanged = cur.modal !== input.modal
    if (modalChanged) {
      cur.modal = input.modal
      cur.modalAtMs = now
    }
    const autoTarget = this.autoTarget(input, prevSpan)
    const target = input.manualOverview ? Math.max(routeOverviewSpanM(input.routeTotalM ?? 0), autoTarget) : autoTarget
    const base = { targetSpanM: target, changed: false, held: false, inherited: false }
    // 3) 수동 전체 경로 보기 — 명시 조작이므로 즉시 적용
    if (input.manualOverview) {
      if (target !== prevSpan) {
        cur.spanM = target
        cur.stepAtMs = now
        return { ...base, spanM: target, changed: true }
      }
      return { ...base, spanM: prevSpan }
    }
    // 4) 모드 전환 디바운스 — 직전 span 승계
    if (now - cur.modalAtMs < this.debounceMs) {
      return { ...base, spanM: prevSpan, held: true, inherited: true }
    }
    // 5) 정지 — span 유지(앵커만 이동)
    if (input.stopped === true) {
      return { ...base, spanM: prevSpan, held: true }
    }
    // 6) ±20% 히스테리시스 — 연속 목표가 현span 의 ±20% 안이면 바꾸지 않는다(단계 경계 왕복 방지)
    const rawTarget = this.autoRawTarget(input)
    if (Math.abs(rawTarget - prevSpan) <= prevSpan * this.hysteresis + 1e-6) {
      return { ...base, spanM: prevSpan, held: true }
    }
    // 7) 최소 5초 유지
    if (now - cur.stepAtMs < this.dwellMs) {
      return { ...base, spanM: prevSpan, held: true }
    }
    // 8) 한 번에 최대 1단계
    const next = this.stepToward(input.modal, prevSpan, target)
    if (next == null || next === prevSpan) {
      return { ...base, spanM: prevSpan, held: true }
    }
    cur.spanM = next
    cur.stepAtMs = now
    return { ...base, spanM: next, changed: true }
  }
}
