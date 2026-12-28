/**
 * v0.8.1 방향·헤딩 엔진 타입 — 순수 TS(SDK·타이머 무관) · 새 권한·새 SDK 0.
 *
 *  - 방향 기준은 **이동 방향(GNSS course)** — v0.9.0 부터 opt-in 폰 나침반(축소안 A: 정지·저속 + 손에 든 폰)이
 *    `HeadingEngine.updateCompass()` 로만 들어온다. 원시 `fix.heading` 은 절대 덮어쓰지 않는다.
 *  - `HeadingMode`: TRACKING(▲ 진행 방향) / HOLD(최근 방향 유지) / NORTH(◎ 북쪽 기준) / RECOVERING(방향 확인 중).
 */

export type HeadingMode = 'tracking' | 'hold' | 'north' | 'recovering'

export type HeadingQuality = 'good' | 'fair' | 'low' | 'poor' | 'hold' | 'unknown'

export type HeadingMotion = 'unknown' | 'moving' | 'stationary'

/** 방향 관측 출처 — gnss(GNSS course) · displacement(보수적 변위) · compass(나침반 단독) · fused(저속 GNSS+나침반 융합) */
export type HeadingSource = 'gnss' | 'displacement' | 'compass' | 'fused'

/** v0.9.0 — 나침반 융합 계층이 정규화·게이트를 마친 뒤 엔진에 넘기는 관측 1건(위치 fix 와 무관) */
export interface CompassObservation {
  /** 화면 방향 보정된 절대 방위(도, 0=북) */
  headingDeg: number
  /** 0..1 신뢰도 — 0.65 이상만 급회전 2-관측 스냅에 쓴다 */
  confidence: number
  /** 'compass' = 나침반 단독(정지) · 'fused' = 저속 GNSS+나침반 융합 */
  source: 'compass' | 'fused'
}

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
  /** fix 순번(위치 관측 수) — 나침반 관측은 이 값을 올리지 않는다 */
  readonly fixSeq: number
  /** 스냅샷 개정 */
  readonly revision: number
  /** v0.9.0 — 나침반 관측 주입 개정(위치 seq 와 분리된 headingRevision) */
  readonly headingRevision: number
}
