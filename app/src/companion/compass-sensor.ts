/**
 * v0.9.0 — Android `deviceorientationabsolute` 단독 나침반 어댑터. (v1.1.1 핫픽스 상태 기계)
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
 *    다시 보이면 재등록하고 **다시 샘플 검증(시작 타임아웃)을 무장**한다(v1.1.1 H8 — 끊긴 리스너가 active 로 남지 않는다).
 *  - iOS(WKWebView)는 실기기 검증 전까지 활성화하지 않는다 → `ios-disabled` 로 조용히 GPS-only.
 *
 *  v1.1.1 — 사용자 설정(userOptIn)과 센서 런타임 상태(sensorState) 분리:
 *   - 상태: idle · starting(리스너 등록 뒤 첫 유효 샘플 확인 중) · active(유효 샘플 수신 중) ·
 *     stale(일시적 무이벤트 — 재시도 가능) · paused(hidden) · terminal(unsupported/denied/insecure/ios-disabled).
 *   - 시작 후 COMPASS_START_TIMEOUT_MS(2초) 안에 유효 샘플 0건 → 예전에는 `unsupported` 확정이었지만
 *     이제 **`stale`** 로 두고 제한 재시도한다: 백오프 COMPASS_RETRY_BACKOFF_MS(2,000 → 5,000 ms) ·
 *     자동 재시도 최대 COMPASS_MAX_AUTO_RETRIES(2회 · 총 3회 ≈ 13초). 소진 뒤에도 `stale` 유지.
 *   - **진짜 기능 부재**(비보안 컨텍스트·iOS 비활성 정책·`deviceorientationabsolute` 없음/대상 없음·권한 거부)만 terminal.
 *     terminal 래치는 `stop()`(수동 OFF · 명시적 ON 재검사)에서만 풀리고, visible 복귀·자동 재시도는 풀지 않는다.
 *   - 재시도 예산은 `start()` 호출마다 초기화하지 않는다 — 유효 샘플을 수용하거나 `stop()`(수동 OFF→ON) 때 초기화.
 *   - 타이머는 세대 토큰(runId)으로 무효화한다 — 이전 실행의 낡은 타이머가 새 실행을 건드리지 않는다.
 *   - hidden 중에는 재시도하지 않는다(복귀 시 같은 샘플 검증 절차를 다시 무장).
 *   - 값은 메모리에서만 다룬다 — 저장 0 · 전송 0 · 로그 0.
 */
import {
  COMPASS_MAX_AUTO_RETRIES,
  COMPASS_RETRY_BACKOFF_MS,
  COMPASS_SAMPLE_EMA_ALPHA,
  COMPASS_SAMPLE_MIN_INTERVAL_MS,
  COMPASS_START_TIMEOUT_MS,
  POCKET_HIDDEN_GRACE_MS,
} from '../config.ts'
import { shortestAngle, wrap360 } from '../core/heading/circular-math.ts'
import { compassHeadingFromAlpha, type CompassFusionSample } from '../core/heading/compass-fusion.ts'
import { summarizePlatform, type DeviceOrientationLike } from './compass-probe.ts'

export type CompassSensorState =
  | 'idle'
  | 'starting'
  | 'active'
  | 'stale'
  | 'paused'
  | 'unsupported'
  | 'denied'
  | 'insecure'
  | 'ios-disabled'

/** 진짜 기능 부재(확정 terminal) — 이 상태에서만 사용자 설정을 자동 OFF 할 수 있다 */
export type CompassTerminalReason = 'unsupported' | 'denied' | 'insecure' | 'ios-disabled'

/** 더 이상 자동으로 다시 시도하지 않는 결과 상태(세션 동안 고정 — stop() 전까지) */
export const COMPASS_TERMINAL_STATES: readonly CompassSensorState[] = ['unsupported', 'denied', 'insecure', 'ios-disabled']

export function isCompassTerminalState(state: CompassSensorState): boolean {
  return COMPASS_TERMINAL_STATES.includes(state)
}

/**
 * v1.1.1 — 이 센서 상태에서 사용자 opt-in 을 자동 OFF 해도 되는가.
 *  확정 기능 부재(terminal)만 true. 일시 상태(idle·starting·active·stale·paused)는 절대 false —
 *  일시적 무응답으로 저장된 사용자 선택('1')을 지우지 않는다.
 */
export function shouldAutoDisableCompass(state: CompassSensorState): boolean {
  return isCompassTerminalState(state)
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

/** v1.1.3(F-07) — Permissions API 최소 형태(상태 조회만 — 권한 요청·프롬프트 없음) */
export interface CompassPermissionsLike {
  query(descriptor: { name: string }): Promise<{ state?: string }> | { state?: string }
}

/**
 * v1.1.3(F-07) — 권한 거부 오류인가 — `SecurityError` · `NotAllowedError` · `PermissionDeniedError`.
 * 일반 오류(리스너 부착 불가 등)는 denied 가 아니라 unsupported 로 본다.
 */
export function isCompassPermissionDenialError(e: unknown): boolean {
  if (e == null) return false
  const name = typeof e === 'object' ? String((e as { name?: unknown }).name ?? '') : ''
  const msg = e instanceof Error ? e.message : String(e)
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return true
  return /not allowed|permission|denied/i.test(`${name} ${msg}`)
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
  /** v1.1.3(F-07) — 권한 상태 조회(navigator.permissions) — `denied` 를 즉시 terminal 로 전이한다 */
  permissions?: CompassPermissionsLike | null
  /** v1.1.3(F-07) — 명시적 권한 요청 API 존재 여부(있을 때만 명시적 ON 제스처에서 호출) */
  hasRequestPermission?: boolean
  /** v1.1.3(F-07) — 명시적 권한 요청 함수(`DeviceOrientationEvent.requestPermission`) — 자동 호출 없음 */
  requestPermission?: (() => unknown) | null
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
  /** v1.1.1 — 이번 장애에서 시작한 자동 재시도 횟수(0..maxRetries) — 유효 샘플 수용·stop() 에서 0 */
  retryCount: number
  /** v1.1.1 — 자동 재시도 상한(기본 COMPASS_MAX_AUTO_RETRIES = 2) */
  maxRetries: number
  /** v1.1.1 — 확정 기능 부재 사유(terminal 상태일 때만, 그 밖에는 null) */
  terminalReason: CompassTerminalReason | null
  /** v1.1.1 — 재시도 세대(runId) — 낡은 타이머 무효화 확인용(진단) */
  runId: number
}

export interface CompassSensorOptions {
  /** 없으면 start() 시점에 전역(window · document · navigator · screen)에서 읽는다 */
  env?: Partial<CompassSensorEnv>
  sampleIntervalMs?: number
  smoothAlpha?: number
  startTimeoutMs?: number
  /** v1.1.1 — 자동 재시도 백오프 표(ms). 기본 COMPASS_RETRY_BACKOFF_MS [2000, 5000] */
  retryBackoffMs?: readonly number[]
  /** v1.1.1 — 자동 재시도 상한. 기본 COMPASS_MAX_AUTO_RETRIES(2). 0 이면 자동 재시도 없음(비상 차단) */
  maxAutoRetries?: number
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
  /**
   * 리스너 등록 시작(멱등 — 이미 starting/active/stale/paused 면 그대로 돌려준다 · 재시도 예산 유지).
   * terminal 이면 아무것도 하지 않는다(stop() 으로 래치를 풀기 전까지).
   */
  start(): CompassSensorState
  /** 수동 OFF · 명시적 ON 재검사 — 리스너·타이머 정리 · 상태 idle · terminal 래치와 재시도 예산 초기화 */
  stop(): void
  /**
   * v1.1.3(F-07) — 명시적 사용자 제스처(폰 ON 토글)에서만 부르는 권한 요청.
   *  · 자동 호출 없음(부팅·복귀·재시도 경로에서 부르지 않는다).
   *  · API 가 없는 기기(Android WebView 등)에서는 아무 일도 하지 않고 현재 상태를 돌려존다.
   *  · 결과가 `'denied'` 거나 요청이 거부(예외)되면 **즉시 terminal `denied`** — 리스너 0 · 타이머 0 · 재시도 0.
   */
  requestPermission(): Promise<CompassSensorState>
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
  // v1.1.3(F-07) — Permissions API(상태 조회만) · DeviceOrientationEvent.requestPermission(명시적 호출용)
  const navPerm = nav?.permissions as { query?: unknown } | undefined
  const permissions =
    navPerm && typeof navPerm.query === 'function' ? (navPerm as unknown as CompassPermissionsLike) : null
  const DOE = win.DeviceOrientationEvent as { requestPermission?: unknown } | undefined
  const requestPermission =
    DOE && typeof DOE.requestPermission === 'function'
      ? (DOE.requestPermission as () => unknown).bind(DOE)
      : null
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
    permissions,
    hasRequestPermission: requestPermission != null,
    requestPermission,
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
  const retryBackoffMs: readonly number[] =
    options.retryBackoffMs && options.retryBackoffMs.length > 0 ? options.retryBackoffMs : COMPASS_RETRY_BACKOFF_MS
  const maxRetries = Math.max(0, Math.floor(options.maxAutoRetries ?? COMPASS_MAX_AUTO_RETRIES))
  const holdOnHidden = options.holdOnHidden
  const setTimer = options.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms))
  const clearTimer = options.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))

  let state: CompassSensorState = 'idle'
  let env: CompassSensorEnv | null = null
  let terminal = false
  let terminalReason: CompassTerminalReason | null = null
  let listening = false
  let visibilityBound = false
  /** 대기 중인 타이머(검증 타임아웃 또는 재시도 백오프) — 한 번에 하나 */
  let timeoutHandle: unknown = null
  let timerKind: 'validate' | 'retry' | null = null
  /** v1.1.0 — hidden 유예 타이머(활성 안내 중에만) */
  let hiddenGraceHandle: unknown = null
  let smoothedHeading: number | null = null
  let lastAcceptedAt: number | null = null
  let lastHeadingDeg: number | null = null
  let acceptedThisRun = 0
  /** v1.1.1 — 재시도 예산(이번 장애에서 시작한 자동 재시도 횟수) · start() 마다 초기화하지 않는다 */
  let retryCount = 0
  /** v1.1.1 — 실행 세대(runId) — 타이머 콜백은 자기 세대가 아니면 아무 일도 하지 않는다 */
  let runId = 0
  /** v1.1.3(F-07) — Permissions API 에서 조회하는 모션 센서 권한 이름 */
  const SENSOR_PERMISSION_NAMES = ['accelerometer', 'gyroscope', 'magnetometer'] as const

  const counters = { eventsReceived: 0, eventsAccepted: 0, eventsRejected: 0, eventsDownsampled: 0 }

  function setState(next: CompassSensorState): void {
    if (state === next) return
    state = next
    if (isCompassTerminalState(next)) {
      terminal = true
      terminalReason = next as CompassTerminalReason
    }
    try {
      options.onState?.(next)
    } catch {
      /* 콜백 오류가 센서를 멈추지 않는다 */
    }
  }

  /** 대기 중인 검증/재시도 타이머 정리 — 세대는 그대로 둔다 */
  function clearPendingTimer(): void {
    if (timeoutHandle != null) {
      try {
        clearTimer(timeoutHandle)
      } catch {
        /* ignore */
      }
      timeoutHandle = null
    }
    timerKind = null
  }

  /** 대기 타이머를 무효화하고 새 세대를 연다 — 이전 세대의 콜백은 이후 전부 무시된다 */
  function nextRun(): number {
    clearPendingTimer()
    runId++
    return runId
  }

  function isHiddenNow(): boolean {
    if (!env) return false
    return (env.getVisibility ? env.getVisibility() : env.visibility) === 'hidden'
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

  function addSensorListener(): boolean {
    if (listening) return true
    if (!env?.target) return false
    try {
      env.target.addEventListener('deviceorientationabsolute', onAbs)
      listening = true
      return true
    } catch (e) {
      // v1.1.3(F-07) — 권한 거부 예외(SecurityError · NotAllowedError)는 즉시 terminal denied
      if (isCompassPermissionDenialError(e)) setState('denied')
      return false
    }
  }

  /** v1.1.3(F-07) — 권한 거부 확정: 리스너·타이머 정리 · 세대 무효화 · terminal denied (재시도 0) */
  function enterDenied(gen: number): boolean {
    if (gen !== runId) return false
    if (terminal) return false
    removeSensorListener()
    nextRun()
    setState('denied')
    return true
  }

  /** v1.1.3(F-07) — Permissions API 로 권한 거부를 확인한다(권한 요청·프롬프트 0 · 상태 조회만) */
  function probeSensorPermission(gen: number): void {
    const perms = env?.permissions
    if (!perms || typeof perms.query !== 'function') return
    void (async () => {
      for (const name of SENSOR_PERMISSION_NAMES) {
        let res: { state?: unknown } | null | undefined
        try {
          res = await Promise.resolve(perms.query({ name }))
        } catch {
          continue // 이 브라우저가 모르는 권한 이름(TypeError 등) — 무시하고 다음
        }
        if (gen !== runId) return
        if (res && res.state === 'denied') {
          enterDenied(gen)
          return
        }
      }
    })().catch(() => undefined)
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
    if (state === 'starting') {
      // v1.1.1 — 첫 유효 샘플: 검증 타임아웃 해제 · 재시도 예산 초기화 · 이제야 active
      clearPendingTimer()
      retryCount = 0
      setState('active')
    }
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

  /** 리스너를 붙이고 첫 유효 샘플 검증 창(startTimeoutMs)을 연다 — visible 일 때만 부른다 */
  function beginValidation(): void {
    if (!env) return
    const gen = nextRun()
    if (!addSensorListener()) {
      // 대상이 사라졌다 — 기능 부재(확정 terminal). 권한 거부 예외면 addSensorListener 가 이미 denied 로 기록했다.
      if (state !== 'denied') setState('unsupported')
      return
    }
    smoothedHeading = null
    lastAcceptedAt = null
    acceptedThisRun = 0
    setState('starting')
    timerKind = 'validate'
    timeoutHandle = setTimer(() => {
      if (gen !== runId) return
      timeoutHandle = null
      timerKind = null
      if (state !== 'starting') return
      if (acceptedThisRun > 0) return
      onValidationTimeout()
    }, startTimeoutMs)
    // v1.1.3(F-07) — 권한이 거부돼 있으면 13초 기다리지 않고 즉시 terminal denied 로 전이한다
    probeSensorPermission(gen)
  }

  /**
   * 검증 창 안에 유효 샘플 0건 — 일시적 무이동/무응답이다. **절대 terminal 로 확정하지 않는다.**
   *  - hidden 중이면 재시도하지 않고 paused 로 둔다(복귀 시 다시 검증).
   *  - visible 이면 stale + 남은 예산만큼 백오프 뒤 자동 재시도(최대 maxRetries 회).
   */
  function onValidationTimeout(): void {
    removeSensorListener()
    if (isHiddenNow()) {
      pauseForHidden()
      return
    }
    setState('stale')
    if (retryCount < maxRetries) scheduleRetry()
  }

  /** stale — 백오프 뒤 리스너를 다시 붙여 검증 창을 다시 연다(예산 소진 시 아무것도 하지 않음) */
  function scheduleRetry(): void {
    if (!env) return
    const gen = runId
    const backoff = retryBackoffMs[Math.min(retryCount, retryBackoffMs.length - 1)] ?? 0
    timerKind = 'retry'
    timeoutHandle = setTimer(() => {
      if (gen !== runId) return
      timeoutHandle = null
      timerKind = null
      if (state !== 'stale') return
      // hidden 중에는 자동 재시도 금지 — 복귀(visibilitychange)가 같은 검증 절차를 다시 무장한다
      if (isHiddenNow()) return
      retryCount++
      beginValidation()
    }, backoff)
  }

  /** v1.1.0 — hidden 유예 종료·비활성 hidden 시 실제 일시정지(리스너 해제 · 대기 타이머 정리) */
  function pauseForHidden(): void {
    removeSensorListener()
    nextRun()
    if (state === 'starting' || state === 'active' || state === 'stale') setState('paused')
  }

  function onVisibilityChange(): void {
    if (!env) return
    const hidden = isHiddenNow()
    if (hidden) {
      // v1.1.0(pocketHiddenPolicyV1) — 활성 안내 중이면 짧은 유예(1.5초) 동안 리스너를 유지한다.
      //  유예가 지나도 hidden 이면 일시정지(OS 가 WebView 를 재우면 그 이상은 보장할 수 없다 — 정직한 한계).
      let hold = false
      try {
        hold = holdOnHidden?.() === true
      } catch {
        hold = false
      }
      const running = state === 'starting' || state === 'active' || state === 'stale'
      if (hold && running && hiddenGraceMs > 0) {
        if (hiddenGraceHandle != null) return
        hiddenGraceHandle = setTimer(() => {
          hiddenGraceHandle = null
          if (!env) return
          if (isHiddenNow()) pauseForHidden()
        }, hiddenGraceMs)
        return
      }
      // 화면 꺼짐/백그라운드(비활성) → 기존처럼 즉시 리스너 해제(일시정지)
      clearHiddenGrace()
      pauseForHidden()
    } else if (state === 'paused') {
      clearHiddenGrace()
      // v1.1.1(H8) — 복귀도 최초 시작과 같은 샘플 검증 절차를 무장한다(끊긴 리스너가 active 로 남지 않는다)
      beginValidation()
    } else if (state === 'stale') {
      clearHiddenGrace()
      // 유예 안에 돌아왔는데 재시도 타이머가 없으면(숨김 중 만료) 지금 바로 검증을 건다
      if (timerKind == null) {
        if (retryCount < maxRetries) retryCount++
        beginValidation()
      }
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
        retryCount,
        maxRetries,
        terminalReason,
        runId,
      }
    },
    start(): CompassSensorState {
      if (state === 'starting' || state === 'active' || state === 'stale' || state === 'paused') return state
      if (terminal) return state
      const resolved: CompassSensorEnv = options.env ? { ...readCompassSensorEnv({}), ...options.env } : readCompassSensorEnv()
      env = resolved
      // ① 보안 컨텍스트 — 아니면 리스너 0 (확정 terminal)
      if (!resolved.isSecureContext) {
        setState('insecure')
        return state
      }
      // ② iOS(WKWebView)는 실기기 검증 전까지 활성화하지 않는다 — 조용히 GPS-only (확정 terminal)
      if (resolved.platform === 'ios') {
        setState('ios-disabled')
        return state
      }
      // ③ `deviceorientationabsolute` 기능 탐지 — 없으면 리스너 0 (확정 terminal)
      if (!resolved.hasAbsoluteEvent || !resolved.target) {
        setState('unsupported')
        return state
      }
      bindVisibility()
      // 명시적 시작(idle → start · 수동 OFF 뒤 ON · 앱 시작) — 재시도 예산은 여기서만 새로 시작한다
      retryCount = 0
      if (resolved.visibility === 'hidden') {
        setState('paused')
        return state
      }
      beginValidation()
      return state
    },
    stop(): void {
      nextRun()
      clearHiddenGrace()
      removeSensorListener()
      unbindVisibility()
      env = null
      smoothedHeading = null
      lastAcceptedAt = null
      acceptedThisRun = 0
      retryCount = 0
      // v1.1.1 — terminal 래치는 stop()(수동 OFF · 명시적 ON 재검사)에서만 풀린다
      terminal = false
      terminalReason = null
      setState('idle')
    },
    /**
     * v1.1.3(F-07) — 명시적 사용자 제스처(폰 ON 토글)에서만 부르는 권한 요청.
     *  · 자동 호출 없음 — 결과가 `'denied'` 거나 요청이 예외(거부)면 즉시 terminal `denied`(리스너 0 · 타이머 0 · 재시도 0).
     *  · API 가 없는 기기에서는 아무 것도 하지 않고 현재 상태를 그대로 돌려존다.
     */
    requestPermission(): Promise<CompassSensorState> {
      const req = env?.requestPermission
      if (typeof req !== 'function' || terminal) return Promise.resolve(state)
      const gen = runId
      return Promise.resolve()
        .then(() => req())
        .then((res) => {
          if (gen !== runId) return state
          const objState =
            res != null && typeof res === 'object' ? String((res as { state?: unknown }).state ?? '') : ''
          const denied = res === 'denied' || res === false || objState === 'denied'
          if (denied) enterDenied(gen)
          return state
        })
        .catch(() => {
          if (gen !== runId) return state
          // 요청이 거부(예외)되면 권한 거부로 본다 — 재시도 0 · 즉시 terminal denied
          enterDenied(gen)
          return state
        })
    },
  }
}
