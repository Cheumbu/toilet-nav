/**
 * v0.8.1 방향·헤딩 엔진 타입 — 순수 TS(SDK·타이머 무관) · 새 권한·새 SDK 0.
 *
 *  - 방향 기준은 **이동 방향(GNSS course)** — 폰 나침반·안경 IMU 는 v0.9.0(opt-in) 몫.
 *  - `HeadingMode`: TRACKING(▲ 진행 방향) / HOLD(최근 방향 유지) / NORTH(◎ 북쪽 기준) / RECOVERING(방향 확인 중).
 */

export type HeadingMode = 'tracking' | 'hold' | 'north' | 'recovering'

export type HeadingQuality = 'good' | 'fair' | 'low' | 'poor' | 'hold' | 'unknown'

export type HeadingMotion = 'unknown' | 'moving' | 'stationary'

export type HeadingSource = 'gnss' | 'displacement'

/** 방향 엔진이 fix 1건마다 받는 입력(원시 GNSS + 추정기 상태 요약) */
export interface HeadingFix {
  lat?: number
  lon?: number
  /** GNSS course(도, 0=북 · 90=동). 음수·비유한·누락은 결측으로 본다 */
  heading?: number | null
  /** m/s — 이동 근거(속도) 판단용 */
  speed?: number | null
  /** 정확도(m). 미제공(null)은 unknown(0m 로 가정하지 않는다) */
  accuracy?: number | null
  /** 위치 fix 의 source timestamp(ms 숫자 · 초 숫자 · ISO 문자열) — heading 신선도 판정용 */
  timestamp?: number | string | null
  /** 위치 추정기의 이동 상태 */
  motion?: HeadingMotion
  /** 위치 추정기의 정확도 품질 구간 */
  quality?: HeadingQuality
}

/** update() 1건의 결과 — 불변 스냅샷 */
export interface HeadingUpdate {
  /** 표시 가능한 방향(0..360). NORTH/RECOVERING 이면 null(north-up) */
  readonly headingDeg: number | null
  readonly mode: HeadingMode
  /** 0..1 신뢰도 */
  readonly confidence: number
  /** 이번 fix 에서 turn-detector 스냅(90°/180° 회전 확정)이 일어났는가 — 긴급 다이얼 갱신 대상 */
  readonly snapped: boolean
  readonly snapKind: 'turn' | 'reversal' | null
  readonly modeChanged: boolean
  readonly source: HeadingSource | null
  /** 마지막으로 신뢰한 heading 관측 시각(ms) */
  readonly lastTrustedHeadingAt: number | null
  readonly lastHeadingObservedAt: number | null
  readonly lastLocationAt: number | null
  readonly lastMotionEvidenceAt: number | null
  readonly stationarySince: number | null
  /** 현재 모드로 들어온 시각(ms) */
  readonly headingModeSince: number
  /** fix 순번·스냅샷 개정 */
  readonly fixSeq: number
  readonly revision: number
}
