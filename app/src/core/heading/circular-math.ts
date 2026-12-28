/**
 * 원형 각도 수학 — v0.8.1.
 *
 *  - `shortestAngle(delta)` → δ ∈ [-180, 180): 359°↔1° 를 반대로 돌지 않는다.
 *  - `circularLerp(prev, α, δ)` = wrap360(prev + α·δ) — **최단각 선형 보간**.
 *    v0.8.0 까지의 sin/cos 성분 평균(atan2)은 α<0.5 에서 정확히 180° 반대 방향에서
 *    벡터 합이 0 에 가까워져 이전 각도에 고착했다(α=0.3 → 0°→180° 영구 고착).
 *    최단각 보간은 δ=±180° 모호성만 turn-detector 가 2-fix 확인으로 처리하면 고착이 없다.
 */

/** 0..360 정규화(음수 허용) */
export function wrap360(deg: number): number {
  if (!Number.isFinite(deg)) return 0
  const r = deg % 360
  return r < 0 ? r + 360 : r
}

/** 정규화 별칭 */
export function normalizeDeg(deg: number): number {
  return wrap360(deg)
}

/** 부호 있는 최소 각도 차이(도) — [-180, 180) */
export function shortestAngle(deltaDeg: number): number {
  if (!Number.isFinite(deltaDeg)) return 0
  let d = ((deltaDeg + 540) % 360) - 180
  if (d < -180) d += 360
  return d
}

/** a 에서 b 로 가는 부호 있는 최소 회전(양수=시계 방향) */
export function signedDiffDeg(a: number, b: number): number {
  return shortestAngle(b - a)
}

/** 최단각 선형 보간 — θ' = wrap360(θ + α·δ) */
export function circularLerp(prevDeg: number, alpha: number, deltaDeg: number): number {
  const a = Math.max(0, Math.min(1, alpha))
  return wrap360(prevDeg + a * deltaDeg)
}

/** 원형 가중 평균(가중치 합이 0 이면 null) — 같은 쪽(확산 ≤20°) 관측들의 평균에만 쓴다 */
export function circularWeightedMean(entries: Array<{ deg: number; weight: number }>): number | null {
  let x = 0
  let y = 0
  let total = 0
  const rad = Math.PI / 180
  for (const e of entries) {
    if (!Number.isFinite(e.deg) || !Number.isFinite(e.weight) || e.weight <= 0) continue
    x += e.weight * Math.cos(e.deg * rad)
    y += e.weight * Math.sin(e.deg * rad)
    total += e.weight
  }
  if (total <= 0) return null
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return null
  return wrap360((Math.atan2(y, x) * 180) / Math.PI)
}
