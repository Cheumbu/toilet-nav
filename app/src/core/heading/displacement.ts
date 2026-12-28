/**
 * 보수적 변위 벡터 heading 보조 — v0.8.1 (**기본 OFF** feature flag `headingDisplacement`).
 *
 * 3m 변위로 heading 을 만들면 위치 오차가 이동보다 커 ±59~68° 오차가 난다(회의 기각).
 * 그래서 다음 **모든** 게이트를 통과할 때만, GNSS heading 결측 + HOLD 중에만 보조로 쓴다:
 *  - accuracy(cur) ≤15m && accuracy(prev) ≤20m
 *  - 0.8s ≤ Δt ≤ 8s
 *  - 속도(또는 moved/Δt) ≥0.7 m/s
 *  - 이동 ≥ max(12, 2·√(a1²+a2²)) m
 *  - 시간가중 선형 회귀(3~6 fix) · 회전 감지(현재 heading 과 ≥45°) 시 초기화
 */
import {
  HEADING_DISP_ACC_CUR_MAX_M,
  HEADING_DISP_ACC_PREV_MAX_M,
  HEADING_DISP_DT_MAX_S,
  HEADING_DISP_DT_MIN_S,
  HEADING_DISP_MOVE_MIN_M,
  HEADING_DISP_SPEED_MIN_MPS,
  HEADING_DISP_WINDOW,
} from '../../config.ts'
import { haversineM } from '../geo.ts'
import { shortestAngle, wrap360 } from './circular-math.ts'

export interface DisplacementFix {
  lat?: number
  lon?: number
  accuracy?: number | null
  speed?: number | null
}

interface Sample {
  lat: number
  lon: number
  acc: number | null
  atMs: number
}

export class DisplacementHeading {
  private samples: Sample[] = []
  private last: Sample | null = null

  reset(): void {
    this.samples = []
    this.last = null
  }

  /** fix 1건을 넣고, 게이트를 모두 통과하면 변위 방향(도)을, 아니면 null */
  update(fix: DisplacementFix, nowMs: number, headingNowDeg: number | null = null): number | null {
    if (fix.lat == null || fix.lon == null || !Number.isFinite(fix.lat) || !Number.isFinite(fix.lon)) return null
    const acc = typeof fix.accuracy === 'number' && Number.isFinite(fix.accuracy) && fix.accuracy > 0 ? fix.accuracy : null
    const cur: Sample = { lat: fix.lat, lon: fix.lon, acc, atMs: nowMs }
    const prev = this.last
    this.last = cur
    if (!prev) {
      this.samples = [cur]
      return null
    }
    const dtSec = (nowMs - prev.atMs) / 1000
    const moved = haversineM(prev.lat, prev.lon, cur.lat, cur.lon)
    const accOk =
      acc != null &&
      acc <= HEADING_DISP_ACC_CUR_MAX_M &&
      prev.acc != null &&
      prev.acc <= HEADING_DISP_ACC_PREV_MAX_M
    const dtOk = dtSec >= HEADING_DISP_DT_MIN_S && dtSec <= HEADING_DISP_DT_MAX_S
    const speed = moved / Math.max(0.001, dtSec)
    const speedEvidence =
      Math.max(speed, typeof fix.speed === 'number' && Number.isFinite(fix.speed) ? fix.speed : 0) >=
      HEADING_DISP_SPEED_MIN_MPS
    const minMove = Math.max(HEADING_DISP_MOVE_MIN_M, 2 * Math.sqrt((acc ?? 0) ** 2 + (prev.acc ?? 0) ** 2))
    // 개별 pair 게이트가 깨지면(window 밖이거나 정지·저속·정확도 저하) 버퍼를 비운다
    if (!accOk || !dtOk || !speedEvidence) {
      this.samples = [cur]
      return null
    }
    // 직전 표본과의 간격이 8초를 넘으면 연속 표본이 아니다
    const lastSample = this.samples[this.samples.length - 1]
    if (lastSample && nowMs - lastSample.atMs > HEADING_DISP_DT_MAX_S * 1000) this.samples = []
    this.samples.push(cur)
    if (this.samples.length > HEADING_DISP_WINDOW) this.samples.shift()
    const first = this.samples[0]
    if (this.samples.length < 3) return null
    const net = haversineM(first.lat, first.lon, cur.lat, cur.lon)
    if (net < minMove) return null
    const bearing = regressionBearing(this.samples)
    if (bearing == null) return null
    // 회전 감지 시 초기화 — 현재 heading 과 45° 이상 다르면 변위 방향을 채택하지 않는다
    if (headingNowDeg != null && Math.abs(shortestAngle(bearing - headingNowDeg)) >= 45) {
      this.samples = [cur]
      return null
    }
    return bearing
  }
}

/** 시간가중 최소제곱(위치 → 속도 벡터) → 방위(도, 0=북 · 시계 방향) */
export function regressionBearing(samples: Sample[]): number | null {
  const n = samples.length
  if (n < 3) return null
  const t0 = samples[0].atMs
  const lat0 = samples[0].lat
  const lon0 = samples[0].lon
  const ky = 110540
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320
  let sw = 0
  let st = 0
  let sx = 0
  let sy = 0
  const ts: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  const ws: number[] = []
  for (let i = 1; i < n; i++) {
    const s = samples[i]
    const t = (s.atMs - t0) / 1000
    const x = (s.lon - lon0) * kx
    const y = (s.lat - lat0) * ky
    const w = i // 최신 표본 가중
    ts.push(t)
    xs.push(x)
    ys.push(y)
    ws.push(w)
    sw += w
    st += w * t
    sx += w * x
    sy += w * y
  }
  const mt = st / sw
  const mx = sx / sw
  const my = sy / sw
  let stt = 0
  let stx = 0
  let sty = 0
  for (let i = 0; i < ts.length; i++) {
    const dt = ts[i] - mt
    stt += ws[i] * dt * dt
    stx += ws[i] * dt * (xs[i] - mx)
    sty += ws[i] * dt * (ys[i] - my)
  }
  if (stt <= 1e-9) return null
  const vx = stx / stt
  const vy = sty / stt
  if (!Number.isFinite(vx) || !Number.isFinite(vy) || Math.hypot(vx, vy) < 0.1) return null
  return wrap360((Math.atan2(vx, vy) * 180) / Math.PI)
}
