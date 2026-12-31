/**
 * v1.1.2 (E-70 Camera Anchor Hybrid) — 안경 경로 약도 카메라 앵커 상태 머신.
 *
 *  4인 회의 합의(E-70) 정본:
 *   · 안내 세션의 **첫 프레임은 항상 가운데**(비율 0.5 → self = (144, 72)) — 이미 걷는 중에 열어도 그렇다.
 *   · **신뢰 이동 ≥2초 + 변위 ≥3m + 속도 ≥0.6 m/s** 를 모두 만족하면 전방 앵커(0.7 → self = (144, 100.8))로 전환한다.
 *     나침반 heading 단독 · "첫 N초" 단독 · "첫 M미터" 단독으로는 절대 전환하지 않는다.
 *   · 전환은 새 타이머·새 BLE 전송 없이 **기존 예약 전송 기회에만** 한 단계씩(0.5 → 0.6 → 0.7, 프레임당 14.4px)
 *     진행한다 — 실제로 스케치 프레임이 전송된 뒤에만 `onSketchTransmitted()` 가 단계를 올린다(억제·보류된 프레임은 단계를 넘기지 않는다).
 *   · **짧은 정지**(≤0.3 m/s 가 ~2초, 신호등)는 전방 앵커를 그대로 유지한다.
 *   · **장시간 정지(≥15초)** 또는 **도착**이면 가운데(0.5)로 되돌아가고, 다시 출발하려면 신뢰 이동 조건을 처음부터 다시 만족해야 한다.
 *   · **GPS 저신뢰**(reliable=false) 구간에서는 타이머를 얼리고(진행 0 · 초기화 0) 다음 신뢰 fix 부터 이어서 누적한다.
 *   · heading 이 없어져 north-up 만 되어도 앵커는 유지된다(이 상태 머신은 heading 을 보지 않는다).
 *   · 회전(nextStepIndex 진행)·재탐색은 앵커를 건드리지 않는다 — 이 클래스는 세션 시작/종료 때만 `reset()` 한다.
 *
 *  기존 속도·신뢰도 신호(SpeedSampler · LocationEstimator quality · NavigationSnapshot)를 그대로 재사용한다(새 GPS 필터 없음).
 *  롤백 플래그: `routeCameraAnchorV1` (config). 끄면 플러그인이 이 모듈을 호출하지 않고 v1.1.1 동작으로 돌아간다.
 */
import { haversineM } from '../geo.ts'
import {
  ROUTE_CAMERA_ANCHOR_CENTER_RATIO,
  ROUTE_CAMERA_ANCHOR_LONG_STOP_MS,
  ROUTE_CAMERA_ANCHOR_MAX_FIX_GAP_MS,
  ROUTE_CAMERA_ANCHOR_MOVE_MIN_M,
  ROUTE_CAMERA_ANCHOR_MOVE_MIN_MS,
  ROUTE_CAMERA_ANCHOR_MOVE_MIN_MPS,
  ROUTE_CAMERA_ANCHOR_STAGE_MAX,
  ROUTE_CAMERA_ANCHOR_STEP_RATIO,
  ROUTE_CAMERA_ANCHOR_STOP_MPS,
  ROUTE_CAMERA_ANCHOR_STOP_NOISE_M,
  ROUTE_CAMERA_ANCHOR_STOP_NOISE_MS,
} from '../../config.ts'

/** 단계 번호(0 = 0.5 · 1 = 0.6 · 2 = 0.7) → 화면 세로 비율 */
export function routeCameraAnchorRatioForStage(stage: number): number {
  const s = Number.isFinite(stage) ? Math.max(0, Math.min(ROUTE_CAMERA_ANCHOR_STAGE_MAX, Math.round(stage))) : 0
  return Math.round((ROUTE_CAMERA_ANCHOR_CENTER_RATIO + ROUTE_CAMERA_ANCHOR_STEP_RATIO * s) * 100) / 100
}

export interface RouteCameraAnchorInput {
  nowMs: number
  /** 추정 위치(위도·경도) — 신뢰 fix 가 아니면 무시한다 */
  lat: number | null
  lon: number | null
  /** 유효 속도(m/s) — 기존 SpeedSampler 값(없으면 null) */
  speedMps: number | null
  /** 위치·속도를 믿을 수 있는가(정확도 good/fair · 속도 표본 신뢰 · locating 아님). false → 타이머 동결 */
  reliable: boolean
  /** 도착 확정 — 즉시 가운데 앵커로 복귀 */
  arrived?: boolean
}

export interface RouteCameraAnchorThresholds {
  moveMinMs: number
  moveMinM: number
  moveMinMps: number
  stopMps: number
  longStopMs: number
  stageMax: number
  /** v1.1.3(F-05) — 신뢰 fix 사이 공백 상한(ms) — 넘으면 hidden·배경으로 보고 dt 를 합산하지 않는다 */
  maxFixGapMs: number
  /** v1.1.3(F-05) — 정지 중 속도 노이즈 허용 창(ms) — 연속 이동 증거가 이만큼 쌍여야 정지 누적을 리셋 */
  stopNoiseMs: number
  /** v1.1.3(F-05) — 정지 중 지터 허용 변위(m) — 이 이상 멀어져야 실제 재출발로 본다 */
  stopNoiseM: number
}

export const DEFAULT_ROUTE_CAMERA_ANCHOR_THRESHOLDS: RouteCameraAnchorThresholds = {
  moveMinMs: ROUTE_CAMERA_ANCHOR_MOVE_MIN_MS,
  moveMinM: ROUTE_CAMERA_ANCHOR_MOVE_MIN_M,
  moveMinMps: ROUTE_CAMERA_ANCHOR_MOVE_MIN_MPS,
  stopMps: ROUTE_CAMERA_ANCHOR_STOP_MPS,
  longStopMs: ROUTE_CAMERA_ANCHOR_LONG_STOP_MS,
  stageMax: ROUTE_CAMERA_ANCHOR_STAGE_MAX,
  maxFixGapMs: ROUTE_CAMERA_ANCHOR_MAX_FIX_GAP_MS,
  stopNoiseMs: ROUTE_CAMERA_ANCHOR_STOP_NOISE_MS,
  stopNoiseM: ROUTE_CAMERA_ANCHOR_STOP_NOISE_M,
}

export class RouteCameraAnchor {
  private th: RouteCameraAnchorThresholds
  /** 지금 프레임에 그릴 앵커 단계(0..stageMax) */
  private stageIndex = 0
  /** 목표 단계 — 0(가운데) 또는 stageMax(전방) */
  private targetIndex = 0
  /** 마지막 신뢰 fix 시각 — 저신뢰 구간에서는 null 로 두어 타이머를 동결한다 */
  private lastReliableAtMs: number | null = null
  /** 신뢰 이동 에피소드 시작 */
  private episodeStartAtMs: number | null = null
  private episodeStartPos: { lat: number; lon: number } | null = null
  /** 에피소드의 신뢰 이동 누적 시간(ms) */
  private episodeMs = 0
  /** 전방 앵커 유지 중 정지 누적 시간(ms) */
  private stopMs = 0
  /** v1.1.3(F-05) — 정지 판정 기준 위치(지터 변위 측정용) · 연속 이동 증거 누적 시간 */
  private stopAnchorPos: { lat: number; lon: number } | null = null
  private moveEvidenceMs = 0

  constructor(thresholds: Partial<RouteCameraAnchorThresholds> = {}) {
    this.th = { ...DEFAULT_ROUTE_CAMERA_ANCHOR_THRESHOLDS, ...thresholds }
  }

  private get forwardStage(): number {
    return this.th.stageMax
  }

  /** 지금 그릴 앵커 단계(0 = 가운데 0.5 · 1 = 0.6 · 2 = 0.7) */
  get stage(): number {
    return this.stageIndex
  }

  /** 지금 그릴 앵커 비율(0.5 / 0.6 / 0.7) */
  get ratio(): number {
    return routeCameraAnchorRatioForStage(this.stageIndex)
  }

  /** 목표 앵커 비율 — 0.5(가운데) 또는 0.7(전방) */
  get targetRatio(): number {
    return routeCameraAnchorRatioForStage(this.targetIndex)
  }

  /** 전방 앵커가 목표인가(전환 조건을 만족했는가) */
  get isForward(): boolean {
    return this.targetIndex > 0
  }

  /** 목표 단계까지 남은 단계 수(0 이면 현재 프레임이 목표에 도달) */
  get stepsRemaining(): number {
    return Math.abs(this.targetIndex - this.stageIndex)
  }

  /** 누적 정지 시간(ms) — 진단·테스트용 */
  get stoppedMs(): number {
    return this.stopMs
  }

  /** 누적 신뢰 이동 시간(ms) — 진단·테스트용 */
  get movingMs(): number {
    return this.episodeMs
  }

  /** 안내 세션 시작·종료 때만 호출 — 첫 프레임은 항상 가운데(0.5) */
  reset(): void {
    this.stageIndex = 0
    this.targetIndex = 0
    this.lastReliableAtMs = null
    this.clearEpisode()
    this.stopMs = 0
    this.stopAnchorPos = null
    this.moveEvidenceMs = 0
  }

  /**
   * v1.1.3(F-05) — hidden · handleResume: 관측하지 못한 시간 공백을 연속 이동으로 세지 않도록 끊는다.
   *  다음 신뢰 fix 는 dt=0 으로 시작한다 — 60초를 화면 꺼 둔 뒤 풀어도 그 60초가 정지 15초로 합산되지 않는다.
   *  정지 누적(stopMs) 자체는 그대로 둔다(잠깐 잠금 해제했다고 타이머가 사라지지 않게).
   */
  breakContinuity(): void {
    this.lastReliableAtMs = null
    this.moveEvidenceMs = 0
  }

  private clearEpisode(): void {
    this.episodeStartAtMs = null
    this.episodeStartPos = null
    this.episodeMs = 0
  }

  /**
   * fix 1건 반영 — 이동/정지 타이머를 갱신하고 목표 앵커를 정한다(화면 단계는 바꾸지 않는다).
   * 반환값: 목표 앵커가 바뀌었는가(가운데 ↔ 전방).
   */
  update(input: RouteCameraAnchorInput): boolean {
    const prevTarget = this.targetIndex
    if (input.arrived === true) {
      // 도착 — 가운데 앵커로 복귀(단계는 기존 전송 기회에서 내려온다)
      this.targetIndex = 0
      this.stopMs = 0
      this.stopAnchorPos = null
      this.moveEvidenceMs = 0
      this.clearEpisode()
      this.lastReliableAtMs = null
      return prevTarget !== 0
    }
    const validPos =
      typeof input.lat === 'number' && Number.isFinite(input.lat) &&
      typeof input.lon === 'number' && Number.isFinite(input.lon)
    if (input.reliable !== true || !validPos) {
      // GPS 저신뢰 — 타이머 동결(진행도 초기화도 하지 않는다)
      this.lastReliableAtMs = null
      return false
    }
    const now = input.nowMs
    const lat = input.lat as number
    const lon = input.lon as number
    const rawDt = this.lastReliableAtMs == null ? 0 : Math.max(0, now - this.lastReliableAtMs)
    // v1.1.3(F-05) — fix 공백이 크면(화면 꺼짐·백그라운드·절전) 그 시간은 관측하지 못한 시간이다 — 어느 타이머에도 더하지 않는다
    const dt = rawDt > this.th.maxFixGapMs ? 0 : rawDt
    this.lastReliableAtMs = now
    const speed =
      typeof input.speedMps === 'number' && Number.isFinite(input.speedMps) ? input.speedMps : null

    if (this.targetIndex === 0) {
      // 가운데 앵커 — 신뢰 이동(속도 ≥0.6 · ≥2초 · 변위 ≥3m)이 모두 확인되면 전방 전환
      if (speed != null && speed >= this.th.moveMinMps) {
        if (this.episodeStartAtMs == null || this.episodeStartPos == null) {
          this.episodeStartAtMs = now
          this.episodeStartPos = { lat: input.lat as number, lon: input.lon as number }
          this.episodeMs = 0
        } else {
          this.episodeMs += dt
        }
        const disp = haversineM(
          this.episodeStartPos.lat,
          this.episodeStartPos.lon,
          input.lat as number,
          input.lon as number,
        )
        if (this.episodeMs >= this.th.moveMinMs && disp >= this.th.moveMinM) {
          this.targetIndex = this.forwardStage
          this.stopMs = 0
          this.stopAnchorPos = null
          this.moveEvidenceMs = 0
          this.clearEpisode()
          return true
        }
      } else {
        // 이동이 끊기면(속도 <0.6 또는 속도 없음) 에피소드를 처음부터 다시 센다
        this.clearEpisode()
      }
      return false
    }

    // 전방 앵커 유지 중 — 장시간 정지(≥15초)만 가운데 복귀. 짧은 정지(신호등)는 유지.
    if (speed != null && speed <= this.th.stopMps) {
      if (this.stopAnchorPos == null) this.stopAnchorPos = { lat, lon }
      this.moveEvidenceMs = 0
      this.stopMs += dt
      if (this.stopMs >= this.th.longStopMs) {
        this.targetIndex = 0
        this.stopMs = 0
        this.stopAnchorPos = null
        this.moveEvidenceMs = 0
        this.clearEpisode()
        return true
      }
    } else if (speed == null) {
      // v1.1.3(F-05) — 속도를 모를 때는 판단 불가 — 정지 누적을 늘리지도, 노이즈 한 번으로 리셋하지도 않는다(동결)
    } else {
      // v1.1.3(F-05) — 정지 중 GPS 지터 허용: 속도가 잠깐 임계값을 넘은 한 번의 fix 로 리셋하지 않는다.
      //  연속 이동 증거가 잡음 창을 넘거나, 정지 지점에서 잡음 변위 이상 멀어졌을 때만 실제 재출발로 본다.
      if (this.stopAnchorPos == null) this.stopAnchorPos = { lat, lon }
      this.moveEvidenceMs += dt
      const disp = haversineM(this.stopAnchorPos.lat, this.stopAnchorPos.lon, lat, lon)
      if (this.moveEvidenceMs >= this.th.stopNoiseMs || disp >= this.th.stopNoiseM) {
        this.stopMs = 0
        this.moveEvidenceMs = 0
        this.stopAnchorPos = null
      }
    }
    return false
  }

  /**
   * 스케치 프레임 1장이 **실제로 전송된 직후** 호출한다 — 앵커를 목표 쪽으로 딱 한 단계(0.1 = 14.4px) 옮긴다.
   * 같은 전송 기회에 여러 단계를 건너뛰지 않는다. 반환값: 단계가 바뀌었는가(다음 프레임을 새 앵커로 다시 만들어야 하는가).
   */
  onSketchTransmitted(): boolean {
    if (this.stageIndex < this.targetIndex) {
      this.stageIndex += 1
      return true
    }
    if (this.stageIndex > this.targetIndex) {
      this.stageIndex -= 1
      return true
    }
    return false
  }
}
