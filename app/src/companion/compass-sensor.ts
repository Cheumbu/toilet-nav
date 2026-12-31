/**
 * v0.9.0 — Android `deviceorientationabsolute` 단독 나침반 어댑터.
 *
 *  실기기 프로브(#55862, Android 17 · Galaxy S25 Ultra · Even Hub WebView) 실측:
 *   - `deviceorientationabsolute` (`absolute: true`) → alpha 17.5~20.1° (북쪽 기준 안정, ±1.3°)
 *   - `deviceorientation` (`absolute: false`) → alpha 86.3~88.9° (약 68° 틀어진 상대 좌표)
 *  → **`deviceorientationabsolute` 리스너 하나만 등록**하고 `event.absolute === true` 이며 유한한 `alpha` 인
 *    샘플만 수용한다. `plain`(deviceorientation) 이벤트는 구독조차 하지 않는다(절대 섞지 않는다).
 *
 *  - 변환: heading = wrap360(360 − alpha + screenOrientationAngle) (북쪽 기준, 0=북 · 90=동).
 *  - 10~15 Hz 다운샘플(기본 80 ms = 12.5 Hz) + 원형 EMA(α 0.6) 스무딩 — 36.5 Hz 원시 부하 절감.
 *  - 화면 비가시(document.hidden / visibilityState 'hidden') → **즉시** 리스너 해제·타이머 정리(일시정지).
 *    다시 보이면 재등록(권한 재요청 0회).
 *  - iOS(WKWebView)는 실기기 검증 전까지 활성화하지 않는다 → `ios-disabled` 로 조용히 GPS-only.
 *  - 시작 후 COMPASS_START_TIMEOUT_MS(2초) 안에 유효 샘플 0건 → `unsupported` 확정(리스너 해제 · 재요청 0회 ·
 *    세션 동안 terminal — 같은 인스턴스에서 다시 start() 해도 재등록하지 않는다).
 *  - 비보안 컨텍스트 → `insecure` (리스너 0). 기능 탐지(객체·이벤트 지원)와 실제 이벤트 수신으로만 판정한다.
 *  - 값은 메모리에서만 다룬다 — 저장 0 · 전송 0 · 로그 0.
 */
import { COMPASS_SAMPLE_EMA_ALPHA, COMPASS_SAMPLE_MIN_INTERVAL_MS, COMPASS_START_TIMEOUT_MS, POCKET_HIDDEN_GRACE_MS } from '../config.ts'
import { shortestAngle, wrap360 } from '../core/heading/circular-math.ts'
import { compassHeadingFromAlpha, type CompassFusionSample } from '../core/heading/compass-fusion.ts'
import { summarizePlatform, type DeviceOrientationLike } from './compass-probe.ts'

export type CompassSensorState =
  | 'idle'
  | 'active'
  | 'paused'
  | 'unsupported'
  | 'denied'
  | 'insecure'
  | 'ios-disabled'

/** 더 이상 자동으로 다시 시도하지 않는 결과 상태(세션 동안 고정) */
export const COMPASS_TERMINAL_STATES: readonly CompassSensorState[] = ['unsupported', 'denied', 'insecure', 'ios-disabled']

export function isCompassTerminalState(state: CompassSensorState): boolean {
  return COMPASS_TERMINAL_STATES.includes(state)
}

export interface CompassSample extends CompassFusionSample {
  /** 원시 alpha(도) — 진단용(저장 안 함) */
  alphaDeg: number
  /** 이 샘플에 적용한 화면 방향 각도(도) */
  screenAngleDeg: number
}

export interface CompassEventTargetLike {
  addEventListener(type: string, listener: (e: DeviceOrientationLike) => void): void
  removeEventListener(type: string, listener: (e: DeviceOrientationLike) => void): void
}

export interface CompassVisibilityTargetLike {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface CompassSensorEnv {
  isSecureContext: boolean
  /** summarizePlatform(UA) 결과 — iOS 면 활성화하지 않는다 */
  platform: 'ios' | 'android' | 'other'
  /** `ondeviceorientationabsolute` 지원 여부 */
  hasAbsoluteEvent: boolean
  target: CompassEventTargetLike | null
  visibilityTarget: CompassVisibilityTargetLike | null
  visibility: 'visible' | 'hidden'
  /** visibilitychange 시점의 가시성을 다시 읽는다(있으면 visibility 보다 우선) */
  getVisibility?: () => 'visible' | 'hidden'
  screenOrientationAngle: number | null
  /** 이벤트 시점의 화면 각도를 다시 읽는다(있으면 screenOrientationAngle 보다 우선) */
  getScreenAngle?: () => number | null
  now: () => number
}

export interface CompassSensorStats {
  state: CompassSensorState
  /** `deviceorientationabsolute` 리스너로 들어온 총 이벤트 수 */
  eventsReceived: number
  /** 절대 방향 샘플로 수용(다운샘플 포함)된 수 */
  eventsAccepted: number
  /** 거부 수 — `absolute !== true` 또는 alpha 비유한(plain·상대 좌표) */
  eventsRejected: number
  /** 다운샘플로 버린 수 */
  eventsDownsampled: number
  /** 현재 살아 있는 센서 리스너 수(0 또는 1) */
  listenerCount: number
  lastAcceptedAtMs: number | null
  lastHeadingDeg: number | null
}

export interface CompassSensorOptions {
  /** 없으면 start() 시점에 전역(window · document · navigator · screen)에서 읽는다 */
  env?: Partial<CompassSensorEnv>
  sampleIntervalMs?: number
  smoothAlpha?: number
  startTimeoutMs?: number
  onSample?: (sample: CompassSample) => void
  onState?: (state: CompassSensorState) => void
  setTimer?: (cb: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  /**
   * v1.1.0(pocketHiddenPolicyV1) — 화면이 가려질 때 즉시 리스너를 해제하지 않기 위한 게이트.
   * 활성 안내 중이고 이 함수가 true 를 돌려주면 hiddenGraceMs 동안 리스너를 유지하고, 그 뒤에도 hidden 이면 일시정지한다.
   * 없으면 v1.0.0 처럼 즉시 해제한다.
   */
  holdOnHidden?: () => boolean
  /** hidden 을 유지하는 유예 시간(ms) — 기본 POCKET_HIDDEN_GRACE_MS(1,500) */
  hiddenGraceMs?: number
}

export interface CompassSensor {
  readonly state: CompassSensorState
  readonly stats: CompassSensorStats
  /** 리스너 등록 시작(멱등 — 이미 active/paused 면 그대로). terminal 결과면 아무것도 하지 않는다 */
  start(): CompassSensorState
  /** 토글 OFF — 리스너 해제 · 상태 idle (이미 terminal 이면 상태를 유지한다) */
  stop(): void
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 전역(window · document · navigator · screen)에서 어댑터 환경을 읽는다 — 아무것도 등록·요청하지 않는다 */
export function readCompassSensorEnv(g: unknown = globalThis): CompassSensorEnv {
  const root = (g ?? {}) as Record<string, unknown>
  const win = (root.window as Record<string, unknown> | undefined) ?? root
  const doc = (win.document as Record<string, unknown> | undefined) ?? (root.document as Record<string, unknown> | undefined)
  const nav = (win.navigator as Record<string, unknown> | undefined) ?? (root.navigator as Record<string, unknown> | undefined)
  const ua = nav && typeof nav.userAgent === 'string' ? nav.userAgent : null
  const platform = summarizePlatform(ua).platform
  const hasAbsoluteEvent = 'ondeviceorientationabsolute' in win
  const hasWindowTarget =
    typeof (win as { addEventListener?: unknown }).addEventListener === 'function' &&
    typeof (win as { removeEventListener?: unknown }).removeEventListener === 'function'
  const hasDocTarget =
    !!doc &&
    typeof (doc as { addEventListener?: unknown }).addEventListener === 'function' &&
    typeof (doc as { removeEventListener?: unknown }).removeEventListener === 'function'
  const readAngle = (): number | null => {
    const scr = win.screen as { orientation?: { angle?: unknown } } | undefined
    if (scr?.orientation && typeof scr.orientation.angle === 'number' && Number.isFinite(scr.orientation.angle)) return scr.orientation.angle
    if (typeof win.orientation === 'number' && Number.isFinite(win.orientation)) return win.orientation
    return null
  }
  const visibility: 'visible' | 'hidden' = doc && doc.visibilityState === 'hidden' ? 'hidden' : 'visible'
  return {
    isSecureContext: root.isSecureContext === true,
    platform,
    hasAbsoluteEvent,
    target: hasWindowTarget ? (win as unknown as CompassEventTargetLike) : null,
    visibilityTarget: hasDocTarget ? (doc as unknown as CompassVisibilityTargetLike) : null,
    visibility,
    getVisibility: () => (doc && doc.visibilityState === 'hidden' ? 'hidden' : 'visible'),
    screenOrientationAngle: readAngle(),
    getScreenAngle: readAngle,
    now: () => Date.now(),
  }
}

/**
 * 나침반 어댑터 생성 — 생성만으로는 아무 일도 일어나지 않는다(리스너 0 · 타이머 0 · 권한 요청 0).
 */
export function createCompassSensor(options: CompassSensorOptions = {}): CompassSensor {
  const intervalMs = Math.max(0, options.sampleIntervalMs ?? COMPASS_SAMPLE_MIN_INTERVAL_MS)
  const smoothAlpha = Math.max(0, Math.min(1, options.smoothAlpha ?? COMPASS_SAMPLE_EMA_ALPHA))
  const startTimeoutMs = Math.max(1, options.startTimeoutMs ?? COMPASS_START_TIMEOUT_MS)
  const hiddenGraceMs = Math.max(0, options.hiddenGraceMs ?? POCKET_HIDDEN_GRACE_MS)
  const holdOnHidden = options.holdOnHidden
  const setTimer = options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))

  let state: CompassSensorState = 'idle'
  let env: CompassSensorEnv | null = null
  let terminal = false
  let listening = false
  let visibilityBound = false
  let timeoutHandle: unknown = null
  /** v1.1.0 — hidden 유예 타이머(활성 안내 중에만) */
  let hiddenGraceHandle: unknown = null
  let smoothedHeading: number | null = null
  let lastAcceptedAt: number | null = null
  let lastHeadingDeg: number | null = null
  let acceptedThisRun = 0

  const counters = { eventsReceived: 0, eventsAccepted: 0, eventsRejected: 0, eventsDownsampled: 0 }

  function setState(next: CompassSensorState): void {
    if (state === next) return
    state = next
    if (next === 'unsupported' || next === 'denied' || next === 'insecure' || next === 'ios-disabled') terminal = true
    try {
      options.onState?.(next)
    } catch {
      /* 콜백 오류가 센서를 멈추지 않는다 */
    }
  }

  function clearStartTimer(): void {
    if (timeoutHandle != null) {
      try {
        clearTimer(timeoutHandle)
      } catch {
        /* ignore */
      }
      timeoutHandle = null
    }
  }

  function onAbs(e: DeviceOrientationLike): void {
    counters.eventsReceived++
    // 절대 방향만 받는다 — plain(absolute === false) · alpha 비유한 · 상대 좌표는 전량 거부
    if (!e || e.absolute !== true || typeof e.alpha !== 'number' || !Number.isFinite(e.alpha)) {
      counters.eventsRejected++
      return
    }
    const now = env ? env.now() : Date.now()
    if (lastAcceptedAt != null && now - lastAcceptedAt < intervalMs) {
      counters.eventsDownsampled++
      return
    }
    const angle = env ? (env.getScreenAngle ? env.getScreenAngle() : env.screenOrientationAngle) : null
    const raw = compassHeadingFromAlpha(e.alpha, angle)
    let heading = raw
    if (smoothedHeading != null) {
      heading = wrap360(smoothedHeading + smoothAlpha * shortestAngle(raw - smoothedHeading))
    }
    smoothedHeading = heading
    lastAcceptedAt = now
    lastHeadingDeg = heading
    counters.eventsAccepted++
    acceptedThisRun++
    if (acceptedThisRun === 1) clearStartTimer()
    try {
      options.onSample?.({
        headingDeg: heading,
        alphaDeg: e.alpha,
        betaDeg: finiteOrNull(e.beta),
        gammaDeg: finiteOrNull(e.gamma),
        screenAngleDeg: typeof angle === 'number' && Number.isFinite(angle) ? angle : 0,
        atMs: now,
      })
    } catch {
      /* ignore */
    }
  }

  function addSensorListener(): void {
    if (listening || !env?.target) return
    env.target.addEventListener('deviceorientationabsolute', onAbs)
    listening = true
  }

  function removeSensorListener(): void {
    if (!listening || !env?.target) return
    try {
      env.target.removeEventListener('deviceorientationabsolute', onAbs)
    } catch {
      /* ignore */
    }
    listening = false
  }

  function clearHiddenGrace(): void {
    if (hiddenGraceHandle != null) {
      try {
        clearTimer(hiddenGraceHandle)
      } catch {
        /* ignore */
      }
      hiddenGraceHandle = null
    }
  }

  /** v1.1.0 — hidden 유예 종료·비활성 hidden 시 실제 일시정지(리스너 해제) */
  function pauseForHidden(): void {
    removeSensorListener()
    clearStartTimer()
    if (state === 'active') setState('paused')
  }

  function onVisibilityChange(): void {
    if (!env) return
    const hidden = (env.getVisibility ? env.getVisibility() : env.visibility) === 'hidden'
    if (hidden) {
      // v1.1.0(pocketHiddenPolicyV1) — 활성 안내 중이면 짧은 유예(1.5초) 동안 리스너를 유지한다.
      //  유예가 지나도 hidden 이면 일시정지(OS 가 WebView 를 재우면 그 이상은 보장할 수 없다 — 정직한 한계).
      let hold = false
      try {
        hold = holdOnHidden?.() === true
      } catch {
        hold = false
      }
      if (hold && state === 'active' && hiddenGraceMs > 0) {
        if (hiddenGraceHandle != null) return
        hiddenGraceHandle = setTimer(() => {
          hiddenGraceHandle = null
          if (!env) return
          const stillHidden = (env.getVisibility ? env.getVisibility() : env.visibility) === 'hidden'
          if (stillHidden) pauseForHidden()
        }, hiddenGraceMs)
        return
      }
      // 화면 꺼짐/백그라운드(비활성) → 기존처럼 즉시 리스너 해제(일시정지)
      clearHiddenGrace()
      pauseForHidden()
    } else if (state === 'paused') {
      clearHiddenGrace()
      smoothedHeading = null
      lastAcceptedAt = null
      acceptedThisRun = 0
      addSensorListener()
      setState(listening ? 'active' : 'unsupported')
    } else {
      // 유예 안에 돌아왔다 — 리스너를 그대로 유지하고 유예 타이머만 취소
      clearHiddenGrace()
    }
  }

  function bindVisibility(): void {
    if (visibilityBound || !env?.visibilityTarget) return
    env.visibilityTarget.addEventListener('visibilitychange', onVisibilityChange)
    visibilityBound = true
  }

  function unbindVisibility(): void {
    if (!visibilityBound || !env?.visibilityTarget) return
    try {
      env.visibilityTarget.removeEventListener('visibilitychange', onVisibilityChange)
    } catch {
      /* ignore */
    }
    visibilityBound = false
  }

  return {
    get state() {
      return state
    },
    get stats(): CompassSensorStats {
      return {
        state,
        eventsReceived: counters.eventsReceived,
        eventsAccepted: counters.eventsAccepted,
        eventsRejected: counters.eventsRejected,
        eventsDownsampled: counters.eventsDownsampled,
        listenerCount: listening ? 1 : 0,
        lastAcceptedAtMs: lastAcceptedAt,
        lastHeadingDeg: lastHeadingDeg,
      }
    },
    start(): CompassSensorState {
      if (state === 'active' || state === 'paused') return state
      if (terminal) return state
      const resolved: CompassSensorEnv = options.env ? { ...readCompassSensorEnv({}), ...options.env } : readCompassSensorEnv()
      env = resolved
      // ① 보안 컨텍스트 — 아니면 리스너 0
      if (!resolved.isSecureContext) {
        setState('insecure')
        return state
      }
      // ② iOS(WKWebView)는 실기기 검증 전까지 활성화하지 않는다 — 조용히 GPS-only
      if (resolved.platform === 'ios') {
        setState('ios-disabled')
        return state
      }
      // ③ `deviceorientationabsolute` 기능 탐지 — 없으면 리스너 0
      if (!resolved.hasAbsoluteEvent || !resolved.target) {
        setState('unsupported')
        return state
      }
      bindVisibility()
      smoothedHeading = null
      lastAcceptedAt = null
      acceptedThisRun = 0
      if (resolved.visibility === 'hidden') {
        setState('paused')
        return state
      }
      addSensorListener()
      setState('active')
      // 2초 안에 유효 샘플이 없으면 미지원 확정(리스너 해제 · 재요청 없음)
      timeoutHandle = setTimer(() => {
        timeoutHandle = null
        if (state !== 'active' || acceptedThisRun > 0) return
        removeSensorListener()
        setState('unsupported')
      }, startTimeoutMs)
      return state
    },
    stop(): void {
      clearStartTimer()
      clearHiddenGrace()
      removeSensorListener()
      unbindVisibility()
      env = null
      smoothedHeading = null
      lastAcceptedAt = null
      acceptedThisRun = 0
      if (!terminal) setState('idle')
    },
  }
}
